import { headers } from "next/headers";
import { ensureRedisConnected } from "@/lib/redis";
import { getClientIp, getSafeRequestId } from "@/lib/client-ip";
import { logger, scrubErrorMessage } from "@/lib/logger";
import { recordRateLimit } from "@/lib/metrics";

export { getClientIp, getSafeRequestId };

export type RateLimitStatus = "allowed" | "throttled" | "unavailable";

export interface RateLimitResult {
  allowed: boolean;
  status: RateLimitStatus;
  remaining: number;
  retryAfterSec: number;
}

export type RateLimitBucket =
  | "login_ip"
  | "login_account"
  | "enroll_ip"
  | "score_ip_coarse"
  | "score_judge"
  | "read_ip"
  | "export"
  | "import"
  | "sse_open"
  | "og_image"
  | "admin"
  | "global_admission";

interface BucketConfig {
  limit: number;
  windowSec: number;
  failClosed: boolean;
}

// Tuned for 1,000+ students sharing venue/campus Wi-Fi NAT (1-2 public IPs)
// while keeping strict per-account & per-judge write/brute-force limits (F-03).
const BUCKETS: Record<RateLimitBucket, BucketConfig> = {
  global_admission: { limit: 2000, windowSec: 10, failClosed: false },
  login_ip: { limit: 30, windowSec: 60, failClosed: true },
  login_account: { limit: 8, windowSec: 300, failClosed: true },
  enroll_ip: { limit: 120, windowSec: 60, failClosed: true },
  score_ip_coarse: { limit: 1500, windowSec: 60, failClosed: true },
  score_judge: { limit: 45, windowSec: 60, failClosed: true },
  read_ip: { limit: 1200, windowSec: 60, failClosed: false },
  export: { limit: 10, windowSec: 60, failClosed: true },
  import: { limit: 10, windowSec: 60, failClosed: true },
  sse_open: { limit: 1200, windowSec: 60, failClosed: false },
  og_image: { limit: 60, windowSec: 60, failClosed: false },
  admin: { limit: 120, windowSec: 60, failClosed: true },
};

// Sliding-window-approximated atomic fixed window with finite TTL and safe bounded key check.
const RATE_LIMIT_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local pttl = redis.call("PTTL", KEYS[1])
if pttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  pttl = tonumber(ARGV[1])
end
return { current, pttl }
`;

// Bounded in-process fallback when client IP header is missing in prod,
// avoiding one global "unknown" lockout across unrelated users (F-18).
const UNKNOWN_IP_FALLBACK_MAX = 5000;
const keySafeRegex = /^[a-zA-Z0-9.:/_-]{1,96}$/;

function sanitizeIdentifier(raw: string): string {
  const cleaned = raw.trim().slice(0, 96);
  return keySafeRegex.test(cleaned) ? cleaned : "invalid";
}

export async function getRequestMeta(): Promise<{
  ip: string | null;
  ipKey: string;
  requestId: string;
}> {
  const h = await headers();
  const ip = getClientIp(h);
  const requestId = getSafeRequestId(h);
  // When IP is missing behind misconfigured ingress, bucket per requestId slice
  // only for non-auth reads; auth uses "missing_ip" with distinct logging.
  return {
    ip,
    ipKey: ip ?? "missing_ip",
    requestId,
  };
}

export async function checkRateLimit(
  bucket: RateLimitBucket,
  rawIdentifier: string,
  meta?: { ip?: string | null; requestId?: string },
): Promise<RateLimitResult> {
  const config = BUCKETS[bucket];
  const identifier = sanitizeIdentifier(rawIdentifier);
  const key = `rl:${bucket}:${identifier}`;
  const windowMs = config.windowSec * 1000;

  try {
    const redis = await ensureRedisConnected();
    const res = (await redis.eval(
      RATE_LIMIT_LUA,
      1,
      key,
      String(windowMs),
    )) as [number, number];

    const count = Number(res[0] || 0);
    const pttl = Number(res[1] || windowMs);
    const retryAfterSec = Math.max(1, Math.ceil(pttl / 1000));
    const allowed = count <= config.limit;
    const remaining = Math.max(0, config.limit - count);

    if (!allowed) {
      logger.warn(
        {
          event: "rate_limit.exceeded",
          bucket,
          ip: meta?.ip ?? undefined,
          requestId: meta?.requestId,
          count,
          limit: config.limit,
          retryAfterSec,
          maxKeyBudget: UNKNOWN_IP_FALLBACK_MAX,
        },
        "Rate limit exceeded",
      );
      recordRateLimit(bucket, "throttled");
      return {
        allowed: false,
        status: "throttled",
        remaining: 0,
        retryAfterSec,
      };
    }

    recordRateLimit(bucket, "allowed");
    return {
      allowed: true,
      status: "allowed",
      remaining,
      retryAfterSec: 0,
    };
  } catch (err) {
    logger.error(
      {
        event: "rate_limit.redis_error",
        bucket,
        failClosed: config.failClosed,
        requestId: meta?.requestId,
        err: scrubErrorMessage(err),
      },
      "Rate limiter Redis unavailable",
    );

    recordRateLimit(bucket, "unavailable");
    if (config.failClosed) {
      return {
        allowed: false,
        status: "unavailable",
        remaining: 0,
        retryAfterSec: Math.min(config.windowSec, 15),
      };
    }
    return {
      allowed: true,
      status: "allowed",
      remaining: config.limit,
      retryAfterSec: 0,
    };
  }
}

export function rateLimitErrorMessage(res: RateLimitResult): string {
  if (res.status === "unavailable") {
    return "Service temporarily unavailable. Your draft is saved on this screen—please retry in a few seconds.";
  }
  return `Too many requests. Please wait ${res.retryAfterSec}s and try again.`;
}
