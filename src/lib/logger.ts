import pino from "pino";

const level =
  process.env.LOG_LEVEL ||
  (process.env.NODE_ENV === "production" ? "info" : "debug");

export const logger = pino({
  level,
  base: {
    service: process.env.APP_INSTANCE || process.env.HOSTNAME || "steam-score",
    instance: process.env.APP_INSTANCE || process.env.HOSTNAME || "local",
    env: process.env.NODE_ENV || "development",
  },
  redact: {
    paths: [
      "password",
      "*.password",
      "passwordHash",
      "*.passwordHash",
      "token",
      "*.token",
      "tokenHash",
      "*.tokenHash",
      "inviteToken",
      "*.inviteToken",
      "qrToken",
      "*.qrToken",
      "secret",
      "*.secret",
      "authorization",
      "*.authorization",
      "cookie",
      "*.cookie",
      "referrer",
      "referer",
      "parentEmail",
      "*.parentEmail",
      "feedback",
      "*.feedback",
      "username",
      "*.username",
      "DATABASE_URL",
      "REDIS_URL",
      "req.headers.authorization",
      "req.headers.cookie",
      "req.headers.referer",
      "err.config",
      "err.request",
    ],
    censor: "[REDACTED]",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

const ROUTE_TEMPLATES: { regex: RegExp; template: string }[] = [
  { regex: /^\/$/, template: "/" },
  { regex: /^\/admin\/login$/, template: "/admin/login" },
  { regex: /^\/admin\/dashboard$/, template: "/admin/dashboard" },
  { regex: /^\/admin\/event\/new$/, template: "/admin/event/new" },
  { regex: /^\/admin\/event\/[^/]+\/judges$/, template: "/admin/event/[id]/judges" },
  { regex: /^\/admin\/event\/[^/]+\/tracks$/, template: "/admin/event/[id]/tracks" },
  { regex: /^\/admin\/event\/[^/]+\/qr$/, template: "/admin/event/[id]/qr" },
  { regex: /^\/admin\/event\/[^/]+$/, template: "/admin/event/[id]" },
  { regex: /^\/score\/[^/]+\/rate\/[^/]+$/, template: "/score/[redacted]/rate/[participantId]" },
  { regex: /^\/score\/[^/]+$/, template: "/score/[redacted]" },
  { regex: /^\/invite\/[^/]+$/, template: "/invite/[redacted]" },
  { regex: /^\/event\/[^/]+\/leaderboard$/, template: "/event/[id]/leaderboard" },
  { regex: /^\/card\/[^/]+\/[^/]+\/opengraph-image$/, template: "/card/[eventId]/[participantId]/opengraph-image" },
  { regex: /^\/card\/[^/]+\/[^/]+$/, template: "/card/[eventId]/[participantId]" },
  { regex: /^\/api\/events\/[^/]+\/scores\/stream$/, template: "/api/events/[eventId]/scores/stream" },
  { regex: /^\/api\/events\/[^/]+\/scores$/, template: "/api/events/[eventId]/scores" },
  { regex: /^\/api\/events\/[^/]+\/export$/, template: "/api/events/[eventId]/export" },
  { regex: /^\/api\/events\/[^/]+\/import$/, template: "/api/events/[eventId]/import" },
  { regex: /^\/api\/health\/ready$/, template: "/api/health/ready" },
  { regex: /^\/api\/health$/, template: "/api/health" },
  { regex: /^\/manifest\.json$/, template: "/manifest.json" },
  { regex: /^\/sw\.js$/, template: "/sw.js" },
];

/**
 * Convert a raw pathname into an allowlisted route template so capability
 * tokens, query strings, and dynamic IDs never enter structured logs (F-07).
 */
export function sanitizeRouteForLog(rawPathname: string): string {
  const pathname = rawPathname.split("?")[0].split("#")[0];
  for (const entry of ROUTE_TEMPLATES) {
    if (entry.regex.test(pathname)) return entry.template;
  }
  return "/other";
}

/**
 * Scrub potentially sensitive substrings (tokens, emails, query strings) from
 * error strings before writing to structured logs.
 */
export function scrubErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg
    .replace(/\/(score|invite)\/[A-Za-z0-9_-]+/g, "/$1/[REDACTED]")
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[EMAIL]")
    .replace(/postgres(ql)?:\/\/\S+/gi, "postgresql://[REDACTED]")
    .replace(/redis(s)?:\/\/\S+/gi, "redis://[REDACTED]")
    .slice(0, 400);
}
