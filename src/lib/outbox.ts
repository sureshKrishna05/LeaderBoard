import { asc, eq, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { scoreOutbox } from "@/db/schema";
import { publishEventUpdate, type OutboxBroadcastMessage } from "@/lib/redis";
import { logger, scrubErrorMessage } from "@/lib/logger";

const OUTBOX_RETENTION_MS = 24 * 60 * 60 * 1000; // 24h bounded retention
const MAX_RETRY_BATCH = 50;

/**
 * Attempt to publish a single committed outbox message immediately after DB commit.
 * Failure does not roll back the committed transaction; the row remains pending
 * (`published_at IS NULL`) for bounded retry by `flushPendingOutbox()`.
 */
export async function dispatchOutboxMessage(
  msg: OutboxBroadcastMessage,
): Promise<boolean> {
  const ok = await publishEventUpdate(msg);
  try {
    if (ok) {
      await db
        .update(scoreOutbox)
        .set({
          publishedAt: new Date(),
          attempts: sql`${scoreOutbox.attempts} + 1`,
        })
        .where(eq(scoreOutbox.id, msg.outboxId));
    } else {
      await db
        .update(scoreOutbox)
        .set({ attempts: sql`${scoreOutbox.attempts} + 1` })
        .where(eq(scoreOutbox.id, msg.outboxId));
    }
  } catch (err) {
    logger.warn(
      { event: "outbox.mark_error", outboxId: msg.outboxId, err: scrubErrorMessage(err) },
      "Failed to update outbox delivery state",
    );
  }
  return ok;
}

/**
 * Retry any unpublished outbox entries and prune old published rows.
 * Safe to call concurrently; consumers deduplicate by monotonic `outboxId`.
 */
export async function flushPendingOutbox(): Promise<{
  published: number;
  failed: number;
}> {
  let published = 0;
  let failed = 0;

  try {
    const pending = await db
      .select()
      .from(scoreOutbox)
      .where(isNull(scoreOutbox.publishedAt))
      .orderBy(asc(scoreOutbox.id))
      .limit(MAX_RETRY_BATCH);

    for (const row of pending) {
      const ok = await dispatchOutboxMessage({
        outboxId: row.id,
        eventId: row.eventId,
        visibilityVersion: row.visibilityVersion,
        payloadType: row.payloadType as "score_upsert" | "visibility_change",
        payload: row.payload,
      });
      if (ok) published++;
      else failed++;
    }

    // Bounded retention cleanup for already-published rows
    const cutoff = new Date(Date.now() - OUTBOX_RETENTION_MS);
    await db
      .delete(scoreOutbox)
      .where(lt(scoreOutbox.createdAt, cutoff));
  } catch (err) {
    logger.warn(
      { event: "outbox.flush_error", err: scrubErrorMessage(err) },
      "Outbox flush failed",
    );
  }

  return { published, failed };
}
