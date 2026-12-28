import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash,
} from "crypto";
import { promisify } from "util";

const scrypt = promisify(scryptCallback);

const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

// Bounded byte limit prevents oversized payloads from starving libuv scrypt threads (F-09)
export const MAX_PASSWORD_BYTES = 1024;
// Min length enforced for newly created/bootstrapped admin passwords (F-16)
export const MIN_ADMIN_PASSWORD_LENGTH = 14;

// Precomputed deterministic dummy hash for constant-time unknown-user verification (F-13)
const DUMMY_SALT = "00112233445566778899aabbccddeeff";
let cachedDummyHash: string | null = null;

// Concurrency semaphore limiting simultaneous scrypt operations per replica
const MAX_CONCURRENT_SCRYPT = Math.max(
  1,
  Number(process.env.MAX_CONCURRENT_SCRYPT || 4),
);
let activeScryptOps = 0;

export function isPasswordByteLengthValid(password: string): boolean {
  if (typeof password !== "string" || password.length === 0) return false;
  return Buffer.byteLength(password, "utf8") <= MAX_PASSWORD_BYTES;
}

export async function runWithScryptBudget<T>(fn: () => Promise<T>): Promise<T> {
  if (activeScryptOps >= MAX_CONCURRENT_SCRYPT) {
    throw new Error("SCRYPT_BUSY");
  }
  activeScryptOps++;
  try {
    return await fn();
  } finally {
    activeScryptOps--;
  }
}

export async function getDummyPasswordHash(): Promise<string> {
  if (!cachedDummyHash) {
    const derivedKey = (await scrypt(
      "dummy-timing-equalization-value",
      DUMMY_SALT,
      KEY_LENGTH,
    )) as Buffer;
    cachedDummyHash = `scrypt:${DUMMY_SALT}:${derivedKey.toString("hex")}`;
  }
  return cachedDummyHash;
}

/**
 * Hash a plaintext password using Node's built-in scrypt KDF.
 * Stored format: `scrypt:<saltHex>:<derivedKeyHex>`
 */
export async function hashPassword(password: string): Promise<string> {
  if (!isPasswordByteLengthValid(password)) {
    throw new Error(`Password must be between 1 and ${MAX_PASSWORD_BYTES} bytes`);
  }
  const salt = randomBytes(SALT_LENGTH).toString("hex");
  const derivedKey = (await scrypt(password, salt, KEY_LENGTH)) as Buffer;
  return `scrypt:${salt}:${derivedKey.toString("hex")}`;
}

/**
 * Verify a plaintext password against a stored `scrypt:<salt>:<hash>` string
 * using constant-time comparison. Never truncates input.
 */
export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  if (!isPasswordByteLengthValid(password)) {
    return false;
  }
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, keyHex] = parts;
  if (!salt || !keyHex) {
    return false;
  }

  try {
    const expectedKey = Buffer.from(keyHex, "hex");
    if (expectedKey.length === 0) return false;
    const derivedKey = (await scrypt(
      password,
      salt,
      expectedKey.length,
    )) as Buffer;
    if (derivedKey.length !== expectedKey.length) return false;
    return timingSafeEqual(derivedKey, expectedKey);
  } catch {
    return false;
  }
}

/**
 * Generate an opaque session token and its SHA-256 hash for DB storage.
 */
export function generateSessionToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashSessionToken(token) };
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
