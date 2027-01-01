"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { judgeSignOut } from "@/lib/actions/judges";

export function JudgeSignOutButton({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function handleSignOut() {
    setBusy(true);
    await judgeSignOut(eventId);
    router.refresh();
  }

  return (
    <Button
      size="sm"
      variant="ghost"
      className="text-xs h-7 px-2"
      disabled={busy}
      onClick={handleSignOut}
    >
      {busy ? "Signing out..." : "Sign out"}
    </Button>
  );
}
