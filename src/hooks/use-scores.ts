"use client";

import { useEffect, useState } from "react";
import type { Score } from "@/lib/aggregate";

interface StreamScore extends Score {
  id?: string;
  revision?: number;
}

function scoreKey(s: StreamScore): string {
  if (s.id) return s.id;
  const judgeKey = (s.judgeName || "").trim().toLowerCase().replace(/\s+/g, "-");
  return `${judgeKey}_${s.stageId}_${s.participantId}`;
}

export function useScores(eventId: string) {
  const [scores, setScores] = useState<Score[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (!eventId) return;

    let cancelled = false;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let rafId: number | null = null;
    let attempt = 0;
    let lastOutboxId = 0;
    let visibilityVersion = 0;
    const scoreMap = new Map<string, StreamScore>();

    // Coalesce rapid bursts of SSE score updates to at most one React render per frame
    const flushScores = () => {
      if (cancelled || rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!cancelled) {
          setScores(Array.from(scoreMap.values()));
          setError(null);
        }
      });
    };

    const clearRetry = () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
      clearRetry();
      const base = Math.min(30_000, 1500 * Math.pow(1.6, attempt++));
      const jitter = Math.floor(Math.random() * 1000);
      retryTimer = setTimeout(connect, base + jitter);
    };

    const connect = () => {
      if (cancelled) return;
      if (source) {
        source.close();
        source = null;
      }

      const es = new EventSource(
        `/api/events/${encodeURIComponent(eventId)}/scores/stream`,
      );
      source = es;

      es.addEventListener("snapshot", (ev) => {
        if (cancelled) return;
        attempt = 0;
        try {
          const payload = JSON.parse((ev as MessageEvent<string>).data) as {
            visibilityVersion?: number;
            scores: StreamScore[];
          };
          visibilityVersion = payload.visibilityVersion ?? 0;
          scoreMap.clear();
          for (const s of payload.scores || []) {
            scoreMap.set(scoreKey(s), s);
          }
          setHidden(false);
          setScores(Array.from(scoreMap.values()));
          setLoading(false);
          setError(null);
        } catch (err) {
          console.error("Failed to parse score snapshot:", err);
        }
      });

      es.addEventListener("upsert", (ev) => {
        if (cancelled) return;
        try {
          const payload = JSON.parse((ev as MessageEvent<string>).data) as {
            outboxId?: number;
            visibilityVersion?: number;
            score: StreamScore;
          };
          // Deduplicate repeated deliveries by monotonic outbox ID
          if (
            typeof payload.outboxId === "number" &&
            payload.outboxId > 0 &&
            payload.outboxId <= lastOutboxId
          ) {
            return;
          }
          if (
            typeof payload.visibilityVersion === "number" &&
            payload.visibilityVersion < visibilityVersion
          ) {
            return;
          }
          if (typeof payload.outboxId === "number") {
            lastOutboxId = payload.outboxId;
          }
          if (payload.score) {
            const key = scoreKey(payload.score);
            const existing = scoreMap.get(key);
            if (
              existing?.revision &&
              payload.score.revision &&
              payload.score.revision < existing.revision
            ) {
              return;
            }
            scoreMap.set(key, payload.score);
            flushScores();
          }
        } catch (err) {
          console.error("Failed to parse score update:", err);
        }
      });

      es.addEventListener("visibility_hidden", () => {
        if (cancelled) return;
        scoreMap.clear();
        setScores([]);
        setHidden(true);
        setLoading(false);
        setError("Results are currently hidden by the organizer.");
        es.close();
        source = null;
      });

      es.addEventListener("reconnect", () => {
        if (cancelled) return;
        es.close();
        source = null;
        scheduleReconnect();
      });

      es.onopen = () => {
        if (cancelled) return;
        attempt = 0;
        setError(null);
      };

      es.onerror = () => {
        if (cancelled) return;
        es.close();
        source = null;
        setError("Live connection interrupted. Reconnecting...");
        setLoading(false);
        scheduleReconnect();
      };
    };

    connect();

    return () => {
      cancelled = true;
      clearRetry();
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (source) {
        source.close();
        source = null;
      }
    };
  }, [eventId]);

  return { scores, loading, error, hidden };
}
