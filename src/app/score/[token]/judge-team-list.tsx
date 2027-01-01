"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronRight, Search, UserX } from "lucide-react";
import { Input } from "@/components/ui/input";

interface TeamListItem {
  id: string;
  name: string;
  projectTitle: string;
  registrationNumber: string;
  panelLabel?: string;
  isScored: boolean;
  isNoShow: boolean;
}

type FilterMode = "all" | "pending" | "scored";

export function JudgeTeamList({
  eventId,
  items,
  showPanelLabel,
}: {
  eventId: string;
  items: TeamListItem[];
  showPanelLabel: boolean;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");

  const counts = useMemo(() => {
    let scored = 0;
    for (const item of items) {
      if (item.isScored || item.isNoShow) scored++;
    }
    return { total: items.length, scored, pending: items.length - scored };
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      const done = item.isScored || item.isNoShow;
      if (filter === "pending" && done) return false;
      if (filter === "scored" && !done) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.registrationNumber.toLowerCase().includes(q) ||
        item.projectTitle.toLowerCase().includes(q)
      );
    });
  }, [items, query, filter]);

  return (
    <div className="space-y-4">
      {/* Responsive toolbar: single row on laptop, stacked cleanly on mobile */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        {items.length > 4 && (
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              placeholder="Search team, project, or ID…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9 h-11 text-sm sm:h-10"
            />
          </div>
        )}
        <div className="flex gap-1.5 overflow-x-auto scrollbar-hide shrink-0">
          {(
            [
              { id: "all", label: `All (${counts.total})` },
              { id: "pending", label: `To Rate (${counts.pending})` },
              { id: "scored", label: `Done (${counts.scored})` },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilter(pill.id)}
              className={`min-h-[40px] px-3.5 text-xs font-medium rounded-full border whitespace-nowrap transition-colors cursor-pointer ${
                filter === pill.id
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-card text-muted-foreground border-input hover:border-primary/50"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Responsive card grid: 1 col mobile, 2 cols tablet, 3 cols laptop/desktop */}
      {filtered.length === 0 ? (
        <div className="border border-dashed rounded-xl py-16 text-center text-sm text-muted-foreground">
          {items.length === 0 ? "No teams assigned yet." : "No matching teams."}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((p) => (
            <Link
              key={p.id}
              href={`/score/${encodeURIComponent(eventId)}/rate/${encodeURIComponent(p.id)}`}
              className={`group flex flex-col justify-between gap-3 border rounded-xl p-4 min-h-[112px] transition-colors cursor-pointer ${
                p.isNoShow
                  ? "bg-amber-50/40 border-amber-200 hover:border-amber-300 dark:bg-amber-950/20 dark:border-amber-800"
                  : p.isScored
                    ? "bg-emerald-50/40 border-emerald-200 hover:border-emerald-300 dark:bg-emerald-950/20 dark:border-emerald-800"
                    : "bg-card hover:border-primary/50 hover:shadow-sm"
              }`}
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {p.registrationNumber && (
                      <span className="inline-block text-xs font-mono font-semibold bg-muted text-muted-foreground px-1.5 py-0.5 rounded mb-1">
                        {p.registrationNumber}
                      </span>
                    )}
                    <h2 className="font-semibold text-base text-primary truncate leading-snug">{p.name}</h2>
                  </div>

                  <div className="shrink-0">
                    {p.isNoShow ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                        <UserX className="w-3 h-3" />
                        No Show
                      </span>
                    ) : p.isScored ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
                        <CheckCircle2 className="w-3 h-3" />
                        Scored
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-primary text-primary-foreground group-hover:opacity-90">
                        Rate
                        <ChevronRight className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                </div>

                {p.projectTitle && (
                  <p className="text-xs text-muted-foreground line-clamp-2">{p.projectTitle}</p>
                )}
              </div>

              {showPanelLabel && p.panelLabel && (
                <p className="text-xs font-medium text-primary/80 border-t pt-2 truncate">
                  {p.panelLabel}
                </p>
              )}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
