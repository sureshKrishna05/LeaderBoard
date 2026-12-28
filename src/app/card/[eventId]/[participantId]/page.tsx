import {
  getEventById,
  getParticipantPublic,
  listScoresByParticipant,
} from "@/lib/queries";
import { getSessionUid } from "@/lib/actions/auth";
import { canViewPrivateFeedback, canViewResults } from "@/lib/visibility";
import { notFound } from "next/navigation";
import { aggregateScores, type Score } from "@/lib/aggregate";
import { ScoreCardView } from "./score-card-view";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ eventId: string; participantId: string }>;
}

export default async function ScoreCardPage({ params }: Props) {
  const { eventId, participantId } = await params;

  const [event, sessionUid] = await Promise.all([
    getEventById(eventId),
    getSessionUid(),
  ]);
  if (!event) notFound();

  const isOwner = Boolean(sessionUid && sessionUid === event.adminUid);
  const visible = canViewResults({
    leaderboardMode: event.leaderboardMode,
    visibilityVersion: event.visibilityVersion,
    adminUid: event.adminUid,
    sessionUid,
    isOwner,
  });

  if (!visible) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 text-center">
        <div className="space-y-2 max-w-sm">
          <h1 className="text-xl font-semibold">Results Hidden</h1>
          <p className="text-sm text-muted-foreground">
            The organizer has temporarily hidden scores for this event.
          </p>
        </div>
      </div>
    );
  }

  const includeFeedback = canViewPrivateFeedback({
    leaderboardMode: event.leaderboardMode,
    adminUid: event.adminUid,
    sessionUid,
    isOwner,
  });

  const [participant, rawScores] = await Promise.all([
    getParticipantPublic(eventId, participantId),
    listScoresByParticipant(eventId, participantId, includeFeedback),
  ]);

  if (!participant) notFound();

  const scores: Score[] = rawScores.map((s) => ({
    participantId: s.participantId,
    judgeName: s.judgeName,
    stageId: s.stageId,
    criteriaScores: s.criteriaScores,
    feedback: includeFeedback ? s.feedback : "",
    total: s.total,
    noShow: s.noShow,
  }));

  const aggregated = aggregateScores(scores);
  const stats = aggregated.get(participantId);

  const judgeScores = scores
    .filter((s) => !s.noShow)
    .map((s) => ({
      judgeName: s.judgeName,
      stageId: s.stageId,
      criteriaScores: s.criteriaScores,
      total: s.total,
      feedback: includeFeedback ? s.feedback || "" : "",
    }));

  return (
    <ScoreCardView
      eventName={event.name}
      eventDate={event.date}
      participantName={participant.name}
      projectTitle={participant.projectTitle}
      stages={event.stages || []}
      judgeScores={judgeScores}
      stats={stats || null}
    />
  );
}
