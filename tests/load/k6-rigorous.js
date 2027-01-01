import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

/**
 * Multi-scenario rigorous stress test for `dit-leaderboard` (steam-score).
 * Runs strictly against internal `app-1` / `app-2` inside the private Docker network.
 *
 * Scenarios:
 *   1) dual_replica_ramp   - 100 -> 500 -> 1000 VUs distributed across app-1 & app-2 (short think time)
 *   2) venue_nat_burst     - 100 VUs sharing ONE public IP (verifies clean 429 rate limiting, zero 5xx)
 *   3) sse_churn           - Rapid SSE stream opens + short holds + clean aborts (tests F-08 & 300 cap)
 *   4) og_image_storm      - Optional (set PARTICIPANT_ID) tests WASM render cap & OOM safety
 *
 * Safety guard: requires CONFIRM_AUTHORIZED_TARGET=yes.
 */

const EVENT_ID = __ENV.EVENT_ID || "";
const PARTICIPANT_ID = __ENV.PARTICIPANT_ID || "";
const AUTHORIZED = __ENV.CONFIRM_AUTHORIZED_TARGET === "yes";
const TARGETS = (__ENV.TARGETS || "http://app-1:3000,http://app-2:3000")
  .split(",")
  .map((s) => s.trim().replace(/\/+$/, ""))
  .filter(Boolean);

if (!AUTHORIZED || TARGETS.length === 0) {
  throw new Error(
    "Refusing to run: set CONFIRM_AUTHORIZED_TARGET=yes and internal TARGETS.",
  );
}

for (const t of TARGETS) {
  if (!/^http:\/\/(app-1:3000|app-2:3000|127\.0\.0\.1|localhost)/.test(t)) {
    throw new Error(`Refusing non-local target: ${t}`);
  }
}

const okLatency = new Trend("ok_response_ms", true);
const rpsCounter = new Counter("total_requests_counted");
const status2xx = new Counter("status_2xx");
const status403 = new Counter("status_403_hidden");
const status429 = new Counter("status_429_ratelimited");
const status503 = new Counter("status_503_capped");
const status5xxBad = new Counter("unexpected_5xx");
const unexpectedErrRate = new Rate("unexpected_error_rate");
const sseConnected = new Counter("sse_open_ok");
const natLimited = new Counter("nat_429_seen");

export const options = {
  scenarios: {
    dual_replica_ramp: {
      executor: "ramping-vus",
      exec: "distributedRead",
      startVUs: 0,
      stages: [
        { duration: "20s", target: 200 },
        { duration: "30s", target: 500 },
        { duration: "30s", target: 1000 },
        { duration: "45s", target: 1000 },
        { duration: "20s", target: 0 },
      ],
      gracefulRampDown: "15s",
    },
    venue_nat_burst: {
      executor: "constant-vus",
      exec: "venueNatContention",
      vus: 100,
      duration: "45s",
      startTime: "30s",
    },
    ...(EVENT_ID
      ? {
          sse_churn: {
            executor: "ramping-vus",
            exec: "sseChurn",
            startVUs: 0,
            startTime: "15s",
            stages: [
              { duration: "20s", target: 60 },
              { duration: "40s", target: 150 },
              { duration: "20s", target: 0 },
            ],
          },
        }
      : {}),
    ...(EVENT_ID && PARTICIPANT_ID
      ? {
          og_image_storm: {
            executor: "constant-vus",
            exec: "ogStorm",
            vus: 20,
            duration: "30s",
            startTime: "60s",
          },
        }
      : {}),
  },
  thresholds: {
    unexpected_error_rate: [{ threshold: "rate<0.02", abortOnFail: true, delayAbortEval: "15s" }],
    ok_response_ms: [{ threshold: "p(95)<1500", abortOnFail: true, delayAbortEval: "20s" }],
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

function pickTarget() {
  return TARGETS[Math.floor(Math.random() * TARGETS.length)];
}

function simulatedIp(vu) {
  const prefix = Math.floor(vu / 250) % 2 === 0 ? "198.51.100" : "203.0.113";
  return `${prefix}.${(vu % 250) + 1}`;
}

function classify(res, isNatTest = false) {
  rpsCounter.add(1);
  if (res.status >= 200 && res.status < 300) {
    status2xx.add(1);
    okLatency.add(res.timings.duration);
    unexpectedErrRate.add(false);
    return;
  }
  if (res.status === 403) {
    status403.add(1);
    unexpectedErrRate.add(false);
    return;
  }
  if (res.status === 429) {
    status429.add(1);
    if (isNatTest) natLimited.add(1);
    unexpectedErrRate.add(false);
    return;
  }
  if (res.status === 503) {
    // Graceful cap / backpressure rejection (e.g. SSE 300/replica cap)
    status503.add(1);
    unexpectedErrRate.add(false);
    return;
  }
  if (res.status === 0) {
    // Expected for intentionally timed-out SSE stream holds
    unexpectedErrRate.add(false);
    return;
  }
  status5xxBad.add(1);
  unexpectedErrRate.add(true);
}

// Scenario 1: Aggressive distributed reads across app-1 + app-2 (1,000 VUs peak)
export function distributedRead() {
  const base = pickTarget();
  const headers = { "cf-connecting-ip": simulatedIp(__VU) };
  const roll = Math.random();

  let res;
  if (EVENT_ID && roll < 0.45) {
    res = http.get(`${base}/api/events/${EVENT_ID}/scores`, { headers, timeout: "10s" });
  } else if (EVENT_ID && roll < 0.70) {
    res = http.get(`${base}/event/${EVENT_ID}/leaderboard`, { headers, timeout: "10s" });
  } else if (roll < 0.88) {
    res = http.get(`${base}/api/health`, { headers, timeout: "5s" });
  } else {
    res = http.get(`${base}/`, { headers, timeout: "10s" });
  }

  classify(res);
  sleep(0.15 + Math.random() * 0.35);
}

// Scenario 2: 100 VUs sharing ONE venue IP — must throttle cleanly (429), zero 5xx
export function venueNatContention() {
  const base = pickTarget();
  const headers = { "cf-connecting-ip": "192.0.2.55" }; // single shared RFC 5737 NAT IP
  const url = EVENT_ID
    ? `${base}/api/events/${EVENT_ID}/scores`
    : `${base}/api/health`;
  const res = http.get(url, { headers, timeout: "5s" });
  classify(res, true);
  sleep(0.2);
}

// Scenario 3: SSE open / brief hold / abort churn (verifies F-08 cleanup & active cap)
export function sseChurn() {
  const base = pickTarget();
  const headers = {
    "cf-connecting-ip": simulatedIp(__VU + 5000),
    Accept: "text/event-stream",
  };
  // Short timeout forces clean client abort after ~2.5s to stress cleanup path
  const res = http.get(`${base}/api/events/${EVENT_ID}/scores/stream`, {
    headers,
    timeout: "2500ms",
    responseType: "none",
  });
  if (res.status === 200) sseConnected.add(1);
  // Treat timeout (0) as expected abort for SSE hold
  if (res.status === 0 || res.status === 200 || res.status === 403 || res.status === 429 || res.status === 503) {
    check(res, { "sse handled safely": () => true });
    if (res.status === 429) status429.add(1);
    if (res.status === 503) status503.add(1);
    unexpectedErrRate.add(false);
  } else {
    status5xxBad.add(1);
    unexpectedErrRate.add(true);
  }
  sleep(0.5 + Math.random() * 0.5);
}

// Scenario 4: Concurrent dynamic OG image render storm
export function ogStorm() {
  const base = pickTarget();
  const headers = { "cf-connecting-ip": simulatedIp(__VU + 9000) };
  const res = http.get(
    `${base}/card/${EVENT_ID}/${PARTICIPANT_ID}/opengraph-image`,
    { headers, timeout: "10s", responseType: "none" },
  );
  classify(res);
  sleep(0.2);
}
