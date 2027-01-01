import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { getSessionUid } from "@/lib/actions/auth";
import { listEventJudges } from "@/lib/actions/judges";
import { getOwnedEventById, listScoresByEvent } from "@/lib/queries";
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

  const [judgesResult, scores] = await Promise.all([
    listEventJudges(id),
    listScoresByEvent(id, false),
  ]);

  const scoreCounts: Record<string, number> = {};
  for (const s of scores) {
    if (s.judgeId) {
      scoreCounts[s.judgeId] = (scoreCounts[s.judgeId] || 0) + 1;
    }
  }

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      <AppHeader
        title="Judge Invites & QR"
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
      <div className="flex-1 p-5 max-w-4xl mx-auto w-full space-y-4">
        <p className="text-sm text-muted-foreground">
          Single-use invites and the rotating shared enrollment QR link remain available here as
          optional backups alongside multi-device jury accounts. You can also manage everything
          from the{" "}
          <Link
            href={`/admin/event/${event.id}/judges`}
            className="text-primary underline underline-offset-2"
          >
            Judges page
          </Link>
          .
        </p>
        <JudgesManager
          eventId={event.id}
          stages={event.stages}
          initialJudges={judgesResult.judges || []}
          scoreCounts={scoreCounts}
          defaultBackupOpen
        />
      </div>
    </div>
  );
}
