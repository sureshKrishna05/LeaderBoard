import { describe, it, expect, beforeEach, afterEach } from "vitest";
import ExcelJS from "exceljs";
import {
  generateOpaqueToken,
  hashToken,
  canonicalJson,
  hashCanonicalRequest,
  timingSafeHexEqual,
} from "@/lib/tokens";
import {
  isPasswordByteLengthValid,
  hashPassword,
  verifyPassword,
  getDummyPasswordHash,
} from "@/lib/password";
import { getClientIp, getSafeRequestId } from "@/lib/client-ip";
import {
  canViewResults,
  canViewPrivateFeedback,
  isPublicResultsVisible,
} from "@/lib/visibility";
import { sanitizeRouteForLog, scrubErrorMessage } from "@/lib/logger";
import {
  scoreSchema,
  noShowSchema,
  eventSchema,
  stagesArraySchema,
  participantSchema,
  bulkParticipantsSchema,
  leaderboardModeSchema,
  trackInputSchema,
  panelInputSchema,
  swapJudgePanelsSchema,
  MAX_TEAM_MEMBERS,
  MAX_BULK_IMPORT_ROWS,
} from "@/lib/schemas";
import {
  mapRawHeaderToField,
  isReservedKey,
  neutralizeCsvCell,
  sanitizeDownloadFilename,
  buildExportTable,
} from "@/lib/spreadsheet-utils";

describe("F-01 / F-15 tokens & idempotency hashing", () => {
  it("generates 256-bit opaque URL-safe tokens with SHA-256 digests", () => {
    const { token, tokenHash } = generateOpaqueToken();
    expect(token.length).toBeGreaterThanOrEqual(43);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toBe(tokenHash);
    expect(timingSafeHexEqual(tokenHash, hashToken(token))).toBe(true);
    expect(timingSafeHexEqual(tokenHash, "0".repeat(64))).toBe(false);
  });

  it("produces deterministic canonical request hashes independent of key order", () => {
    const a = { b: 2, a: 1, nested: { y: true, x: "hi" } };
    const b = { nested: { x: "hi", y: true }, a: 1, b: 2 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(hashCanonicalRequest(a)).toBe(hashCanonicalRequest(b));
    expect(hashCanonicalRequest({ ...a, b: 3 })).not.toBe(
      hashCanonicalRequest(a),
    );
  });
});

describe("F-04 strict scoring & admin validation", () => {
  it("rejects unknown/malformed eventId, negative scores, oversized feedback, and extra criteria", () => {
    expect(
      scoreSchema.safeParse({
        eventId: "bad event id!",
        participantId: "p1",
        stageId: "s1",
        criteriaScores: { c1: 5 },
      }).success,
    ).toBe(false);

    expect(
      scoreSchema.safeParse({
        eventId: "ev1",
        participantId: "p1",
        stageId: "s1",
        criteriaScores: { c1: -1 },
      }).success,
    ).toBe(false);

    expect(
      scoreSchema.safeParse({
        eventId: "ev1",
        participantId: "p1",
        stageId: "s1",
        criteriaScores: { c1: 1001 },
      }).success,
    ).toBe(false);

    expect(
      scoreSchema.safeParse({
        eventId: "ev1",
        participantId: "p1",
        stageId: "s1",
        criteriaScores: { c1: 5 },
        feedback: "x".repeat(501),
      }).success,
    ).toBe(false);

    const tooMany: Record<string, number> = {};
    for (let i = 0; i < 31; i++) tooMany[`c${i}`] = 1;
    expect(
      scoreSchema.safeParse({
        eventId: "ev1",
        participantId: "p1",
        stageId: "s1",
        criteriaScores: tooMany,
      }).success,
    ).toBe(false);
  });

  it("validates markNoShow with strict schema bounds", () => {
    expect(
      noShowSchema.safeParse({
        eventId: "ev1",
        participantId: "p1",
        stageId: "s1",
      }).success,
    ).toBe(true);
    expect(
      noShowSchema.safeParse({
        eventId: "ev1",
        participantId: "p1",
        stageId: "s".repeat(100),
      }).success,
    ).toBe(false);
  });

  it("rejects impossible calendar dates, invalid leaderboard modes, and duplicate stage IDs", () => {
    expect(eventSchema.safeParse({ name: "Fair", date: "2026-02-30" }).success).toBe(false);
    expect(eventSchema.safeParse({ name: "Fair", date: "2026-02-28" }).success).toBe(true);
    expect(leaderboardModeSchema.safeParse("public").success).toBe(false);
    expect(leaderboardModeSchema.safeParse("hidden").success).toBe(true);
    expect(
      stagesArraySchema.safeParse([
        { id: "s1", name: "One", enabled: true, criteria: [] },
        { id: "s1", name: "Dup", enabled: true, criteria: [] },
      ]).success,
    ).toBe(false);
  });

  it("enforces aligned team member limit and bulk import row cap", () => {
    const tooManyMembers = Array.from({ length: MAX_TEAM_MEMBERS + 1 }, (_, i) => `M${i}`);
    expect(
      participantSchema.safeParse({ name: "T1", type: "team", members: tooManyMembers }).success,
    ).toBe(false);
    const overBulk = Array.from({ length: MAX_BULK_IMPORT_ROWS + 1 }, (_, i) => ({
      name: `Team ${i}`,
    }));
    expect(bulkParticipantsSchema.safeParse(overBulk).success).toBe(false);
  });
});

describe("F-05 centralized visibility policy", () => {
  it("fails closed for unknown/hidden modes and restricts private feedback to owners", () => {
    expect(isPublicResultsVisible("live")).toBe(true);
    expect(isPublicResultsVisible("revealed")).toBe(true);
    expect(isPublicResultsVisible("hidden")).toBe(false);
    expect(isPublicResultsVisible("unexpected")).toBe(false);
    expect(isPublicResultsVisible(null)).toBe(false);

    expect(
      canViewResults({ leaderboardMode: "hidden", adminUid: "u1", sessionUid: null }),
    ).toBe(false);
    expect(
      canViewResults({ leaderboardMode: "hidden", adminUid: "u1", sessionUid: "u2" }),
    ).toBe(false);
    expect(
      canViewResults({ leaderboardMode: "hidden", adminUid: "u1", sessionUid: "u1" }),
    ).toBe(true);
    expect(
      canViewPrivateFeedback({ leaderboardMode: "live", adminUid: "u1", sessionUid: null }),
    ).toBe(false);
    expect(
      canViewPrivateFeedback({ leaderboardMode: "live", adminUid: "u1", sessionUid: "u1" }),
    ).toBe(true);
  });
});

describe("F-07 telemetry & error scrubbing", () => {
  it("replaces capability tokens and strips query strings in route templates", () => {
    expect(sanitizeRouteForLog("/score/SUPER_SECRET_TOKEN_XYZ?foo=bar")).toBe(
      "/score/[redacted]",
    );
    expect(sanitizeRouteForLog("/invite/INVITE_MARKER_123456")).toBe(
      "/invite/[redacted]",
    );
    expect(sanitizeRouteForLog("/score/SECRET/rate/p1")).toBe(
      "/score/[redacted]/rate/[participantId]",
    );
    expect(sanitizeRouteForLog("/admin/event/ev123/judges")).toBe(
      "/admin/event/[id]/judges",
    );
    expect(sanitizeRouteForLog("/admin/event/ev123/tracks")).toBe(
      "/admin/event/[id]/tracks",
    );
    expect(sanitizeRouteForLog("/unknown/secret/path")).toBe("/other");
  });

  it("scrubs tokens, emails, and database URLs from error strings", () => {
    const raw =
      "Failed at /invite/SECRET123 for parent@example.com on postgresql://user:pass@db/app and redis://:pw@r:6379";
    const scrubbed = scrubErrorMessage(raw);
    expect(scrubbed).not.toContain("SECRET123");
    expect(scrubbed).not.toContain("parent@example.com");
    expect(scrubbed).not.toContain("pass@db");
    expect(scrubbed).not.toContain(":pw@r");
  });
});

describe("F-09 / F-13 password limits & timing-safe dummy hash", () => {
  it("rejects oversized passwords before hashing without truncating", async () => {
    const huge = "a".repeat(1025);
    expect(isPasswordByteLengthValid(huge)).toBe(false);
    await expect(hashPassword(huge)).rejects.toThrow();
    const validHash = await hashPassword("correct horse battery staple");
    expect(await verifyPassword(huge, validHash)).toBe(false);
    expect(await verifyPassword("correct horse battery staple", validHash)).toBe(true);
  });

  it("provides a valid dummy scrypt hash for unknown-user equalization", async () => {
    const dummy = await getDummyPasswordHash();
    expect(dummy.startsWith("scrypt:")).toBe(true);
    expect(await verifyPassword("some-attempt", dummy)).toBe(false);
  });
});

describe("F-10 / F-19 safe spreadsheet parsing, headers & export cell types", () => {
  it("rejects reserved prototype keys and maps allowed aliases", () => {
    expect(isReservedKey("__proto__")).toBe(true);
    expect(isReservedKey("constructor")).toBe(true);
    expect(isReservedKey("prototype")).toBe(true);
    expect(mapRawHeaderToField("__proto__")).toBeNull();
    expect(mapRawHeaderToField("Team Name")).toBe("name");
    expect(mapRawHeaderToField("Project Title")).toBe("projectTitle");
    expect(mapRawHeaderToField("Project Title (Unknown Extra)")).toBeNull();
  });

  it("neutralizes CSV formulas including leading whitespace/control chars", () => {
    expect(neutralizeCsvCell("=SUM(A1:A2)")).toBe("\"'=SUM(A1:A2)\"");
    expect(neutralizeCsvCell("   +cmd|' /C calc'!A0")).toBe("\"'   +cmd|' /C calc'!A0\"");
    expect(neutralizeCsvCell("\t@evil")).toBe("\"'\t@evil\"");
    expect(neutralizeCsvCell("Normal \"Name\"")).toBe("\"Normal \"\"Name\"\"\"");
  });

  it("sanitizes download filenames against header injection", () => {
    expect(sanitizeDownloadFilename("../evil\r\nname.xlsx")).toBe(".._evilname.xlsx");
    expect(sanitizeDownloadFilename("")).toBe("results");
  });

  it("round-trips Tamil names, formula-like literal text, and negative numeric scores in ExcelJS", async () => {
    const { columns, rows } = buildExportTable(
      [
        {
          id: "p1",
          name: "தமிழ் அணி",
          projectTitle: "=HYPERLINK(\"https://evil.example\",\"click\")",
          type: "team",
          members: ["அருண்", "பவித்ரா"],
        },
      ],
      [
        {
          participantId: "p1",
          judgeName: "Judge 1",
          stageId: "s1",
          criteriaScores: { c1: 0 },
          feedback: "@note",
          total: -5,
        },
      ],
      [{ id: "s1", name: "Round 1", enabled: true, criteria: [{ id: "c1", name: "C1", maxPoints: 10 }] }],
    );

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Leaderboard Results");
    ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width }));
    for (const r of rows) {
      const added = ws.addRow({});
      columns.forEach((col, i) => {
        const cell = added.getCell(i + 1);
        const val = r[col.key];
        cell.value = col.numeric && typeof val === "number" ? val : String(val ?? "");
      });
    }

    const buf = await wb.xlsx.writeBuffer();
    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load(buf);
    const out = reloaded.worksheets[0];
    const dataRow = out.getRow(2);

    // Team name preserves Tamil Unicode verbatim
    expect(dataRow.getCell(2).value).toBe("தமிழ் அணி");
    // Formula-like text is stored strictly as a literal string cell with NO formula property
    const titleCell = dataRow.getCell(3);
    expect(titleCell.type).toBe(ExcelJS.ValueType.String);
    expect(titleCell.formula).toBeUndefined();
    expect(titleCell.value).toBe("=HYPERLINK(\"https://evil.example\",\"click\")");
    // Negative numeric score remains numeric
    const grandTotalIdx = columns.findIndex((c) => c.key === "grandTotal") + 1;
    expect(dataRow.getCell(grandTotalIdx).type).toBe(ExcelJS.ValueType.Number);
    expect(dataRow.getCell(grandTotalIdx).value).toBe(-5);
  });
});

describe("F-18 single client IP trust boundary", () => {
  const origEnv = process.env.NODE_ENV;
  const origTrust = process.env.TRUST_CF_HEADERS;
  const origDev = process.env.ALLOW_FORWARDED_FOR_DEV;

  beforeEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.TRUST_CF_HEADERS;
    delete process.env.ALLOW_FORWARDED_FOR_DEV;
  });

  afterEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = origEnv;
    if (origTrust === undefined) delete process.env.TRUST_CF_HEADERS;
    else process.env.TRUST_CF_HEADERS = origTrust;
    if (origDev === undefined) delete process.env.ALLOW_FORWARDED_FOR_DEV;
    else process.env.ALLOW_FORWARDED_FOR_DEV = origDev;
  });

  it("ignores ALLOW_FORWARDED_FOR_DEV in production", () => {
    process.env.ALLOW_FORWARDED_FOR_DEV = "true";
    const h = new Headers({ "x-forwarded-for": "198.51.100.7" });
    expect(getClientIp(h)).toBeNull();
  });

  it("trusts cf-connecting-ip behind tunnel and normalizes IPv6 to /64", () => {
    expect(
      getClientIp(new Headers({ "cf-connecting-ip": "203.0.113.9" })),
    ).toBe("203.0.113.9");
    expect(
      getClientIp(new Headers({ "cf-connecting-ip": "2001:db8:abcd:0012:1:2:3:4" })),
    ).toBe("2001:db8:abcd:0012::/64");
  });

  it("validates safe request IDs", () => {
    const h = new Headers({ "cf-ray": "9123456789abcdef-SIN" });
    expect(getSafeRequestId(h)).toBe("9123456789abcdef-SIN");
    expect(
      getSafeRequestId(new Headers({ "cf-ray": "bad!value with spaces" })),
    ).not.toBe("bad!value with spaces");
  });
});

describe("Tracks, Panels & Judge Assignment schemas", () => {
  it("validates track, panel capacity, and swap inputs", () => {
    expect(trackInputSchema.safeParse({ eventId: "ev1", name: "Track A" }).success).toBe(true);
    expect(trackInputSchema.safeParse({ eventId: "ev1", name: "" }).success).toBe(false);

    expect(
      panelInputSchema.safeParse({ eventId: "ev1", trackId: "trk1", name: "Panel 1", maxCapacity: 25 }).success,
    ).toBe(true);
    expect(
      panelInputSchema.safeParse({ eventId: "ev1", trackId: "trk1", name: "Panel 1", maxCapacity: 0 }).success,
    ).toBe(false);

    expect(
      swapJudgePanelsSchema.safeParse({ eventId: "ev1", judgeAId: "j1", judgeBId: "j2" }).success,
    ).toBe(true);
  });

  it("includes Track and Panel columns in export table", () => {
    const { columns, rows } = buildExportTable(
      [
        {
          id: "p1",
          name: "Team Alpha",
          trackName: "Track A",
          panelName: "Panel 1",
        },
      ],
      [],
      [],
    );
    expect(columns.some((c) => c.header === "Track")).toBe(true);
    expect(columns.some((c) => c.header === "Panel")).toBe(true);
    expect(rows[0].track).toBe("Track A");
    expect(rows[0].panel).toBe("Panel 1");
  });
});
