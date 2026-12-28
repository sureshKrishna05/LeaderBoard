import Redis from "ioredis";
import { EventEmitter } from "events";
import { logger, scrubErrorMessage } from "@/lib/logger";

export interface OutboxBroadcastMessage {
  outboxId: number;
  eventId: string;
  visibilityVersion: number;
  payloadType: "score_upsert" | "visibility_change";
  payload: Record<string, unknown>;
}

const CHANNEL_PREFIX = "ev_updates:";

const globalForRedis = globalThis as unknown as {
  __redisClient?: Redis;
  __redisConnecting?: Promise<Redis> | null;
  __redisSubscriber?: Redis;
  __redisSubConnecting?: Promise<Redis> | null;
  __eventEmitter?: EventEmitter;
  __subscribedChannels?: Map<string, number>;
};

function createRedisConnection(role: "cmd" | "sub"): Redis {
  const url = process.env.REDIS_URL || "redis://127.0.0.1:6379";
  const client = new Redis(url, {
    maxRetriesPerRequest: role === "cmd" ? 2 : null,
    enableReadyCheck: true,
    lazyConnect: true,
    connectTimeout: 3000,
    retryStrategy(times) {
      return Math.min(times * 200, 5000);
    },
  });

  client.on("error", (err) => {
    logger.warn(
      { event: "redis.error", role, err: scrubErrorMessage(err) },
      "Redis connection error",
    );
  });

  client.on("ready", () => {
    logger.info({ event: "redis.ready", role }, "Redis connection ready");
  });

  return client;
}

export function getRedis(): Redis {
  if (!globalForRedis.__redisClient) {
    globalForRedis.__redisClient = createRedisConnection("cmd");
  }
  return globalForRedis.__redisClient;
}

/**
 * Shared in-flight connect promise with failure reset prevents duplicate
 * concurrent `.connect()` races during cold start.
 */
export async function ensureRedisConnected(): Promise<Redis> {
  const client = getRedis();
  if (client.status === "ready" || client.status === "connect") {
    return client;
  }
  if (!globalForRedis.__redisConnecting) {
    globalForRedis.__redisConnecting = client
      .connect()
      .then(() => client)
      .catch((err) => {
        globalForRedis.__redisConnecting = null;
        throw err;
      })
      .finally(() => {
        if (client.status === "ready" || client.status === "connect") {
          globalForRedis.__redisConnecting = null;
        }
      });
  }
  return globalForRedis.__redisConnecting;
}

function getEmitter(): EventEmitter {
  if (!globalForRedis.__eventEmitter) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(500);
    globalForRedis.__eventEmitter = emitter;
  }
  return globalForRedis.__eventEmitter;
}

function getChannelCounts(): Map<string, number> {
  if (!globalForRedis.__subscribedChannels) {
    globalForRedis.__subscribedChannels = new Map();
  }
  return globalForRedis.__subscribedChannels;
}

async function ensureSubscriberConnected(): Promise<Redis> {
  if (!globalForRedis.__redisSubscriber) {
    const sub = createRedisConnection("sub");
    sub.on("message", (channel, rawMessage) => {
      try {
        const parsed = JSON.parse(rawMessage) as OutboxBroadcastMessage;
        getEmitter().emit(channel, parsed);
      } catch (err) {
        logger.warn(
          { event: "redis.message_parse_error", channel, err: scrubErrorMessage(err) },
          "Failed to parse Redis pub/sub message",
        );
      }
    });
    globalForRedis.__redisSubscriber = sub;
  }

  const sub = globalForRedis.__redisSubscriber;
  if (sub.status === "ready" || sub.status === "connect") {
    return sub;
  }
  if (!globalForRedis.__redisSubConnecting) {
    globalForRedis.__redisSubConnecting = sub
      .connect()
      .then(() => sub)
      .catch((err) => {
        globalForRedis.__redisSubConnecting = null;
        throw err;
      })
      .finally(() => {
        if (sub.status === "ready" || sub.status === "connect") {
          globalForRedis.__redisSubConnecting = null;
        }
      });
  }
  return globalForRedis.__redisSubConnecting;
}

export async function publishEventUpdate(
  msg: OutboxBroadcastMessage,
): Promise<boolean> {
  const channel = `${CHANNEL_PREFIX}${msg.eventId}`;
  try {
    const client = await ensureRedisConnected();
    await client.publish(channel, JSON.stringify(msg));
    return true;
  } catch (err) {
    logger.warn(
      { event: "redis.publish_failed", eventId: msg.eventId, outboxId: msg.outboxId, err: scrubErrorMessage(err) },
      "Failed to publish outbox message to Redis",
    );
    return false;
  }
}

export async function subscribeToEventUpdates(
  eventId: string,
  onMessage: (msg: OutboxBroadcastMessage) => void,
): Promise<() => Promise<void>> {
  const channel = `${CHANNEL_PREFIX}${eventId}`;
  const emitter = getEmitter();
  const counts = getChannelCounts();
  const sub = await ensureSubscriberConnected();

  const current = counts.get(channel) || 0;
  counts.set(channel, current + 1);
  emitter.on(channel, onMessage);

  if (current === 0) {
    try {
      await sub.subscribe(channel);
    } catch (err) {
      emitter.off(channel, onMessage);
      counts.delete(channel);
      throw err;
    }
  }

  let closed = false;
  return async () => {
    if (closed) return;
    closed = true;
    emitter.off(channel, onMessage);
    const nextCount = (counts.get(channel) || 1) - 1;
    if (nextCount <= 0) {
      counts.delete(channel);
      try {
        await sub.unsubscribe(channel);
      } catch (err) {
        logger.warn(
          { event: "redis.unsubscribe_failed", channel, err: scrubErrorMessage(err) },
          "Failed to unsubscribe from Redis channel",
        );
      }
    } else {
      counts.set(channel, nextCount);
    }
  };
}

export function getActiveSubscriptionCount(): number {
  let total = 0;
  for (const count of getChannelCounts().values()) total += count;
  return total;
}

export async function pingRedis(timeoutMs = 2000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Redis ping timeout")), timeoutMs);
    });
    const run = async () => {
      const client = await ensureRedisConnected();
      return (await client.ping()) === "PONG";
    };
    return await Promise.race([run(), timeoutPromise]);
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
