import {
  getOwnedEventById,
  listPanelsByEvent,
  listParticipantsPublic,
  listScoresByEvent,
  listTracksByEvent,
} from "@/lib/queries";
import { getSessionUid } from "@/lib/actions/auth";
import { listEventJudges } from "@/lib/actions/judges";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AppHeader } from "@/components/app-header";
import { EventManager } from "./event-manager";
import { StageManager } from "./stage-manager";
import { ExportButton } from "./export-button";
import { EventControls } from "./event-controls";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function EventPage({ params }: Props) {
  // Defense-in-depth auth check inside the page loader itself (F-17)
  const uid = await getSessionUid();
  if (!uid) redirect("/admin/login");

  const { id } = await params;
  const event = await getOwnedEventById(id, uid);
  if (!event) notFound();

  const [participants, scores, judgesResult, tracks, panels] = await Promise.all([
    // Public projection omits unnecessary private fields like parentEmail from RSC client props (F-23)
    listParticipantsPublic(id),
    listScoresByEvent(id, true),
    listEventJudges(id),
    listTracksByEvent(id),
    listPanelsByEvent(id),
  ]);

  const registeredJudges = judgesResult.judges || [];
  const pendingJudgesCount = registeredJudges.filter((j) => j.status === "pending").length;
  const scoringJudgesCount = new Set(scores.map((d) => d.judgeName)).size;

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      <AppHeader
        title={event.name}
        backLabel="Events"
        backHref="/admin/dashboard"
      />

      <div className="flex-1 p-5 max-w-full xl:max-w-7xl mx-auto w-full">
        {/* Stats */}
        <div className="mb-5">
          <p className="text-sm text-muted-foreground">
            <span className="tabular-nums">{participants.length}</span>{" "}
            participants ·{" "}
            <span className="tabular-nums">{registeredJudges.length || scoringJudgesCount}</span>{" "}
            judges
            {pendingJudgesCount > 0 && (
              <span className="text-amber-600 font-medium">
                {" "}({pendingJudgesCount} pending)
              </span>
            )}{" "}
            · <span className="tabular-nums">{scores.length}</span> scores
          </p>
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap gap-2 mb-8">
          <Link href={`/admin/event/${event.id}/judges`} className="flex-1 min-w-[140px]">
            <Button className="w-full cursor-pointer">
              Manage Judges
              {pendingJudgesCount > 0 ? ` (${pendingJudgesCount} pending)` : ""}
            </Button>
          </Link>
          <Link href={`/admin/event/${event.id}/tracks`} className="flex-1 min-w-[140px]">
            <Button variant="outline" className="w-full cursor-pointer">
              Tracks &amp; Panels ({tracks.length})
            </Button>
          </Link>
          <Link href={`/admin/event/${event.id}/qr`} className="flex-1 min-w-[130px]">
            <Button variant="outline" className="w-full cursor-pointer">
              Invites &amp; QR
            </Button>
          </Link>
          <Link
            href={`/event/${event.id}/leaderboard`}
            target="_blank"
            className="flex-1 min-w-[120px]"
          >
            <Button variant="outline" className="w-full cursor-pointer">
              Leaderboard ↗
            </Button>
          </Link>
          <ExportButton event={{ id: event.id, name: event.name }} />
        </div>

        <div className="space-y-8">
          <EventControls
            eventId={event.id}
            initialMode={event.leaderboardMode as "hidden" | "live" | "revealed"}
            initialPaused={event.scoringPaused}
            judgeCount={registeredJudges.length}
            pendingCount={pendingJudgesCount}
            accountCount={
              registeredJudges.filter((j) => j.hasPassword || j.source === "account").length
            }
          />

          <StageManager eventId={event.id} initialStages={event.stages} />

          <EventManager
            eventId={event.id}
            initialParticipants={participants}
            tracks={tracks}
            panels={panels}
          />
        </div>
      </div>
    </div>
  );
}
