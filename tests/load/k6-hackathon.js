import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

/**
 * Staged read/API load test for `dit-leaderboard` (steam-score).
 *
 * SAFETY GUARD:
 * - Never run uninvited floods against a public service.
 * - Requires CONFIRM_AUTHORIZED_TARGET=yes and explicit TARGET_URL.
 * - 1,000-VU stage only runs when ALLOW_1000_VUS=true.
 *
 * Usage (inside server Docker network — bypasses Cloudflare edge throttling
 * and simulates distributed client IPs cleanly using RFC 5737 TEST-NET-2):
 *   TARGET_URL=http://app-1:3000 \
 *   EVENT_ID=<test-event-id> \
 *   CONFIRM_AUTHORIZED_TARGET=yes \
 *   ALLOW_1000_VUS=true \
 *   SIMULATE_CLIENT_IPS=true \
 *   k6 run tests/load/k6-hackathon.js
 */

const TARGET_URL = (__ENV.TARGET_URL || "").replace(/\/+$/, "");
const EVENT_ID = __ENV.EVENT_ID || "";
const AUTHORIZED = __ENV.CONFIRM_AUTHORIZED_TARGET === "yes";
const ALLOW_1000 = __ENV.ALLOW_1000_VUS === "true";
const SIMULATE_IPS = __ENV.SIMULATE_CLIENT_IPS === "true";
const MODE = __ENV.TEST_MODE || "api"; // "api" | "mixed"

if (!TARGET_URL || !AUTHORIZED) {
  throw new Error(
    "Refusing to start: set TARGET_URL and CONFIRM_AUTHORIZED_TARGET=yes explicitly.",
  );
}

// Custom metrics: separate intentional 429/503 caps from unexpected 5xx errors
const intentionalLimited = new Counter("intentional_429_503");
const unexpectedErrors = new Rate("unexpected_error_rate");
const unexpected5xx = new Counter("unexpected_5xx");
const okLatency = new Trend("ok_response_ms", true);

const stages = [
  { duration: "20s", target: 50 },
  { duration: "30s", target: 100 },
  { duration: "30s", target: 300 },
  { duration: "40s", target: 500 },
  ...(ALLOW_1000
    ? [
        { duration: "45s", target: 1000 },
        { duration: "30s", target: 1000 },
      ]
    : []),
  { duration: "20s", target: 0 },
];

export const options = {
  stages,
  thresholds: {
    // Abort automatically if unexpected failures surge or latency collapses
    unexpected_error_rate: [{ threshold: "rate<0.02", abortOnFail: true, delayAbortEval: "15s" }],
    ok_response_ms: [{ threshold: "p(95)<2000", abortOnFail: true, delayAbortEval: "20s" }],
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

function buildHeaders() {
  const headers = { "Accept": "application/json, text/html" };
  if (SIMULATE_IPS) {
    // RFC 5737 documentation range 198.51.100.x / 203.0.113.x (internal Docker tests only)
    const bucket = __VU % 250;
    const prefix = Math.floor(__VU / 250) % 2 === 0 ? "198.51.100" : "203.0.113";
    headers["cf-connecting-ip"] = `${prefix}.${bucket + 1}`;
  }
  return headers;
}

function record(res, label) {
  const isIntentionalLimit = res.status === 429 || res.status === 503;
  const isOk = res.status >= 200 && res.status < 400;
  const isHiddenExpected = res.status === 403 && label === "scores_api";

  if (isIntentionalLimit) {
    intentionalLimited.add(1);
    unexpectedErrors.add(false);
    return;
  }

  if (res.status >= 500) {
    unexpected5xx.add(1);
    unexpectedErrors.add(true);
    return;
  }

  if (isOk || isHiddenExpected) {
    okLatency.add(res.timings.duration);
    unexpectedErrors.add(false);
  } else {
    unexpectedErrors.add(true);
  }

  check(res, {
    [`${label} acceptable status`]: () => isOk || isHiddenExpected || isIntentionalLimit,
  });
}

export default function () {
  const params = { headers: buildHeaders(), timeout: "10s" };
  const roll = Math.random();

  if (MODE === "mixed" && EVENT_ID && roll < 0.25) {
    record(http.get(`${TARGET_URL}/event/${EVENT_ID}/leaderboard`, params), "leaderboard_ssr");
  } else if (EVENT_ID && roll < 0.65) {
    record(http.get(`${TARGET_URL}/api/events/${EVENT_ID}/scores`, params), "scores_api");
  } else if (roll < 0.85) {
    record(http.get(`${TARGET_URL}/api/health`, params), "health");
  } else {
    record(http.get(`${TARGET_URL}/`, params), "landing");
  }

  sleep(0.5 + Math.random() * 1.5);
}
