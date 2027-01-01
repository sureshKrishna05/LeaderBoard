import { aggregateScores, type Score } from "@/lib/aggregate";
import type { Stage } from "@/lib/schemas";

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB compressed upload cap
export const MAX_IMPORT_SHEETS = 5;
export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_COLS = 60;
export const MAX_CELL_CHARS = 5000;

const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// Explicit allowlist of normalized header aliases -> canonical field names (F-19)
const HEADER_ALLOWLIST = new Map<string, string>([
  ["teamname", "name"],
  ["name", "name"],
  ["participantname", "name"],
  ["projecttitle", "projectTitle"],
  ["projectname", "projectTitle"],
  ["proposedprojectinnovationtitle", "projectTitle"],
  ["category", "projectCategory"],
  ["selectyouraiinnovationtrack", "projectCategory"],
  ["selecttheme", "projectCategory"],
  ["registrationid", "registrationNumber"],
  ["registrationnumber", "registrationNumber"],
  ["ditnumber", "registrationNumber"],
  ["id", "registrationNumber"],
  ["problem", "description"],
  ["whatproblemareyoutryingtosolve", "description"],
  ["description", "description"],
  ["solution", "summary"],
  ["whatisyourproposedsolution", "summary"],
  ["summary", "summary"],
  ["names", "namesList"],
]);

export function normalizeSpreadsheetHeader(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\s()&\-0-9.]+/g, "")
    .trim();
}

export function isReservedKey(key: string): boolean {
  const lower = key.trim().toLowerCase();
  return RESERVED_KEYS.has(lower);
}

export function mapRawHeaderToField(rawHeader: string): string | null {
  if (isReservedKey(rawHeader)) return null;
  const norm = normalizeSpreadsheetHeader(rawHeader);
  if (isReservedKey(norm)) return null;
  return HEADER_ALLOWLIST.get(norm) ?? null;
}

export function isMemberHeader(rawHeader: string): boolean {
  if (isReservedKey(rawHeader)) return false;
  const norm = rawHeader
    .toLowerCase()
    .replace(/[\s()&\-0-9.]+/g, "")
    .trim();
  return norm.includes("member") || norm.includes("leader");
}

/**
 * Neutralize formula injection characters for CSV exports, including leading
 * ASCII whitespace/controls before formula prefixes (=, +, -, @).
 */
export function neutralizeCsvCell(value: unknown): string {
  const str = String(value ?? "");
  const trimmedLeading = str.replace(/^[\x00-\x20]+/, "");
  const needsPrefix =
    /^[=+\-@\t\r]/.test(str) || /^[=+\-@]/.test(trimmedLeading);
  const safe = needsPrefix ? `'${str}` : str;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * Force user-supplied text to a safe literal string (no formulas, bounded length).
 * ExcelJS stores plain JS strings strictly as string cells (`type = String`) with no formula property.
 */
export function toLiteralStringCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = typeof value === "string" ? value : String(value);
  return str.length > MAX_CELL_CHARS ? str.slice(0, MAX_CELL_CHARS) : str;
}

export function sanitizeDownloadFilename(raw: string, fallback = "results"): string {
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[\r\n\t\x00-\x1f\x7f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : fallback;
}

export interface ExportParticipantInput {
  id: string;
  name: string;
  projectTitle?: string;
  projectCategory?: string;
  trackName?: string;
  panelName?: string;
  type?: string;
  members?: string[];
}

export interface ExportRowData {
  rank: number;
  teamName: string;
  projectTitle: string;
  category: string;
  type: string;
  members: string;
  stageScores: Record<string, number>;
  grandTotal: number;
  judgeCount: number;
  feedback: string;
}

export function buildExportTable(
  participants: ExportParticipantInput[],
  scores: Score[],
  stages: Stage[],
): { columns: { header: string; key: string; width: number; numeric?: boolean }[]; rows: Record<string, string | number>[] } {
  const aggregated = aggregateScores(scores);

  const stageColumns = stages.map((stage, idx) => ({
    header: toLiteralStringCell(`${stage.name} (Avg)`),
    key: `stage_${idx}`,
    stageId: stage.id,
    width: 18,
    numeric: true,
  }));

  const rawRows = participants.map((p) => {
    const scoreData = aggregated.get(p.id);
    const membersStr = Array.isArray(p.members) ? p.members.join(", ") : "";

    const row: Record<string, string | number> = {
      teamName: toLiteralStringCell(p.name),
      projectTitle: toLiteralStringCell(p.projectTitle || ""),
      track: toLiteralStringCell(p.trackName || ""),
      panel: toLiteralStringCell(p.panelName || ""),
      category: toLiteralStringCell(p.projectCategory || ""),
      type: toLiteralStringCell(p.type || ""),
      members: toLiteralStringCell(membersStr),
      grandTotal: scoreData ? Number(scoreData.grandTotal) : 0,
      judgeCount: scoreData ? Number(scoreData.judgeCount) : 0,
      feedback: toLiteralStringCell(
        scoreData
          ? (scoreData.feedbacks || [])
              .map((f) => `${f.judgeName}: ${f.text}`)
              .join(" | ")
          : "",
      ),
    };

    for (const col of stageColumns) {
      const stageScore = scoreData?.stages[col.stageId];
      row[col.key] = stageScore ? Number(stageScore.finalScore) : 0;
    }

    return row;
  });

  rawRows.sort((a, b) => Number(b.grandTotal) - Number(a.grandTotal));
  rawRows.forEach((row, index) => {
    row.rank = index + 1;
  });

  const columns = [
    { header: "Rank", key: "rank", width: 8, numeric: true },
    { header: "Team Name", key: "teamName", width: 26 },
    { header: "Project Title", key: "projectTitle", width: 32 },
    { header: "Track", key: "track", width: 20 },
    { header: "Panel", key: "panel", width: 18 },
    { header: "Category", key: "category", width: 18 },
    { header: "Type", key: "type", width: 12 },
    { header: "Members", key: "members", width: 32 },
    ...stageColumns.map(({ header, key, width, numeric }) => ({
      header,
      key,
      width,
      numeric,
    })),
    { header: "Grand Total", key: "grandTotal", width: 14, numeric: true },
    { header: "Judge Count", key: "judgeCount", width: 14, numeric: true },
    { header: "Feedback", key: "feedback", width: 42 },
  ];

  return { columns, rows: rawRows };
}
