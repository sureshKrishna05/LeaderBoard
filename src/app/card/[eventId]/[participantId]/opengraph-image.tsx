import { ImageResponse } from "next/og";
import { headers } from "next/headers";
import {
  getEventById,
  getParticipantPublic,
  listScoresByParticipant,
} from "@/lib/queries";
import { aggregateScores, type Score } from "@/lib/aggregate";
import { isPublicResultsVisible } from "@/lib/visibility";
import {
  checkRateLimit,
  getClientIp,
  getSafeRequestId,
} from "@/lib/rate-limit";
import { entityIdSchema } from "@/lib/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Bound concurrent WASM image rendering & deduplicate identical requests (F-12)
const MAX_CONCURRENT_RENDERS = 2;
let activeRenders = 0;
const inflightImages = new Map<string, Promise<ArrayBuffer>>();

function renderGenericCard(subtitle = "DIT Competition Scoring") {
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        width: "100%",
        height: "100%",
        backgroundColor: "#0f172a",
        color: "#f8fafc",
        padding: "60px",
        fontFamily: "system-ui, sans-serif",
      }}
    >
      <div style={{ fontSize: 52, fontWeight: 700, marginBottom: 12 }}>
        DIT Leaderboard
      </div>
      <div style={{ fontSize: 24, color: "#94a3b8" }}>{subtitle}</div>
    </div>,
    { ...size },
  );
}

export default async function OGImage({
  params,
}: {
  params: Promise<{ eventId: string; participantId: string }>;
}) {
  const h = await headers();
  const ip = getClientIp(h);
  const requestId = getSafeRequestId(h);

  const rl = await checkRateLimit("og_image", ip ?? "missing_ip", { ip, requestId });
  if (!rl.allowed) {
    return new Response("Too Many Requests", {
      status: 429,
      headers: { "Retry-After": String(rl.retryAfterSec), "Cache-Control": "no-store" },
    });
  }

  const { eventId, participantId } = await params;
  if (!entityIdSchema.safeParse(eventId).success || !entityIdSchema.safeParse(participantId).success) {
    return renderGenericCard();
  }

  const event = await getEventById(eventId);
  // Private/hidden events return generic output with no-store (F-05 / F-12)
  if (!event || !isPublicResultsVisible(event.leaderboardMode)) {
    const generic = renderGenericCard("Results pending reveal");
    generic.headers.set("Cache-Control", "private, no-store");
    return generic;
  }

  const dedupKey = `${event.id}:${event.visibilityVersion}:${participantId}`;
  const existing = inflightImages.get(dedupKey);
  if (existing) {
    const buf = await existing;
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, no-store",
      },
    });
  }

  if (activeRenders >= MAX_CONCURRENT_RENDERS) {
    const busy = renderGenericCard(event.name);
    busy.headers.set("Cache-Control", "no-store");
    return busy;
  }

  activeRenders++;
  const renderPromise = (async () => {
    const [participant, rawScores] = await Promise.all([
      getParticipantPublic(event.id, participantId),
      listScoresByParticipant(event.id, participantId, false),
    ]);

    const scores: Score[] = rawScores.map((s) => ({
      participantId: s.participantId,
      judgeName: s.judgeName,
      stageId: s.stageId,
      criteriaScores: s.criteriaScores,
      feedback: "",
      total: s.total,
      noShow: s.noShow,
    }));

    const stats = aggregateScores(scores).get(participantId);
    const name = participant?.name || "Participant";
    const project = participant?.projectTitle || "";
    const maxGrandTotal =
      event.stages
        .filter((s) => s.enabled)
        .reduce(
          (acc, stage) =>
            acc + stage.criteria.reduce((cAcc, c) => cAcc + (c.maxPoints || 0), 0),
          0,
        ) || 100;

    const img = new ImageResponse(
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          width: "100%",
          height: "100%",
          backgroundColor: "#fafafa",
          padding: "60px",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <div style={{ fontSize: 20, color: "#888", marginBottom: 8 }}>
          {event.name}
        </div>
        <div style={{ fontSize: 48, fontWeight: 700, marginBottom: 4 }}>
          {name}
        </div>
        <div style={{ fontSize: 24, color: "#666", marginBottom: 48 }}>
          {project}
        </div>

        <div style={{ display: "flex", alignItems: "baseline", gap: "4px" }}>
          <span style={{ fontSize: 64, fontWeight: 700 }}>
            {stats?.grandTotal.toFixed(1) ?? "0.0"}
          </span>
          <span style={{ fontSize: 28, color: "#888" }}>/{maxGrandTotal}</span>
        </div>

        <div style={{ fontSize: 14, color: "#aaa", marginTop: 40 }}>
          DIT Leaderboard
        </div>
      </div>,
      { ...size },
    );

    return img.arrayBuffer();
  })().finally(() => {
    inflightImages.delete(dedupKey);
    activeRenders = Math.max(0, activeRenders - 1);
  });

  inflightImages.set(dedupKey, renderPromise);

  try {
    const buf = await renderPromise;
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        // Keep mutable score images uncached externally so hiding takes effect immediately
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return renderGenericCard();
  }
}
