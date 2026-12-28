"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AppHeader } from "@/components/app-header";
import { BlurFade } from "@/components/reactbits/blur-fade";
import { Magnet } from "@/components/reactbits/magnet";
import { submitScore, markNoShow } from "@/lib/actions/scores";
import type { Stage } from "@/lib/schemas";

interface ExistingStageScore {
  criteriaScores: Record<string, number>;
  feedback: string;
  total: number;
  noShow: boolean;
  revision: number;
}

interface ScoringPageProps {
  eventId: string;
  eventName: string;
  token: string;
  judgeDisplayName: string;
  scoringPaused: boolean;
  participantId: string;
  participantName: string;
  projectTitle: string;
  type?: string;
  registrationNumber?: string;
  description?: string;
  summary?: string;
  stages: Stage[];
  existingByStage: Record<string, ExistingStageScore>;
}

function makeOperationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `op_${crypto.randomUUID()}`;
  }
  return `op_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export function ScoringPage({
  eventId,
  eventName,
  token,
  judgeDisplayName,
  scoringPaused,
  participantId,
  participantName,
  projectTitle,
  type,
  registrationNumber,
  description,
  summary,
  stages,
  existingByStage,
}: ScoringPageProps) {
  const router = useRouter();
  const enabledStages = stages.filter((s) => s.enabled);

  const initialStageId = enabledStages.length > 0 ? enabledStages[0].id : "";
  const initialExisting = initialStageId ? existingByStage[initialStageId] : undefined;

  const [selectedStageId, setSelectedStageId] = useState(initialStageId);
  const [criteriaScores, setCriteriaScores] = useState<Record<string, number>>(() => {
    if (initialExisting && !initialExisting.noShow) {
      return { ...initialExisting.criteriaScores };
    }
    const defaults: Record<string, number> = {};
    const stage = enabledStages[0];
    if (stage) {
      for (const c of stage.criteria) defaults[c.id] = 0;
    }
    return defaults;
  });
  const [feedback, setFeedback] = useState(initialExisting?.feedback ?? "");
  const [currentRevision, setCurrentRevision] = useState<number | undefined>(
    initialExisting?.revision,
  );
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflictRevision, setConflictRevision] = useState<number | null>(null);
  const [success, setSuccess] = useState(false);

  // Stable idempotency key per draft mutation; reset on any user edit
  const opIdRef = useRef<string>(makeOperationId());

  const activeStage = enabledStages.find((s) => s.id === selectedStageId);
  const maxStageTotal = activeStage
    ? activeStage.criteria.reduce((acc, c) => acc + c.maxPoints, 0)
    : 0;
  const total = activeStage
    ? activeStage.criteria.reduce((acc, c) => acc + (criteriaScores[c.id] ?? 0), 0)
    : 0;

  function resetOpId() {
    opIdRef.current = makeOperationId();
    setConflictRevision(null);
  }

  function handleStageChange(stageId: string) {
    setSelectedStageId(stageId);
    const existing = existingByStage[stageId];
    const stage = enabledStages.find((s) => s.id === stageId);
    const next: Record<string, number> = {};
    if (stage) {
      for (const c of stage.criteria) {
        next[c.id] = existing && !existing.noShow ? (existing.criteriaScores[c.id] ?? 0) : 0;
      }
    }
    setCriteriaScores(next);
    setFeedback(existing?.feedback ?? "");
    setCurrentRevision(existing?.revision);
    setError(null);
    setStatusMessage(null);
    resetOpId();
  }

  function handleScoreChange(criteriaId: string, value: string, maxPoints: number) {
    let num = parseInt(value, 10);
    if (Number.isNaN(num)) num = 0;
    if (num < 0) num = 0;
    if (num > maxPoints) num = maxPoints;
    setCriteriaScores((prev) => ({ ...prev, [criteriaId]: num }));
    resetOpId();
  }

  async function handleSubmit(overrideExpectedRevision?: number) {
    if (!activeStage) {
      setError("Please select a stage to score.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setStatusMessage("Saving score...");

    const payloadCriteria: Record<string, number> = {};
    for (const c of activeStage.criteria) {
      payloadCriteria[c.id] = criteriaScores[c.id] ?? 0;
    }

    const result = await submitScore({
      eventId,
      participantId,
      stageId: selectedStageId,
      criteriaScores: payloadCriteria,
      feedback,
      operationId: opIdRef.current,
      expectedRevision: overrideExpectedRevision ?? currentRevision,
    });

    setSubmitting(false);

    if (result.error) {
      setStatusMessage(null);
      setError(result.error);
      if (result.code === "CONFLICT" && typeof result.revision === "number") {
        setConflictRevision(result.revision);
      }
      return;
    }

    setCurrentRevision(result.revision);
    setConflictRevision(null);
    setStatusMessage(null);
    setSuccess(true);
    setTimeout(() => {
      router.push(`/score/${encodeURIComponent(token)}`);
    }, 1200);
  }

  async function handleNoShow() {
    if (!activeStage) {
      setError("Please select a stage.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setStatusMessage("Recording no-show...");
    const result = await markNoShow({
      eventId,
      participantId,
      stageId: selectedStageId,
      operationId: opIdRef.current,
      expectedRevision: currentRevision,
    });
    setSubmitting(false);
    if (result.error) {
      setStatusMessage(null);
      setError(result.error);
      if (result.code === "CONFLICT" && typeof result.revision === "number") {
        setConflictRevision(result.revision);
      }
      return;
    }
    setCurrentRevision(result.revision);
    setStatusMessage(null);
    setSuccess(true);
    setTimeout(() => {
      router.push(`/score/${encodeURIComponent(token)}`);
    }, 1000);
  }

  if (enabledStages.length === 0) {
    return (
      <div className="min-h-dvh bg-background flex flex-col items-center justify-center p-6 text-center">
        <h2 className="text-xl font-semibold mb-2">No Stages Available</h2>
        <p className="text-muted-foreground mb-6">
          No enabled scoring stages are currently assigned to you for {eventName}.
        </p>
        <Button onClick={() => router.push(`/score/${encodeURIComponent(token)}`)}>
          Go Back
        </Button>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      <AppHeader
        title="Score"
        subtitle={`${participantName} · Judge: ${judgeDisplayName}`}
        backLabel="Back"
        backHref={`/score/${encodeURIComponent(token)}`}
      />

      <AnimatePresence mode="wait">
        {success ? (
          <motion.div
            key="success"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex-1 flex flex-col items-center justify-center gap-3 p-6"
          >
            <p className="text-lg font-medium">Score confirmed (rev {currentRevision})</p>
            <p className="text-sm text-muted-foreground">
              {total}/{maxStageTotal}
            </p>
          </motion.div>
        ) : (
          <motion.div
            key="form"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex-1 overflow-y-auto"
          >
            <div className="p-5 max-w-lg mx-auto w-full space-y-6">
              {scoringPaused && (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 text-sm p-3 rounded-lg">
                  Scoring is currently paused. Your draft stays safe on screen—retry once resumed.
                </div>
              )}

              <BlurFade delay={0.05}>
                <div className="space-y-2">
                  <Label>Scoring Stage</Label>
                  <select
                    className="w-full p-3 rounded-xl border bg-background text-foreground"
                    value={selectedStageId}
                    onChange={(e) => handleStageChange(e.target.value)}
                  >
                    {enabledStages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  {currentRevision !== undefined && (
                    <p className="text-[11px] text-muted-foreground">
                      Editing saved score (revision {currentRevision})
                    </p>
                  )}
                </div>
              </BlurFade>

              <BlurFade delay={0.1}>
                <div className="bg-muted/30 rounded-xl p-4 space-y-3">
                  <div>
                    {registrationNumber && (
                      <div className="text-sm font-bold text-primary mb-1">
                        {registrationNumber}
                      </div>
                    )}
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-lg font-semibold">{participantName}</h2>
                      {type === "team" && (
                        <span className="text-[10px] font-medium bg-primary/10 text-primary px-1.5 py-0.5 rounded">
                          Team
                        </span>
                      )}
                    </div>
                    {projectTitle && (
                      <p className="text-sm text-muted-foreground mt-0.5 font-medium">
                        {projectTitle}
                      </p>
                    )}
                  </div>
                  {description && (
                    <div className="text-xs text-foreground/80 mt-2">
                      <strong className="text-muted-foreground block mb-0.5">
                        Description:
                      </strong>
                      {description}
                    </div>
                  )}
                  {summary && (
                    <div className="text-xs text-foreground/80">
                      <strong className="text-muted-foreground block mb-0.5">
                        Summary:
                      </strong>
                      {summary}
                    </div>
                  )}
                </div>
              </BlurFade>

              {activeStage?.criteria.map((cat, i) => (
                <BlurFade key={cat.id} delay={0.15 + i * 0.04}>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-sm">{cat.name}</Label>
                      <span className="text-xs text-muted-foreground">
                        Max {cat.maxPoints}
                      </span>
                    </div>
                    <div className="flex items-center gap-4 bg-muted/20 p-3 rounded-xl border">
                      <input
                        type="range"
                        min="0"
                        max={cat.maxPoints}
                        value={criteriaScores[cat.id] ?? 0}
                        onChange={(e) =>
                          handleScoreChange(cat.id, e.target.value, cat.maxPoints)
                        }
                        className="flex-1 accent-primary"
                      />
                      <input
                        type="number"
                        min="0"
                        max={cat.maxPoints}
                        value={criteriaScores[cat.id] ?? 0}
                        onChange={(e) =>
                          handleScoreChange(cat.id, e.target.value, cat.maxPoints)
                        }
                        className="w-16 p-2 rounded border text-center font-medium"
                      />
                    </div>
                  </div>
                </BlurFade>
              ))}

              <BlurFade delay={0.3}>
                <div className="space-y-2">
                  <Label htmlFor="feedback">Feedback (optional)</Label>
                  <Textarea
                    id="feedback"
                    placeholder="What stood out? Any suggestions for improvement?"
                    value={feedback}
                    onChange={(e) => {
                      setFeedback(e.target.value);
                      resetOpId();
                    }}
                    maxLength={500}
                    rows={3}
                    className="resize-none"
                  />
                </div>
              </BlurFade>

              {statusMessage && (
                <p className="text-xs text-muted-foreground text-center">
                  {statusMessage}
                </p>
              )}

              {error && (
                <div className="bg-destructive/10 text-destructive text-sm p-3 rounded-lg space-y-2">
                  <p>{error}</p>
                  {conflictRevision !== null && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        opIdRef.current = makeOperationId();
                        void handleSubmit(conflictRevision);
                      }}
                    >
                      Overwrite Revision {conflictRevision} with My Draft
                    </Button>
                  )}
                </div>
              )}

              <div className="text-center py-2">
                <span className="text-3xl font-bold tabular-nums text-primary">
                  {total}
                </span>
                <span className="text-base text-muted-foreground">
                  /{maxStageTotal}
                </span>
              </div>

              <div className="space-y-3 pb-8">
                <Magnet strength={0.08}>
                  <Button
                    onClick={() => void handleSubmit()}
                    disabled={submitting || scoringPaused}
                    className="w-full h-12 text-base cursor-pointer"
                  >
                    {submitting ? "Submitting..." : "Submit Score"}
                  </Button>
                </Magnet>
                <button
                  type="button"
                  onClick={() => void handleNoShow()}
                  disabled={submitting || scoringPaused}
                  className="w-full h-10 text-sm font-medium text-orange-600 bg-orange-50 hover:bg-orange-100 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                >
                  Student Not Present (No Show)
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
