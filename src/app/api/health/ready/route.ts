import { NextResponse } from "next/server";
import { pingDatabase } from "@/db";
import { pingRedis } from "@/lib/redis";
import { getClientIp } from "@/lib/client-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Internal dependency readiness check (Docker healthcheck / localhost only).
 * Rejects external requests arriving through Cloudflare Tunnel (`cf-connecting-ip`).
 */
export async function GET(request: Request) {
  const cfIp = getClientIp(request.headers);
  const authHeader = request.headers.get("authorization");
  const expectedToken = process.env.READINESS_TOKEN;

  // Block public ingress through Cloudflare Tunnel unless carrying an explicit token
  if (cfIp !== null && (!expectedToken || authHeader !== `Bearer ${expectedToken}`)) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const [dbOk, redisOk] = await Promise.all([
    pingDatabase(2000),
    pingRedis(2000),
  ]);

  const healthy = dbOk && redisOk;
  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      db: dbOk,
      redis: redisOk,
      timestamp: new Date().toISOString(),
    },
    {
      status: healthy ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
