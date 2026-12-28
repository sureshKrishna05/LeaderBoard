import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashSessionToken,
} from "@/lib/password";
import { getClientIp } from "@/lib/rate-limit";
import { aggregateScores } from "@/lib/aggregate";

describe("password utilities (scrypt)", () => {
  it("hashes and verifies matching passwords", async () => {
    const hash = await hashPassword("Str0ng!Pass#2026");
    expect(hash.startsWith("scrypt:")).toBe(true);
    expect(await verifyPassword("Str0ng!Pass#2026", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("uses unique random salts per hash", async () => {
    const h1 = await hashPassword("same-password");
    const h2 = await hashPassword("same-password");
    expect(h1).not.toBe(h2);
  });

  it("rejects malformed hashes safely", async () => {
    expect(await verifyPassword("anything", "")).toBe(false);
    expect(await verifyPassword("anything", "plaintext")).toBe(false);
    expect(await verifyPassword("anything", "scrypt:abc:")).toBe(false);
  });

  it("generates opaque session tokens and deterministic SHA-256 hashes", () => {
    const { token, tokenHash } = generateSessionToken();
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token)).toBe(tokenHash);
    expect(tokenHash).not.toBe(token);
  });
});

describe("getClientIp (Cloudflare Tunnel aware)", () => {
  const originalEnv = process.env.NODE_ENV;
  const originalAllow = process.env.ALLOW_FORWARDED_FOR_DEV;

  beforeEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.ALLOW_FORWARDED_FOR_DEV;
  });

  afterEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = originalEnv;
    if (originalAllow === undefined) {
      delete process.env.ALLOW_FORWARDED_FOR_DEV;
    } else {
      process.env.ALLOW_FORWARDED_FOR_DEV = originalAllow;
    }
  });

  it("prefers cf-connecting-ip in production", () => {
    const headers = new Headers({
      "cf-connecting-ip": "203.0.113.42",
      "x-forwarded-for": "10.0.0.1",
    });
    expect(getClientIp(headers)).toBe("203.0.113.42");
  });

  it("ignores spoofed x-forwarded-for in production without cf-connecting-ip", () => {
    const headers = new Headers({
      "x-forwarded-for": "198.51.100.99",
    });
    expect(getClientIp(headers)).toBeNull();
  });

  it("ignores ALLOW_FORWARDED_FOR_DEV in production (F-18)", () => {
    process.env.ALLOW_FORWARDED_FOR_DEV = "true";
    const headers = new Headers({
      "x-forwarded-for": "198.51.100.99, 10.0.0.1",
    });
    expect(getClientIp(headers)).toBeNull();
  });
});

describe("aggregateScores", () => {
  it("averages multiple judges per stage and sums grand total", () => {
    const result = aggregateScores([
      {
        participantId: "p1",
        judgeName: "Alice",
        stageId: "s1",
        criteriaScores: { c1: 8, c2: 9 },
        total: 17,
      },
      {
        participantId: "p1",
        judgeName: "Bob",
        stageId: "s1",
        criteriaScores: { c1: 6, c2: 7 },
        total: 13,
      },
      {
        participantId: "p1",
        judgeName: "Alice",
        stageId: "s2",
        criteriaScores: { c3: 10 },
        total: 10,
      },
      {
        participantId: "p1",
        judgeName: "Carol",
        stageId: "s2",
        criteriaScores: {},
        total: 0,
        noShow: true,
      },
    ]);

    const p1 = result.get("p1");
    expect(p1).toBeDefined();
    expect(p1?.stages.s1.finalScore).toBe(15);
    expect(p1?.stages.s2.finalScore).toBe(10);
    expect(p1?.grandTotal).toBe(25);
    expect(p1?.judgeCount).toBe(3);
    expect(p1?.noShowCount).toBe(1);
  });
});
