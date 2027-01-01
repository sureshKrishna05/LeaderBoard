import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { getSessionUid } from "@/lib/actions/auth";
import { listEventJudges } from "@/lib/actions/judges";
import {
  getEventPanelProgress,
  getOwnedEventById,
  listPanelsByEvent,
  listTracksByEvent,
} from "@/lib/queries";
import { JudgesManager } from "../judges/judges-manager";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function QRPage({ params }: Props) {
  const uid = await getSessionUid();
  if (!uid) redirect("/admin/login");

  const { id } = await params;
  const event = await getOwnedEventById(id, uid);
  if (!event) notFound();

  const [judgesResult, tracks, panels, progress] = await Promise.all([
    listEventJudges(id),
    listTracksByEvent(id),
    listPanelsByEvent(id),
    getEventPanelProgress(id),
  ]);

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      <AppHeader
        title="Invites & QR"
        subtitle={event.name}
        backLabel="Event"
        backHref={`/admin/event/${event.id}`}
        maxWidthClass="max-w-7xl"
        rightAction={
          <Link href={`/admin/event/${event.id}/judges`}>
            <Button variant="ghost" size="sm" className="cursor-pointer">
              Live Board
            </Button>
          </Link>
        }
      />
      <main className="flex-1 px-4 py-5 sm:px-6 max-w-7xl mx-auto w-full space-y-4">
        <JudgesManager
          eventId={event.id}
          stages={event.stages}
          tracks={tracks}
          panels={panels}
          initialJudges={judgesResult.judges || []}
          progress={progress}
          defaultBackupOpen
        />
      </main>
    </div>
  );
}
