"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { redeemJudgeInvite } from "@/lib/actions/judges";

export function RedeemInviteClient({ inviteToken }: { inviteToken: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setBusy(true);
    setError(null);
    const res = await redeemJudgeInvite(inviteToken);
    if (res.error || !res.redirectPath) {
      setError(res.error || "Could not redeem invitation.");
      setBusy(false);
      return;
    }
    // Redirects to a clean URL with no token in the address bar (F-07 / F-15)
    router.replace(res.redirectPath);
  }

  return (
    <div className="min-h-dvh flex items-center justify-center p-6 bg-background">
      <div className="w-full max-w-sm border rounded-2xl p-6 space-y-5 bg-card shadow-sm text-center">
        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight">Judge Invitation</h1>
          <p className="text-sm text-muted-foreground">
            Tap below to activate your single-use judge session for this event.
          </p>
        </div>

        {error && (
          <p className="text-sm text-destructive bg-destructive/10 p-2.5 rounded-lg">
            {error}
          </p>
        )}

        <Button
          onClick={handleConfirm}
          disabled={busy}
          className="w-full h-11 cursor-pointer"
        >
          {busy ? "Activating..." : "Activate Judge Session"}
        </Button>

        <p className="text-[11px] text-muted-foreground">
          Each invitation works once. If you lose access, ask the organizer to reissue your link.
        </p>
      </div>
    </div>
  );
}
