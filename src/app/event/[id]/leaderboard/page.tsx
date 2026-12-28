import { getEventById, listParticipantsPublic } from "@/lib/queries";
import { getSessionUid } from "@/lib/actions/auth";
import { canViewResults } from "@/lib/visibility";
import { notFound } from "next/navigation";
import { LeaderboardView } from "./leaderboard-view";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function LeaderboardPage({ params }: Props) {
  const { id } = await params;
  const [event, sessionUid] = await Promise.all([
    getEventById(id),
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
      <div className="min-h-dvh flex items-center justify-center p-6 text-center bg-background">
        <div className="space-y-3 max-w-sm">
          <div className="text-4xl">🔒</div>
          <h1 className="text-xl font-semibold">Results Currently Hidden</h1>
          <p className="text-sm text-muted-foreground">
            The organizer will reveal scores for <strong>{event.name}</strong> soon.
          </p>
        </div>
      </div>
    );
  }

  const participantList = await listParticipantsPublic(id);

  const participants = Object.fromEntries(
    participantList.map((p) => [
      p.id,
      {
        name: p.name,
        projectTitle: p.projectTitle,
        grade: p.grade || undefined,
        location: p.location,
        table: p.table,
        type: p.type,
        members: p.members,
        registrationNumber: p.registrationNumber || undefined,
      },
    ]),
  );

  return (
    <LeaderboardView
      eventId={id}
      eventName={event.name}
      leaderboardMode={event.leaderboardMode}
      participants={participants}
      stages={event.stages || []}
    />
  );
}
