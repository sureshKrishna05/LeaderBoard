import http from "node:http";
import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";

const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5];

export interface PoolStatsSnapshot {
  total: number;
  idle: number;
  waiting: number;
}

interface HistogramData {
  buckets: number[]; // parallel to DURATION_BUCKETS (cumulative computed on render)
  sum: number;
  count: number;
}

interface MetricsStore {
  counters: Map<string, { help: string; name: string; labelNames: string[]; values: Map<string, number> }>;
  histograms: Map<string, { help: string; name: string; labelNames: string[]; values: Map<string, HistogramData> }>;
  gauges: Map<string, number>;
  loopHistogram: IntervalHistogram | null;
  lastLoopResetMs: number;
  lastLoopSnapshot: { p50: number; p95: number; p99: number; max: number; mean: number };
  poolStatsProvider: (() => PoolStatsSnapshot | null) | null;
  serverStarted: boolean;
}

const globalForMetrics = globalThis as unknown as {
  __steamScoreMetrics?: MetricsStore;
};

function getStore(): MetricsStore {
  if (!globalForMetrics.__steamScoreMetrics) {
    globalForMetrics.__steamScoreMetrics = {
      counters: new Map(),
      histograms: new Map(),
      gauges: new Map(),
      loopHistogram: null,
      lastLoopResetMs: Date.now(),
      lastLoopSnapshot: { p50: 0, p95: 0, p99: 0, max: 0, mean: 0 },
      poolStatsProvider: null,
      serverStarted: false,
    };
  }
  return globalForMetrics.__steamScoreMetrics;
}

function replicaLabel(): string {
  return process.env.APP_INSTANCE || process.env.HOSTNAME || "local";
}

function escapeLabelValue(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

function sanitizeLabel(val: string): string {
  const trimmed = val.trim().slice(0, 80);
  return trimmed.length > 0 ? trimmed : "unknown";
}

function labelKey(values: string[]): string {
  return values.map(sanitizeLabel).join("\x1f");
}

function formatLabels(names: string[], values: string[]): string {
  const pairs = names.map((name, i) => `${name}="${escapeLabelValue(values[i] ?? "")}"`);
  return `{${pairs.join(",")}}`;
}

export function incCounter(
  name: string,
  help: string,
  labels: Record<string, string> = {},
  delta = 1,
): void {
  const store = getStore();
  const labelNames = Object.keys(labels).sort();
  let entry = store.counters.get(name);
  if (!entry) {
    entry = { name, help, labelNames, values: new Map() };
    store.counters.set(name, entry);
  }
  const key = labelKey(labelNames.map((k) => labels[k] ?? ""));
  entry.values.set(key, (entry.values.get(key) ?? 0) + delta);
}

export function observeDuration(
  name: string,
  help: string,
  seconds: number,
  labels: Record<string, string> = {},
): void {
  if (!Number.isFinite(seconds) || seconds < 0) return;
  const store = getStore();
  const labelNames = Object.keys(labels).sort();
  let entry = store.histograms.get(name);
  if (!entry) {
    entry = { name, help, labelNames, values: new Map() };
    store.histograms.set(name, entry);
  }
  const key = labelKey(labelNames.map((k) => labels[k] ?? ""));
  let hist = entry.values.get(key);
  if (!hist) {
    hist = { buckets: new Array(DURATION_BUCKETS.length).fill(0), sum: 0, count: 0 };
    entry.values.set(key, hist);
  }
  for (let i = 0; i < DURATION_BUCKETS.length; i++) {
    if (seconds <= DURATION_BUCKETS[i]) {
      hist.buckets[i] += 1;
      break;
    }
  }
  hist.sum += seconds;
  hist.count += 1;
}

export function setGauge(name: string, value: number): void {
  if (!Number.isFinite(value)) return;
  getStore().gauges.set(name, value);
}

export function recordHttpRequest(route: string, status: number, durationSec: number): void {
  const statusStr = String(status);
  incCounter(
    "steam_score_http_requests_total",
    "Total HTTP requests handled by route template and status code",
    { route, status: statusStr },
  );
  observeDuration(
    "steam_score_http_request_duration_seconds",
    "HTTP request duration in seconds by route template",
    durationSec,
    { route },
  );
}

export function recordRateLimit(bucket: string, status: "allowed" | "throttled" | "unavailable"): void {
  incCounter(
    "steam_score_rate_limit_total",
    "Rate limit evaluations by bucket and outcome",
    { bucket, status },
  );
}

export function recordSseEvent(event: string): void {
  incCounter(
    "steam_score_sse_events_total",
    "SSE lifecycle events by type",
    { event },
  );
}

export function setSseActiveConnections(count: number): void {
  setGauge("steam_score_sse_active_connections", Math.max(0, count));
}

export function recordScoreSubmission(action: string, replayed: boolean): void {
  incCounter(
    "steam_score_scores_total",
    "Score write outcomes by action and replay status",
    { action, replayed: replayed ? "true" : "false" },
  );
}

export function registerPoolStatsProvider(provider: () => PoolStatsSnapshot | null): void {
  getStore().poolStatsProvider = provider;
}

function ensureEventLoopMonitor(): IntervalHistogram | null {
  const store = getStore();
  if (!store.loopHistogram) {
    try {
      const h = monitorEventLoopDelay({ resolution: 20 });
      h.enable();
      store.loopHistogram = h;
      store.lastLoopResetMs = Date.now();
    } catch {
      return null;
    }
  }
  return store.loopHistogram;
}

function readEventLoopSnapshot() {
  const store = getStore();
  const h = ensureEventLoopMonitor();
  if (!h) return store.lastLoopSnapshot;

  // Convert nanoseconds -> seconds; reset per scrape window (>= 5s) so spikes stand out
  const snapshot = {
    p50: Number.isFinite(h.percentile(50)) ? h.percentile(50) / 1e9 : 0,
    p95: Number.isFinite(h.percentile(95)) ? h.percentile(95) / 1e9 : 0,
    p99: Number.isFinite(h.percentile(99)) ? h.percentile(99) / 1e9 : 0,
    max: Number.isFinite(h.max) ? h.max / 1e9 : 0,
    mean: Number.isFinite(h.mean) ? h.mean / 1e9 : 0,
  };

  const now = Date.now();
  if (now - store.lastLoopResetMs >= 5_000) {
    store.lastLoopSnapshot = snapshot;
    store.lastLoopResetMs = now;
    h.reset();
  }
  return snapshot;
}

export function renderPrometheusMetrics(): string {
  const store = getStore();
  const replica = replicaLabel();
  const lines: string[] = [];

  // Process & runtime health
  const mem = process.memoryUsage();
  const loop = readEventLoopSnapshot();

  lines.push("# HELP steam_score_process_up Whether the Node.js application process is up");
  lines.push("# TYPE steam_score_process_up gauge");
  lines.push(`steam_score_process_up${formatLabels(["replica"], [replica])} 1`);

  lines.push("# HELP steam_score_process_uptime_seconds Process uptime in seconds");
  lines.push("# TYPE steam_score_process_uptime_seconds gauge");
  lines.push(`steam_score_process_uptime_seconds${formatLabels(["replica"], [replica])} ${process.uptime().toFixed(2)}`);

  lines.push("# HELP steam_score_process_memory_bytes Node.js process memory usage in bytes");
  lines.push("# TYPE steam_score_process_memory_bytes gauge");
  lines.push(`steam_score_process_memory_bytes${formatLabels(["replica", "type"], [replica, "rss"])} ${mem.rss}`);
  lines.push(`steam_score_process_memory_bytes${formatLabels(["replica", "type"], [replica, "heap_total"])} ${mem.heapTotal}`);
  lines.push(`steam_score_process_memory_bytes${formatLabels(["replica", "type"], [replica, "heap_used"])} ${mem.heapUsed}`);
  lines.push(`steam_score_process_memory_bytes${formatLabels(["replica", "type"], [replica, "external"])} ${mem.external}`);

  lines.push("# HELP steam_score_nodejs_eventloop_lag_seconds Node.js event loop delay in seconds");
  lines.push("# TYPE steam_score_nodejs_eventloop_lag_seconds gauge");
  lines.push(`steam_score_nodejs_eventloop_lag_seconds${formatLabels(["replica", "quantile"], [replica, "0.5"])} ${loop.p50.toFixed(6)}`);
  lines.push(`steam_score_nodejs_eventloop_lag_seconds${formatLabels(["replica", "quantile"], [replica, "0.95"])} ${loop.p95.toFixed(6)}`);
  lines.push(`steam_score_nodejs_eventloop_lag_seconds${formatLabels(["replica", "quantile"], [replica, "0.99"])} ${loop.p99.toFixed(6)}`);
  lines.push(`steam_score_nodejs_eventloop_lag_seconds${formatLabels(["replica", "quantile"], [replica, "max"])} ${loop.max.toFixed(6)}`);
  lines.push(`steam_score_nodejs_eventloop_lag_seconds${formatLabels(["replica", "quantile"], [replica, "mean"])} ${loop.mean.toFixed(6)}`);

  // Active SSE connections
  const sseActive = store.gauges.get("steam_score_sse_active_connections") ?? 0;
  lines.push("# HELP steam_score_sse_active_connections Current open SSE streams on this replica");
  lines.push("# TYPE steam_score_sse_active_connections gauge");
  lines.push(`steam_score_sse_active_connections${formatLabels(["replica"], [replica])} ${sseActive}`);

  // PostgreSQL pool stats (read live without triggering a connection)
  const poolStats = store.poolStatsProvider?.();
  if (poolStats) {
    lines.push("# HELP steam_score_pg_pool_connections PostgreSQL pool connections by state");
    lines.push("# TYPE steam_score_pg_pool_connections gauge");
    lines.push(`steam_score_pg_pool_connections${formatLabels(["replica", "state"], [replica, "total"])} ${poolStats.total}`);
    lines.push(`steam_score_pg_pool_connections${formatLabels(["replica", "state"], [replica, "idle"])} ${poolStats.idle}`);
    lines.push(`steam_score_pg_pool_connections${formatLabels(["replica", "state"], [replica, "waiting"])} ${poolStats.waiting}`);
  }

  // Counters
  for (const counter of store.counters.values()) {
    lines.push(`# HELP ${counter.name} ${counter.help}`);
    lines.push(`# TYPE ${counter.name} counter`);
    for (const [rawKey, value] of counter.values.entries()) {
      const vals = rawKey ? rawKey.split("\x1f") : [];
      lines.push(
        `${counter.name}${formatLabels(["replica", ...counter.labelNames], [replica, ...vals])} ${value}`,
      );
    }
  }

  // Histograms
  for (const histEntry of store.histograms.values()) {
    lines.push(`# HELP ${histEntry.name} ${histEntry.help}`);
    lines.push(`# TYPE ${histEntry.name} histogram`);
    for (const [rawKey, hist] of histEntry.values.entries()) {
      const vals = rawKey ? rawKey.split("\x1f") : [];
      let cumulative = 0;
      for (let i = 0; i < DURATION_BUCKETS.length; i++) {
        cumulative += hist.buckets[i];
        lines.push(
          `${histEntry.name}_bucket${formatLabels(
            ["replica", ...histEntry.labelNames, "le"],
            [replica, ...vals, String(DURATION_BUCKETS[i])],
          )} ${cumulative}`,
        );
      }
      lines.push(
        `${histEntry.name}_bucket${formatLabels(
          ["replica", ...histEntry.labelNames, "le"],
          [replica, ...vals, "+Inf"],
        )} ${hist.count}`,
      );
      lines.push(
        `${histEntry.name}_sum${formatLabels(["replica", ...histEntry.labelNames], [replica, ...vals])} ${hist.sum.toFixed(6)}`,
      );
      lines.push(
        `${histEntry.name}_count${formatLabels(["replica", ...histEntry.labelNames], [replica, ...vals])} ${hist.count}`,
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

export function startMetricsServer(): http.Server | null {
  if (process.env.METRICS_ENABLED !== "true") {
    return null;
  }

  const store = getStore();
  if (store.serverStarted) {
    return null;
  }
  store.serverStarted = true;
  ensureEventLoopMonitor();

  const host = process.env.METRICS_HOST || "0.0.0.0";
  const port = Number(process.env.METRICS_PORT || 9100);

  const server = http.createServer((req, res) => {
    const pathname = (req.url || "").split("?")[0];
    if (req.method !== "GET" || pathname !== "/metrics") {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found\n");
      return;
    }

    const body = renderPrometheusMetrics();
    res.writeHead(200, {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(body);
  });

  server.on("error", () => {
    // Allow app to stay healthy even if metrics port is unavailable in dev/multi-process checks
    store.serverStarted = false;
  });

  server.listen(port, host);
  server.unref();
  return server;
}
