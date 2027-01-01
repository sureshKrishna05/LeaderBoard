import { NextResponse } from "next/server";
import {
  getCoalescedPublicScoresSnapshot,
  getEventById,
  listScoresByEvent,
} from "@/lib/queries";
import { getSessionUid } from "@/lib/actions/auth";
import { canViewResults, canViewPrivateFeedback } from "@/lib/visibility";
import {
  checkRateLimit,
  getClientIp,
  getSafeRequestId,
  rateLimitErrorMessage,
} from "@/lib/rate-limit";
import { entityIdSchema } from "@/lib/schemas";
import { recordHttpRequest } from "@/lib/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE_LABEL = "/api/events/[eventId]/scores";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const startedAt = process.hrtime.bigint();
  const track = (status: number) => {
    const durSec = Number(process.hrtime.bigint() - startedAt) / 1e9;
    recordHttpRequest(ROUTE_LABEL, status, durSec);
  };

  const { eventId } = await params;
  const ip = getClientIp(request.headers);
  const requestId = getSafeRequestId(request.headers);

  const rl = await checkRateLimit("read_ip", ip ?? "missing_ip", { ip, requestId });
  if (!rl.allowed) {
    const status = rl.status === "unavailable" ? 503 : 429;
    track(status);
    return NextResponse.json(
      { error: rateLimitErrorMessage(rl) },
      {
        status,
        headers: {
          "Retry-After": String(rl.retryAfterSec),
          "Cache-Control": "private, no-store",
        },
      },
    );
  }

  const idCheck = entityIdSchema.safeParse(eventId);
  if (!idCheck.success) {
    track(404);
    return NextResponse.json(
      { error: "Event not found" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const [event, sessionUid] = await Promise.all([
    getEventById(idCheck.data),
    getSessionUid(),
  ]);

  if (!event) {
    track(404);
    return NextResponse.json(
      { error: "Event not found" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const allowed = canViewResults({
    leaderboardMode: event.leaderboardMode,
    visibilityVersion: event.visibilityVersion,
    adminUid: event.adminUid,
    sessionUid,
  });

  if (!allowed) {
    track(403);
    return NextResponse.json(
      { error: "Results are currently hidden", visibilityVersion: event.visibilityVersion },
      { status: 403, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const isOwner = Boolean(sessionUid && sessionUid === event.adminUid);
  const includeFeedback = canViewPrivateFeedback({
    leaderboardMode: event.leaderboardMode,
    adminUid: event.adminUid,
    sessionUid,
    isOwner,
  });

  const scores = isOwner
    ? await listScoresByEvent(event.id, includeFeedback)
    : await getCoalescedPublicScoresSnapshot(event.id, event.visibilityVersion);

  track(200);
  return NextResponse.json(
    {
      visibilityVersion: event.visibilityVersion,
      leaderboardMode: event.leaderboardMode,
      scores,
    },
    {
      headers: {
        "Cache-Control": "private, no-store",
      },
    },
  );
}
