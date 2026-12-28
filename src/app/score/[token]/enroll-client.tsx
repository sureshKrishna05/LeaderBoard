"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestSharedQrEnrollment } from "@/lib/actions/judges";

export function SharedQrEnrollClient({
  eventName,
  qrToken,
}: {
  eventName: string;
  qrToken: string;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    const res = await requestSharedQrEnrollment({
      qrToken,
      displayName: name.trim(),
    });
    if (res.error || !res.redirectPath) {
      setError(res.error || "Could not submit enrollment request.");
      setBusy(false);
      return;
    }
    router.replace(res.redirectPath);
  }

  return (
    <div className="min-h-dvh flex items-center justify-center p-6 bg-background">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm border rounded-2xl p-6 space-y-5 bg-card shadow-sm"
      >
        <div className="text-center space-y-1">
          <h1 className="text-xl font-bold tracking-tight">Judge Check-In</h1>
          <p className="text-sm text-muted-foreground">{eventName}</p>
          <p className="text-xs text-muted-foreground">
            Enter your display name to request scoring access. The organizer must approve your session before you can submit scores.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="judge-display-name">Your Name</Label>
          <Input
            id="judge-display-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Dr. Ada Lovelace"
            maxLength={120}
            required
            autoFocus
          />
        </div>

        {error && (
          <p className="text-sm text-destructive bg-destructive/10 p-2.5 rounded-lg">
            {error}
          </p>
        )}

        <Button type="submit" disabled={busy} className="w-full h-11 cursor-pointer">
          {busy ? "Requesting access..." : "Request Judge Access"}
        </Button>
      </form>
    </div>
  );
}
