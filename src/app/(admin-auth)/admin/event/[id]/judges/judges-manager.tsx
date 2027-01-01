"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Link2,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  approveJudge,
  createJudgeAccount,
  createJudgeInvite,
  reissueJudgeInvite,
  resetJudgePassword,
  revokeJudge,
  rotateSharedQrToken,
} from "@/lib/actions/judges";
import type { Stage } from "@/lib/schemas";

export interface JudgeItem {
  id: string;
  displayName: string;
  username?: string | null;
  hasPassword?: boolean;
  status: string;
  source: string;
  assignedStageIds: string[];
  createdAt: string;
}

type StatusFilter = "all" | "approved" | "pending" | "revoked";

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

function statusBadgeVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "approved") return "default";
  if (status === "pending") return "secondary";
  if (status === "revoked") return "destructive";
  return "outline";
}

function sourceLabel(source: string): string {
  if (source === "account") return "Jury Account";
  if (source === "invite") return "1-Time Invite";
  if (source === "shared_qr") return "Shared QR";
  return source;
}

export function JudgesManager({
  eventId,
  stages,
  initialJudges,
  scoreCounts = {},
  defaultBackupOpen = false,
}: {
  eventId: string;
  stages: Stage[];
  initialJudges: JudgeItem[];
  scoreCounts?: Record<string, number>;
  defaultBackupOpen?: boolean;
}) {
  const router = useRouter();
  const [judges, setJudges] = useState<JudgeItem[]>(initialJudges);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [backupOpen, setBackupOpen] = useState(defaultBackupOpen);
  const [busy, setBusy] = useState(false);

  // Create multi-device jury account state
  const [acctName, setAcctName] = useState("");
  const [acctUsername, setAcctUsername] = useState("");
  const [acctUsernameEdited, setAcctUsernameEdited] = useState(false);
  const [acctPassword, setAcctPassword] = useState("");
  const [acctStageIds, setAcctStageIds] = useState<string[]>([]);

  // Optional backup invite state
  const [newJudgeName, setNewJudgeName] = useState("");
  const [inviteStageIds, setInviteStageIds] = useState<string[]>([]);

  // One-time reveals
  const [oneTimeCreds, setOneTimeCreds] = useState<{
    displayName: string;
    username: string;
    password: string;
    loginUrl: string;
  } | null>(null);
  const [oneTimeLink, setOneTimeLink] = useState<{
    label: string;
    url: string;
  } | null>(null);

  // Password reset state
  const [resetTarget, setResetTarget] = useState<JudgeItem | null>(null);
  const [resetUsername, setResetUsername] = useState("");
  const [resetPassword, setResetPassword] = useState("");

  const stageNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of stages) map.set(s.id, s.name);
    return map;
  }, [stages]);

  const counts = useMemo(() => {
    let approved = 0;
    let pending = 0;
    let revoked = 0;
    let accounts = 0;
    for (const j of judges) {
      if (j.status === "approved") approved++;
      else if (j.status === "pending") pending++;
      else if (j.status === "revoked") revoked++;
      if (j.hasPassword || j.source === "account") accounts++;
    }
    return { total: judges.length, approved, pending, revoked, accounts };
  }, [judges]);

  const filteredJudges = useMemo(() => {
    const q = search.trim().toLowerCase();
    return judges.filter((j) => {
      if (statusFilter !== "all" && j.status !== statusFilter) return false;
      if (!q) return true;
      return (
        j.displayName.toLowerCase().includes(q) ||
        (j.username ?? "").toLowerCase().includes(q) ||
        j.source.toLowerCase().includes(q)
      );
    });
  }, [judges, search, statusFilter]);

  function toggleStage(list: string[], setList: (next: string[]) => void, stageId: string) {
    setList(list.includes(stageId) ? list.filter((id) => id !== stageId) : [...list, stageId]);
  }

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!acctName.trim() || acctUsername.trim().length < 3 || acctPassword.length < 8) return;
    setBusy(true);
    const res = await createJudgeAccount({
      eventId,
      displayName: acctName.trim(),
      username: acctUsername.trim().toLowerCase(),
      password: acctPassword,
      assignedStageIds: acctStageIds,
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
        assignedStageIds: acctStageIds,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setAcctName("");
    setAcctUsername("");
    setAcctUsernameEdited(false);
    setAcctPassword("");
    setAcctStageIds([]);
    toast.success("Jury account created — copy credentials now (shown once)");
    router.refresh();
  }

  async function handleResetPassword() {
    if (!resetTarget || resetPassword.length < 8) return;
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
    router.refresh();
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!newJudgeName.trim()) return;
    setBusy(true);
    const res = await createJudgeInvite({
      eventId,
      displayName: newJudgeName.trim(),
      assignedStageIds: inviteStageIds,
    });
    setBusy(false);
    if (res.error || !res.invitePath || !res.judgeId) {
      toast.error(res.error || "Could not create invite");
      return;
    }
    const url = `${window.location.origin}${res.invitePath}`;
    setOneTimeLink({ label: `Single-use invite for ${newJudgeName.trim()}`, url });
    setJudges((prev) => [
      {
        id: res.judgeId!,
        displayName: newJudgeName.trim(),
        status: "approved",
        source: "invite",
        assignedStageIds: inviteStageIds,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setNewJudgeName("");
    setInviteStageIds([]);
    toast.success("Invite created — copy it now (shown only once)");
    router.refresh();
  }

  async function handleRotateQr() {
    setBusy(true);
    const res = await rotateSharedQrToken(eventId);
    setBusy(false);
    if (res.error || !res.enrollmentPath) {
      toast.error(res.error || "Failed to rotate shared QR");
      return;
    }
    setOneTimeLink({
      label: "Shared enrollment QR link (requires your approval)",
      url: `${window.location.origin}${res.enrollmentPath}`,
    });
    toast.success("Shared QR rotated — previous link retired");
  }

  async function handleApprove(judgeId: string) {
    setBusy(true);
    const res = await approveJudge(eventId, judgeId);
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setJudges((prev) =>
      prev.map((j) => (j.id === judgeId ? { ...j, status: "approved" } : j)),
    );
    toast.success("Judge approved");
    router.refresh();
  }

  async function handleRevoke(judgeId: string) {
    setBusy(true);
    const res = await revokeJudge(eventId, judgeId);
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setJudges((prev) =>
      prev.map((j) => (j.id === judgeId ? { ...j, status: "revoked" } : j)),
    );
    toast.success("Judge & active sessions revoked");
    router.refresh();
  }

  async function handleReissue(judge: JudgeItem) {
    setBusy(true);
    const res = await reissueJudgeInvite(eventId, judge.id);
    setBusy(false);
    if (res.error || !res.invitePath) {
      toast.error(res.error || "Could not reissue invite");
      return;
    }
    setOneTimeLink({
      label: `Reissued single-use invite for ${judge.displayName}`,
      url: `${window.location.origin}${res.invitePath}`,
    });
    setJudges((prev) =>
      prev.map((j) => (j.id === judge.id ? { ...j, status: "approved" } : j)),
    );
    toast.success("New invite issued — copy it now (shown once)");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {/* Summary metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-card border rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Users className="w-3.5 h-3.5" />
            <span>Total Judges</span>
          </div>
          <p className="text-2xl font-semibold tabular-nums mt-1">{counts.total}</p>
        </div>
        <div className="bg-card border rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>Approved</span>
          </div>
          <p className="text-2xl font-semibold tabular-nums mt-1">{counts.approved}</p>
        </div>
        <div
          className={`border rounded-xl p-3.5 ${
            counts.pending > 0 ? "bg-amber-50/70 border-amber-300 dark:bg-amber-950/30 dark:border-amber-700" : "bg-card"
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldAlert className={`w-3.5 h-3.5 ${counts.pending > 0 ? "text-amber-600" : ""}`} />
            <span>Pending Approval</span>
          </div>
          <p className="text-2xl font-semibold tabular-nums mt-1">{counts.pending}</p>
        </div>
        <div className="bg-card border rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <KeyRound className="w-3.5 h-3.5" />
            <span>Jury Accounts</span>
          </div>
          <p className="text-2xl font-semibold tabular-nums mt-1">{counts.accounts}</p>
        </div>
      </div>

      {/* One-time reveals always visible above sections */}
      {oneTimeCreds && (
        <div className="bg-emerald-50 border border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-800 rounded-xl p-4 space-y-2 text-xs">
          <strong className="text-emerald-900 dark:text-emerald-200 block">
            Jury credentials (shown once — copy and share now):
          </strong>
          <div className="bg-background border rounded-lg p-3 font-mono space-y-1 break-all">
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
              <Copy className="w-3.5 h-3.5 mr-1.5" />
              Copy All
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOneTimeCreds(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {oneTimeLink && (
        <div className="bg-amber-50 border border-amber-200 dark:bg-amber-950/40 dark:border-amber-800 rounded-xl p-4 space-y-2 text-xs">
          <strong className="text-amber-900 dark:text-amber-200 block">
            {oneTimeLink.label} — shown once only:
          </strong>
          <div className="flex flex-wrap gap-2 items-center">
            <code className="flex-1 min-w-[200px] break-all bg-background p-2 rounded-lg border">
              {oneTimeLink.url}
            </code>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                navigator.clipboard.writeText(oneTimeLink.url);
                toast.success("Link copied");
              }}
            >
              <Copy className="w-3.5 h-3.5 mr-1.5" />
              Copy
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOneTimeLink(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Primary method: Create multi-device jury account */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="w-4 h-4" />
            Create Jury Account
          </CardTitle>
          <CardDescription>
            Recommended multi-device login. Judges sign in with username &amp; password at{" "}
            <code className="bg-muted px-1 py-0.5 rounded text-xs">/score/{eventId}</code>.
            Scores stay linked to their unique database ID across devices.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateAccount} className="space-y-3">
            <div className="grid sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="judge-display-name" className="text-xs">
                  Full Name
                </Label>
                <Input
                  id="judge-display-name"
                  placeholder="e.g. Dr. Rao"
                  value={acctName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAcctName(val);
                    if (!acctUsernameEdited) setAcctUsername(slugifyUsername(val));
                  }}
                  maxLength={120}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="judge-username" className="text-xs">
                  Username
                </Label>
                <Input
                  id="judge-username"
                  placeholder="e.g. dr-rao"
                  value={acctUsername}
                  onChange={(e) => {
                    setAcctUsernameEdited(true);
                    setAcctUsername(e.target.value.toLowerCase());
                  }}
                  maxLength={48}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="judge-password" className="text-xs">
                  Password (min 8 chars)
                </Label>
                <div className="flex gap-1.5">
                  <Input
                    id="judge-password"
                    placeholder="Enter or generate"
                    value={acctPassword}
                    onChange={(e) => setAcctPassword(e.target.value)}
                    maxLength={128}
                    required
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setAcctPassword(generateReadablePassword())}
                  >
                    Gen
                  </Button>
                </div>
              </div>
            </div>

            {stages.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs">
                  Assigned Stages{" "}
                  <span className="text-muted-foreground font-normal">
                    (optional — leave unselected for all stages)
                  </span>
                </Label>
                <div className="flex flex-wrap gap-1.5">
                  {stages.map((s) => {
                    const selected = acctStageIds.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleStage(acctStageIds, setAcctStageIds, s.id)}
                        className={`px-2.5 py-1 text-xs rounded-full border transition-colors cursor-pointer ${
                          selected
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-background text-muted-foreground border-input hover:border-primary/50"
                        }`}
                      >
                        {selected && "✓ "}
                        {s.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <Button
              type="submit"
              size="sm"
              disabled={
                busy ||
                !acctName.trim() ||
                acctUsername.trim().length < 3 ||
                acctPassword.length < 8
              }
            >
              <UserPlus className="w-3.5 h-3.5 mr-1.5" />
              Create Jury Account
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Optional backup access: Invites & Shared QR */}
      <Card>
        <CardHeader
          className="cursor-pointer select-none"
          onClick={() => setBackupOpen((prev) => !prev)}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Link2 className="w-4 h-4" />
                Optional Backup: Invites &amp; Shared QR
              </CardTitle>
              <CardDescription className="mt-1">
                Keep single-use invite links or a rotating shared QR link as backups when a judge
                cannot use username/password sign-in.
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={backupOpen ? "Collapse backup access" : "Expand backup access"}
            >
              {backupOpen ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </Button>
          </div>
        </CardHeader>
        {backupOpen && (
          <CardContent className="space-y-4 border-t pt-4">
            <form onSubmit={handleCreateInvite} className="space-y-3">
              <div className="flex flex-wrap gap-2 items-end">
                <div className="flex-1 min-w-[220px] space-y-1.5">
                  <Label htmlFor="invite-judge-name" className="text-xs">
                    Single-Use Invite Link
                  </Label>
                  <Input
                    id="invite-judge-name"
                    placeholder="Judge name (e.g. Guest Judge)"
                    value={newJudgeName}
                    onChange={(e) => setNewJudgeName(e.target.value)}
                    maxLength={120}
                  />
                </div>
                <Button type="submit" size="sm" disabled={busy || !newJudgeName.trim()}>
                  <Link2 className="w-3.5 h-3.5 mr-1.5" />
                  Create Invite
                </Button>
              </div>

              {stages.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {stages.map((s) => {
                    const selected = inviteStageIds.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleStage(inviteStageIds, setInviteStageIds, s.id)}
                        className={`px-2.5 py-1 text-xs rounded-full border transition-colors cursor-pointer ${
                          selected
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-background text-muted-foreground border-input hover:border-primary/50"
                        }`}
                      >
                        {selected && "✓ "}
                        {s.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </form>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t">
              <div className="space-y-0.5">
                <p className="text-sm font-medium flex items-center gap-1.5">
                  <QrCode className="w-3.5 h-3.5" />
                  Shared Enrollment QR Link
                </p>
                <p className="text-xs text-muted-foreground">
                  Rotating retires the previous shared link immediately. Judges who enroll via QR
                  appear as <strong>Pending Approval</strong> below.
                </p>
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={handleRotateQr}>
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                Rotate Shared QR
              </Button>
            </div>
          </CardContent>
        )}
      </Card>

      {/* Judge Roster */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Judge Roster ({filteredJudges.length})</CardTitle>
              <CardDescription>
                Approve pending QR enrollments, reset passwords, reissue backup invites, or revoke
                access.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "all", label: `All (${counts.total})` },
                  { id: "approved", label: `Approved (${counts.approved})` },
                  { id: "pending", label: `Pending (${counts.pending})` },
                  { id: "revoked", label: `Revoked (${counts.revoked})` },
                ] as const
              ).map((tab) => (
                <Button
                  key={tab.id}
                  type="button"
                  size="sm"
                  variant={statusFilter === tab.id ? "default" : "outline"}
                  onClick={() => setStatusFilter(tab.id)}
                >
                  {tab.label}
                </Button>
              ))}
            </div>
          </div>

          {judges.length > 0 && (
            <div className="relative mt-2">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                placeholder="Search by name, username, or source..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 h-9 text-sm"
              />
            </div>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {filteredJudges.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              {judges.length === 0
                ? "No judges registered yet. Create a jury account above or use an optional backup invite."
                : "No judges match the current filter."}
            </p>
          ) : (
            <div className="divide-y border rounded-xl overflow-hidden">
              {filteredJudges.map((j) => {
                const submitted = scoreCounts[j.id] || 0;
                const assignedNames = j.assignedStageIds
                  .map((sid) => stageNameById.get(sid))
                  .filter(Boolean);
                return (
                  <div
                    key={j.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-background hover:bg-muted/20 transition-colors"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-sm">{j.displayName}</span>
                        {j.username && (
                          <code className="text-[11px] px-1.5 py-0.5 rounded bg-muted">
                            @{j.username}
                          </code>
                        )}
                        <Badge variant={statusBadgeVariant(j.status)} className="uppercase text-[10px]">
                          {j.status}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                        <span>{sourceLabel(j.source)}</span>
                        <span className="tabular-nums">
                          {submitted} {submitted === 1 ? "score" : "scores"}
                        </span>
                        <span>
                          {assignedNames.length > 0
                            ? `Stages: ${assignedNames.join(", ")}`
                            : "All stages"}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {j.status === "pending" && (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => handleApprove(j.id)}
                        >
                          Approve
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setResetTarget(j);
                          setResetUsername(j.username || slugifyUsername(j.displayName));
                          setResetPassword(generateReadablePassword());
                        }}
                      >
                        {j.hasPassword ? "Reset Password" : "Set Password"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => handleReissue(j)}
                      >
                        Reissue Invite
                      </Button>
                      {j.status !== "revoked" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive"
                          disabled={busy}
                          onClick={() => handleRevoke(j.id)}
                        >
                          Revoke
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {resetTarget && (
            <div className="border rounded-xl p-4 bg-muted/30 space-y-3 text-xs">
              <div className="font-semibold text-sm">
                {resetTarget.hasPassword ? "Reset password" : "Set password"} for{" "}
                {resetTarget.displayName}
              </div>
              <p className="text-muted-foreground">
                Saving revokes existing active sessions for this judge while preserving all
                submitted scores.
              </p>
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
        </CardContent>
      </Card>
    </div>
  );
}
