import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getSessionUid } from "@/lib/actions/auth";
import { addParticipantsBulk } from "@/lib/actions/events";
import { getOwnedEventById } from "@/lib/queries";
import {
  isMemberHeader,
  isReservedKey,
  mapRawHeaderToField,
  MAX_BULK_CELL_CHARS_FALLBACK,
  MAX_IMPORT_COLS,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  MAX_IMPORT_SHEETS,
  normalizeSpreadsheetHeader,
} from "@/lib/spreadsheet-utils-compat";
import {
  checkRateLimit,
  getClientIp,
  getSafeRequestId,
  rateLimitErrorMessage,
} from "@/lib/rate-limit";
import { entityIdSchema, MAX_TEAM_MEMBERS } from "@/lib/schemas";
import { logger, scrubErrorMessage } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function extractCellString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((r) => r.text).join("").trim();
    }
    if ("result" in value && value.result !== undefined && value.result !== null) {
      return String(value.result).trim();
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text.trim();
    }
  }
  return "";
}

/**
 * Dedicated authenticated, bounded XLSX import route handler (F-06, F-09, F-14, F-19).
 * Uses ExcelJS with strict file, sheet, row, column, and cell bounds plus explicit
 * header allowlisting (rejecting reserved keys and ambiguous duplicates).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const uid = await getSessionUid();
  if (!uid) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const ip = getClientIp(request.headers);
  const requestId = getSafeRequestId(request.headers);
  const rl = await checkRateLimit("import", ip ?? "missing_ip", { ip, requestId });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: rateLimitErrorMessage(rl) },
      {
        status: rl.status === "unavailable" ? 503 : 429,
        headers: {
          "Retry-After": String(rl.retryAfterSec),
          "Cache-Control": "private, no-store",
        },
      },
    );
  }

  const { eventId } = await params;
  const idCheck = entityIdSchema.safeParse(eventId);
  if (!idCheck.success) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }

  const owned = await getOwnedEventById(idCheck.data, uid);
  if (!owned) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No workbook file provided." }, { status: 400 });
    }

    if (file.size === 0 || file.size > MAX_IMPORT_FILE_BYTES) {
      return NextResponse.json(
        { error: `File must be between 1 byte and ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB.` },
        { status: 400 },
      );
    }

    if (!/\.xlsx$/i.test(file.name)) {
      return NextResponse.json(
        { error: "Only .xlsx workbooks are supported." },
        { status: 400 },
      );
    }

    const arrayBuf = await file.arrayBuffer();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(arrayBuf);

    if (workbook.worksheets.length === 0) {
      return NextResponse.json({ error: "Workbook contains no sheets." }, { status: 400 });
    }
    if (workbook.worksheets.length > MAX_IMPORT_SHEETS) {
      return NextResponse.json(
        { error: `Workbook exceeds maximum ${MAX_IMPORT_SHEETS} sheets.` },
        { status: 400 },
      );
    }

    const sheet = workbook.worksheets[0];
    if (sheet.rowCount > MAX_IMPORT_ROWS + 1) {
      return NextResponse.json(
        { error: `Sheet exceeds maximum ${MAX_IMPORT_ROWS} data rows.` },
        { status: 400 },
      );
    }
    if (sheet.columnCount > MAX_IMPORT_COLS) {
      return NextResponse.json(
        { error: `Sheet exceeds maximum ${MAX_IMPORT_COLS} columns.` },
        { status: 400 },
      );
    }

    const headerRow = sheet.getRow(1);
    const seenHeaders = new Set<string>();
    const colFields = new Map<number, { canonical: string | null; isMember: boolean }>();

    for (let col = 1; col <= Math.min(sheet.columnCount, MAX_IMPORT_COLS); col++) {
      const raw = extractCellString(headerRow.getCell(col).value);
      if (!raw) continue;

      if (isReservedKey(raw)) {
        return NextResponse.json(
          { error: `Reserved column header rejected at column ${col}.` },
          { status: 400 },
        );
      }

      const norm = normalizeSpreadsheetHeader(raw);
      if (isReservedKey(norm)) {
        return NextResponse.json(
          { error: `Reserved column header rejected at column ${col}.` },
          { status: 400 },
        );
      }

      if (seenHeaders.has(norm)) {
        return NextResponse.json(
          { error: `Duplicate normalized column header "${raw}" detected.` },
          { status: 400 },
        );
      }
      seenHeaders.add(norm);

      colFields.set(col, {
        canonical: mapRawHeaderToField(raw),
        isMember: isMemberHeader(raw),
      });
    }

    const bulkData: Record<string, unknown>[] = [];
    let skipped = 0;

    for (let rowNum = 2; rowNum <= sheet.rowCount; rowNum++) {
      const row = sheet.getRow(rowNum);
      if (!row.hasValues) {
        skipped++;
        continue;
      }

      const mapped = new Map<string, string>();
      const memberSet = new Set<string>();

      for (const [colIdx, info] of colFields.entries()) {
        const val = extractCellString(row.getCell(colIdx).value).slice(
          0,
          MAX_BULK_CELL_CHARS_FALLBACK,
        );
        if (!val) continue;

        if (info.canonical && !mapped.has(info.canonical)) {
          mapped.set(info.canonical, val);
        }
        if (info.isMember) {
          memberSet.add(val);
        }
      }

      if (memberSet.size === 0) {
        const fallbackNames = mapped.get("namesList") || mapped.get("name") || "";
        if (fallbackNames && fallbackNames.includes(",")) {
          for (const part of fallbackNames.split(",")) {
            const trimmed = part.trim();
            if (trimmed) memberSet.add(trimmed);
          }
        }
      }

      const members = Array.from(memberSet).slice(0, MAX_TEAM_MEMBERS);
      const teamName = mapped.get("name") || "";
      if (!teamName && members.length === 0) {
        skipped++;
        continue;
      }

      const displayName = teamName || members[0] || "Unknown";
      const isTeamEntry =
        members.length > 1 ||
        Boolean(teamName && members[0] && teamName.toLowerCase() !== members[0].toLowerCase());

      bulkData.push({
        name: displayName,
        projectTitle: mapped.get("projectTitle") || "",
        projectCategory: mapped.get("projectCategory") || "",
        type: isTeamEntry ? "team" : "individual",
        members,
        registrationNumber: mapped.get("registrationNumber") || "",
        description: mapped.get("description") || "",
        summary: mapped.get("summary") || "",
      });
    }

    if (bulkData.length === 0) {
      return NextResponse.json(
        { error: "No valid participant rows found in workbook." },
        { status: 400 },
      );
    }

    const result = await addParticipantsBulk(owned.id, bulkData);
    if ("error" in result && result.error) {
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(
      {
        ...result,
        skipped,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    logger.error(
      { event: "import.error", eventId: owned.id, requestId, err: scrubErrorMessage(err) },
      "Workbook import failed",
    );
    return NextResponse.json(
      { error: "Could not parse workbook. Ensure it is a valid .xlsx file." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
