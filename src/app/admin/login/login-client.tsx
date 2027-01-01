"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ClipboardCheck, ShieldCheck } from "lucide-react";
import { loginWithPassword } from "@/lib/actions/auth";
import { loginJudgeWithPassword } from "@/lib/actions/judges";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { AppHeader } from "@/components/app-header";
import { BlurFade } from "@/components/reactbits/blur-fade";
import { ShinyText } from "@/components/reactbits/shiny-text";
import { Magnet } from "@/components/reactbits/magnet";

interface ActiveEventOption {
  id: string;
  name: string;
}

export function LoginClient({
  activeEvents,
  initialRole = "admin",
}: {
  activeEvents: ActiveEventOption[];
  initialRole?: "admin" | "judge";
}) {
  const [role, setRole] = useState<"admin" | "judge">(initialRole);
  const [password, setPassword] = useState("");
  const [judgeEventId, setJudgeEventId] = useState(activeEvents[0]?.id ?? "");
  const [judgeUsername, setJudgeUsername] = useState("");
  const [judgePassword, setJudgePassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const lockoutUntil = useRef<number>(0);
  const router = useRouter();

  function switchRole(next: "admin" | "judge") {
    setRole(next);
    setError("");
  }

  async function handleAdminSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (Date.now() < lockoutUntil.current) {
      const secs = Math.ceil((lockoutUntil.current - Date.now()) / 1000);
      setError(`Too many attempts. Try again in ${secs}s.`);
      return;
    }
    setLoading(true);
    setError("");
    const result = await loginWithPassword(password);
    if (result.error) {
      const newAttempts = attempts + 1;
      setAttempts(newAttempts);
      if (newAttempts >= 5) {
        lockoutUntil.current = Date.now() + 30000;
        setError("Too many attempts. Try again in 30s.");
      } else {
        setError(result.error);
      }
      setLoading(false);
      return;
    }
    router.push("/admin/dashboard");
  }

  async function handleJudgeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!judgeEventId) {
      setError("No active event available.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await loginJudgeWithPassword({
        eventId: judgeEventId,
        username: judgeUsername.trim().toLowerCase(),
        password: judgePassword,
      });
      if (res.error || !res.redirectPath) {
        setError(res.error || "Invalid username or password.");
        setLoading(false);
        return;
      }
      router.push(res.redirectPath);
    } catch {
      setError("Network error. Please try again.");
      setLoading(false);
    }
  }

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      <AppHeader backLabel="Home" backHref="/" />

      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-6">
          <BlurFade delay={0.1}>
            <div className="text-center space-y-3">
              <motion.div
                className="w-24 h-24 rounded-2xl bg-muted/50 flex items-center justify-center mx-auto"
                initial={{ scale: 0.8 }}
                animate={{ scale: 1 }}
                transition={{ type: "spring", stiffness: 200, damping: 15 }}
              >
                <img
                  src="/logo.jpeg"
                  className="w-16 h-16 object-contain rounded-xl"
                  alt="DIT Logo"
                />
              </motion.div>
              <h1 className="text-2xl font-bold tracking-tight">
                <ShinyText text="DIT" speed={4} />
                <span className="text-muted-foreground">Leaderboard</span>
              </h1>
            </div>
          </BlurFade>

          {/* Role switcher: Admin | Judge */}
          <BlurFade delay={0.15}>
            <div
              className="grid grid-cols-2 gap-1 p-1 bg-muted rounded-xl"
              role="tablist"
              aria-label="Login type"
            >
              <button
                type="button"
                role="tab"
                aria-selected={role === "admin"}
                onClick={() => switchRole("admin")}
                className={`min-h-[44px] inline-flex items-center justify-center gap-2 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                  role === "admin"
                    ? "bg-background shadow-sm text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                Admin
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={role === "judge"}
                onClick={() => switchRole("judge")}
                className={`min-h-[44px] inline-flex items-center justify-center gap-2 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                  role === "judge"
                    ? "bg-background shadow-sm text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <ClipboardCheck className="w-4 h-4" />
                Judge
              </button>
            </div>
          </BlurFade>

          <BlurFade delay={0.2}>
            {role === "admin" ? (
              <form onSubmit={handleAdminSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="admin-password">Admin Password</Label>
                  <Input
                    id="admin-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter admin password"
                    required
                    autoFocus
                    className="h-12 text-base"
                  />
                </div>

                {error && (
                  <motion.p
                    initial={{ opacity: 0, y: -5 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-sm text-destructive font-medium"
                  >
                    {error}
                  </motion.p>
                )}

                <Magnet strength={0.1}>
                  <Button
                    type="submit"
                    className="w-full h-12 text-base cursor-pointer shadow-sm shadow-primary/20"
                    disabled={loading}
                  >
                    {loading ? "Signing in..." : "Sign In as Admin"}
                  </Button>
                </Magnet>
              </form>
            ) : (
              <form onSubmit={handleJudgeSubmit} className="space-y-4">
                {activeEvents.length > 1 && (
                  <div className="space-y-2">
                    <Label htmlFor="judge-event">Event</Label>
                    <select
                      id="judge-event"
                      value={judgeEventId}
                      onChange={(e) => setJudgeEventId(e.target.value)}
                      className="w-full h-12 rounded-md border bg-background px-3 text-base"
                      required
                    >
                      {activeEvents.map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          {ev.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {activeEvents.length === 1 && (
                  <p className="text-xs text-center text-muted-foreground">
                    Event: <span className="font-medium text-foreground">{activeEvents[0].name}</span>
                  </p>
                )}

                {activeEvents.length === 0 && (
                  <p className="text-sm text-center text-muted-foreground border rounded-lg p-3">
                    No active events yet. Ask the admin to create one.
                  </p>
                )}

                <div className="space-y-2">
                  <Label htmlFor="judge-username">Username</Label>
                  <Input
                    id="judge-username"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    value={judgeUsername}
                    onChange={(e) => setJudgeUsername(e.target.value.toLowerCase())}
                    placeholder="e.g. dr-rao"
                    required
                    autoFocus
                    disabled={activeEvents.length === 0}
                    className="h-12 text-base"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="judge-password">Password</Label>
                  <Input
                    id="judge-password"
                    type="password"
                    autoComplete="current-password"
                    value={judgePassword}
                    onChange={(e) => setJudgePassword(e.target.value)}
                    placeholder="Enter judge password"
                    required
                    disabled={activeEvents.length === 0}
                    className="h-12 text-base"
                  />
                </div>

                {error && (
                  <motion.p
                    initial={{ opacity: 0, y: -5 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-sm text-destructive font-medium"
                  >
                    {error}
                  </motion.p>
                )}

                <Magnet strength={0.1}>
                  <Button
                    type="submit"
                    className="w-full h-12 text-base cursor-pointer shadow-sm shadow-primary/20"
                    disabled={loading || activeEvents.length === 0}
                  >
                    {loading ? "Signing in..." : "Sign In as Judge"}
                  </Button>
                </Magnet>
              </form>
            )}
          </BlurFade>
        </div>
      </div>
    </div>
  );
}
