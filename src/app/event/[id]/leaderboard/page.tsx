import { Lock } from "lucide-react";
import {
  getEventById,
  listPanelsByEvent,
  listParticipantsPublic,
  listTracksByEvent,
} from "@/lib/queries";
import { getSessionUid } from "@/lib/actions/auth";
import { canViewResults } from "@/lib/visibility";
import { entityIdSchema } from "@/lib/schemas";
import { notFound } from "next/navigation";
import { LeaderboardView } from "./leaderboard-view";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ track?: string; panel?: string }>;
}

export default async function LeaderboardPage({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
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
          <div className="w-12 h-12 rounded-2xl bg-muted mx-auto flex items-center justify-center">
            <Lock className="w-6 h-6 text-muted-foreground" />
          </div>
          <h1 className="text-xl font-semibold">Results Hidden</h1>
          <p className="text-sm text-muted-foreground">
            Scores for <strong>{event.name}</strong> will appear here when released.
          </p>
        </div>
      </div>
    );
  }

  const [participantList, tracks, panels] = await Promise.all([
    listParticipantsPublic(id),
    listTracksByEvent(id),
    listPanelsByEvent(id),
  ]);

  const rawTrack = typeof sp.track === "string" && entityIdSchema.safeParse(sp.track).success
    ? sp.track
    : null;
  const rawPanel = typeof sp.panel === "string" && entityIdSchema.safeParse(sp.panel).success
    ? sp.panel
    : null;

  const validPanel = rawPanel ? panels.find((p) => p.id === rawPanel) ?? null : null;
  const initialTrackId = validPanel
    ? validPanel.trackId
    : rawTrack && tracks.some((t) => t.id === rawTrack)
      ? rawTrack
      : null;
  const initialPanelId = validPanel ? validPanel.id : null;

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
        trackId: p.trackId ?? null,
        panelId: p.panelId ?? null,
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
      tracks={tracks}
      panels={panels}
      initialTrackId={initialTrackId}
      initialPanelId={initialPanelId}
    />
  );
}
