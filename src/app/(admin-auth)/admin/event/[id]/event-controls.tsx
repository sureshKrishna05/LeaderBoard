"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { updateLeaderboardMode } from "@/lib/actions/events";
import {
  approveJudge,
  createJudgeInvite,
  reissueJudgeInvite,
  revokeJudge,
  rotateSharedQrToken,
  setScoringPaused,
} from "@/lib/actions/judges";
import { toast } from "sonner";

interface JudgeItem {
  id: string;
  displayName: string;
  status: string;
  source: string;
  assignedStageIds: string[];
  createdAt: string;
}

export function EventControls({
  eventId,
  initialMode,
  initialPaused,
  initialJudges,
}: {
  eventId: string;
  initialMode: "hidden" | "live" | "revealed";
  initialPaused: boolean;
  initialJudges: JudgeItem[];
}) {
  const [mode, setMode] = useState(initialMode);
  const [paused, setPaused] = useState(initialPaused);
  const [judges, setJudges] = useState<JudgeItem[]>(initialJudges);
  const [newJudgeName, setNewJudgeName] = useState("");
  const [oneTimeLink, setOneTimeLink] = useState<string | null>(null);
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

  async function handleCreateInvite() {
    if (!newJudgeName.trim()) return;
    setBusy(true);
    const res = await createJudgeInvite({
      eventId,
      displayName: newJudgeName.trim(),
    });
    setBusy(false);
    if (res.error || !res.invitePath) {
      toast.error(res.error || "Could not create invite");
      return;
    }
    const url = `${window.location.origin}${res.invitePath}`;
    setOneTimeLink(url);
    setJudges((prev) => [
      {
        id: res.judgeId!,
        displayName: newJudgeName.trim(),
        status: "approved",
        source: "invite",
        assignedStageIds: [],
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setNewJudgeName("");
    toast.success("Invite created — copy it now (shown only once)");
  }

  async function handleRotateQr() {
    setBusy(true);
    const res = await rotateSharedQrToken(eventId);
    setBusy(false);
    if (res.error || !res.enrollmentPath) {
      toast.error(res.error || "Failed to rotate QR");
      return;
    }
    setOneTimeLink(`${window.location.origin}${res.enrollmentPath}`);
    toast.success("Shared QR rotated — previous link retired");
  }

  async function handleApprove(judgeId: string) {
    const res = await approveJudge(eventId, judgeId);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setJudges((prev) =>
      prev.map((j) => (j.id === judgeId ? { ...j, status: "approved" } : j)),
    );
    toast.success("Judge approved");
  }

  async function handleRevoke(judgeId: string) {
    const res = await revokeJudge(eventId, judgeId);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setJudges((prev) =>
      prev.map((j) => (j.id === judgeId ? { ...j, status: "revoked" } : j)),
    );
    toast.success("Judge & active sessions revoked");
  }

  async function handleReissue(judgeId: string) {
    const res = await reissueJudgeInvite(eventId, judgeId);
    if (res.error || !res.invitePath) {
      toast.error(res.error || "Could not reissue invite");
      return;
    }
    setOneTimeLink(`${window.location.origin}${res.invitePath}`);
    setJudges((prev) =>
      prev.map((j) => (j.id === judgeId ? { ...j, status: "approved" } : j)),
    );
    toast.success("New invite issued — copy it now (shown once)");
  }

  return (
    <div className="bg-card border rounded-xl p-5 shadow-sm space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Access, Visibility &amp; Pause Controls</h2>
          <p className="text-xs text-muted-foreground">
            Scoring pause, result visibility, and judge invitations are independent controls.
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

      {/* Invite creation */}
      <div className="flex flex-wrap gap-2 items-center">
        <Input
          placeholder="Assign judge name (creates 1-time invite)"
          value={newJudgeName}
          onChange={(e) => setNewJudgeName(e.target.value)}
          className="max-w-xs"
          maxLength={120}
        />
        <Button size="sm" disabled={busy || !newJudgeName.trim()} onClick={handleCreateInvite}>
          Create Invite
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={handleRotateQr}>
          Rotate Shared QR
        </Button>
      </div>

      {oneTimeLink && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-1 text-xs">
          <strong className="text-amber-900">
            Shown once only — copy this link now:
          </strong>
          <div className="flex gap-2 items-center">
            <code className="flex-1 break-all bg-white p-1.5 rounded border">
              {oneTimeLink}
            </code>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                navigator.clipboard.writeText(oneTimeLink);
                toast.success("Copied");
              }}
            >
              Copy
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOneTimeLink(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Judge list */}
      {judges.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
            Judges ({judges.length})
          </h3>
          <div className="divide-y border rounded-lg">
            {judges.map((j) => (
              <div
                key={j.id}
                className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-sm"
              >
                <div className="flex items-center gap-2">
                  <span className="font-medium">{j.displayName}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted uppercase">
                    {j.status}
                  </span>
                  <span className="text-[10px] text-muted-foreground">{j.source}</span>
                </div>
                <div className="flex gap-1.5">
                  {j.status === "pending" && (
                    <Button size="sm" variant="outline" onClick={() => handleApprove(j.id)}>
                      Approve
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => handleReissue(j.id)}>
                    Reissue Invite
                  </Button>
                  {j.status !== "revoked" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      onClick={() => handleRevoke(j.id)}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
