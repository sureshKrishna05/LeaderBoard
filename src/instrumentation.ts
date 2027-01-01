import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { logger } = await import("@/lib/logger");

    const required = [
      "DATABASE_URL",
      "REDIS_URL",
      "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY",
    ];
    const missing = required.filter((key) => !process.env[key]);

    // Fail fast in production runtime (skip during build-time static analysis)
    const isBuild = process.env.NEXT_PHASE === "phase-production-build";
    if (process.env.NODE_ENV === "production" && !isBuild && missing.length > 0) {
      logger.fatal(
        { event: "startup.missing_required_env", missing },
        "Missing required production environment variables",
      );
      throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
    }

    if (process.env.NODE_ENV === "production" && !isBuild) {
      if (process.env.ALLOW_FORWARDED_FOR_DEV === "true") {
        logger.warn(
          { event: "startup.insecure_override_ignored", flag: "ALLOW_FORWARDED_FOR_DEV" },
          "ALLOW_FORWARDED_FOR_DEV is ignored in production",
        );
      }
      if (process.env.COOKIE_SECURE === "false") {
        logger.warn(
          { event: "startup.insecure_cookie_mode" },
          "COOKIE_SECURE=false is active — use only for local HTTP testing",
        );
      }
    }

    if (!isBuild) {
      const { registerPoolStatsProvider, startMetricsServer } = await import(
        "@/lib/metrics"
      );
      const { getExistingPoolStats } = await import("@/db");
      registerPoolStatsProvider(getExistingPoolStats);
      const metricsServer = startMetricsServer();
      if (metricsServer) {
        logger.info(
          {
            event: "startup.metrics_ready",
            port: Number(process.env.METRICS_PORT || 9100),
            instance: process.env.APP_INSTANCE || process.env.HOSTNAME || "local",
          },
          "Internal Prometheus metrics server started",
        );
      }

      // Cross-replica cache invalidation + periodic transactional outbox retry loop
      const g = globalThis as unknown as { __outboxRetryStarted?: boolean };
      if (!g.__outboxRetryStarted) {
        g.__outboxRetryStarted = true;
        const { subscribeToCacheInvalidations } = await import("@/lib/redis");
        const { applyLocalCacheInvalidation } = await import("@/lib/queries");
        const { flushPendingOutbox } = await import("@/lib/outbox");

        const thisInstance = process.env.APP_INSTANCE || process.env.HOSTNAME || "local";
        void subscribeToCacheInvalidations((msg) => {
          if (msg.origin === thisInstance) return;
          applyLocalCacheInvalidation(msg.eventId, msg.scopes);
        });

        let flushing = false;
        const timer = setInterval(() => {
          if (flushing) return;
          flushing = true;
          void flushPendingOutbox().finally(() => {
            flushing = false;
          });
        }, 15_000);
        timer.unref();
      }
    }

    logger.info(
      {
        event: "startup.ready",
        nodeVersion: process.version,
        instance: process.env.APP_INSTANCE || process.env.HOSTNAME || "local",
      },
      "Next.js server registered",
    );
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  err,
  request,
  context,
) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { logger, sanitizeRouteForLog, scrubErrorMessage } = await import(
      "@/lib/logger"
    );
    const errorObj = err as Error & { digest?: string };
    const headers = request.headers;
    const reqIdHeader = headers["cf-ray"] || headers["x-request-id"];
    const requestId = Array.isArray(reqIdHeader) ? reqIdHeader[0] : reqIdHeader;

    logger.error(
      {
        event: "http.request_error",
        route: sanitizeRouteForLog(request.path),
        method: request.method,
        routePath: context.routePath,
        routeType: context.routeType,
        routerKind: context.routerKind,
        digest: errorObj?.digest,
        requestId,
        err: scrubErrorMessage(err),
      },
      "Unhandled Next.js request error",
    );
  }
};
