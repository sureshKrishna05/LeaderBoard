import { describe, expect, it } from "vitest";
import {
  recordHttpRequest,
  recordRateLimit,
  recordScoreSubmission,
  recordSseEvent,
  registerPoolStatsProvider,
  renderPrometheusMetrics,
  setSseActiveConnections,
} from "../metrics";

describe("Prometheus metrics registry", () => {
  it("renders valid Prometheus 0.0.4 text with counters, histograms, gauges, and pool stats", () => {
    registerPoolStatsProvider(() => ({ total: 5, idle: 3, waiting: 1 }));
    setSseActiveConnections(12);
    recordSseEvent("connected");
    recordRateLimit("read_ip", "throttled");
    recordScoreSubmission("score", false);
    recordHttpRequest("/api/events/[eventId]/scores", 200, 0.042);

    const out = renderPrometheusMetrics();

    expect(out).toContain("# TYPE steam_score_process_up gauge");
    expect(out).toContain("# TYPE steam_score_nodejs_eventloop_lag_seconds gauge");
    expect(out).toContain("steam_score_sse_active_connections{");
    expect(out).toContain("} 12");
    expect(out).toContain('steam_score_pg_pool_connections{replica=');
    expect(out).toContain('state="waiting"} 1');
    expect(out).toContain('steam_score_rate_limit_total{');
    expect(out).toContain('bucket="read_ip",status="throttled"}');
    expect(out).toContain('steam_score_scores_total{');
    expect(out).toContain('action="score",replayed="false"}');
    expect(out).toContain('steam_score_http_request_duration_seconds_bucket{');
    expect(out).toContain('le="0.05"} 1');
    expect(out).toContain('le="+Inf"} 1');
  });

  it("escapes quotes and newlines safely in label values", () => {
    recordSseEvent('odd"label\nname');
    const out = renderPrometheusMetrics();
    expect(out).toContain('event="odd\\"label\\nname"');
  });
});
