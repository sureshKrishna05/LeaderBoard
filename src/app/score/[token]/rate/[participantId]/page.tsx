import { notFound } from "next/navigation";
import Link from "next/link";
import {
  getEventById,
  getParticipantPublic,
  listScoresByJudge,
} from "@/lib/queries";
import { getVerifiedJudgeSession } from "@/lib/judge-auth";
import { ScoringPage } from "./scoring-page";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ token: string; participantId: string }>;
}

/**
 * Requires an active verified judge session bound to this event (F-01, F-21).
 * Passes server-authoritative judge name, pause state, and existing revisions.
 */
export default async function RatePage({ params }: Props) {
  const { token: eventId, participantId } = await params;

  const judgeSession = await getVerifiedJudgeSession(eventId);
  if (!judgeSession) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 text-center bg-background">
        <div className="max-w-sm space-y-4 border rounded-2xl p-6 bg-card">
          <h1 className="text-xl font-bold">Judge Session Required</h1>
          <p className="text-sm text-muted-foreground">
            Please redeem your judge invitation link or wait for organizer approval before scoring.
          </p>
          <Link
            href={`/score/${encodeURIComponent(eventId)}`}
            className="inline-block text-sm font-medium text-primary underline"
          >
            Go to enrollment status
          </Link>
        </div>
      </div>
    );
  }

  const [event, participant, myScores] = await Promise.all([
    getEventById(judgeSession.eventId),
    getParticipantPublic(judgeSession.eventId, participantId),
    listScoresByJudge(judgeSession.eventId, judgeSession.judgeId),
  ]);

  if (!event || !participant) notFound();

  const assignedSet = new Set(judgeSession.assignedStageIds);
  const availableStages = event.stages.filter(
    (s) => s.enabled && (assignedSet.size === 0 || assignedSet.has(s.id)),
  );

  const existingByStage = Object.fromEntries(
    myScores
      .filter((s) => s.participantId === participantId)
      .map((s) => [
        s.stageId,
        {
          criteriaScores: s.criteriaScores,
          feedback: s.feedback,
          total: s.total,
          noShow: s.noShow,
          revision: s.revision,
        },
      ]),
  );

  return (
    <ScoringPage
      eventId={event.id}
      eventName={event.name}
      token={event.id}
      judgeDisplayName={judgeSession.displayName}
      scoringPaused={event.scoringPaused}
      participantId={participantId}
      participantName={participant.name}
      projectTitle={participant.projectTitle || ""}
      type={participant.type || "individual"}
      registrationNumber={participant.registrationNumber || ""}
      description={participant.description || ""}
      summary={participant.summary || ""}
      stages={availableStages}
      existingByStage={existingByStage}
    />
  );
}
