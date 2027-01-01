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
import {
  BarChart3,
  ClipboardCheck,
  ExternalLink,
  Layers,
  QrCode,
  Users,
} from "lucide-react";
import { AppHeader } from "@/components/app-header";
import { Badge } from "@/components/ui/badge";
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
    listParticipantsPublic(id),
    listScoresByEvent(id, true),
    listEventJudges(id),
    listTracksByEvent(id),
    listPanelsByEvent(id),
  ]);

  const registeredJudges = judgesResult.judges || [];
  const pendingJudgesCount = registeredJudges.filter((j) => j.status === "pending").length;
  const accountCount = registeredJudges.filter(
    (j) => j.hasPassword || j.source === "account",
  ).length;
  const unassignedTeams = participants.filter((p) => !p.panelId).length;

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      <AppHeader
        title={event.name}
        subtitle={event.date}
        backLabel="Events"
        backHref="/admin/dashboard"
        maxWidthClass="max-w-6xl"
      />

      <main className="flex-1 px-4 py-6 sm:px-6 max-w-6xl mx-auto w-full space-y-6">
        {/* Glanceable KPI strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-card border rounded-xl p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-2xl font-semibold tabular-nums leading-none">
                {participants.length.toLocaleString()}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Teams{unassignedTeams > 0 ? ` · ${unassignedTeams} unassigned` : ""}
              </p>
            </div>
          </div>

          <div
            className={`border rounded-xl p-4 flex items-center gap-3 ${
              pendingJudgesCount > 0
                ? "bg-amber-50/70 border-amber-300 dark:bg-amber-950/30 dark:border-amber-700"
                : "bg-card"
            }`}
          >
            <div className="w-10 h-10 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-2xl font-semibold tabular-nums leading-none">
                  {registeredJudges.length.toLocaleString()}
                </p>
                {pendingJudgesCount > 0 && (
                  <Badge variant="secondary" className="text-[10px]">
                    {pendingJudgesCount} pending
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Judges</p>
            </div>
          </div>

          <div className="bg-card border rounded-xl p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-sky-500/10 text-sky-600 flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-2xl font-semibold tabular-nums leading-none">
                {tracks.length}
                <span className="text-base font-normal text-muted-foreground">
                  {" / "}{panels.length}
                </span>
              </p>
              <p className="text-xs text-muted-foreground mt-1">Tracks / Panels</p>
            </div>
          </div>

          <div className="bg-card border rounded-xl p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-violet-500/10 text-violet-600 flex items-center justify-center shrink-0">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-2xl font-semibold tabular-nums leading-none">
                {scores.length.toLocaleString()}
              </p>
              <p className="text-xs text-muted-foreground mt-1">Scores</p>
            </div>
          </div>
        </div>

        {/* Clear workflow cards */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Link
            href={`/admin/event/${event.id}/judges`}
            className="group border rounded-xl p-4 bg-primary text-primary-foreground hover:opacity-95 transition-opacity flex items-center justify-between gap-3 cursor-pointer"
          >
            <div className="space-y-0.5">
              <p className="text-sm font-semibold">Judges Board</p>
              <p className="text-xs opacity-80">Assign &amp; shuffle live</p>
            </div>
            <ClipboardCheck className="w-5 h-5 opacity-90 shrink-0" />
          </Link>

          <Link
            href={`/admin/event/${event.id}/tracks`}
            className="group border rounded-xl p-4 bg-card hover:border-primary/40 hover:bg-muted/30 transition-colors flex items-center justify-between gap-3 cursor-pointer"
          >
            <div className="space-y-0.5">
              <p className="text-sm font-semibold">Tracks &amp; Panels</p>
              <p className="text-xs text-muted-foreground">Setup &amp; distribute teams</p>
            </div>
            <Layers className="w-5 h-5 text-muted-foreground group-hover:text-foreground shrink-0" />
          </Link>

          <Link
            href={`/admin/event/${event.id}/qr`}
            className="group border rounded-xl p-4 bg-card hover:border-primary/40 hover:bg-muted/30 transition-colors flex items-center justify-between gap-3 cursor-pointer"
          >
            <div className="space-y-0.5">
              <p className="text-sm font-semibold">Invites &amp; QR</p>
              <p className="text-xs text-muted-foreground">Backup access</p>
            </div>
            <QrCode className="w-5 h-5 text-muted-foreground group-hover:text-foreground shrink-0" />
          </Link>

          <Link
            href={`/event/${event.id}/leaderboard`}
            target="_blank"
            className="group border rounded-xl p-4 bg-card hover:border-primary/40 hover:bg-muted/30 transition-colors flex items-center justify-between gap-3 cursor-pointer"
          >
            <div className="space-y-0.5">
              <p className="text-sm font-semibold">Leaderboard</p>
              <p className="text-xs text-muted-foreground">Overall · Track · Panel</p>
            </div>
            <ExternalLink className="w-5 h-5 text-muted-foreground group-hover:text-foreground shrink-0" />
          </Link>
        </div>

        {/* Live Visibility & Pause Strip + Export */}
        <div className="grid lg:grid-cols-[1fr_auto] gap-3 items-stretch">
          <EventControls
            eventId={event.id}
            initialMode={event.leaderboardMode as "hidden" | "live" | "revealed"}
            initialPaused={event.scoringPaused}
            judgeCount={registeredJudges.length}
            pendingCount={pendingJudgesCount}
            accountCount={accountCount}
          />
          <div className="bg-card border rounded-xl p-4 flex flex-col justify-center gap-2 min-w-[210px]">
            <p className="text-xs font-medium text-muted-foreground">Export Data</p>
            <ExportButton event={{ id: event.id, name: event.name }} />
          </div>
        </div>

        <StageManager eventId={event.id} initialStages={event.stages} />

        <EventManager
          eventId={event.id}
          initialParticipants={participants}
          tracks={tracks}
          panels={panels}
        />
      </main>
    </div>
  );
}
