import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Minimal public liveness probe (F-23).
 * Does not expose instance hostnames, database state, or Redis diagnostics.
 * For dependency readiness, use the internal-only `/api/health/ready` endpoint.
 */
export async function GET() {
  return NextResponse.json(
    { status: "ok" },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
