import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import {
  getOwnedEventById,
  listPanelsByEvent,
  listParticipantsForAdmin,
  listScoresByEvent,
  listTracksByEvent,
} from "@/lib/queries";
import { getSessionUid } from "@/lib/actions/auth";
import {
  buildExportTable,
  neutralizeCsvCell,
  sanitizeDownloadFilename,
} from "@/lib/spreadsheet-utils";
import {
  checkRateLimit,
  getClientIp,
  getSafeRequestId,
  rateLimitErrorMessage,
} from "@/lib/rate-limit";
import { entityIdSchema } from "@/lib/schemas";
import { logger, scrubErrorMessage } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Bound concurrent heavy exports per replica to avoid memory/CPU saturation
const MAX_CONCURRENT_EXPORTS = 2;
let activeExports = 0;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  // 1. Authenticate BEFORE expensive work or rate-limit consumption (F-17)
  const uid = await getSessionUid();
  if (!uid) {
    return new NextResponse("Unauthorized", {
      status: 401,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const ip = getClientIp(request.headers);
  const requestId = getSafeRequestId(request.headers);

  const rl = await checkRateLimit("export", ip ?? "missing_ip", {
    ip,
    requestId,
  });
  if (!rl.allowed) {
    return new NextResponse(rateLimitErrorMessage(rl), {
      status: rl.status === "unavailable" ? 503 : 429,
      headers: {
        "Retry-After": String(rl.retryAfterSec),
        "Cache-Control": "private, no-store",
      },
    });
  }

  const { eventId } = await params;
  const idCheck = entityIdSchema.safeParse(eventId);
  if (!idCheck.success) {
    return new NextResponse("Event not found", {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  // 2. Enforce strict event ownership (F-17)
  const event = await getOwnedEventById(idCheck.data, uid);
  if (!event) {
    return new NextResponse("Event not found", {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  if (activeExports >= MAX_CONCURRENT_EXPORTS) {
    return new NextResponse("Export busy. Please retry in a few seconds.", {
      status: 503,
      headers: { "Retry-After": "5", "Cache-Control": "private, no-store" },
    });
  }

  activeExports++;
  const startedAt = Date.now();
  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  const trackFilterParam = url.searchParams.get("track");
  const panelFilterParam = url.searchParams.get("panel");
  const filterTrackId =
    trackFilterParam && entityIdSchema.safeParse(trackFilterParam).success
      ? trackFilterParam
      : null;
  const filterPanelId =
    panelFilterParam && entityIdSchema.safeParse(panelFilterParam).success
      ? panelFilterParam
      : null;
  const safeName = sanitizeDownloadFilename(`Hackathon_Results_${event.id}`, "results");

  try {
    const [rawParticipants, scoreList, tracks, panels] = await Promise.all([
      listParticipantsForAdmin(event.id, uid),
      listScoresByEvent(event.id, true),
      listTracksByEvent(event.id),
      listPanelsByEvent(event.id),
    ]);

    const trackNameById = new Map(tracks.map((t) => [t.id, t.name]));
    const panelNameById = new Map(panels.map((p) => [p.id, p.name]));

    const participantList = rawParticipants
      .filter((p) => {
        if (filterPanelId) return p.panelId === filterPanelId;
        if (filterTrackId) return p.trackId === filterTrackId;
        return true;
      })
      .map((p) => ({
        ...p,
        trackName: p.trackId ? trackNameById.get(p.trackId) || "" : "",
        panelName: p.panelId ? panelNameById.get(p.panelId) || "" : "",
      }));

    const { columns, rows } = buildExportTable(
      participantList,
      scoreList.map((s) => ({
        participantId: s.participantId,
        judgeName: s.judgeName,
        stageId: s.stageId,
        criteriaScores: s.criteriaScores,
        feedback: s.feedback,
        total: s.total,
        noShow: s.noShow,
      })),
      event.stages,
    );

    if (format === "csv") {
      const headerLine = columns
        .map((c) => neutralizeCsvCell(c.header))
        .join(",");
      const dataLines = rows.map((row) =>
        columns
          .map((c) =>
            c.numeric && typeof row[c.key] === "number"
              ? String(row[c.key])
              : neutralizeCsvCell(row[c.key] ?? ""),
          )
          .join(","),
      );
      const csvBody = `\uFEFF${[headerLine, ...dataLines].join("\r\n")}\r\n`;

      logger.info(
        {
          event: "export.completed",
          format: "csv",
          eventId: event.id,
          rows: rows.length,
          durationMs: Date.now() - startedAt,
          actorId: uid,
          requestId,
        },
        "Event results exported to CSV",
      );

      return new NextResponse(csvBody, {
        status: 200,
        headers: {
          "Content-Disposition": `attachment; filename="${safeName}.csv"`,
          "Content-Type": "text/csv; charset=utf-8",
          "Cache-Control": "private, no-store",
        },
      });
    }

    // Build XLSX with ExcelJS: plain JS strings produce literal string cells with NO formula property (F-10)
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "DIT Leaderboard";
    workbook.created = new Date();
    const sheet = workbook.addWorksheet("Leaderboard Results");

    sheet.columns = columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: c.width,
    }));

    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true };

    for (const r of rows) {
      const added = sheet.addRow({});
      columns.forEach((col, idx) => {
        const cell = added.getCell(idx + 1);
        const val = r[col.key];
        if (col.numeric && typeof val === "number" && Number.isFinite(val)) {
          cell.value = val;
        } else {
          // Guaranteed literal string (never formula object)
          cell.value = String(val ?? "");
        }
      });
    }

    const buf = Buffer.from(await workbook.xlsx.writeBuffer());

    logger.info(
      {
        event: "export.completed",
        format: "xlsx",
        eventId: event.id,
        rows: rows.length,
        bytes: buf.length,
        durationMs: Date.now() - startedAt,
        actorId: uid,
        requestId,
      },
      "Event results exported to XLSX",
    );

    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Disposition": `attachment; filename="${safeName}.xlsx"`,
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    logger.error(
      {
        event: "export.error",
        eventId: event.id,
        requestId,
        err: scrubErrorMessage(error),
      },
      "Export failed",
    );
    return new NextResponse("Internal Server Error", {
      status: 500,
      headers: { "Cache-Control": "private, no-store" },
    });
  } finally {
    activeExports = Math.max(0, activeExports - 1);
  }
}
