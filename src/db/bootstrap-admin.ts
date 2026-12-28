import fs from "fs";
import { count } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb, getPool } from "./index";
import { adminUsers } from "./schema";
import {
  hashPassword,
  isPasswordByteLengthValid,
  MIN_ADMIN_PASSWORD_LENGTH,
} from "../lib/password";

function readSecret(envKey: string): string | undefined {
  const filePath = process.env[`${envKey}_FILE`];
  if (filePath && fs.existsSync(filePath)) {
    return fs.readFileSync(filePath, "utf8").trim();
  }
  return process.env[envKey];
}

async function main() {
  const db = getDb();
  const [{ total }] = await db.select({ total: count() }).from(adminUsers);

  if (total > 0) {
    console.log(
      JSON.stringify({
        level: "info",
        service: "bootstrap-admin",
        msg: "Admin user already exists — skipping bootstrap",
        existingUsers: total,
      }),
    );
    return;
  }

  const username = (readSecret("ADMIN_USERNAME") || "admin").trim();
  const password = readSecret("ADMIN_PASSWORD");

  if (!password || password.length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Error(
      `ADMIN_PASSWORD must be set (minimum ${MIN_ADMIN_PASSWORD_LENGTH} characters; passphrases encouraged) to bootstrap the initial admin user.`,
    );
  }
  if (!isPasswordByteLengthValid(password)) {
    throw new Error("ADMIN_PASSWORD exceeds maximum allowed byte length.");
  }

  const passwordHash = await hashPassword(password);
  await db
    .insert(adminUsers)
    .values({
      id: nanoid(12),
      username,
      passwordHash,
      role: "admin",
    })
    .onConflictDoNothing();

  console.log(
    JSON.stringify({
      level: "info",
      service: "bootstrap-admin",
      msg: "Initial admin user created",
    }),
  );
}

main()
  .catch((err) => {
    console.error(
      JSON.stringify({
        level: "error",
        service: "bootstrap-admin",
        msg: "Failed to bootstrap admin user",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await getPool().end();
    } catch {
      // ignore pool close errors
    }
  });
