/**
 * Centralized server-side visibility policy (F-05).
 * Fails closed: any unrecognized mode or error denies public access.
 */
export type LeaderboardMode = "hidden" | "live" | "revealed";

export interface VisibilityContext {
  leaderboardMode: string | null | undefined;
  visibilityVersion?: number;
  adminUid?: string | null;
  sessionUid?: string | null;
  isOwner?: boolean;
}

export function isPublicResultsVisible(mode: string | null | undefined): boolean {
  return mode === "live" || mode === "revealed";
}

export function canViewResults(ctx: VisibilityContext): boolean {
  try {
    if (ctx.isOwner) return true;
    if (ctx.sessionUid && ctx.adminUid && ctx.sessionUid === ctx.adminUid) {
      return true;
    }
    return isPublicResultsVisible(ctx.leaderboardMode);
  } catch {
    return false; // Fail closed on any policy error
  }
}

export function canViewPrivateFeedback(ctx: VisibilityContext): boolean {
  return Boolean(
    ctx.isOwner ||
      (ctx.sessionUid && ctx.adminUid && ctx.sessionUid === ctx.adminUid),
  );
}
