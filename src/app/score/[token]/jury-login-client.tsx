"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { loginJudgeWithPassword } from "@/lib/actions/judges";

export function JuryLoginClient({
  eventId,
  eventName,
}: {
  eventId: string;
  eventName: string;
}) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await loginJudgeWithPassword({
        eventId,
        username: username.trim().toLowerCase(),
        password,
      });
      if (res.error) {
        setError(res.error);
        setBusy(false);
        return;
      }
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh flex items-center justify-center p-5 bg-background">
      <div className="w-full max-w-sm border rounded-2xl p-6 bg-card shadow-sm space-y-5">
        <div className="space-y-1 text-center">
          <h1 className="text-xl font-bold">{eventName}</h1>
          <p className="text-xs text-muted-foreground">
            Jury Sign In — your scores stay saved to your account across devices.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="jury-username" className="text-xs font-medium">
              Username
            </label>
            <Input
              id="jury-username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="e.g. dr-rao"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={48}
              required
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="jury-password" className="text-xs font-medium">
              Password
            </label>
            <Input
              id="jury-password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter password from organizer"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              maxLength={1024}
              required
            />
          </div>

          {error && (
            <p className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Signing in..." : "Sign In"}
          </Button>
        </form>
      </div>
    </div>
  );
}
