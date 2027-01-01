"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  CheckCircle2,
  CheckSquare,
  Copy,
  ExternalLink,
  Layers,
  Link2,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  approveJudge,
  createJudgeAccount,
  createJudgeInvite,
  reissueJudgeInvite,
  resetJudgePassword,
  revokeJudge,
  rotateSharedQrToken,
} from "@/lib/actions/judges";
import {
  bulkSetJudgesPanels,
  setJudgePanels,
  swapJudgePanels,
} from "@/lib/actions/tracks";
import type { MappedPanel, MappedTrack } from "@/lib/queries";
import type { Stage } from "@/lib/schemas";

export interface JudgeItem {
  id: string;
  displayName: string;
  username?: string | null;
  hasPassword?: boolean;
  status: string;
  source: string;
  assignedStageIds: string[];
  assignedPanelIds: string[];
  assignedTrackIds: string[];
  createdAt: string;
}

export interface PanelProgressData {
  participantCountsByPanel: Record<string, number>;
  participantCountsByTrack: Record<string, number>;
  unassignedParticipantCount: number;
  totalParticipantCount: number;
  judgeScoredByPanel: Record<string, Record<string, number>>;
  judgeTotalScored: Record<string, number>;
}

type ActiveTab = "board" | "list" | "setup";
type ListFilter = "all" | "approved" | "pending" | "unassigned" | "revoked";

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
  if (source === "account") return "Account";
  if (source === "invite") return "Invite";
  if (source === "shared_qr") return "Shared QR";
  return source;
}

function CascadingTrackPanelPicker({
  tracks,
  panels,
  selectedPanelIds,
  onChange,
  participantCountsByPanel,
  judgeCountByPanel,
}: {
  tracks: MappedTrack[];
  panels: MappedPanel[];
  selectedPanelIds: string[];
  onChange: (nextPanelIds: string[]) => void;
  participantCountsByPanel: Record<string, number>;
  judgeCountByPanel: Map<string, number>;
}) {
  const [expandedTrackIds, setExpandedTrackIds] = useState<string[]>(() => {
    const activeTracks = new Set<string>();
    for (const p of panels) {
      if (selectedPanelIds.includes(p.id)) activeTracks.add(p.trackId);
    }
    if (activeTracks.size > 0) return Array.from(activeTracks);
    return tracks.length > 0 ? [tracks[0].id] : [];
  });

  if (tracks.length === 0) {
    return (
      <p className="text-xs text-muted-foreground bg-muted/40 border rounded-lg p-3">
        No tracks/panels created yet. Judge will be able to score all participants until tracks are
        configured.
      </p>
    );
  }

  function toggleTrack(trackId: string) {
    setExpandedTrackIds((prev) =>
      prev.includes(trackId) ? prev.filter((id) => id !== trackId) : [...prev, trackId],
    );
  }

  function togglePanel(panelId: string) {
    onChange(
      selectedPanelIds.includes(panelId)
        ? selectedPanelIds.filter((id) => id !== panelId)
        : [...selectedPanelIds, panelId],
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1.5">
        {tracks.map((t) => {
          const isOpen = expandedTrackIds.includes(t.id);
          const countSelected = panels.filter(
            (p) => p.trackId === t.id && selectedPanelIds.includes(p.id),
          ).length;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => toggleTrack(t.id)}
              className={`px-2.5 py-1 text-xs rounded-full border transition-colors cursor-pointer ${
                isOpen || countSelected > 0
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-background text-muted-foreground border-input hover:border-primary/50"
              }`}
            >
              {t.name}
              {countSelected > 0 ? ` (${countSelected})` : ""}
            </button>
          );
        })}
      </div>

      {expandedTrackIds.length > 0 && (
        <div className="space-y-2 border rounded-lg p-2.5 bg-muted/20">
          {tracks
            .filter((t) => expandedTrackIds.includes(t.id))
            .map((t) => {
              const tPanels = panels.filter((p) => p.trackId === t.id);
              return (
                <div key={t.id} className="space-y-1.5">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    {t.name}
                  </p>
                  {tPanels.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No panels in this track yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {tPanels.map((p) => {
                        const checked = selectedPanelIds.includes(p.id);
                        const teamCount = participantCountsByPanel[p.id] || 0;
                        const jCount = judgeCountByPanel.get(p.id) || 0;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => togglePanel(p.id)}
                            className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors cursor-pointer flex items-center gap-1.5 ${
                              checked
                                ? "bg-primary/10 border-primary text-foreground font-medium"
                                : "bg-background border-input text-muted-foreground hover:border-primary/50"
                            }`}
                          >
                            <span>{checked ? "✓" : "+"}</span>
                            <span>{p.name}</span>
                            <span className="text-xs opacity-75 tabular-nums">
                              ({teamCount}t · {jCount}j)
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      )}
    </div>
  );
}

const TRACK_ACCENTS = [
  { header: "bg-[#211e64] text-white", border: "border-l-4 border-l-[#211e64]", badge: "bg-white/15 text-white border border-white/25", btn: "border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white", ghost: "text-white/90 hover:bg-white/15 hover:text-white" },
  { header: "bg-[#2d5a9e] text-white", border: "border-l-4 border-l-[#2d5a9e]", badge: "bg-white/15 text-white border border-white/25", btn: "border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white", ghost: "text-white/90 hover:bg-white/15 hover:text-white" },
  { header: "bg-[#3b77b8] text-white", border: "border-l-4 border-l-[#3b77b8]", badge: "bg-white/15 text-white border border-white/25", btn: "border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white", ghost: "text-white/90 hover:bg-white/15 hover:text-white" },
  { header: "bg-[#193066] text-white", border: "border-l-4 border-l-[#193066]", badge: "bg-white/15 text-white border border-white/25", btn: "border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white", ghost: "text-white/90 hover:bg-white/15 hover:text-white" },
] as const;

export function JudgesManager({
  eventId,
  stages,
  tracks,
  panels,
  initialJudges,
  progress,
  defaultTab = "board",
  defaultBackupOpen = false,
}: {
  eventId: string;
  stages: Stage[];
  tracks: MappedTrack[];
  panels: MappedPanel[];
  initialJudges: JudgeItem[];
  progress: PanelProgressData;
  defaultTab?: ActiveTab;
  defaultBackupOpen?: boolean;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    defaultBackupOpen ? "setup" : defaultTab,
  );
  const [judges, setJudges] = useState<JudgeItem[]>(initialJudges);
  const [busy, setBusy] = useState(false);

  // List tab filters & bulk selection
  const [search, setSearch] = useState("");
  const [listFilter, setListFilter] = useState<ListFilter>("all");
  const [trackFilter, setTrackFilter] = useState<string>("all");
  const [selectedJudgeIds, setSelectedJudgeIds] = useState<Set<string>>(new Set());
  const [bulkPanelOpen, setBulkPanelOpen] = useState(false);
  const [bulkPanelIds, setBulkPanelIds] = useState<string[]>([]);

  // Slide-over Add Judge Drawer
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState<"account" | "invite">("account");
  const [acctName, setAcctName] = useState("");
  const [acctUsername, setAcctUsername] = useState("");
  const [acctUsernameEdited, setAcctUsernameEdited] = useState(false);
  const [acctPassword, setAcctPassword] = useState("");
  const [acctStageIds, setAcctStageIds] = useState<string[]>([]);
  const [acctPanelIds, setAcctPanelIds] = useState<string[]>([]);

  // Move / Swap Dialog
  const [shuffleTarget, setShuffleTarget] = useState<JudgeItem | null>(null);
  const [shuffleMode, setShuffleMode] = useState<"move" | "swap">("move");
  const [movePanelIds, setMovePanelIds] = useState<string[]>([]);
  const [swapWithJudgeId, setSwapWithJudgeId] = useState<string>("");

  // Assign existing judge to a specific panel quick dialog
  const [assignPanelTarget, setAssignPanelTarget] = useState<MappedPanel | null>(null);
  const [assignJudgeId, setAssignJudgeId] = useState("");

  // Reset password dialog
  const [resetTarget, setResetTarget] = useState<JudgeItem | null>(null);
  const [resetUsername, setResetUsername] = useState("");
  const [resetPassword, setResetPassword] = useState("");

  // Backup invite form in Setup tab
  const [backupInviteName, setBackupInviteName] = useState("");
  const [backupInvitePanelIds, setBackupInvitePanelIds] = useState<string[]>([]);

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

  const trackById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const panelById = useMemo(() => new Map(panels.map((p) => [p.id, p])), [panels]);

  const panelsByTrack = useMemo(() => {
    const map = new Map<string, MappedPanel[]>();
    for (const t of tracks) map.set(t.id, []);
    for (const p of panels) {
      const list = map.get(p.trackId) || [];
      list.push(p);
      map.set(p.trackId, list);
    }
    return map;
  }, [tracks, panels]);

  const judgesByPanel = useMemo(() => {
    const map = new Map<string, JudgeItem[]>();
    for (const p of panels) map.set(p.id, []);
    for (const j of judges) {
      if (j.status === "revoked") continue;
      for (const pid of j.assignedPanelIds) {
        const list = map.get(pid) || [];
        list.push(j);
        map.set(pid, list);
      }
    }
    return map;
  }, [panels, judges]);

  const judgeCountByPanel = useMemo(() => {
    const map = new Map<string, number>();
    for (const [pid, list] of judgesByPanel.entries()) map.set(pid, list.length);
    return map;
  }, [judgesByPanel]);

  const stats = useMemo(() => {
    let approved = 0;
    let pending = 0;
    let revoked = 0;
    let unassigned = 0;
    for (const j of judges) {
      if (j.status === "approved") approved++;
      else if (j.status === "pending") pending++;
      else if (j.status === "revoked") revoked++;
      if (j.status !== "revoked" && j.assignedPanelIds.length === 0) unassigned++;
    }

    // Estimate overall panel completion %
    let totalExpected = 0;
    let totalDone = 0;
    for (const p of panels) {
      const teams = progress.participantCountsByPanel[p.id] || 0;
      const pJudges = judgesByPanel.get(p.id) || [];
      totalExpected += teams * pJudges.length;
      for (const j of pJudges) {
        totalDone += progress.judgeScoredByPanel[p.id]?.[j.id] || 0;
      }
    }

    return {
      total: judges.length,
      approved,
      pending,
      revoked,
      unassigned,
      totalDone,
      totalExpected,
    };
  }, [judges, panels, judgesByPanel, progress]);

  const pendingJudges = useMemo(
    () => judges.filter((j) => j.status === "pending"),
    [judges],
  );
  const unassignedJudges = useMemo(
    () => judges.filter((j) => j.status === "approved" && j.assignedPanelIds.length === 0),
    [judges],
  );

  const filteredJudges = useMemo(() => {
    const q = search.trim().toLowerCase();
    return judges.filter((j) => {
      if (listFilter === "approved" && j.status !== "approved") return false;
      if (listFilter === "pending" && j.status !== "pending") return false;
      if (listFilter === "revoked" && j.status !== "revoked") return false;
      if (listFilter === "unassigned" && (j.status === "revoked" || j.assignedPanelIds.length > 0))
        return false;
      if (trackFilter !== "all" && !j.assignedTrackIds.includes(trackFilter)) return false;
      if (!q) return true;
      const panelNames = j.assignedPanelIds
        .map((pid) => {
          const pnl = panelById.get(pid);
          if (!pnl) return "";
          return `${trackById.get(pnl.trackId)?.name || ""} ${pnl.name}`;
        })
        .join(" ")
        .toLowerCase();
      return (
        j.displayName.toLowerCase().includes(q) ||
        (j.username ?? "").toLowerCase().includes(q) ||
        panelNames.includes(q)
      );
    });
  }, [judges, listFilter, trackFilter, search, panelById, trackById]);

  function deriveTrackIds(panelIds: string[]): string[] {
    const set = new Set<string>();
    for (const pid of panelIds) {
      const p = panelById.get(pid);
      if (p) set.add(p.trackId);
    }
    return Array.from(set);
  }

  function copyUrl(path: string, label: string) {
    navigator.clipboard.writeText(`${window.location.origin}${path}`);
    toast.success(`${label} link copied`);
  }

  function openAddDrawer(preselectedPanelIds: string[] = []) {
    setAcctPanelIds(preselectedPanelIds);
    setAcctPassword(generateReadablePassword());
    setAddOpen(true);
  }

  function openShuffle(judge: JudgeItem, mode: "move" | "swap" = "move") {
    setShuffleTarget(judge);
    setShuffleMode(mode);
    setMovePanelIds(judge.assignedPanelIds);
    setSwapWithJudgeId("");
  }

  function toggleStage(stageId: string) {
    setAcctStageIds((prev) =>
      prev.includes(stageId) ? prev.filter((id) => id !== stageId) : [...prev, stageId],
    );
  }

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!acctName.trim()) return;

    if (addMode === "invite") {
      setBusy(true);
      const res = await createJudgeInvite({
        eventId,
        displayName: acctName.trim(),
        assignedStageIds: acctStageIds,
        assignedPanelIds: acctPanelIds,
      });
      setBusy(false);
      if (res.error || !res.invitePath || !res.judgeId) {
        toast.error(res.error || "Could not create invite");
        return;
      }
      setOneTimeLink({
        label: `Single-use invite for ${acctName.trim()}`,
        url: `${window.location.origin}${res.invitePath}`,
      });
      setJudges((prev) => [
        {
          id: res.judgeId!,
          displayName: acctName.trim(),
          status: "approved",
          source: "invite",
          assignedStageIds: acctStageIds,
          assignedPanelIds: acctPanelIds,
          assignedTrackIds: deriveTrackIds(acctPanelIds),
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      setAcctName("");
      setAcctStageIds([]);
      toast.success("Backup invite created — copy it now (shown once)");
      router.refresh();
      return;
    }

    if (acctUsername.trim().length < 3 || acctPassword.length < 8) return;
    setBusy(true);
    const res = await createJudgeAccount({
      eventId,
      displayName: acctName.trim(),
      username: acctUsername.trim().toLowerCase(),
      password: acctPassword,
      assignedStageIds: acctStageIds,
      assignedPanelIds: acctPanelIds,
    });
    setBusy(false);
    if (res.error || !res.judgeId || !res.username || !res.loginPath) {
      toast.error(res.error || "Could not create jury account");
      return;
    }
    setOneTimeCreds({
      displayName: res.displayName || acctName.trim(),
      username: res.username,
      password: acctPassword,
      loginUrl: `${window.location.origin}${res.loginPath}`,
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
        assignedPanelIds: acctPanelIds,
        assignedTrackIds: deriveTrackIds(acctPanelIds),
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setAcctName("");
    setAcctUsername("");
    setAcctUsernameEdited(false);
    setAcctPassword(generateReadablePassword());
    toast.success("Jury account created — copy credentials now (shown once)");
    router.refresh();
  }

  async function handleMoveConfirm() {
    if (!shuffleTarget) return;
    setBusy(true);
    const res = await setJudgePanels({
      eventId,
      judgeId: shuffleTarget.id,
      panelIds: movePanelIds,
    });
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    const nextTracks = deriveTrackIds(movePanelIds);
    setJudges((prev) =>
      prev.map((j) =>
        j.id === shuffleTarget.id
          ? { ...j, assignedPanelIds: movePanelIds, assignedTrackIds: nextTracks }
          : j,
      ),
    );
    toast.success(`${shuffleTarget.displayName} moved (past scores preserved)`);
    setShuffleTarget(null);
    router.refresh();
  }

  async function handleSwapConfirm() {
    if (!shuffleTarget || !swapWithJudgeId) return;
    const other = judges.find((j) => j.id === swapWithJudgeId);
    if (!other) return;

    setBusy(true);
    const res = await swapJudgePanels({
      eventId,
      judgeAId: shuffleTarget.id,
      judgeBId: other.id,
    });
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setJudges((prev) =>
      prev.map((j) => {
        if (j.id === shuffleTarget.id) {
          return {
            ...j,
            assignedPanelIds: other.assignedPanelIds,
            assignedTrackIds: other.assignedTrackIds,
          };
        }
        if (j.id === other.id) {
          return {
            ...j,
            assignedPanelIds: shuffleTarget.assignedPanelIds,
            assignedTrackIds: shuffleTarget.assignedTrackIds,
          };
        }
        return j;
      }),
    );
    toast.success(`Swapped panels between ${shuffleTarget.displayName} and ${other.displayName}`);
    setShuffleTarget(null);
    router.refresh();
  }

  async function handleQuickAssignToPanel() {
    if (!assignPanelTarget || !assignJudgeId) return;
    const judge = judges.find((j) => j.id === assignJudgeId);
    if (!judge) return;
    const nextPanelIds = Array.from(new Set([...judge.assignedPanelIds, assignPanelTarget.id]));

    setBusy(true);
    const res = await setJudgePanels({
      eventId,
      judgeId: judge.id,
      panelIds: nextPanelIds,
    });
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setJudges((prev) =>
      prev.map((j) =>
        j.id === judge.id
          ? {
              ...j,
              assignedPanelIds: nextPanelIds,
              assignedTrackIds: deriveTrackIds(nextPanelIds),
            }
          : j,
      ),
    );
    toast.success(`${judge.displayName} assigned to ${assignPanelTarget.name}`);
    setAssignPanelTarget(null);
    setAssignJudgeId("");
    router.refresh();
  }

  async function handleBulkAssignJudges() {
    if (selectedJudgeIds.size === 0) return;
    const ids = Array.from(selectedJudgeIds);
    setBusy(true);
    const res = await bulkSetJudgesPanels({
      eventId,
      judgeIds: ids,
      panelIds: bulkPanelIds,
    });
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    const idSet = new Set(ids);
    const nextTracks = deriveTrackIds(bulkPanelIds);
    setJudges((prev) =>
      prev.map((j) =>
        idSet.has(j.id)
          ? { ...j, assignedPanelIds: bulkPanelIds, assignedTrackIds: nextTracks }
          : j,
      ),
    );
    setSelectedJudgeIds(new Set());
    setBulkPanelOpen(false);
    toast.success(`Updated panels for ${res.updatedJudges} judge(s)`);
    router.refresh();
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

  async function handleCreateBackupInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!backupInviteName.trim()) return;
    setBusy(true);
    const res = await createJudgeInvite({
      eventId,
      displayName: backupInviteName.trim(),
      assignedPanelIds: backupInvitePanelIds,
    });
    setBusy(false);
    if (res.error || !res.invitePath || !res.judgeId) {
      toast.error(res.error || "Could not create invite");
      return;
    }
    setOneTimeLink({
      label: `Single-use invite for ${backupInviteName.trim()}`,
      url: `${window.location.origin}${res.invitePath}`,
    });
    setJudges((prev) => [
      {
        id: res.judgeId!,
        displayName: backupInviteName.trim(),
        status: "approved",
        source: "invite",
        assignedStageIds: [],
        assignedPanelIds: backupInvitePanelIds,
        assignedTrackIds: deriveTrackIds(backupInvitePanelIds),
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setBackupInviteName("");
    setBackupInvitePanelIds([]);
    toast.success("Invite created — copy it now (shown once)");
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

  function renderOneTimeBanners() {
    return (
      <>
        {oneTimeCreds && (
          <div className="bg-emerald-50 border border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-800 rounded-xl p-3.5 space-y-2 text-xs">
            <strong className="text-emerald-900 dark:text-emerald-200 block">
              Jury credentials (shown once — copy and share now):
            </strong>
            <div className="bg-background border rounded-lg p-2.5 font-mono space-y-0.5 break-all">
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
          <div className="bg-amber-50 border border-amber-200 dark:bg-amber-950/40 dark:border-amber-800 rounded-xl p-3.5 space-y-2 text-xs">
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
      </>
    );
  }

  return (
    <div className="space-y-5">
      {/* Compact top KPI bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-card border rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Users className="w-3.5 h-3.5" />
            <span>Judges</span>
          </div>
          <p className="text-2xl font-semibold tabular-nums mt-1">{stats.total}</p>
        </div>

        <div
          className={`border rounded-xl p-3.5 ${
            stats.pending > 0
              ? "bg-amber-50/70 border-amber-300 dark:bg-amber-950/30 dark:border-amber-700"
              : "bg-card"
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldAlert className={`w-3.5 h-3.5 ${stats.pending > 0 ? "text-amber-600" : ""}`} />
            <span>Pending</span>
          </div>
          <p className="text-2xl font-semibold tabular-nums mt-1">{stats.pending}</p>
        </div>

        <div className="bg-card border rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Layers className="w-3.5 h-3.5" />
            <span>Tracks · Panels</span>
          </div>
          <p className="text-2xl font-semibold tabular-nums mt-1">
            {tracks.length} · {panels.length}
          </p>
        </div>

        <div className="bg-card border rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>Panel Progress</span>
          </div>
          <p className="text-2xl font-semibold tabular-nums mt-1">
            {stats.totalExpected > 0
              ? `${Math.round((stats.totalDone / stats.totalExpected) * 100)}%`
              : "—"}
          </p>
          {stats.totalExpected > 0 && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {stats.totalDone} / {stats.totalExpected} evaluations
            </p>
          )}
        </div>
      </div>

      {/* Sticky control strip for rapid live ops */}
      <div className="sticky top-14 z-30 -mx-4 px-4 sm:-mx-6 sm:px-6 py-2.5 bg-background/90 backdrop-blur-md border-b flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex gap-1 p-1 bg-muted rounded-lg">
          {(
            [
              { id: "board", label: "Live Board" },
              { id: "list", label: `Judges (${judges.length})` },
              { id: "setup", label: "Backup" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === t.id
                  ? "bg-background shadow-sm text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <Link href={`/event/${eventId}/leaderboard`} target="_blank">
            <Button size="sm" variant="outline" className="min-h-[36px] cursor-pointer">
              Leaderboard
              <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
            </Button>
          </Link>
          <Link href={`/admin/event/${eventId}/tracks`}>
            <Button size="sm" variant="outline" className="min-h-[36px] cursor-pointer">
              <Layers className="w-3.5 h-3.5 mr-1.5" />
              Tracks
            </Button>
          </Link>
          <Button size="sm" onClick={() => openAddDrawer()} className="min-h-[36px] cursor-pointer">
            <UserPlus className="w-3.5 h-3.5 mr-1.5" />
            Add Judge
          </Button>
        </div>
      </div>

      {/* One-time reveals always stay visible */}
      {renderOneTimeBanners()}

      {/* Pending approvals strip (shown immediately whenever any QR request is waiting) */}
      {pendingJudges.length > 0 && activeTab !== "setup" && (
        <div className="border border-amber-300 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-700 rounded-xl p-3.5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
            <ShieldAlert className="w-4 h-4" />
            <span>Pending Approvals ({pendingJudges.length})</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {pendingJudges.map((j) => (
              <div
                key={j.id}
                className="flex items-center gap-2 bg-background border rounded-lg px-2.5 py-1.5 text-xs"
              >
                <span className="font-medium">{j.displayName}</span>
                <Button size="sm" disabled={busy} onClick={() => handleApprove(j.id)}>
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  disabled={busy}
                  onClick={() => handleRevoke(j.id)}
                >
                  Revoke
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ────────── TAB 1: LIVE BOARD ────────── */}
      {activeTab === "board" && (
        <div className="space-y-6">
          {tracks.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center space-y-3">
                <p className="text-sm text-muted-foreground">
                  No tracks or panels configured yet. Create Track A, Track B, and panels to use the
                  Live Board — or manage judges directly in the Judge List tab.
                </p>
                <div className="flex justify-center gap-2">
                  <Link href={`/admin/event/${eventId}/tracks`}>
                    <Button size="sm">
                      <Layers className="w-3.5 h-3.5 mr-1.5" />
                      Set Up Tracks &amp; Panels
                    </Button>
                  </Link>
                  <Button size="sm" variant="outline" onClick={() => setActiveTab("list")}>
                    Open Judge List
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            tracks.map((track, trackIdx) => {
              const tPanels = panelsByTrack.get(track.id) || [];
              const tTeams = progress.participantCountsByTrack[track.id] || 0;
              const accent = TRACK_ACCENTS[trackIdx % TRACK_ACCENTS.length];
              const trackLbPath = `/event/${eventId}/leaderboard?track=${encodeURIComponent(track.id)}`;

              return (
                <div key={track.id} className={`rounded-xl border bg-card/60 overflow-hidden ${accent.border}`}>
                  <div className={`px-4 py-3 flex flex-wrap items-center justify-between gap-2 ${accent.header}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base sm:text-lg font-semibold text-white">{track.name}</h3>
                      <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium tabular-nums ${accent.badge}`}>
                        {tPanels.length} {tPanels.length === 1 ? "panel" : "panels"}
                      </span>
                      <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium tabular-nums ${accent.badge}`}>
                        {tTeams} {tTeams === 1 ? "team" : "teams"}
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        className={accent.ghost}
                        onClick={() => copyUrl(trackLbPath, `${track.name} Leaderboard`)}
                      >
                        <Copy className="w-3.5 h-3.5 mr-1" />
                        Copy Link
                      </Button>
                      <Link href={trackLbPath} target="_blank">
                        <Button size="sm" variant="outline" className={accent.btn}>
                          Track Leaderboard
                          <ExternalLink className="w-3.5 h-3.5 ml-1" />
                        </Button>
                      </Link>
                    </div>
                  </div>

                  <div className="p-4">
                  {tPanels.length === 0 ? (
                    <div className="border border-dashed rounded-xl p-5 text-sm text-muted-foreground flex items-center justify-between gap-2">
                      <span>No panels added in {track.name} yet.</span>
                      <Link href={`/admin/event/${eventId}/tracks`}>
                        <Button size="sm" variant="outline">
                          Add Panels
                        </Button>
                      </Link>
                    </div>
                  ) : (
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {tPanels.map((panel) => {
                        const teams = progress.participantCountsByPanel[panel.id] || 0;
                        const pJudges = judgesByPanel.get(panel.id) || [];
                        const expected = teams * pJudges.length;
                        const done = pJudges.reduce(
                          (sum, j) => sum + (progress.judgeScoredByPanel[panel.id]?.[j.id] || 0),
                          0,
                        );
                        const pct = expected > 0 ? Math.min(100, Math.round((done / expected) * 100)) : 0;
                        const needsJudge = pJudges.length === 0;
                        const barColor =
                          pct >= 80
                            ? "bg-emerald-500"
                            : pct >= 40
                              ? "bg-primary"
                              : "bg-amber-500";
                        const panelLbPath = `/event/${eventId}/leaderboard?track=${encodeURIComponent(track.id)}&panel=${encodeURIComponent(panel.id)}`;

                        return (
                          <div
                            key={panel.id}
                            className={`bg-card border rounded-xl p-4 space-y-3 flex flex-col transition-colors ${
                              needsJudge
                                ? "border-rose-300 bg-rose-50/40 dark:border-rose-800 dark:bg-rose-950/20"
                                : "hover:border-primary/30"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    needsJudge
                                      ? "bg-rose-500"
                                      : pct >= 80
                                        ? "bg-emerald-500"
                                        : pct >= 40
                                          ? "bg-primary"
                                          : "bg-amber-500"
                                  }`}
                                />
                                <div className="min-w-0">
                                  <p className="font-semibold text-sm truncate">{panel.name}</p>
                                  <p className="text-xs text-muted-foreground tabular-nums">
                                    {panel.maxCapacity !== null
                                      ? `${teams}/${panel.maxCapacity} teams`
                                      : `${teams} teams`}
                                    {" · "}
                                    {pJudges.length} {pJudges.length === 1 ? "judge" : "judges"}
                                  </p>
                                </div>
                              </div>
                              <div className="flex gap-1 shrink-0">
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  className="cursor-pointer"
                                  aria-label={`Copy ${panel.name} leaderboard link`}
                                  onClick={() =>
                                    copyUrl(panelLbPath, `${track.name} · ${panel.name}`)
                                  }
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </Button>
                                <Link
                                  href={panelLbPath}
                                  target="_blank"
                                  aria-label={`Open ${panel.name} leaderboard`}
                                >
                                  <Button size="icon-sm" variant="ghost" className="cursor-pointer">
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </Button>
                                </Link>
                              </div>
                            </div>

                            {/* Visual progress bar */}
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-xs font-medium tabular-nums">
                                <span className="text-muted-foreground">
                                  {expected > 0 ? `${done}/${expected}` : "No scores yet"}
                                </span>
                                <span>{expected > 0 ? `${pct}%` : "—"}</span>
                              </div>
                              <div className="h-2 rounded-full bg-muted overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>

                            {/* Assigned judges list */}
                            <div className="space-y-1.5 flex-1">
                              {pJudges.length === 0 ? (
                                <p className="text-xs font-medium text-rose-600 dark:text-rose-400 py-1">
                                  Needs a judge
                                </p>
                              ) : (
                                pJudges.map((j) => {
                                  const jDone = progress.judgeScoredByPanel[panel.id]?.[j.id] || 0;
                                  return (
                                    <div
                                      key={j.id}
                                      className="flex items-center justify-between gap-2 text-xs bg-muted/50 rounded-lg px-2.5 py-2"
                                    >
                                      <span className="font-medium truncate">{j.displayName}</span>
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <span className="tabular-nums text-muted-foreground">
                                          {jDone}/{teams}
                                        </span>
                                        <Button
                                          size="icon-sm"
                                          variant="ghost"
                                          className="h-7 w-7 cursor-pointer"
                                          aria-label={`Move or swap ${j.displayName}`}
                                          title="Move / Swap"
                                          onClick={() => openShuffle(j, "move")}
                                        >
                                          <ArrowLeftRight className="w-3.5 h-3.5" />
                                        </Button>
                                      </div>
                                    </div>
                                  );
                                })
                              )}
                            </div>

                            <div className="flex gap-1.5 pt-2 border-t">
                              <Button
                                size="sm"
                                variant="outline"
                                className="flex-1 min-h-[36px] cursor-pointer"
                                onClick={() => {
                                  setAssignPanelTarget(panel);
                                  setAssignJudgeId("");
                                }}
                              >
                                Assign
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="min-h-[36px] cursor-pointer"
                                onClick={() => openAddDrawer([panel.id])}
                              >
                                + New
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  </div>
                </div>
              );
            })
          )}

          {/* Unassigned judges strip */}
          {unassignedJudges.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">
                  Unassigned Judges ({unassignedJudges.length})
                </CardTitle>
                <CardDescription>
                  These approved judges do not have a panel yet. Click Move to assign them.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {unassignedJudges.map((j) => (
                  <div
                    key={j.id}
                    className="flex items-center gap-2 border rounded-lg px-2.5 py-1.5 text-xs bg-muted/20"
                  >
                    <span className="font-medium">{j.displayName}</span>
                    {j.username && (
                      <code className="text-xs text-muted-foreground">@{j.username}</code>
                    )}
                    <Button size="sm" variant="outline" onClick={() => openShuffle(j, "move")}>
                      Assign
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ────────── TAB 2: JUDGE LIST ────────── */}
      {activeTab === "list" && (
        <Card>
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  placeholder="Search name, username, track, or panel..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 h-9 text-sm"
                />
              </div>
              {tracks.length > 0 && (
                <select
                  value={trackFilter}
                  onChange={(e) => setTrackFilter(e.target.value)}
                  className="h-9 rounded-md border bg-background px-2.5 text-xs"
                >
                  <option value="all">All Tracks</option>
                  {tracks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "all", label: `All (${stats.total})` },
                    { id: "approved", label: `Approved (${stats.approved})` },
                    { id: "pending", label: `Pending (${stats.pending})` },
                    { id: "unassigned", label: `Unassigned (${stats.unassigned})` },
                    { id: "revoked", label: `Revoked (${stats.revoked})` },
                  ] as const
                ).map((pill) => (
                  <Button
                    key={pill.id}
                    size="sm"
                    variant={listFilter === pill.id ? "default" : "outline"}
                    onClick={() => setListFilter(pill.id)}
                  >
                    {pill.label}
                  </Button>
                ))}
              </div>

              {selectedJudgeIds.size > 0 && (
                <Button size="sm" onClick={() => { setBulkPanelIds([]); setBulkPanelOpen(true); }}>
                  <ArrowLeftRight className="w-3.5 h-3.5 mr-1.5" />
                  Assign {selectedJudgeIds.size} Selected
                </Button>
              )}
            </div>
          </CardHeader>

          <CardContent>
            {filteredJudges.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">
                No judges match the current filter.
              </p>
            ) : (
              <div className="divide-y border rounded-xl overflow-hidden">
                {filteredJudges.map((j) => {
                  const selected = selectedJudgeIds.has(j.id);
                  const scoredTotal = progress.judgeTotalScored[j.id] || 0;
                  return (
                    <div
                      key={j.id}
                      className={`flex flex-wrap items-center justify-between gap-3 p-3 text-sm transition-colors ${
                        selected ? "bg-primary/5" : "bg-background hover:bg-muted/20"
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <button
                          type="button"
                          className="mt-0.5 cursor-pointer"
                          onClick={() =>
                            setSelectedJudgeIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(j.id)) next.delete(j.id);
                              else next.add(j.id);
                              return next;
                            })
                          }
                          aria-label={`Select ${j.displayName}`}
                        >
                          {selected ? (
                            <CheckSquare className="w-4 h-4 text-primary" />
                          ) : (
                            <Square className="w-4 h-4 text-muted-foreground" />
                          )}
                        </button>

                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{j.displayName}</span>
                            {j.username && (
                              <code className="text-xs px-1.5 py-0.5 rounded bg-muted">
                                @{j.username}
                              </code>
                            )}
                            <Badge variant={statusBadgeVariant(j.status)} className="uppercase text-xs">
                              {j.status}
                            </Badge>
                            <span className="text-xs text-muted-foreground">
                              {sourceLabel(j.source)} · {scoredTotal} scored
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {j.assignedPanelIds.length === 0 ? (
                              <Badge variant="secondary" className="text-xs">
                                Unassigned
                              </Badge>
                            ) : (
                              j.assignedPanelIds.map((pid) => {
                                const pnl = panelById.get(pid);
                                if (!pnl) return null;
                                const trk = trackById.get(pnl.trackId);
                                return (
                                  <Badge key={pid} variant="outline" className="text-xs">
                                    {trk ? `${trk.name} · ` : ""}
                                    {pnl.name}
                                  </Badge>
                                );
                              })
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {j.status === "pending" && (
                          <Button size="sm" disabled={busy} onClick={() => handleApprove(j.id)}>
                            Approve
                          </Button>
                        )}
                        {j.status !== "revoked" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openShuffle(j, "move")}
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5 mr-1" />
                            Move / Swap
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
                        <Button size="sm" variant="ghost" onClick={() => handleReissue(j)}>
                          Invite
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
          </CardContent>
        </Card>
      )}

      {/* ────────── TAB 3: SETUP / BACKUP ────────── */}
      {activeTab === "setup" && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Layers className="w-4 h-4" />
                Tracks, Panels &amp; Student Distribution
              </CardTitle>
              <CardDescription>
                Configure Track A to N, panel limits, bulk student assignments, and auto-distribution
                on the dedicated Tracks &amp; Panels page.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Link href={`/admin/event/${eventId}/tracks`}>
                <Button size="sm">Open Tracks &amp; Panels Manager</Button>
              </Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Link2 className="w-4 h-4" />
                Optional Backup: Single-Use Invites
              </CardTitle>
              <CardDescription>
                Backup access method when a judge cannot use username/password login.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreateBackupInvite} className="space-y-3">
                <div className="flex flex-wrap gap-2 items-end">
                  <div className="flex-1 min-w-[220px] space-y-1.5">
                    <Label className="text-xs">Judge Name</Label>
                    <Input
                      placeholder="e.g. Guest Judge"
                      value={backupInviteName}
                      onChange={(e) => setBackupInviteName(e.target.value)}
                      maxLength={120}
                    />
                  </div>
                  <Button type="submit" size="sm" disabled={busy || !backupInviteName.trim()}>
                    <Link2 className="w-3.5 h-3.5 mr-1.5" />
                    Create Invite
                  </Button>
                </div>
                {tracks.length > 0 && (
                  <div className="space-y-1.5">
                    <Label className="text-xs">Assign Track &amp; Panel (optional)</Label>
                    <CascadingTrackPanelPicker
                      tracks={tracks}
                      panels={panels}
                      selectedPanelIds={backupInvitePanelIds}
                      onChange={setBackupInvitePanelIds}
                      participantCountsByPanel={progress.participantCountsByPanel}
                      judgeCountByPanel={judgeCountByPanel}
                    />
                  </div>
                )}
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <QrCode className="w-4 h-4" />
                Optional Backup: Shared Enrollment QR
              </CardTitle>
              <CardDescription>
                Rotating retires the previous shared link immediately. Judges enrolling via QR
                require your approval before scoring.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button size="sm" variant="outline" disabled={busy} onClick={handleRotateQr}>
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                Rotate Shared QR
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      {/* ────────── ADD JUDGE SLIDE-OVER DRAWER ────────── */}
      <Sheet open={addOpen} onOpenChange={setAddOpen}>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Add Judge</SheetTitle>
            <SheetDescription>
              Create a multi-device jury account (recommended) or a one-time backup invite, and
              assign their Track &amp; Panel right away.
            </SheetDescription>
          </SheetHeader>

          <form onSubmit={handleAddSubmit} className="space-y-4 px-4 pb-6">
            <div className="flex gap-1 p-1 bg-muted rounded-lg w-fit">
              <button
                type="button"
                onClick={() => setAddMode("account")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  addMode === "account" ? "bg-background shadow-sm" : "text-muted-foreground"
                }`}
              >
                Jury Account
              </button>
              <button
                type="button"
                onClick={() => setAddMode("invite")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  addMode === "invite" ? "bg-background shadow-sm" : "text-muted-foreground"
                }`}
              >
                1-Time Invite (Backup)
              </button>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Full Name</Label>
              <Input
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

            {addMode === "account" && (
              <>
                <div className="space-y-1.5">
                  <Label className="text-xs">Username</Label>
                  <Input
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
                  <Label className="text-xs">Password (min 8 chars)</Label>
                  <div className="flex gap-1.5">
                    <Input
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
              </>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs">Assign Track(s) &amp; Panel(s)</Label>
              <CascadingTrackPanelPicker
                tracks={tracks}
                panels={panels}
                selectedPanelIds={acctPanelIds}
                onChange={setAcctPanelIds}
                participantCountsByPanel={progress.participantCountsByPanel}
                judgeCountByPanel={judgeCountByPanel}
              />
            </div>

            {stages.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs">
                  Stages <span className="text-muted-foreground">(optional — blank = all)</span>
                </Label>
                <div className="flex flex-wrap gap-1.5">
                  {stages.map((s) => {
                    const selected = acctStageIds.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleStage(s.id)}
                        className={`px-2.5 py-1 text-xs rounded-full border cursor-pointer ${
                          selected
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-background text-muted-foreground border-input"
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

            <div className="flex gap-2 pt-2">
              <Button
                type="submit"
                className="flex-1"
                disabled={
                  busy ||
                  !acctName.trim() ||
                  (addMode === "account" &&
                    (acctUsername.trim().length < 3 || acctPassword.length < 8))
                }
              >
                {addMode === "account" ? "Create & Keep Adding" : "Create Backup Invite"}
              </Button>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Done
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>

      {/* ────────── MOVE / SWAP DIALOG ────────── */}
      <Dialog open={!!shuffleTarget} onOpenChange={(o) => !o && setShuffleTarget(null)}>
        <DialogContent className="max-w-md max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Move or Swap — {shuffleTarget?.displayName}</DialogTitle>
            <DialogDescription>
              All previously submitted scores stay safe and attributed to this judge.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 pt-2">
            <div className="flex gap-1 p-1 bg-muted rounded-lg w-fit">
              <button
                type="button"
                onClick={() => setShuffleMode("move")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  shuffleMode === "move" ? "bg-background shadow-sm" : "text-muted-foreground"
                }`}
              >
                Move to Panel(s)
              </button>
              <button
                type="button"
                onClick={() => setShuffleMode("swap")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  shuffleMode === "swap" ? "bg-background shadow-sm" : "text-muted-foreground"
                }`}
              >
                Swap with Judge
              </button>
            </div>

            {shuffleMode === "move" ? (
              <div className="space-y-3">
                <CascadingTrackPanelPicker
                  tracks={tracks}
                  panels={panels}
                  selectedPanelIds={movePanelIds}
                  onChange={setMovePanelIds}
                  participantCountsByPanel={progress.participantCountsByPanel}
                  judgeCountByPanel={judgeCountByPanel}
                />
                <div className="flex gap-2">
                  <Button className="flex-1" disabled={busy} onClick={handleMoveConfirm}>
                    Save Assignment
                  </Button>
                  <Button variant="ghost" disabled={busy} onClick={() => setMovePanelIds([])}>
                    Clear
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <Label className="text-xs">Choose Judge to Swap Panels With</Label>
                <select
                  value={swapWithJudgeId}
                  onChange={(e) => setSwapWithJudgeId(e.target.value)}
                  className="w-full h-9 rounded-md border bg-background px-2.5 text-sm"
                >
                  <option value="">Select judge…</option>
                  {judges
                    .filter((j) => j.id !== shuffleTarget?.id && j.status !== "revoked")
                    .map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.displayName} (
                        {j.assignedPanelIds.length === 0
                          ? "Unassigned"
                          : j.assignedPanelIds
                              .map((pid) => panelById.get(pid)?.name)
                              .filter(Boolean)
                              .join(", ")}
                        )
                      </option>
                    ))}
                </select>
                <Button
                  className="w-full"
                  disabled={busy || !swapWithJudgeId}
                  onClick={handleSwapConfirm}
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 mr-1.5" />
                  Swap Panels Atomically
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ────────── ASSIGN EXISTING JUDGE TO PANEL DIALOG ────────── */}
      <Dialog
        open={!!assignPanelTarget}
        onOpenChange={(o) => !o && setAssignPanelTarget(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Assign Judge to {assignPanelTarget?.name}</DialogTitle>
            <DialogDescription>
              Adds this panel to the selected judge&apos;s current assignments.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            <select
              value={assignJudgeId}
              onChange={(e) => setAssignJudgeId(e.target.value)}
              className="w-full h-9 rounded-md border bg-background px-2.5 text-sm"
            >
              <option value="">Select judge…</option>
              {judges
                .filter(
                  (j) =>
                    j.status !== "revoked" &&
                    assignPanelTarget &&
                    !j.assignedPanelIds.includes(assignPanelTarget.id),
                )
                .map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.displayName} ({j.assignedPanelIds.length} panels)
                  </option>
                ))}
            </select>
            <Button
              className="w-full"
              disabled={busy || !assignJudgeId}
              onClick={handleQuickAssignToPanel}
            >
              Assign to Panel
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ────────── BULK ASSIGN JUDGES DIALOG ────────── */}
      <Dialog open={bulkPanelOpen} onOpenChange={setBulkPanelOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Bulk Assign {selectedJudgeIds.size} Judges</DialogTitle>
            <DialogDescription>
              Replaces the selected judges&apos; panel assignments atomically.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            <CascadingTrackPanelPicker
              tracks={tracks}
              panels={panels}
              selectedPanelIds={bulkPanelIds}
              onChange={setBulkPanelIds}
              participantCountsByPanel={progress.participantCountsByPanel}
              judgeCountByPanel={judgeCountByPanel}
            />
            <Button className="w-full" disabled={busy} onClick={handleBulkAssignJudges}>
              Apply to {selectedJudgeIds.size} Judges
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ────────── RESET PASSWORD DIALOG ────────── */}
      <Dialog open={!!resetTarget} onOpenChange={(o) => !o && setResetTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {resetTarget?.hasPassword ? "Reset Password" : "Set Password"} —{" "}
              {resetTarget?.displayName}
            </DialogTitle>
            <DialogDescription>
              Signs out active sessions on old devices while preserving all submitted scores.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            {resetTarget && !resetTarget.username && (
              <div className="space-y-1">
                <Label className="text-xs">Username</Label>
                <Input
                  value={resetUsername}
                  onChange={(e) => setResetUsername(e.target.value.toLowerCase())}
                  maxLength={48}
                />
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs">New Password (min 8 chars)</Label>
              <div className="flex gap-1.5">
                <Input
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  maxLength={128}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setResetPassword(generateReadablePassword())}
                >
                  Gen
                </Button>
              </div>
            </div>
            <Button
              className="w-full"
              disabled={
                busy ||
                resetPassword.length < 8 ||
                Boolean(resetTarget && !resetTarget.username && resetUsername.trim().length < 3)
              }
              onClick={handleResetPassword}
            >
              Save Password
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
