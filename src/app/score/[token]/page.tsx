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
import { AlertCircle, Clock, PauseCircle, ShieldX } from "lucide-react";
import { SharedQrEnrollClient } from "./enroll-client";
import { JuryLoginClient } from "./jury-login-client";
import { JudgeSignOutButton } from "./judge-sign-out-button";
import { JudgeTeamList } from "./judge-team-list";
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
    const progressPct =
      participants.length > 0
        ? Math.round((scoredInViewCount / participants.length) * 100)
        : 0;

    return (
      <div className="min-h-dvh bg-background flex flex-col">
        <header className="sticky top-0 z-30 bg-background/90 backdrop-blur-md border-b">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h1 className="text-lg sm:text-xl font-bold truncate">{event.name}</h1>
                <span className="text-xs text-muted-foreground hidden sm:inline">·</span>
                <span className="text-xs sm:text-sm text-muted-foreground truncate">
                  {verified.displayName}
                </span>
              </div>
              <JudgeSignOutButton eventId={event.id} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {assignedPanels.map((ap) => (
                  <span
                    key={ap.panelId}
                    className="text-xs font-medium bg-primary/10 text-primary px-2.5 py-1 rounded-full"
                  >
                    {ap.trackName} · {ap.panelName}
                  </span>
                ))}
              </div>

              {!awaitingPanelAssignment && participants.length > 0 && (
                <div className="flex items-center gap-3 w-full sm:w-auto sm:min-w-[220px]">
                  <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        progressPct === 100 ? "bg-emerald-500" : "bg-primary"
                      }`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <span className="text-xs font-semibold tabular-nums whitespace-nowrap">
                    {scoredInViewCount}/{participants.length} ({progressPct}%)
                  </span>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 py-5 space-y-4">
          {event.scoringPaused && (
            <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 text-amber-900 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200 text-sm px-3.5 py-2.5 rounded-xl">
              <PauseCircle className="w-4 h-4 shrink-0" />
              <span>Scoring is paused by the organizer.</span>
            </div>
          )}

          {awaitingPanelAssignment ? (
            <div className="border rounded-2xl p-8 text-center bg-card space-y-2 max-w-md mx-auto my-8">
              <Clock className="w-8 h-8 mx-auto text-muted-foreground" />
              <h2 className="font-semibold">Awaiting Panel Assignment</h2>
              <p className="text-sm text-muted-foreground">
                Refresh once the organizer assigns your panel.
              </p>
            </div>
          ) : (
            <JudgeTeamList
              eventId={event.id}
              showPanelLabel={assignedPanels.length > 1}
              items={participants.map((p) => ({
                id: p.id,
                name: p.name,
                projectTitle: p.projectTitle || "",
                registrationNumber: p.registrationNumber || "",
                panelLabel: p.panelId ? panelNameMap.get(p.panelId) : undefined,
                isScored: scoredParticipantIds.has(p.id),
                isNoShow: noShowIds.has(p.id),
              }))}
            />
          )}
        </main>
      </div>
    );
  }

  // Case 2: Pending or revoked enrollment cookie for this eventId
  const pending = await getPendingJudgeForEvent(token);
  if (pending) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 text-center bg-background">
        <div className="max-w-sm border rounded-2xl p-6 space-y-3 bg-card">
          {pending.status === "pending" ? (
            <Clock className="w-8 h-8 mx-auto text-amber-500" />
          ) : (
            <ShieldX className="w-8 h-8 mx-auto text-destructive" />
          )}
          <h1 className="text-xl font-bold">
            {pending.status === "pending"
              ? "Waiting for Approval"
              : "Access Revoked"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {pending.status === "pending"
              ? `Request for "${pending.displayName}" received. Refresh once approved.`
              : "Contact the organizer for a new invitation."}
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
        <AlertCircle className="w-10 h-10 mx-auto text-muted-foreground" />
        <h1 className="text-xl font-semibold">Link Invalid or Expired</h1>
        <p className="text-sm text-muted-foreground">
          Ask the organizer for a valid judge link.
        </p>
      </div>
    </div>
  );
}
