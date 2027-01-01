"use client";

import { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { useScores } from "@/hooks/use-scores";
import { aggregateScores } from "@/lib/aggregate";
import { cn } from "@/lib/utils";
import { CountUp } from "@/components/reactbits/count-up";
import { SpotlightCard } from "@/components/reactbits/spotlight-card";
import { SplitText } from "@/components/reactbits/split-text";
import { AppHeader } from "@/components/app-header";
import { Copy, Maximize2, Minimize2, Trophy } from "lucide-react";
import { toast } from "sonner";
import type { Stage } from "@/lib/schemas";
import type { MappedPanel, MappedTrack } from "@/lib/queries";

interface Props {
  eventId: string;
  eventName: string;
  leaderboardMode: string;
  stages: Stage[];
  tracks?: MappedTrack[];
  panels?: MappedPanel[];
  initialTrackId?: string | null;
  initialPanelId?: string | null;
  participants: Record<
    string,
    {
      name: string;
      projectTitle: string;
      grade?: string;
      location?: number;
      table?: number;
      type?: string;
      members?: string[];
      registrationNumber?: string;
      trackId?: string | null;
      panelId?: string | null;
    }
  >;
}

const MEDALS = ["🥇", "🥈", "🥉"];

type SortMode = "score" | "location" | "name";
type GroupMode = "none" | "grade";

export function LeaderboardView({
  eventId,
  eventName,
  leaderboardMode: initialMode,
  stages,
  tracks = [],
  panels = [],
  initialTrackId = null,
  initialPanelId = null,
  participants,
}: Props) {
  const router = useRouter();
  const { scores, loading, error, hidden } = useScores(eventId);
  const aggregated = useMemo(() => aggregateScores(scores), [scores]);
  const [revealed] = useState(initialMode !== "hidden");
  const [fullscreen, setFullscreen] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>("score");
  const [groupMode, setGroupMode] = useState<GroupMode>("none");
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(initialTrackId);
  const [selectedPanelId, setSelectedPanelId] = useState<string | null>(initialPanelId);

  const activeTrack = useMemo(
    () => (selectedTrackId ? tracks.find((t) => t.id === selectedTrackId) ?? null : null),
    [tracks, selectedTrackId],
  );
  const activePanel = useMemo(
    () => (selectedPanelId ? panels.find((p) => p.id === selectedPanelId) ?? null : null),
    [panels, selectedPanelId],
  );
  const panelsInActiveTrack = useMemo(
    () => (selectedTrackId ? panels.filter((p) => p.trackId === selectedTrackId) : []),
    [panels, selectedTrackId],
  );

  function selectScope(trackId: string | null, panelId: string | null) {
    setSelectedTrackId(trackId);
    setSelectedPanelId(panelId);
    const params = new URLSearchParams();
    if (trackId) params.set("track", trackId);
    if (panelId) params.set("panel", panelId);
    const qs = params.toString();
    router.replace(qs ? `/event/${eventId}/leaderboard?${qs}` : `/event/${eventId}/leaderboard`, {
      scroll: false,
    });
  }

  function copyCurrentLink() {
    const params = new URLSearchParams();
    if (selectedTrackId) params.set("track", selectedTrackId);
    if (selectedPanelId) params.set("panel", selectedPanelId);
    const qs = params.toString();
    const url = `${window.location.origin}/event/${eventId}/leaderboard${qs ? `?${qs}` : ""}`;
    navigator.clipboard.writeText(url);
    toast.success("Leaderboard link copied");
  }

  // Collect unique judge names from scores
  const judgeNames = useMemo(() => {
    const names = new Set<string>();
    scores.forEach((s) => names.add(s.judgeName));
    return Array.from(names);
  }, [scores]);

  // Build ranked entries filtered to active Overall / Track / Panel scope
  const entries = useMemo(() => {
    return Array.from(aggregated.values())
      .filter((s) => {
        const p = participants[s.participantId];
        if (!p) return false;
        if (selectedPanelId) return p.panelId === selectedPanelId;
        if (selectedTrackId) return p.trackId === selectedTrackId;
        return true;
      })
      .map((s) => ({
        ...s,
        participant: participants[s.participantId],
      }));
  }, [aggregated, participants, selectedTrackId, selectedPanelId]);

  const headingText = activePanel && activeTrack
    ? `${activeTrack.name} · ${activePanel.name}`
    : activeTrack
      ? `${activeTrack.name} Leaderboard`
      : "Leaderboard";

  // Sort
  const sorted = useMemo(() => {
    const copy = [...entries];
    if (sortMode === "score") copy.sort((a, b) => b.grandTotal - a.grandTotal);
    else if (sortMode === "location")
      copy.sort(
        (a, b) =>
          (a.participant.location ?? 999) - (b.participant.location ?? 999),
      );
    else if (sortMode === "name")
      copy.sort((a, b) => a.participant.name.localeCompare(b.participant.name));
    return copy;
  }, [entries, sortMode]);

  // Group by grade
  const grouped = useMemo(() => {
    if (groupMode === "none") return { All: sorted };
    const groups: Record<string, typeof sorted> = {};
    for (const entry of sorted) {
      const key = entry.participant.grade || "Ungraded";
      if (!groups[key]) groups[key] = [];
      groups[key].push(entry);
    }
    // Sort grade keys
    return Object.fromEntries(
      Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)),
    );
  }, [sorted, groupMode]);

  const maxGrandTotal = useMemo(() => {
    return (stages || []).reduce((acc, stage) => {
      if (!stage.enabled) return acc;
      return acc + stage.criteria.reduce((cAcc, c) => cAcc + (c.maxPoints || 0), 0);
    }, 0) || 100;
  }, [stages]);

  const maxScore = maxGrandTotal;

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen();
      setFullscreen(true);
    } else {
      document.exitFullscreen();
      setFullscreen(false);
    }
  }

  return (
    <div
      className={cn(
        "min-h-dvh bg-background flex flex-col relative overflow-hidden",
        fullscreen && "bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-primary/10 via-background to-background",
        fullscreen && "p-6",
      )}
    >
      {/* Background Glows */}
      <div className="absolute top-0 inset-x-0 h-96 bg-primary/5 blur-3xl -z-10 pointer-events-none" />
      <div className="absolute bottom-0 inset-x-0 h-96 bg-secondary/5 blur-3xl -z-10 pointer-events-none" />
      
      <div className="print:hidden">
        <AppHeader
          title="Leaderboard"
          subtitle={eventName}
          backLabel="Event"
          backHref={`/admin/event/${eventId}`}
          maxWidthClass="max-w-7xl"
          rightAction={
            <div className="flex gap-1.5">
              <button
                onClick={toggleFullscreen}
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground font-medium cursor-pointer px-2.5 py-1.5 rounded-md hover:bg-muted transition-colors"
                aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              >
                {fullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">{fullscreen ? "Exit" : "Fullscreen"}</span>
              </button>
            </div>
          }
        />
      </div>

      <div className="flex-1 p-5 md:p-10">
        <div className="max-w-full xl:max-w-7xl mx-auto">
          {/* Header */}
          <div className="text-center mb-6 space-y-2.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-100/80 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 text-[11px] font-semibold tracking-wider uppercase">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              {activePanel && activeTrack
                ? "Panel Live"
                : activeTrack
                  ? "Track Live"
                  : "Overall Live"}
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight inline-flex items-center justify-center gap-2.5 w-full">
              <span className="w-9 h-9 rounded-xl bg-primary/10 text-primary inline-flex items-center justify-center shrink-0">
                <Trophy className="w-5 h-5" />
              </span>
              <SplitText
                text={headingText}
                className="text-3xl sm:text-4xl font-bold tracking-tight"
              />
            </h1>
            <p className="text-xs text-muted-foreground tabular-nums">
              {sorted.length} {sorted.length === 1 ? "team" : "teams"}
              {judgeNames.length > 0 ? ` · ${judgeNames.length} judges` : ""}
            </p>
          </div>

          {/* Overall / Track / Panel Scope Switcher */}
          {tracks.length > 0 && (
            <div className="space-y-2 mb-6 print:hidden">
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <button
                  type="button"
                  onClick={() => selectScope(null, null)}
                  className={cn(
                    "px-3 py-1.5 text-xs font-medium rounded-full border transition-colors cursor-pointer",
                    !selectedTrackId
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background text-muted-foreground border-input hover:border-primary/50",
                  )}
                >
                  Overall
                </button>
                {tracks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => selectScope(t.id, null)}
                    className={cn(
                      "px-3 py-1.5 text-xs font-medium rounded-full border transition-colors cursor-pointer",
                      selectedTrackId === t.id
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-background text-muted-foreground border-input hover:border-primary/50",
                    )}
                  >
                    {t.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={copyCurrentLink}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-full border border-input bg-background text-muted-foreground hover:text-foreground cursor-pointer"
                  title="Copy direct link to this leaderboard"
                >
                  <Copy className="w-3 h-3" />
                  Copy Link
                </button>
              </div>

              {selectedTrackId && panelsInActiveTrack.length > 0 && (
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => selectScope(selectedTrackId, null)}
                    className={cn(
                      "px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer",
                      !selectedPanelId
                        ? "bg-foreground text-background border-foreground"
                        : "bg-muted/50 text-muted-foreground border-transparent hover:text-foreground",
                    )}
                  >
                    All Panels
                  </button>
                  {panelsInActiveTrack.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectScope(selectedTrackId, p.id)}
                      className={cn(
                        "px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer",
                        selectedPanelId === p.id
                          ? "bg-foreground text-background border-foreground"
                          : "bg-muted/50 text-muted-foreground border-transparent hover:text-foreground",
                      )}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Judges who scored */}
          {judgeNames.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2 mb-6">
              <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">
                Judges:
              </span>
              {judgeNames.map((name) => (
                <span
                  key={name}
                  className="text-xs bg-muted px-2 py-0.5 rounded-full text-muted-foreground"
                >
                  {name}
                </span>
              ))}
            </div>
          )}

          {/* Ribbons block removed for dynamic stages */}

          {/* Sort + Group controls */}
          <div className="flex flex-wrap items-center justify-center gap-2 mb-6">
            {/* Sort */}
            <div className="flex gap-0.5 p-0.5 bg-muted rounded-lg">
              {(
                [
                  ["score", "By Score"],
                  ["location", "By Location"],
                  ["name", "By Name"],
                ] as [SortMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  onClick={() => setSortMode(mode)}
                  className={cn(
                    "px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer",
                    sortMode === mode
                      ? "bg-background shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {/* Group */}
            <div className="flex gap-0.5 p-0.5 bg-muted rounded-lg">
              {(
                [
                  ["none", "All"],
                  ["grade", "By Grade"],
                ] as [GroupMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  onClick={() => setGroupMode(mode)}
                  className={cn(
                    "px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer",
                    groupMode === mode
                      ? "bg-background shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="bg-orange-50 text-orange-700 text-sm p-3 rounded-lg mb-6 text-center">
              {error}
            </div>
          )}

          {hidden ? (
            <div className="text-center py-20">
              <p className="text-lg font-medium">Results are currently hidden</p>
              <p className="text-sm text-muted-foreground mt-1">
                The organizer will reveal scores when ready.
              </p>
            </div>
          ) : loading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="h-20 bg-muted rounded-lg animate-pulse"
                />
              ))}
            </div>
          ) : sorted.length === 0 ? (
            <div className="text-center py-20">
              <p className="text-lg text-muted-foreground">
                Waiting for judges...
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                Scores will appear here in real-time.
              </p>
            </div>
          ) : (
            Object.entries(grouped).map(([groupName, groupEntries]) => {
              // Sort within group by score for proper 1st/2nd/3rd per grade
              const groupSorted = [...groupEntries].sort(
                (a, b) => b.grandTotal - a.grandTotal,
              );

              return (
                <div key={groupName} className="mb-8">
                  {groupMode !== "none" && (
                    <div className="mb-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs uppercase tracking-widest text-muted-foreground font-semibold">
                          {groupName} Grade
                        </h3>
                        <span className="text-[10px] text-muted-foreground">
                          {groupSorted.length} participant
                          {groupSorted.length !== 1 ? "s" : ""}
                        </span>
                      </div>
                    </div>
                  )}

                  <AnimatePresence>
                    <div className="space-y-3">
                      {(sortMode === "score" && groupMode !== "none"
                        ? groupSorted
                        : groupEntries
                      ).map((entry, index) => {
                        const barWidth = (entry.grandTotal / maxScore) * 100;
                        // When grouped by grade, rank is within the grade group
                        const rankInGroup =
                          groupMode !== "none"
                            ? groupSorted.findIndex(
                                (e) => e.participantId === entry.participantId,
                              )
                            : -1;
                        const globalRank =
                          sortMode === "score"
                            ? sorted.findIndex(
                                (e) => e.participantId === entry.participantId,
                              )
                            : -1;
                        const displayRank =
                          groupMode !== "none" ? rankInGroup : globalRank;

                        return (
                          <motion.div
                            key={entry.participantId}
                            initial={{ opacity: 0, y: 30, scale: 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            transition={{
                              duration: 0.4,
                              delay: revealed ? index * 0.1 : 0,
                            }}
                            className={cn(
                              "rounded-2xl border bg-card/60 backdrop-blur-md overflow-hidden shadow-sm hover:shadow-md transition-shadow duration-300",
                              groupMode !== "none" &&
                                rankInGroup < 3 &&
                                revealed &&
                                "ring-1 ring-primary/20",
                            )}
                          >
                            <SpotlightCard
                              className="flex items-center gap-6 p-5 sm:p-6 cursor-pointer"
                              onClick={() =>
                                router.push(
                                  `/card/${eventId}/${entry.participantId}`,
                                )
                              }
                            >
                              {/* Rank or location */}
                              <div className="w-14 sm:w-20 text-center shrink-0">
                                {sortMode === "score" &&
                                displayRank >= 0 &&
                                displayRank < 3 ? (
                                  <div className="flex flex-col items-center">
                                    <motion.span
                                      className="text-3xl sm:text-4xl inline-block drop-shadow-md"
                                      initial={{ scale: 0 }}
                                      animate={{ scale: 1 }}
                                      transition={{
                                        type: "spring",
                                        delay: revealed ? index * 0.1 + 0.2 : 0,
                                      }}
                                    >
                                      {MEDALS[displayRank]}
                                    </motion.span>
                                    {groupMode !== "none" && (
                                      <span className="text-[8px] text-muted-foreground font-medium mt-0.5">
                                        {displayRank === 0
                                          ? "1st"
                                          : displayRank === 1
                                            ? "2nd"
                                            : "3rd"}
                                      </span>
                                    )}
                                  </div>
                                ) : sortMode === "location" &&
                                  entry.participant.location ? (
                                  <span className="text-xs font-medium text-muted-foreground bg-muted px-2 py-1 rounded">
                                    L{entry.participant.location}
                                  </span>
                                ) : (
                                  <span className="text-xl sm:text-2xl font-bold text-muted-foreground tabular-nums">
                                    {sortMode === "score"
                                      ? displayRank >= 0
                                        ? displayRank + 1
                                        : index + 1
                                      : index + 1}
                                  </span>
                                )}
                              </div>

                              {/* Info + Bar */}
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-semibold text-base sm:text-lg text-foreground/90">
                                    {entry.participant.name}
                                    {entry.participant.registrationNumber && ` ${entry.participant.registrationNumber}`}
                                  </span>
                                  {entry.participant.type === "team" && (
                                    <span className="text-[9px] font-medium bg-primary/10 text-primary px-1.5 py-0.5 rounded shrink-0">
                                      Team
                                    </span>
                                  )}
                                  {entry.participant.grade && (
                                    <span className="text-[9px] bg-muted text-muted-foreground px-1.5 py-0.5 rounded shrink-0">
                                      {entry.participant.grade}
                                    </span>
                                  )}
                                </div>
                                {/* Team members */}
                                {entry.participant.type === "team" &&
                                  entry.participant.members &&
                                  entry.participant.members.length > 0 && (
                                    <div className="flex items-center gap-1 mt-1 flex-wrap">
                                      {entry.participant.members.map(
                                        (m, mi) => (
                                          <span
                                            key={mi}
                                            className="text-[10px] bg-primary/5 text-primary/70 px-1.5 py-0.5 rounded-full"
                                          >
                                            {m}
                                          </span>
                                        ),
                                      )}
                                    </div>
                                  )}
                                <div className="flex items-center gap-2 mt-0.5">
                                  <span className="text-sm text-muted-foreground">
                                    {entry.participant.projectTitle}
                                  </span>
                                  {entry.participant.table && (
                                    <span className="text-[10px] text-muted-foreground/60">
                                      · Table {entry.participant.table}
                                    </span>
                                  )}
                                  {entry.participant.location && (
                                    <span className="text-[10px] text-muted-foreground/60">
                                      · Loc {entry.participant.location}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-3 h-2.5 bg-muted/60 rounded-full overflow-hidden shadow-inner">
                                  <motion.div
                                    className="h-full rounded-full bg-gradient-to-r from-primary to-secondary shadow-inner"
                                    initial={{ width: 0 }}
                                    animate={{
                                      width: revealed ? `${barWidth}%` : "0%",
                                    }}
                                    transition={{
                                      duration: 0.8,
                                      delay: revealed ? index * 0.1 + 0.15 : 0,
                                      ease: "easeOut",
                                    }}
                                  />
                                </div>
                              </div>

                              {/* Score + ribbon */}
                              <div
                                className={cn(
                                  "text-right shrink-0 transition-opacity duration-500",
                                  !revealed && "opacity-0",
                                )}
                              >
                                <div className="text-2xl sm:text-3xl font-bold tabular-nums text-primary">
                                  {revealed ? (
                                    <CountUp
                                      value={entry.grandTotal}
                                      duration={0.8 + index * 0.15}
                                    />
                                  ) : (
                                    "0.0"
                                  )}
                                </div>
                                <div className="text-[9px] text-muted-foreground">
                                  /{maxGrandTotal}
                                </div>
                                {entry.noShowCount > 0 &&
                                  entry.noShowCount === entry.judgeCount && (
                                    <div className="text-[9px] font-medium text-red-400">
                                      No Show
                                    </div>
                                  )}
                              </div>
                            </SpotlightCard>
                          </motion.div>
                        );
                      })}
                    </div>
                  </AnimatePresence>
                </div>
              );
            })
          )}

          <p className="text-center text-xs text-muted-foreground mt-4">
            {revealed
              ? `Scores update in real-time · ${judgeNames.length} judge${judgeNames.length !== 1 ? "s" : ""}`
              : "Press 'Reveal' to show results"}
          </p>
        </div>
      </div>
    </div>
  );
}
