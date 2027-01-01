"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckSquare,
  Copy,
  ExternalLink,
  Plus,
  Search,
  Shuffle,
  Square,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  autoDistributeTrackParticipants,
  bulkAssignParticipants,
  createPanel,
  createTrack,
  deletePanel,
  deleteTrack,
  updatePanel,
  updateTrack,
} from "@/lib/actions/tracks";
import type { MappedPanel, MappedTrack, PublicParticipant } from "@/lib/queries";

const TRACK_ACCENTS = [
  {
    header: "bg-[#211e64] text-white",
    border: "border-l-4 border-l-[#211e64]",
    badge: "bg-white/15 text-white border border-white/25",
    actionBtn: "border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white",
    ghostBtn: "text-white/90 hover:bg-white/15 hover:text-white",
  },
  {
    header: "bg-[#2d5a9e] text-white",
    border: "border-l-4 border-l-[#2d5a9e]",
    badge: "bg-white/15 text-white border border-white/25",
    actionBtn: "border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white",
    ghostBtn: "text-white/90 hover:bg-white/15 hover:text-white",
  },
  {
    header: "bg-[#3b77b8] text-white",
    border: "border-l-4 border-l-[#3b77b8]",
    badge: "bg-white/15 text-white border border-white/25",
    actionBtn: "border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white",
    ghostBtn: "text-white/90 hover:bg-white/15 hover:text-white",
  },
  {
    header: "bg-[#193066] text-white",
    border: "border-l-4 border-l-[#193066]",
    badge: "bg-white/15 text-white border border-white/25",
    actionBtn: "border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white",
    ghostBtn: "text-white/90 hover:bg-white/15 hover:text-white",
  },
] as const;

export function TracksManager({
  eventId,
  initialTracks,
  initialPanels,
  initialParticipants,
}: {
  eventId: string;
  initialTracks: MappedTrack[];
  initialPanels: MappedPanel[];
  initialParticipants: PublicParticipant[];
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"panels" | "assign">("panels");
  const [tracks, setTracks] = useState<MappedTrack[]>(initialTracks);
  const [panels, setPanels] = useState<MappedPanel[]>(initialPanels);
  const [participants, setParticipants] = useState<PublicParticipant[]>(initialParticipants);
  const [busy, setBusy] = useState(false);

  // Create track form
  const [newTrackName, setNewTrackName] = useState("");
  // Create panel form keyed by trackId
  const [newPanelNameByTrack, setNewPanelNameByTrack] = useState<Record<string, string>>({});
  const [newPanelCapByTrack, setNewPanelCapByTrack] = useState<Record<string, string>>({});
  // Inline rename states
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [editingTrackName, setEditingTrackName] = useState("");
  const [editingPanelId, setEditingPanelId] = useState<string | null>(null);
  const [editingPanelName, setEditingPanelName] = useState("");
  const [editingPanelCap, setEditingPanelCap] = useState("");

  // Participant assignment workbench
  const [search, setSearch] = useState("");
  const [filterTrack, setFilterTrack] = useState<string>("all"); // all | unassigned | trackId
  const [filterPanel, setFilterPanel] = useState<string>("all"); // all | unassigned | panelId
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [targetTrackId, setTargetTrackId] = useState<string>("");
  const [targetPanelId, setTargetPanelId] = useState<string>("");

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

  const countsByPanel = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of participants) {
      if (p.panelId) map.set(p.panelId, (map.get(p.panelId) || 0) + 1);
    }
    return map;
  }, [participants]);

  const countsByTrack = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of participants) {
      if (p.trackId) map.set(p.trackId, (map.get(p.trackId) || 0) + 1);
    }
    return map;
  }, [participants]);

  const unassignedCount = useMemo(
    () => participants.filter((p) => !p.panelId).length,
    [participants],
  );

  const filteredParticipants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return participants.filter((p) => {
      if (filterTrack === "unassigned" && p.trackId !== null) return false;
      if (filterTrack !== "all" && filterTrack !== "unassigned" && p.trackId !== filterTrack)
        return false;
      if (filterPanel === "unassigned" && p.panelId !== null) return false;
      if (filterPanel !== "all" && filterPanel !== "unassigned" && p.panelId !== filterPanel)
        return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.projectTitle || "").toLowerCase().includes(q) ||
        (p.registrationNumber || "").toLowerCase().includes(q)
      );
    });
  }, [participants, search, filterTrack, filterPanel]);

  const availableTargetPanels = useMemo(
    () => (targetTrackId ? panelsByTrack.get(targetTrackId) || [] : []),
    [targetTrackId, panelsByTrack],
  );

  function copyUrl(path: string, label: string) {
    const full = `${window.location.origin}${path}`;
    navigator.clipboard.writeText(full);
    toast.success(`${label} link copied`);
  }

  async function handleCreateTrack(e: React.FormEvent) {
    e.preventDefault();
    if (!newTrackName.trim()) return;
    setBusy(true);
    const res = await createTrack({ eventId, name: newTrackName.trim() });
    setBusy(false);
    if (res.error || !res.track) {
      toast.error(res.error || "Could not create track");
      return;
    }
    setTracks((prev) => [...prev, res.track!]);
    setNewTrackName("");
    toast.success(`Track "${res.track.name}" created`);
    router.refresh();
  }

  async function handleSaveTrackName(trackId: string) {
    if (!editingTrackName.trim()) return;
    setBusy(true);
    const res = await updateTrack({ eventId, trackId, name: editingTrackName.trim() });
    setBusy(false);
    if (res.error || !res.track) {
      toast.error(res.error || "Could not update track");
      return;
    }
    setTracks((prev) => prev.map((t) => (t.id === trackId ? res.track! : t)));
    setEditingTrackId(null);
    toast.success("Track updated");
    router.refresh();
  }

  async function handleDeleteTrack(track: MappedTrack) {
    setBusy(true);
    const res = await deleteTrack(eventId, track.id);
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    const removedPanelIds = new Set(panels.filter((p) => p.trackId === track.id).map((p) => p.id));
    setTracks((prev) => prev.filter((t) => t.id !== track.id));
    setPanels((prev) => prev.filter((p) => p.trackId !== track.id));
    setParticipants((prev) =>
      prev.map((p) =>
        p.trackId === track.id || (p.panelId && removedPanelIds.has(p.panelId))
          ? { ...p, trackId: null, panelId: null }
          : p,
      ),
    );
    toast.success(`Track "${track.name}" removed (students kept unassigned)`);
    router.refresh();
  }

  async function handleCreatePanel(trackId: string) {
    const name = (newPanelNameByTrack[trackId] || "").trim();
    if (!name) return;
    const rawCap = (newPanelCapByTrack[trackId] || "").trim();
    const maxCapacity = rawCap ? Number(rawCap) : null;
    if (maxCapacity !== null && (!Number.isInteger(maxCapacity) || maxCapacity < 1)) {
      toast.error("Capacity must be a positive whole number");
      return;
    }

    setBusy(true);
    const res = await createPanel({ eventId, trackId, name, maxCapacity });
    setBusy(false);
    if (res.error || !res.panel) {
      toast.error(res.error || "Could not create panel");
      return;
    }
    setPanels((prev) => [...prev, res.panel!]);
    setNewPanelNameByTrack((prev) => ({ ...prev, [trackId]: "" }));
    setNewPanelCapByTrack((prev) => ({ ...prev, [trackId]: "" }));
    toast.success(`Panel "${res.panel.name}" created`);
    router.refresh();
  }

  async function handleSavePanel(panelId: string) {
    const name = editingPanelName.trim();
    if (!name) return;
    const rawCap = editingPanelCap.trim();
    const maxCapacity = rawCap ? Number(rawCap) : null;
    if (maxCapacity !== null && (!Number.isInteger(maxCapacity) || maxCapacity < 1)) {
      toast.error("Capacity must be a positive whole number");
      return;
    }

    setBusy(true);
    const res = await updatePanel({ eventId, panelId, name, maxCapacity });
    setBusy(false);
    if (res.error || !res.panel) {
      toast.error(res.error || "Could not update panel");
      return;
    }
    setPanels((prev) => prev.map((p) => (p.id === panelId ? res.panel! : p)));
    setEditingPanelId(null);
    toast.success("Panel updated");
    router.refresh();
  }

  async function handleDeletePanel(panel: MappedPanel) {
    setBusy(true);
    const res = await deletePanel(eventId, panel.id);
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setPanels((prev) => prev.filter((p) => p.id !== panel.id));
    setParticipants((prev) =>
      prev.map((p) => (p.panelId === panel.id ? { ...p, panelId: null } : p)),
    );
    toast.success(`Panel "${panel.name}" removed (students kept in track)`);
    router.refresh();
  }

  async function handleAutoDistribute(trackId: string, includeAll: boolean) {
    setBusy(true);
    const res = await autoDistributeTrackParticipants(eventId, trackId, includeAll);
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    const updates = res.assignments || {};
    setParticipants((prev) =>
      prev.map((p) => (updates[p.id] ? { ...p, panelId: updates[p.id] } : p)),
    );
    const msg =
      `Distributed ${res.assignedCount} team(s)` +
      (res.skippedCapacity ? ` (${res.skippedCapacity} skipped due to capacity)` : "");
    toast.success(msg);
    router.refresh();
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllFiltered() {
    const allSelected =
      filteredParticipants.length > 0 &&
      filteredParticipants.every((p) => selectedIds.has(p.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const p of filteredParticipants) next.delete(p.id);
      } else {
        for (const p of filteredParticipants) next.add(p.id);
      }
      return next;
    });
  }

  async function handleBulkAssign(trackId: string | null, panelId: string | null) {
    if (selectedIds.size === 0) return;
    setBusy(true);
    const ids = Array.from(selectedIds);
    const res = await bulkAssignParticipants({
      eventId,
      participantIds: ids,
      trackId,
      panelId,
    });
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    const idSet = new Set(ids);
    setParticipants((prev) =>
      prev.map((p) => (idSet.has(p.id) ? { ...p, trackId, panelId } : p)),
    );
    setSelectedIds(new Set());
    toast.success(`Updated ${res.updatedCount} student(s)`);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {/* Sticky summary + tab bar */}
      <div className="sticky top-14 z-30 -mx-4 px-4 sm:-mx-6 sm:px-6 py-2.5 bg-background/90 backdrop-blur-md border-b flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex gap-1 p-1 bg-muted rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab("panels")}
            className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === "panels"
                ? "bg-background shadow-sm text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Panels ({tracks.length}T · {panels.length}P)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("assign")}
            className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-md transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === "assign"
                ? "bg-background shadow-sm text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <span>Assign Teams ({participants.length})</span>
            {unassignedCount > 0 && (
              <Badge variant="secondary" className="text-xs">
                {unassignedCount}
              </Badge>
            )}
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            className="min-h-[36px] cursor-pointer"
            onClick={() => copyUrl(`/event/${eventId}/leaderboard`, "Overall Leaderboard")}
          >
            <Copy className="w-3.5 h-3.5 mr-1.5" />
            Copy Overall
          </Button>
          <Link href={`/event/${eventId}/leaderboard`} target="_blank">
            <Button size="sm" variant="outline" className="min-h-[36px] cursor-pointer">
              Leaderboard
              <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
            </Button>
          </Link>
        </div>
      </div>

      {activeTab === "panels" && (
        <div className="space-y-5">
      {/* Create track */}
      <Card>
        <CardContent className="pt-4">
          <form onSubmit={handleCreateTrack} className="flex flex-wrap gap-2 items-end">
            <div className="flex-1 min-w-[220px] space-y-1.5">
              <Label htmlFor="new-track-name" className="text-xs">
                New Track
              </Label>
              <Input
                id="new-track-name"
                placeholder="e.g. Track A — AI & Software"
                value={newTrackName}
                onChange={(e) => setNewTrackName(e.target.value)}
                maxLength={120}
                required
              />
            </div>
            <Button type="submit" disabled={busy || !newTrackName.trim()} className="min-h-[40px] cursor-pointer">
              <Plus className="w-4 h-4 mr-1.5" />
              Add Track
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Tracks & Panels cards */}
      {tracks.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No tracks configured yet. Create Track A above to start organizing panels.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {tracks.map((track, trackIdx) => {
            const tPanels = panelsByTrack.get(track.id) || [];
            const tCount = countsByTrack.get(track.id) || 0;
            const accent = TRACK_ACCENTS[trackIdx % TRACK_ACCENTS.length];
            const trackLbPath = `/event/${eventId}/leaderboard?track=${encodeURIComponent(track.id)}`;

            return (
              <Card key={track.id} className={`py-0 overflow-hidden gap-0 ${accent.border}`}>
                <CardHeader className={`py-4 px-5 ${accent.header}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {editingTrackId === track.id ? (
                        <div className="flex items-center gap-1.5">
                          <Input
                            value={editingTrackName}
                            onChange={(e) => setEditingTrackName(e.target.value)}
                            className="h-9 w-56 bg-white text-[#131433]"
                            maxLength={120}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            className={accent.actionBtn}
                            disabled={busy}
                            onClick={() => handleSaveTrackName(track.id)}
                          >
                            Save
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className={accent.ghostBtn}
                            onClick={() => setEditingTrackId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <>
                          <CardTitle className="text-white text-lg font-semibold">
                            {track.name}
                          </CardTitle>
                          <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium tabular-nums ${accent.badge}`}>
                            {tPanels.length} {tPanels.length === 1 ? "panel" : "panels"}
                          </span>
                          <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium tabular-nums ${accent.badge}`}>
                            {tCount} {tCount === 1 ? "team" : "teams"}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className={accent.actionBtn}
                        onClick={() => copyUrl(trackLbPath, `${track.name} Leaderboard`)}
                      >
                        <Copy className="w-3.5 h-3.5 mr-1" />
                        Link
                      </Button>
                      <Link href={trackLbPath} target="_blank">
                        <Button size="sm" variant="outline" className={accent.actionBtn}>
                          Track Leaderboard
                          <ExternalLink className="w-3.5 h-3.5 ml-1" />
                        </Button>
                      </Link>
                      {tPanels.length > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          className={accent.actionBtn}
                          disabled={busy}
                          onClick={() => handleAutoDistribute(track.id, false)}
                          title="Evenly distribute unassigned students in this track across its panels"
                        >
                          <Shuffle className="w-3.5 h-3.5 mr-1" />
                          Auto-Distribute
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className={accent.ghostBtn}
                        onClick={() => {
                          setEditingTrackId(track.id);
                          setEditingTrackName(track.name);
                        }}
                      >
                        Rename
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-white/85 hover:bg-red-500/30 hover:text-white"
                        disabled={busy}
                        onClick={() => handleDeleteTrack(track)}
                        aria-label={`Delete ${track.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 p-5 bg-card">
                  {/* Panels grid */}
                  {tPanels.length > 0 && (
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {tPanels.map((panel) => {
                        const count = countsByPanel.get(panel.id) || 0;
                        const overCap = panel.maxCapacity !== null && count > panel.maxCapacity;
                        const panelLbPath = `/event/${eventId}/leaderboard?track=${encodeURIComponent(track.id)}&panel=${encodeURIComponent(panel.id)}`;

                        return (
                          <div
                            key={panel.id}
                            className="border border-border rounded-xl p-4 bg-background/70 hover:border-[#6395cf] transition-colors space-y-2.5"
                          >
                            {editingPanelId === panel.id ? (
                              <div className="space-y-2">
                                <Input
                                  value={editingPanelName}
                                  onChange={(e) => setEditingPanelName(e.target.value)}
                                  placeholder="Panel name"
                                  className="h-8 text-sm"
                                />
                                <Input
                                  value={editingPanelCap}
                                  onChange={(e) => setEditingPanelCap(e.target.value)}
                                  placeholder="Max teams (optional)"
                                  type="number"
                                  min={1}
                                  className="h-8 text-sm"
                                />
                                <div className="flex gap-1.5">
                                  <Button
                                    size="sm"
                                    disabled={busy}
                                    onClick={() => handleSavePanel(panel.id)}
                                  >
                                    Save
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setEditingPanelId(null)}
                                  >
                                    Cancel
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="font-semibold text-sm truncate">{panel.name}</p>
                                    <p
                                      className={`text-xs tabular-nums ${
                                        overCap
                                          ? "text-destructive font-medium"
                                          : "text-muted-foreground"
                                      }`}
                                    >
                                      {panel.maxCapacity !== null
                                        ? `${count}/${panel.maxCapacity} teams`
                                        : `${count} teams`}
                                    </p>
                                  </div>
                                  <Button
                                    size="icon-sm"
                                    variant="ghost"
                                    className="text-destructive cursor-pointer"
                                    disabled={busy}
                                    onClick={() => handleDeletePanel(panel)}
                                    aria-label={`Delete ${panel.name}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                </div>

                                {panel.maxCapacity !== null && (
                                  <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all duration-300 ${
                                        overCap
                                          ? "bg-rose-500"
                                          : count / panel.maxCapacity >= 0.85
                                            ? "bg-amber-500"
                                            : "bg-emerald-500"
                                      }`}
                                      style={{
                                        width: `${Math.min(100, Math.round((count / panel.maxCapacity) * 100))}%`,
                                      }}
                                    />
                                  </div>
                                )}

                                <div className="flex flex-wrap gap-1.5">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      copyUrl(panelLbPath, `${track.name} · ${panel.name} Leaderboard`)
                                    }
                                  >
                                    <Copy className="w-3 h-3 mr-1" />
                                    Link
                                  </Button>
                                  <Link href={panelLbPath} target="_blank">
                                    <Button size="sm" variant="outline">
                                      Leaderboard
                                      <ExternalLink className="w-3 h-3 ml-1" />
                                    </Button>
                                  </Link>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                      setEditingPanelId(panel.id);
                                      setEditingPanelName(panel.name);
                                      setEditingPanelCap(
                                        panel.maxCapacity !== null ? String(panel.maxCapacity) : "",
                                      );
                                    }}
                                  >
                                    Edit
                                  </Button>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Add panel inside track */}
                  <div className="flex flex-wrap gap-2 items-end pt-2 border-t">
                    <div className="flex-1 min-w-[180px] space-y-1">
                      <Label className="text-xs text-muted-foreground">Add Panel</Label>
                      <Input
                        placeholder="e.g. Panel 1"
                        value={newPanelNameByTrack[track.id] || ""}
                        onChange={(e) =>
                          setNewPanelNameByTrack((prev) => ({
                            ...prev,
                            [track.id]: e.target.value,
                          }))
                        }
                        className="h-9 text-sm"
                        maxLength={120}
                      />
                    </div>
                    <div className="w-36 space-y-1">
                      <Label className="text-xs text-muted-foreground">Max Teams (opt.)</Label>
                      <Input
                        type="number"
                        min={1}
                        placeholder="No limit"
                        value={newPanelCapByTrack[track.id] || ""}
                        onChange={(e) =>
                          setNewPanelCapByTrack((prev) => ({
                            ...prev,
                            [track.id]: e.target.value,
                          }))
                        }
                        className="h-9 text-sm"
                      />
                    </div>
                    <Button
                      size="sm"
                      disabled={busy || !(newPanelNameByTrack[track.id] || "").trim()}
                      onClick={() => handleCreatePanel(track.id)}
                    >
                      <Plus className="w-3.5 h-3.5 mr-1" />
                      Add Panel
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
        </div>
      )}

      {/* Bulk student/team assignment */}
      {activeTab === "assign" && (tracks.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center space-y-3">
            <p className="text-sm text-muted-foreground">Create a track first to assign teams.</p>
            <Button size="sm" onClick={() => setActiveTab("panels")}>
              Go to Panels
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Assign Teams</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Filters */}
            <div className="flex flex-wrap gap-2 items-center">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  placeholder="Search team name, project, or ID..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 h-9 text-sm"
                />
              </div>
              <select
                value={filterTrack}
                onChange={(e) => {
                  setFilterTrack(e.target.value);
                  setFilterPanel("all");
                }}
                className="h-9 rounded-md border bg-background px-2.5 text-xs"
              >
                <option value="all">All Tracks</option>
                <option value="unassigned">Unassigned Track</option>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <select
                value={filterPanel}
                onChange={(e) => setFilterPanel(e.target.value)}
                className="h-9 rounded-md border bg-background px-2.5 text-xs"
              >
                <option value="all">All Panels</option>
                <option value="unassigned">Unassigned Panel</option>
                {panels
                  .filter(
                    (p) =>
                      filterTrack === "all" ||
                      filterTrack === "unassigned" ||
                      p.trackId === filterTrack,
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {trackById.get(p.trackId)?.name} · {p.name}
                    </option>
                  ))}
              </select>
            </div>

            {/* Bulk action toolbar */}
            <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg bg-muted/40 border">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={toggleSelectAllFiltered}
              >
                {filteredParticipants.length > 0 &&
                filteredParticipants.every((p) => selectedIds.has(p.id)) ? (
                  <CheckSquare className="w-3.5 h-3.5 mr-1.5" />
                ) : (
                  <Square className="w-3.5 h-3.5 mr-1.5" />
                )}
                {selectedIds.size} selected
              </Button>

              <select
                value={targetTrackId}
                onChange={(e) => {
                  setTargetTrackId(e.target.value);
                  setTargetPanelId("");
                }}
                className="h-8 rounded-md border bg-background px-2 text-xs"
              >
                <option value="">Select Track…</option>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>

              <select
                value={targetPanelId}
                onChange={(e) => setTargetPanelId(e.target.value)}
                disabled={!targetTrackId}
                className="h-8 rounded-md border bg-background px-2 text-xs disabled:opacity-50"
              >
                <option value="">No specific panel (track only)</option>
                {availableTargetPanels.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({countsByPanel.get(p.id) || 0}
                    {p.maxCapacity !== null ? `/${p.maxCapacity}` : ""})
                  </option>
                ))}
              </select>

              <Button
                size="sm"
                disabled={busy || selectedIds.size === 0 || !targetTrackId}
                onClick={() => handleBulkAssign(targetTrackId, targetPanelId || null)}
              >
                Move Selected
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || selectedIds.size === 0}
                onClick={() => handleBulkAssign(null, null)}
              >
                Unassign
              </Button>
            </div>

            {/* Compact participant list */}
            {filteredParticipants.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">
                No participants match the current filter.
              </p>
            ) : (
              <div className="divide-y border rounded-xl max-h-[460px] overflow-y-auto">
                {filteredParticipants.map((p) => {
                  const isSelected = selectedIds.has(p.id);
                  const track = p.trackId ? trackById.get(p.trackId) : null;
                  const panel = p.panelId ? panelById.get(p.panelId) : null;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleSelect(p.id)}
                      className={`w-full flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 text-left text-sm transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-[#dfe9f7] border-l-4 border-l-[#211e64]"
                          : "bg-card hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-primary shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-muted-foreground shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {p.registrationNumber && (
                              <span className="text-xs font-mono font-semibold bg-muted text-muted-foreground px-1.5 py-0.5 rounded">
                                {p.registrationNumber}
                              </span>
                            )}
                            <span className="font-semibold text-base text-primary truncate">
                              {p.name}
                            </span>
                          </div>
                          {p.projectTitle && (
                            <p className="text-xs text-foreground/70 truncate mt-0.5">
                              {p.projectTitle}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5 shrink-0">
                        {track ? (
                          <span className="text-xs font-medium bg-[#211e64]/10 text-[#211e64] px-2.5 py-0.5 rounded-full">
                            {track.name}
                          </span>
                        ) : (
                          <Badge variant="secondary" className="text-xs">
                            No track
                          </Badge>
                        )}
                        {panel && (
                          <span className="text-xs font-medium bg-[#2d5a9e] text-white px-2.5 py-0.5 rounded-full">
                            {panel.name}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      ))}

      {/* Sticky bottom bulk-action dock when teams are selected */}
      {activeTab === "assign" && selectedIds.size > 0 && (
        <div className="sticky bottom-4 z-30 bg-card/95 backdrop-blur-md border shadow-lg rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold tabular-nums px-2">
            {selectedIds.size} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={targetTrackId}
              onChange={(e) => {
                setTargetTrackId(e.target.value);
                setTargetPanelId("");
              }}
              className="h-9 rounded-md border bg-background px-2 text-xs"
            >
              <option value="">Track…</option>
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <select
              value={targetPanelId}
              onChange={(e) => setTargetPanelId(e.target.value)}
              disabled={!targetTrackId}
              className="h-9 rounded-md border bg-background px-2 text-xs disabled:opacity-50"
            >
              <option value="">Panel (optional)</option>
              {availableTargetPanels.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              disabled={busy || !targetTrackId}
              onClick={() => handleBulkAssign(targetTrackId, targetPanelId || null)}
              className="cursor-pointer"
            >
              Move
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setSelectedIds(new Set())}
              className="cursor-pointer"
            >
              Clear
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
