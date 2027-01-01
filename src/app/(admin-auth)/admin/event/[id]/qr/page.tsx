import { getOwnedEventById } from "@/lib/queries";
import { getSessionUid } from "@/lib/actions/auth";
import { notFound, redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { EventControls } from "../event-controls";
import { listEventJudges } from "@/lib/actions/judges";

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

  const judgesResult = await listEventJudges(id);

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      <AppHeader
        title="Judge Invites & QR"
        subtitle={event.name}
        backLabel="Event"
        backHref={`/admin/event/${event.id}`}
      />
      <div className="flex-1 p-5 max-w-3xl mx-auto w-full space-y-4">
        <p className="text-sm text-muted-foreground">
          Create multi-device jury accounts (username &amp; password hashed with scrypt; scores stay
          linked to each judge&apos;s unique DB ID across devices), or optionally use single-use
          invites / a shared enrollment QR link.
        </p>
        <EventControls
          eventId={event.id}
          initialMode={event.leaderboardMode as "hidden" | "live" | "revealed"}
          initialPaused={event.scoringPaused}
          initialJudges={judgesResult.judges || []}
        />
      </div>
    </div>
  );
}
