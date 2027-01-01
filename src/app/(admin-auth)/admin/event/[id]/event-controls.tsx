"use client";

import { useState } from "react";
import Link from "next/link";
import { Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { updateLeaderboardMode } from "@/lib/actions/events";
import { setScoringPaused } from "@/lib/actions/judges";
import { toast } from "sonner";

export function EventControls({
  eventId,
  initialMode,
  initialPaused,
  judgeCount,
  pendingCount,
  accountCount,
}: {
  eventId: string;
  initialMode: "hidden" | "live" | "revealed";
  initialPaused: boolean;
  judgeCount: number;
  pendingCount: number;
  accountCount: number;
}) {
  const [mode, setMode] = useState(initialMode);
  const [paused, setPaused] = useState(initialPaused);
  const [busy, setBusy] = useState(false);

  async function handleModeChange(next: "hidden" | "live" | "revealed") {
    setBusy(true);
    const res = await updateLeaderboardMode(eventId, next);
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setMode(next);
    toast.success(`Leaderboard set to ${next}`);
  }

  async function handleTogglePause() {
    setBusy(true);
    const res = await setScoringPaused(eventId, !paused);
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setPaused(!paused);
    toast.success(!paused ? "Scoring paused" : "Scoring resumed");
  }

  return (
    <div className="bg-card border rounded-xl p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Visibility &amp; Pause Controls</h2>
          <p className="text-xs text-muted-foreground">
            Scoring pause, result visibility, and judge access are independent controls.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(["hidden", "live", "revealed"] as const).map((m) => (
            <Button
              key={m}
              size="sm"
              variant={mode === m ? "default" : "outline"}
              disabled={busy}
              onClick={() => handleModeChange(m)}
            >
              {m === "hidden" ? "Hide Results" : m === "live" ? "Live" : "Revealed"}
            </Button>
          ))}
          <Button
            size="sm"
            variant={paused ? "destructive" : "outline"}
            disabled={busy}
            onClick={handleTogglePause}
          >
            {paused ? "Resume Scoring" : "Pause Scoring"}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Users className="w-4 h-4 text-muted-foreground" />
          <span className="font-medium tabular-nums">
            {judgeCount} {judgeCount === 1 ? "judge" : "judges"}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            ({accountCount} jury {accountCount === 1 ? "account" : "accounts"})
          </span>
          {pendingCount > 0 && (
            <Badge variant="secondary" className="text-[10px] uppercase">
              {pendingCount} pending approval
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/admin/event/${eventId}/judges`}>
            <Button size="sm" variant="outline" className="cursor-pointer">
              Manage Judges
            </Button>
          </Link>
          <Link href={`/admin/event/${eventId}/qr`}>
            <Button size="sm" variant="ghost" className="cursor-pointer">
              Backup Invites &amp; QR
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
