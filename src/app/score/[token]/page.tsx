import Link from "next/link";
import {
  getEventById,
  getEventBySharedQrToken,
  getJudgeAssignedPanels,
  listPanelsByEvent,
  listParticipantsPublic,
  listScoresByJudge,
} from "@/lib/queries";
import {
  getPendingJudgeForEvent,
  getVerifiedJudgeSession,
} from "@/lib/judge-auth";
import { SharedQrEnrollClient } from "./enroll-client";
import { JuryLoginClient } from "./jury-login-client";
import { JudgeSignOutButton } from "./judge-sign-out-button";
import { entityIdSchema } from "@/lib/schemas";
import { headers } from "next/headers";
import { checkRateLimit, getClientIp, getSafeRequestId } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ token: string }>;
}

/**
 * Serves two clean paths without leaking credentials:
 * 1) `/score/[eventId]` for judges with an active verified (or pending) session cookie.
 * 2) `/score/[sharedQrToken]` for enrollment ONLY (creates a pending judge needing owner approval).
 */
export default async function ScorePage({ params }: Props) {
  const { token } = await params;
  const h = await headers();
  const ip = getClientIp(h);
  const requestId = getSafeRequestId(h);

  const rl = await checkRateLimit("read_ip", ip ?? "missing_ip", { ip, requestId });
  if (!rl.allowed) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 text-center">
        <div className="space-y-2 max-w-sm">
          <h1 className="text-xl font-semibold">Too Many Requests</h1>
          <p className="text-sm text-muted-foreground">
            Please wait {rl.retryAfterSec}s and refresh.
          </p>
        </div>
      </div>
    );
  }

  // Case 1: Active verified judge session bound to this eventId
  const verified = await getVerifiedJudgeSession(token);
  if (verified) {
    const event = await getEventById(verified.eventId);
    if (!event) {
      return (
        <div className="min-h-dvh flex items-center justify-center p-6 text-center">
          <p className="text-muted-foreground">Event not found.</p>
        </div>
      );
    }

    const [allParticipants, myScores, assignedPanels, eventPanels] = await Promise.all([
      listParticipantsPublic(event.id),
      listScoresByJudge(event.id, verified.judgeId),
      getJudgeAssignedPanels(event.id, verified.judgeId),
      listPanelsByEvent(event.id),
    ]);

    const hasEventPanels = eventPanels.length > 0;
    const assignedPanelIdSet = new Set(assignedPanels.map((p) => p.panelId));
    const awaitingPanelAssignment = hasEventPanels && assignedPanels.length === 0;

    const participants = awaitingPanelAssignment
      ? []
      : assignedPanels.length > 0
        ? allParticipants.filter((p) => p.panelId !== null && assignedPanelIdSet.has(p.panelId))
        : allParticipants;

    const scoredParticipantIds = new Set(myScores.map((s) => s.participantId));
    const scoredInViewCount = participants.filter((p) => scoredParticipantIds.has(p.id)).length;
    const noShowIds = new Set(
      myScores.filter((s) => s.noShow).map((s) => s.participantId),
    );
    const panelNameMap = new Map(assignedPanels.map((p) => [p.panelId, `${p.trackName} · ${p.panelName}`]));

    return (
      <div className="min-h-dvh bg-background p-5 max-w-2xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold">{event.name}</h1>
            <p className="text-xs text-muted-foreground">
              Signed in as <strong>{verified.displayName}</strong>
              {event.scoringPaused ? " · Scoring Paused" : ""}
            </p>
            {assignedPanels.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {assignedPanels.map((ap) => (
                  <span
                    key={ap.panelId}
                    className="text-[11px] font-medium bg-primary/10 text-primary px-2 py-0.5 rounded-full"
                  >
                    {ap.trackName} · {ap.panelName}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!awaitingPanelAssignment && (
              <span className="text-xs bg-muted px-2.5 py-1 rounded-full tabular-nums">
                {scoredInViewCount}/{participants.length} scored
              </span>
            )}
            <JudgeSignOutButton eventId={event.id} />
          </div>
        </header>

        {event.scoringPaused && (
          <div className="bg-amber-50 border border-amber-200 text-amber-900 text-sm p-3 rounded-lg">
            Scoring is currently paused by the organizer. You may review participants, and submissions will resume shortly.
          </div>
        )}

        {awaitingPanelAssignment ? (
          <div className="border rounded-2xl p-6 text-center bg-card space-y-2">
            <h2 className="font-semibold">Waiting for Panel Assignment</h2>
            <p className="text-sm text-muted-foreground">
              The organizer has not assigned you to a track/panel yet. Please refresh this page
              once assigned.
            </p>
          </div>
        ) : (
        <div className="space-y-3">
          {participants.map((p) => {
            const isScored = scoredParticipantIds.has(p.id);
            const isNoShow = noShowIds.has(p.id);
            const panelBadge = p.panelId ? panelNameMap.get(p.panelId) : undefined;
            return (
              <Link
                key={p.id}
                href={`/score/${encodeURIComponent(event.id)}/rate/${encodeURIComponent(p.id)}`}
                className="block border rounded-xl p-4 bg-card hover:border-primary/50 transition-colors"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold">
                      {p.registrationNumber ? `${p.registrationNumber} · ` : ""}
                      {p.name}
                    </div>
                    {p.projectTitle && (
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {p.projectTitle}
                      </div>
                    )}
                    {panelBadge && assignedPanels.length > 1 && (
                      <div className="text-[11px] text-primary/80 mt-1">{panelBadge}</div>
                    )}
                  </div>
                  <span
                    className={`text-xs font-medium px-2 py-0.5 rounded-full shrink-0 ${
                      isNoShow
                        ? "bg-orange-100 text-orange-700"
                        : isScored
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {isNoShow ? "No Show" : isScored ? "Scored" : "Rate →"}
                  </span>
                </div>
              </Link>
            );
          })}
          {participants.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-10">
              {assignedPanels.length > 0
                ? "No participants are assigned to your panel yet."
                : "No participants have been added yet."}
            </p>
          )}
        </div>
        )}
      </div>
    );
  }

  // Case 2: Pending or revoked enrollment cookie for this eventId
  const pending = await getPendingJudgeForEvent(token);
  if (pending) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 text-center bg-background">
        <div className="max-w-sm border rounded-2xl p-6 space-y-3 bg-card">
          <h1 className="text-xl font-bold">
            {pending.status === "pending"
              ? "Waiting for Organizer Approval"
              : "Access Revoked"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {pending.status === "pending"
              ? `Your request as "${pending.displayName}" has been received. Refresh once the organizer approves your access.`
              : "Your judge access for this event has been revoked. Contact the organizer for a new invitation."}
          </p>
        </div>
      </div>
    );
  }

  // Case 3: Shared QR enrollment token -> opens pending enrollment form (NEVER auto-approves!)
  const eventByQr = await getEventBySharedQrToken(token);
  if (eventByQr) {
    return <SharedQrEnrollClient eventName={eventByQr.name} qrToken={token} />;
  }

  // Case 4: Event ID -> multi-device jury credential sign-in
  const idCheck = entityIdSchema.safeParse(token);
  if (idCheck.success) {
    const eventById = await getEventById(idCheck.data);
    if (eventById) {
      return <JuryLoginClient eventId={eventById.id} eventName={eventById.name} />;
    }
  }

  return (
    <div className="min-h-dvh flex items-center justify-center p-6 text-center">
      <div className="space-y-3 max-w-sm">
        <div className="text-4xl">🔍</div>
        <h1 className="text-xl font-semibold">Access Link Invalid or Expired</h1>
        <p className="text-sm text-muted-foreground">
          Please ask the event organizer for a valid judge invitation link.
        </p>
      </div>
    </div>
  );
}
