import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import { logger, scrubErrorMessage } from "@/lib/logger";

const globalForDb = globalThis as unknown as {
  __pgPool?: Pool;
  __drizzleDb?: NodePgDatabase<typeof schema>;
};

export function getPool(): Pool {
  if (!globalForDb.__pgPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL environment variable is not set");
    }

    const pool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 15_000),
    });

    // Prevent idle client disconnects (e.g., cloud DB failover) from crashing Node
    pool.on("error", (err) => {
      logger.warn(
        { event: "db.pool_error", err: scrubErrorMessage(err) },
        "PostgreSQL idle pool client error",
      );
    });

    globalForDb.__pgPool = pool;
  }
  return globalForDb.__pgPool;
}

export function getDb(): NodePgDatabase<typeof schema> {
  if (!globalForDb.__drizzleDb) {
    globalForDb.__drizzleDb = drizzle(getPool(), { schema });
  }
  return globalForDb.__drizzleDb;
}

export const db = new Proxy({} as NodePgDatabase<typeof schema>, {
  get(_target, prop, receiver) {
    const realDb = getDb();
    const value = Reflect.get(realDb, prop, receiver);
    return typeof value === "function" ? value.bind(realDb) : value;
  },
});

export function getExistingPoolStats(): { total: number; idle: number; waiting: number } | null {
  const pool = globalForDb.__pgPool;
  if (!pool) return null;
  return {
    total: pool.totalCount,
    idle: pool.idleCount,
    waiting: pool.waitingCount,
  };
}

export async function pingDatabase(timeoutMs = 2000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const queryPromise = getPool().query("SELECT 1");
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("DB ping timeout")), timeoutMs);
    });
    await Promise.race([queryPromise, timeoutPromise]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
