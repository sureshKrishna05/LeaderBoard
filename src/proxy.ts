import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getClientIp, getSafeRequestId } from "@/lib/client-ip";

const SENSITIVE_PREFIXES = [
  "/admin",
  "/score",
  "/invite",
  "/api/events",
];

function isSensitivePath(pathname: string): boolean {
  return SENSITIVE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

// Allowlisted route templates — raw URLs, tokens, queries, referrers never logged (F-07)
const ROUTE_PATTERNS: { regex: RegExp; template: string }[] = [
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
];

function routeTemplate(pathname: string): string {
  for (const p of ROUTE_PATTERNS) {
    if (p.regex.test(pathname)) return p.template;
  }
  return "/other";
}

export function proxy(request: NextRequest) {
  const requestId = getSafeRequestId(request.headers);
  const ip = getClientIp(request.headers) ?? "unavailable";

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  response.headers.set("x-request-id", requestId);

  const pathname = request.nextUrl.pathname;

  // Enforce private no-store on sensitive routes, tokens, APIs, and admin pages (F-11)
  if (isSensitivePath(pathname)) {
    response.headers.set("Cache-Control", "private, no-store, max-age=0");
    response.headers.set("Pragma", "no-cache");
    // Strip Referer leaking capability URLs to external sites (F-07)
    response.headers.set("Referrer-Policy", "no-referrer");
  }

  if (
    !pathname.startsWith("/_next/static") &&
    !pathname.startsWith("/_next/image") &&
    pathname !== "/favicon.ico" &&
    pathname !== "/api/health" &&
    pathname !== "/api/health/ready"
  ) {
    // Use `component: "http"` (NOT `service`) so Alloy's Loki `service` label (`app-1|app-2`)
    // is never overwritten during `| json` parsing (F-07 / P2-1).
    console.log(
      JSON.stringify({
        level: "info",
        time: new Date().toISOString(),
        component: "http",
        instance: process.env.APP_INSTANCE || process.env.HOSTNAME || "local",
        method: request.method,
        route: routeTemplate(pathname),
        requestId,
        ip,
        country: request.headers.get("cf-ipcountry") || undefined,
      }),
    );
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|logo).*)"],
};
