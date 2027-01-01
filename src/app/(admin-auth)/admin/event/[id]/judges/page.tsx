import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { getSessionUid } from "@/lib/actions/auth";
import { listEventJudges } from "@/lib/actions/judges";
import { getOwnedEventById, listScoresByEvent } from "@/lib/queries";
import { JudgesManager } from "./judges-manager";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function JudgesPage({ params }: Props) {
  // Defense-in-depth auth check inside the page loader itself (F-17)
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
        title="Judges"
        subtitle={event.name}
        backLabel="Event"
        backHref={`/admin/event/${event.id}`}
        rightAction={
          <Link href={`/admin/event/${event.id}/qr`}>
            <Button variant="ghost" size="sm" className="cursor-pointer">
              Invites &amp; QR
            </Button>
          </Link>
        }
      />

      <div className="flex-1 p-5 max-w-4xl mx-auto w-full space-y-5">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold tracking-tight">Manage Judges</h2>
          <p className="text-sm text-muted-foreground">
            Create multi-device jury accounts as the primary login method, or expand the optional
            backup section for single-use invites and shared QR enrollment.
          </p>
        </div>

        <JudgesManager
          eventId={event.id}
          stages={event.stages}
          initialJudges={judgesResult.judges || []}
          scoreCounts={scoreCounts}
        />
      </div>
    </div>
  );
}
