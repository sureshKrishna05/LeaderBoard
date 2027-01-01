import Link from "next/link";
import {
  getEventById,
  getEventBySharedQrToken,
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

    const [participants, myScores] = await Promise.all([
      listParticipantsPublic(event.id),
      listScoresByJudge(event.id, verified.judgeId),
    ]);

    const scoredParticipantIds = new Set(myScores.map((s) => s.participantId));
    const noShowIds = new Set(
      myScores.filter((s) => s.noShow).map((s) => s.participantId),
    );

    return (
      <div className="min-h-dvh bg-background p-5 max-w-2xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-4">
          <div>
            <h1 className="text-xl font-bold">{event.name}</h1>
            <p className="text-xs text-muted-foreground">
              Signed in as <strong>{verified.displayName}</strong>
              {event.scoringPaused ? " · Scoring Paused" : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs bg-muted px-2.5 py-1 rounded-full">
              {scoredParticipantIds.size}/{participants.length} scored
            </span>
            <JudgeSignOutButton eventId={event.id} />
          </div>
        </header>

        {event.scoringPaused && (
          <div className="bg-amber-50 border border-amber-200 text-amber-900 text-sm p-3 rounded-lg">
            Scoring is currently paused by the organizer. You may review participants, and submissions will resume shortly.
          </div>
        )}

        <div className="space-y-3">
          {participants.map((p) => {
            const isScored = scoredParticipantIds.has(p.id);
            const isNoShow = noShowIds.has(p.id);
            return (
              <Link
                key={p.id}
                href={`/score/${encodeURIComponent(event.id)}/rate/${encodeURIComponent(p.id)}`}
                className="block border rounded-xl p-4 bg-card hover:border-primary/50 transition-colors"
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold">
                      {p.registrationNumber ? `${p.registrationNumber} · ` : ""}
                      {p.name}
                    </div>
                    {p.projectTitle && (
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {p.projectTitle}
                      </div>
                    )}
                  </div>
                  <span
                    className={`text-xs font-medium px-2 py-0.5 rounded-full ${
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
              No participants have been added yet.
            </p>
          )}
        </div>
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
