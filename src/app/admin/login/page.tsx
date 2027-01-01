import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { events } from "@/db/schema";
import { LoginClient } from "./login-client";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ role?: string }>;
}

export default async function AdminLoginPage({ searchParams }: Props) {
  const sp = await searchParams;
  const activeEvents = await db
    .select({ id: events.id, name: events.name })
    .from(events)
    .where(eq(events.status, "active"))
    .orderBy(desc(events.createdAt))
    .limit(50);

  const initialRole = sp.role === "judge" ? "judge" : "admin";

  return <LoginClient activeEvents={activeEvents} initialRole={initialRole} />;
}
