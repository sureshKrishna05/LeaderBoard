"use client";

import { useState } from "react";
import { Eye, EyeOff, Pause, Play, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { updateLeaderboardMode } from "@/lib/actions/events";
import { setScoringPaused } from "@/lib/actions/judges";
import { toast } from "sonner";

export function EventControls({
  eventId,
  initialMode,
  initialPaused,
}: {
  eventId: string;
  initialMode: "hidden" | "live" | "revealed";
  initialPaused: boolean;
  judgeCount?: number;
  pendingCount?: number;
  accountCount?: number;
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
    toast.success(`Leaderboard: ${next}`);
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
    <div className="bg-card border rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Results</p>
          <div className="flex gap-1 p-1 bg-muted rounded-lg">
            {(
              [
                { id: "hidden", label: "Hidden", Icon: EyeOff },
                { id: "live", label: "Live", Icon: Eye },
                { id: "revealed", label: "Final", Icon: Sparkles },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                disabled={busy}
                onClick={() => handleModeChange(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 ${
                  mode === id
                    ? "bg-background shadow-sm text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">Scoring Status</p>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
              paused
                ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                paused ? "bg-amber-500" : "bg-emerald-500 animate-pulse"
              }`}
            />
            {paused ? "Paused" : "Open"}
          </span>
          <Button
            size="sm"
            variant={paused ? "default" : "outline"}
            disabled={busy}
            onClick={handleTogglePause}
            className="cursor-pointer"
          >
            {paused ? (
              <>
                <Play className="w-3.5 h-3.5 mr-1.5" />
                Resume
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5 mr-1.5" />
                Pause
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
