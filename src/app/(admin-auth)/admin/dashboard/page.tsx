import { listEventsForAdmin } from "@/lib/queries";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { clearSession, getSessionUid } from "@/lib/actions/auth";
import { redirect } from "next/navigation";
import { DashboardClient } from "./dashboard-client";
import { AppHeader } from "@/components/app-header";

export const dynamic = "force-dynamic";

async function getAdminEvents() {
  const uid = await getSessionUid();
  if (!uid) redirect("/admin/login");

  const rows = await listEventsForAdmin(uid);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    date: row.date,
    status: row.status,
    qrToken: "",
    participantCount: row.participantCount,
    scoreCount: row.scoreCount,
  }));
}

export default async function DashboardPage() {
  const events = await getAdminEvents();

  async function handleLogout() {
    "use server";
    await clearSession();
    redirect("/admin/login");
  }

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      <AppHeader
        title="DIT Leaderboard"
        subtitle="Admin Dashboard"
        rightAction={
          <form action={handleLogout}>
            <button
              type="submit"
              className="text-sm text-primary font-medium cursor-pointer px-1 py-1 rounded-md hover:bg-primary/5 transition-colors"
            >
              Log out
            </button>
          </form>
        }
      />

      <div className="flex-1 p-5 max-w-full xl:max-w-7xl mx-auto w-full">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-semibold">Events</h2>
          <Link href="/admin/event/new">
            <Button size="sm" className="cursor-pointer">
              + New Event
            </Button>
          </Link>
        </div>

        <DashboardClient events={events} />
      </div>
    </div>
  );
}
