import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { getSessionUid } from "@/lib/actions/auth";
import {
  getOwnedEventById,
  listPanelsByEvent,
  listParticipantsPublic,
  listTracksByEvent,
} from "@/lib/queries";
import { TracksManager } from "./tracks-manager";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function TracksPage({ params }: Props) {
  // Defense-in-depth auth check inside the page loader itself (F-17)
  const uid = await getSessionUid();
  if (!uid) redirect("/admin/login");

  const { id } = await params;
  const event = await getOwnedEventById(id, uid);
  if (!event) notFound();

  const [tracks, panels, participants] = await Promise.all([
    listTracksByEvent(id),
    listPanelsByEvent(id),
    listParticipantsPublic(id),
  ]);

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      <AppHeader
        title="Tracks & Panels"
        subtitle={event.name}
        backLabel="Event"
        backHref={`/admin/event/${event.id}`}
        rightAction={
          <Link href={`/admin/event/${event.id}/judges`}>
            <Button variant="ghost" size="sm" className="cursor-pointer">
              Judges
            </Button>
          </Link>
        }
      />

      <div className="flex-1 p-5 max-w-5xl mx-auto w-full space-y-5">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold tracking-tight">Tracks &amp; Panels</h2>
          <p className="text-sm text-muted-foreground">
            Create Track A to N, customize panels inside each track, assign or auto-distribute
            students, and copy direct links for each panel, track, or overall leaderboard.
          </p>
        </div>

        <TracksManager
          eventId={event.id}
          initialTracks={tracks}
          initialPanels={panels}
          initialParticipants={participants}
        />
      </div>
    </div>
  );
}
