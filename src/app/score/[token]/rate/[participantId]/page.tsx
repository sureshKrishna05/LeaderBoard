import { notFound } from "next/navigation";
import Link from "next/link";
import {
  getEventById,
  getJudgeAssignedPanels,
  getParticipantPublic,
  listPanelsByEvent,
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

  const [event, participant, myScores, assignedPanels, eventPanels] = await Promise.all([
    getEventById(judgeSession.eventId),
    getParticipantPublic(judgeSession.eventId, participantId),
    listScoresByJudge(judgeSession.eventId, judgeSession.judgeId),
    getJudgeAssignedPanels(judgeSession.eventId, judgeSession.judgeId),
    listPanelsByEvent(judgeSession.eventId),
  ]);

  if (!event || !participant) notFound();

  const allowedPanelIds = new Set(assignedPanels.map((ap) => ap.panelId));
  const unauthorizedPanel =
    (assignedPanels.length > 0 &&
      (!participant.panelId || !allowedPanelIds.has(participant.panelId))) ||
    (assignedPanels.length === 0 && eventPanels.length > 0);

  if (unauthorizedPanel) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 text-center bg-background">
        <div className="max-w-sm space-y-4 border rounded-2xl p-6 bg-card">
          <h1 className="text-xl font-bold">Not Assigned to This Panel</h1>
          <p className="text-sm text-muted-foreground">
            This participant is outside your currently assigned track/panel. Contact the organizer
            if you need access.
          </p>
          <Link
            href={`/score/${encodeURIComponent(event.id)}`}
            className="inline-block text-sm font-medium text-primary underline"
          >
            Back to my assigned teams
          </Link>
        </div>
      </div>
    );
  }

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
