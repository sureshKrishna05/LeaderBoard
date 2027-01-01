"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { updateLeaderboardMode } from "@/lib/actions/events";
import {
  approveJudge,
  createJudgeAccount,
  createJudgeInvite,
  reissueJudgeInvite,
  resetJudgePassword,
  revokeJudge,
  rotateSharedQrToken,
  setScoringPaused,
} from "@/lib/actions/judges";
import { toast } from "sonner";

interface JudgeItem {
  id: string;
  displayName: string;
  username?: string | null;
  hasPassword?: boolean;
  status: string;
  source: string;
  assignedStageIds: string[];
  createdAt: string;
}

function slugifyUsername(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function generateReadablePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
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
  const [acctName, setAcctName] = useState("");
  const [acctUsername, setAcctUsername] = useState("");
  const [acctUsernameEdited, setAcctUsernameEdited] = useState(false);
  const [acctPassword, setAcctPassword] = useState("");
  const [oneTimeLink, setOneTimeLink] = useState<string | null>(null);
  const [oneTimeCreds, setOneTimeCreds] = useState<{
    displayName: string;
    username: string;
    password: string;
    loginUrl: string;
  } | null>(null);
  const [resetTarget, setResetTarget] = useState<JudgeItem | null>(null);
  const [resetUsername, setResetUsername] = useState("");
  const [resetPassword, setResetPassword] = useState("");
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

  async function handleCreateAccount() {
    if (!acctName.trim() || !acctUsername.trim() || !acctPassword) return;
    setBusy(true);
    const res = await createJudgeAccount({
      eventId,
      displayName: acctName.trim(),
      username: acctUsername.trim().toLowerCase(),
      password: acctPassword,
    });
    setBusy(false);
    if (res.error || !res.judgeId || !res.username || !res.loginPath) {
      toast.error(res.error || "Could not create jury account");
      return;
    }
    const loginUrl = `${window.location.origin}${res.loginPath}`;
    setOneTimeCreds({
      displayName: res.displayName || acctName.trim(),
      username: res.username,
      password: acctPassword,
      loginUrl,
    });
    setJudges((prev) => [
      {
        id: res.judgeId!,
        displayName: res.displayName || acctName.trim(),
        username: res.username,
        hasPassword: true,
        status: "approved",
        source: "account",
        assignedStageIds: [],
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setAcctName("");
    setAcctUsername("");
    setAcctUsernameEdited(false);
    setAcctPassword("");
    toast.success("Jury account created — copy credentials now (shown once)");
  }

  async function handleResetPassword() {
    if (!resetTarget || !resetPassword) return;
    setBusy(true);
    const res = await resetJudgePassword({
      eventId,
      judgeId: resetTarget.id,
      username: resetTarget.username ? undefined : resetUsername.trim().toLowerCase(),
      password: resetPassword,
    });
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    const finalUsername = res.username || resetTarget.username || "";
    setOneTimeCreds({
      displayName: resetTarget.displayName,
      username: finalUsername,
      password: resetPassword,
      loginUrl: `${window.location.origin}/score/${eventId}`,
    });
    setJudges((prev) =>
      prev.map((j) =>
        j.id === resetTarget.id
          ? { ...j, username: finalUsername || j.username, hasPassword: true, status: "approved" }
          : j,
      ),
    );
    setResetTarget(null);
    setResetUsername("");
    setResetPassword("");
    toast.success("Password updated — old sessions signed out, scores preserved");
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

      {/* Create multi-device jury account */}
      <div className="border rounded-lg p-3.5 space-y-2.5 bg-muted/20">
        <div>
          <h3 className="text-sm font-semibold">Create Jury Account (Multi-Device Login)</h3>
          <p className="text-xs text-muted-foreground">
            Jury members sign in with username &amp; password on any device at{" "}
            <code className="bg-muted px-1 rounded">/score/{eventId}</code>.
            Scores stay linked to their unique database ID.
          </p>
        </div>
        <div className="grid sm:grid-cols-3 gap-2">
          <Input
            placeholder="Full name (e.g. Dr. Rao)"
            value={acctName}
            onChange={(e) => {
              const val = e.target.value;
              setAcctName(val);
              if (!acctUsernameEdited) setAcctUsername(slugifyUsername(val));
            }}
            maxLength={120}
          />
          <Input
            placeholder="Username (e.g. dr-rao)"
            value={acctUsername}
            onChange={(e) => {
              setAcctUsernameEdited(true);
              setAcctUsername(e.target.value.toLowerCase());
            }}
            maxLength={48}
          />
          <div className="flex gap-1.5">
            <Input
              placeholder="Password (min 8 chars)"
              value={acctPassword}
              onChange={(e) => setAcctPassword(e.target.value)}
              maxLength={128}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setAcctPassword(generateReadablePassword())}
            >
              Gen
            </Button>
          </div>
        </div>
        <Button
          size="sm"
          disabled={busy || !acctName.trim() || acctUsername.trim().length < 3 || acctPassword.length < 8}
          onClick={handleCreateAccount}
        >
          Create Jury Account
        </Button>
      </div>

      {oneTimeCreds && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 space-y-1.5 text-xs">
          <strong className="text-emerald-900">
            Jury credentials (shown once — copy and share now):
          </strong>
          <div className="bg-white border rounded p-2 font-mono space-y-0.5 break-all">
            <div>Login: {oneTimeCreds.loginUrl}</div>
            <div>Name: {oneTimeCreds.displayName}</div>
            <div>Username: {oneTimeCreds.username}</div>
            <div>Password: {oneTimeCreds.password}</div>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const text = `Jury Login (${oneTimeCreds.displayName})\nURL: ${oneTimeCreds.loginUrl}\nUsername: ${oneTimeCreds.username}\nPassword: ${oneTimeCreds.password}`;
                navigator.clipboard.writeText(text);
                toast.success("Credentials copied");
              }}
            >
              Copy All
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOneTimeCreds(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Invite creation (optional backup) */}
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
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{j.displayName}</span>
                  {j.username && (
                    <code className="text-[10px] px-1.5 py-0.5 rounded bg-muted">
                      @{j.username}
                    </code>
                  )}
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted uppercase">
                    {j.status}
                  </span>
                  <span className="text-[10px] text-muted-foreground">{j.source}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {j.status === "pending" && (
                    <Button size="sm" variant="outline" onClick={() => handleApprove(j.id)}>
                      Approve
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setResetTarget(j);
                      setResetUsername(j.username || slugifyUsername(j.displayName));
                      setResetPassword(generateReadablePassword());
                    }}
                  >
                    {j.hasPassword ? "Reset Password" : "Set Password"}
                  </Button>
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
          {resetTarget && (
            <div className="border rounded-lg p-3 bg-muted/30 space-y-2 text-xs">
              <div className="font-semibold">
                {resetTarget.hasPassword ? "Reset password" : "Set password"} for{" "}
                {resetTarget.displayName}
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                {!resetTarget.username && (
                  <Input
                    placeholder="Username (min 3 chars)"
                    value={resetUsername}
                    onChange={(e) => setResetUsername(e.target.value.toLowerCase())}
                    maxLength={48}
                  />
                )}
                <div className="flex gap-1.5">
                  <Input
                    placeholder="New password (min 8 chars)"
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    maxLength={128}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setResetPassword(generateReadablePassword())}
                  >
                    Gen
                  </Button>
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={
                    busy ||
                    resetPassword.length < 8 ||
                    (!resetTarget.username && resetUsername.trim().length < 3)
                  }
                  onClick={handleResetPassword}
                >
                  Save Password
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setResetTarget(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
