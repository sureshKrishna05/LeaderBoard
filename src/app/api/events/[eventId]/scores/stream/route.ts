import { NextResponse } from "next/server";
import {
  getCoalescedPublicScoresSnapshot,
  getEventById,
  invalidateEventCache,
  invalidatePublicSnapshot,
  listScoresByEvent,
} from "@/lib/queries";
import { getSessionUid } from "@/lib/actions/auth";
import { subscribeToEventUpdates } from "@/lib/redis";
import { canViewResults, isPublicResultsVisible } from "@/lib/visibility";
import {
  checkRateLimit,
  getClientIp,
  getSafeRequestId,
  rateLimitErrorMessage,
} from "@/lib/rate-limit";
import { entityIdSchema } from "@/lib/schemas";
import { logger, scrubErrorMessage } from "@/lib/logger";
import { recordSseEvent, setSseActiveConnections } from "@/lib/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_STREAM_LIFETIME_MS = 15 * 60 * 1000; // 15 min max TTL (clean resync)
const MAX_BUFFER_BYTES = 128 * 1024; // Disconnect slow readers cleanly with resync
const MAX_ACTIVE_PER_REPLICA = Math.max(
  10,
  Number(process.env.SSE_MAX_CONNECTIONS_PER_REPLICA || 300),
);
const MAX_ACTIVE_PER_IP = Math.max(
  2,
  Number(process.env.SSE_MAX_CONNECTIONS_PER_IP || 40),
);

const globalForSse = globalThis as unknown as {
  __sseActiveTotal?: number;
  __sseActiveByIp?: Map<string, number>;
};

function getIpMap(): Map<string, number> {
  if (!globalForSse.__sseActiveByIp) {
    globalForSse.__sseActiveByIp = new Map();
  }
  return globalForSse.__sseActiveByIp;
}

function getActiveSseCount(): number {
  return globalForSse.__sseActiveTotal || 0;
}

function acquireSseSlot(ipKey: string): boolean {
  const total = globalForSse.__sseActiveTotal || 0;
  const ipMap = getIpMap();
  const byIp = ipMap.get(ipKey) || 0;
  if (total >= MAX_ACTIVE_PER_REPLICA || byIp >= MAX_ACTIVE_PER_IP) {
    return false;
  }
  globalForSse.__sseActiveTotal = total + 1;
  ipMap.set(ipKey, byIp + 1);
  setSseActiveConnections(globalForSse.__sseActiveTotal);
  return true;
}

function releaseSseSlot(ipKey: string) {
  const total = globalForSse.__sseActiveTotal || 0;
  globalForSse.__sseActiveTotal = Math.max(0, total - 1);
  setSseActiveConnections(globalForSse.__sseActiveTotal);
  const ipMap = getIpMap();
  const next = (ipMap.get(ipKey) || 1) - 1;
  if (next <= 0) ipMap.delete(ipKey);
  else ipMap.set(ipKey, next);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const ip = getClientIp(request.headers);
  const ipKey = ip ?? "missing_ip";
  const requestId = getSafeRequestId(request.headers);

  // Separate open-rate budget from concurrent active connection cap (F-08)
  const rl = await checkRateLimit("sse_open", ipKey, { ip, requestId });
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

  const idCheck = entityIdSchema.safeParse(eventId);
  if (!idCheck.success) {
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
    return NextResponse.json(
      { error: "Event not found" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const isOwner = Boolean(sessionUid && sessionUid === event.adminUid);
  if (
    !canViewResults({
      leaderboardMode: event.leaderboardMode,
      visibilityVersion: event.visibilityVersion,
      adminUid: event.adminUid,
      sessionUid,
      isOwner,
    })
  ) {
    return NextResponse.json(
      { error: "Results are currently hidden" },
      { status: 403, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (request.signal.aborted) {
    return new NextResponse(null, { status: 499 });
  }

  if (!acquireSseSlot(ipKey)) {
    recordSseEvent("capacity_rejected");
    logger.warn(
      { event: "sse.capacity_rejected", eventId: event.id, ip: ip ?? undefined, requestId },
      "SSE active connection cap reached",
    );
    return NextResponse.json(
      { error: "Live stream capacity reached. Please retry shortly." },
      {
        status: 503,
        headers: {
          "Retry-After": "10",
          "Cache-Control": "private, no-store",
        },
      },
    );
  }

  const encoder = new TextEncoder();
  let closed = false;
  let slotReleased = false;
  let unsubscribe: (() => Promise<void>) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;
  let currentVisibilityVersion = event.visibilityVersion;
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const cleanup = async (reason: string) => {
    if (closed) return;
    closed = true;

    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    if (expiryTimer) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
    if (unsubscribe) {
      const fn = unsubscribe;
      unsubscribe = null;
      await fn();
    }
    if (!slotReleased) {
      slotReleased = true;
      releaseSseSlot(ipKey);
    }
    recordSseEvent(reason === "slow_reader" || reason === "visibility_hidden" ? reason : "disconnected");

    logger.info(
      {
        event: "sse.disconnected",
        eventId: event.id,
        reason,
        activeTotal: getActiveSseCount(),
        requestId,
      },
      "SSE client disconnected",
    );

    if (streamController) {
      try {
        streamController.close();
      } catch {
        // already closed
      }
      streamController = null;
    }
  };

  // Register abort handler BEFORE any async work (F-08)
  const onAbort = () => {
    void cleanup("client_abort");
  };
  request.signal.addEventListener("abort", onAbort, { once: true });

  const safeEnqueue = (chunk: string): boolean => {
    if (closed || !streamController) return false;
    try {
      const bytes = encoder.encode(chunk);
      // Bounded backpressure guard: disconnect slow readers cleanly for resync
      if (
        streamController.desiredSize !== null &&
        streamController.desiredSize < -MAX_BUFFER_BYTES
      ) {
        void cleanup("slow_reader");
        return false;
      }
      streamController.enqueue(bytes);
      return true;
    } catch {
      void cleanup("enqueue_error");
      return false;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      streamController = controller;

      if (closed || request.signal.aborted) {
        await cleanup("aborted_before_start");
        return;
      }

      recordSseEvent("connected");
      logger.info(
        {
          event: "sse.connected",
          eventId: event.id,
          isOwner,
          activeTotal: getActiveSseCount(),
          requestId,
        },
        "SSE client connected",
      );

      // Initial snapshot (coalesced for public viewers)
      try {
        const initialScores = isOwner
          ? await listScoresByEvent(event.id, true)
          : await getCoalescedPublicScoresSnapshot(
              event.id,
              event.visibilityVersion,
            );

        if (closed || request.signal.aborted) {
          await cleanup("aborted_during_snapshot");
          return;
        }

        safeEnqueue(
          `retry: 4000\nevent: snapshot\ndata: ${JSON.stringify({
            visibilityVersion: event.visibilityVersion,
            leaderboardMode: event.leaderboardMode,
            scores: initialScores,
          })}\n\n`,
        );
      } catch (err) {
        logger.error(
          {
            event: "sse.snapshot_error",
            eventId: event.id,
            err: scrubErrorMessage(err),
          },
          "Failed to load initial SSE snapshot",
        );
        await cleanup("snapshot_error");
        return;
      }

      // Subscribe to cross-replica outbox broadcasts
      try {
        const unsubFn = await subscribeToEventUpdates(event.id, (msg) => {
          if (closed) return;

          if (msg.payloadType === "visibility_change") {
            invalidateEventCache(event.id);
            invalidatePublicSnapshot(event.id);
            const nextMode = String(msg.payload.leaderboardMode || "hidden");
            currentVisibilityVersion = msg.visibilityVersion;
            if (!isOwner && !isPublicResultsVisible(nextMode)) {
              safeEnqueue(
                `event: visibility_hidden\ndata: ${JSON.stringify({
                  visibilityVersion: msg.visibilityVersion,
                })}\n\n`,
              );
              void cleanup("visibility_hidden");
              return;
            }
          }

          if (msg.payloadType === "score_upsert") {
            // Drop stale updates from older visibility versions or hidden mode for public clients
            const msgMode = String(msg.payload.leaderboardMode || "");
            if (
              !isOwner &&
              (!isPublicResultsVisible(msgMode) ||
                msg.visibilityVersion < currentVisibilityVersion)
            ) {
              return;
            }
            safeEnqueue(
              `id: ${msg.outboxId}\nevent: upsert\ndata: ${JSON.stringify({
                outboxId: msg.outboxId,
                visibilityVersion: msg.visibilityVersion,
                score: msg.payload.score,
              })}\n\n`,
            );
          }
        });

        // If client aborted while awaiting Redis subscribe, dispose immediately (F-08)
        if (closed || request.signal.aborted) {
          await unsubFn();
          await cleanup("aborted_during_subscribe");
          return;
        }
        unsubscribe = unsubFn;
      } catch (err) {
        logger.warn(
          {
            event: "sse.subscribe_error",
            eventId: event.id,
            err: scrubErrorMessage(err),
          },
          "Redis subscribe failed for SSE stream",
        );
      }

      if (closed || request.signal.aborted) {
        await cleanup("aborted_after_subscribe");
        return;
      }

      // Periodic heartbeat also re-checks visibility for public streams (F-05)
      heartbeat = setInterval(() => {
        if (closed) return;
        if (!isOwner) {
          void getEventById(event.id)
            .then((fresh) => {
              if (closed) return;
              if (!fresh || !isPublicResultsVisible(fresh.leaderboardMode)) {
                safeEnqueue(
                  `event: visibility_hidden\ndata: ${JSON.stringify({
                    visibilityVersion: fresh?.visibilityVersion ?? currentVisibilityVersion,
                  })}\n\n`,
                );
                void cleanup("visibility_recheck_hidden");
                return;
              }
              currentVisibilityVersion = fresh.visibilityVersion;
              safeEnqueue(": ping\n\n");
            })
            .catch(() => {
              if (!closed) void cleanup("visibility_recheck_error");
            });
        } else {
          safeEnqueue(": ping\n\n");
        }
      }, HEARTBEAT_INTERVAL_MS);

      expiryTimer = setTimeout(() => {
        safeEnqueue("event: reconnect\ndata: {}\n\n");
        void cleanup("max_lifetime");
      }, MAX_STREAM_LIFETIME_MS);
    },
    async cancel() {
      request.signal.removeEventListener("abort", onAbort);
      await cleanup("stream_cancel");
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-cache, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
