"use server";

import { cache } from "react";
import { cookies } from "next/headers";
import { and, asc, eq, gt, lt } from "drizzle-orm";
import { db } from "@/db";
import { adminUsers, sessions } from "@/db/schema";
import {
  generateSessionToken,
  getDummyPasswordHash,
  hashSessionToken,
  isPasswordByteLengthValid,
  runWithScryptBudget,
  verifyPassword,
} from "@/lib/password";
import {
  checkRateLimit,
  getRequestMeta,
  rateLimitErrorMessage,
} from "@/lib/rate-limit";
import { logger, scrubErrorMessage } from "@/lib/logger";
import { hashToken } from "@/lib/tokens";

const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 5; // 5 days
const MAX_ACTIVE_SESSIONS_PER_USER = Math.max(
  1,
  Number(process.env.MAX_ADMIN_SESSIONS || 5),
);

function sessionCookieName(): string {
  const isProd =
    process.env.NODE_ENV === "production" &&
    process.env.COOKIE_SECURE !== "false";
  return isProd ? "__Host-session" : "session";
}

function getCookieOptions() {
  const isProd =
    process.env.NODE_ENV === "production" &&
    process.env.COOKIE_SECURE !== "false";
  return {
    maxAge: SESSION_MAX_AGE_SEC,
    httpOnly: true,
    secure: isProd,
    path: "/",
    sameSite: "lax" as const,
  };
}

export async function loginWithPassword(password: string, username?: string) {
  const meta = await getRequestMeta();

  // Separate IP and account admission budgets (F-03 / F-13 / F-18)
  const ipRl = await checkRateLimit("login_ip", meta.ipKey, meta);
  if (!ipRl.allowed) {
    return { error: rateLimitErrorMessage(ipRl) };
  }

  // Bound username length without logging raw untrusted input (F-13)
  const rawUsername = (
    typeof username === "string" && username.trim().length > 0
      ? username
      : process.env.ADMIN_USERNAME || "admin"
  ).trim();
  const targetUsername =
    rawUsername.length <= 64 && /^[a-zA-Z0-9._@-]+$/.test(rawUsername)
      ? rawUsername
      : "";
  const acctHash = hashToken(targetUsername || "invalid").slice(0, 24);

  const acctRl = await checkRateLimit("login_account", acctHash, meta);
  if (!acctRl.allowed) {
    return { error: rateLimitErrorMessage(acctRl) };
  }

  // Enforce byte limit before expensive scrypt hashing; never truncate (F-09)
  if (!isPasswordByteLengthValid(password)) {
    logger.warn(
      { event: "auth.login.failed", reason: "invalid_input", ip: meta.ip ?? undefined, requestId: meta.requestId },
      "Admin login failed",
    );
    return { error: "Invalid credentials" };
  }

  try {
    const [user] = targetUsername
      ? await db
          .select()
          .from(adminUsers)
          .where(eq(adminUsers.username, targetUsername))
          .limit(1)
      : [undefined];

    // Constant-time equivalent work for unknown users (F-13)
    let valid = false;
    try {
      valid = await runWithScryptBudget(async () => {
        if (!user) {
          const dummyHash = await getDummyPasswordHash();
          await verifyPassword(password, dummyHash);
          return false;
        }
        return verifyPassword(password, user.passwordHash);
      });
    } catch (err) {
      if (err instanceof Error && err.message === "SCRYPT_BUSY") {
        return { error: "Service temporarily busy. Please try again in a moment." };
      }
      throw err;
    }

    if (!user || !valid) {
      logger.warn(
        {
          event: "auth.login.failed",
          reason: user ? "invalid_password" : "unknown_account",
          acctHash,
          ip: meta.ip ?? undefined,
          requestId: meta.requestId,
        },
        "Admin login failed",
      );
      return { error: "Invalid credentials" };
    }

    const cookieStore = await cookies();
    const existingRaw =
      cookieStore.get(sessionCookieName())?.value ??
      cookieStore.get("session")?.value;

    const { token, tokenHash } = generateSessionToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE_SEC * 1000);

    await db.transaction(async (tx) => {
      // Purge expired sessions
      await tx.delete(sessions).where(lt(sessions.expiresAt, now));
      // Rotate out caller's prior session (prevents session fixation)
      if (existingRaw) {
        await tx
          .delete(sessions)
          .where(eq(sessions.tokenHash, hashSessionToken(existingRaw)));
      }
      // Enforce max active sessions per user (oldest evicted)
      const active = await tx
        .select({ tokenHash: sessions.tokenHash })
        .from(sessions)
        .where(eq(sessions.userId, user.id))
        .orderBy(asc(sessions.createdAt));

      if (active.length >= MAX_ACTIVE_SESSIONS_PER_USER) {
        const toRemove = active.slice(
          0,
          active.length - MAX_ACTIVE_SESSIONS_PER_USER + 1,
        );
        for (const old of toRemove) {
          await tx
            .delete(sessions)
            .where(eq(sessions.tokenHash, old.tokenHash));
        }
      }

      await tx.insert(sessions).values({
        tokenHash,
        userId: user.id,
        expiresAt,
      });
    });

    cookieStore.set(sessionCookieName(), token, getCookieOptions());

    logger.info(
      {
        event: "auth.login.success",
        userId: user.id,
        ip: meta.ip ?? undefined,
        requestId: meta.requestId,
      },
      "Admin login succeeded",
    );

    return { success: true };
  } catch (err) {
    logger.error(
      {
        event: "auth.login.error",
        requestId: meta.requestId,
        err: scrubErrorMessage(err),
      },
      "Admin login internal error",
    );
    return { error: "Authentication service temporarily unavailable" };
  }
}

export const getSessionUid = cache(async (): Promise<string | null> => {
  const cookieStore = await cookies();
  const rawToken =
    cookieStore.get(sessionCookieName())?.value ??
    cookieStore.get("session")?.value;
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  try {
    const [session] = await db
      .select({ userId: sessions.userId })
      .from(sessions)
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);

    return session?.userId ?? null;
  } catch (err) {
    logger.error(
      { event: "auth.session_check_error", err: scrubErrorMessage(err) },
      "Failed to verify session in PostgreSQL",
    );
    return null;
  }
});

export async function verifySession(): Promise<boolean> {
  const uid = await getSessionUid();
  return uid !== null;
}

export async function clearSession() {
  const meta = await getRequestMeta();
  const cookieStore = await cookies();
  const rawToken =
    cookieStore.get(sessionCookieName())?.value ??
    cookieStore.get("session")?.value;

  if (rawToken) {
    const tokenHash = hashSessionToken(rawToken);
    try {
      await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    } catch (err) {
      logger.warn(
        { event: "auth.logout_delete_failed", err: scrubErrorMessage(err) },
        "Failed to delete session row on logout",
      );
    }
  }

  cookieStore.delete(sessionCookieName());
  cookieStore.delete("session");
  logger.info(
    { event: "auth.logout", ip: meta.ip ?? undefined, requestId: meta.requestId },
    "Admin logged out",
  );
  return { success: true };
}

export async function revokeAllSessions() {
  const uid = await getSessionUid();
  if (!uid) return { error: "Not authenticated" };

  const meta = await getRequestMeta();
  await db.delete(sessions).where(eq(sessions.userId, uid));
  const cookieStore = await cookies();
  cookieStore.delete(sessionCookieName());
  cookieStore.delete("session");

  logger.info(
    { event: "auth.sessions_revoked_all", userId: uid, requestId: meta.requestId },
    "All admin sessions revoked",
  );
  return { success: true };
}
