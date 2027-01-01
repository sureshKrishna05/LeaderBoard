"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";

interface AppHeaderProps {
  title?: string;
  subtitle?: string;
  backLabel?: string;
  backHref?: string;
  onBack?: () => void;
  rightAction?: React.ReactNode;
  transparent?: boolean;
  maxWidthClass?: string;
}

export function AppHeader({
  title,
  subtitle,
  backLabel,
  backHref,
  onBack,
  rightAction,
  transparent = false,
  maxWidthClass = "max-w-3xl",
}: AppHeaderProps) {
  const showBack = backLabel || backHref || onBack;

  const backButton = showBack ? (
    backHref && !onBack ? (
      // Use Link for known destinations — instant client-side nav with prefetch
      <Link
        href={backHref}
        prefetch
        className="inline-flex items-center gap-0.5 text-sm text-primary font-medium cursor-pointer -ml-1 px-1.5 py-1 rounded-md hover:bg-primary/5 active:bg-primary/10 transition-colors"
      >
        <svg
          className="w-5 h-5"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={2.5}
          stroke="currentColor"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M15.75 19.5L8.25 12l7.5-7.5"
          />
        </svg>
        {backLabel && <span>{backLabel}</span>}
      </Link>
    ) : (
      // Use onClick for dynamic back actions
      <button
        onClick={onBack || (() => window.history.back())}
        className="inline-flex items-center gap-0.5 text-sm text-primary font-medium cursor-pointer -ml-1 px-1.5 py-1 rounded-md hover:bg-primary/5 active:bg-primary/10 transition-colors"
      >
        <svg
          className="w-5 h-5"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={2.5}
          stroke="currentColor"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M15.75 19.5L8.25 12l7.5-7.5"
          />
        </svg>
        {backLabel && <span>{backLabel}</span>}
      </button>
    )
  ) : null;

  return (
    <header
      className={cn(
        "sticky top-0 z-40 w-full",
        transparent
          ? "bg-transparent"
          : "bg-card/90 backdrop-blur-lg border-b border-t-2 border-t-primary",
      )}
    >
      <div className={cn("flex items-center justify-between h-14 px-4 sm:px-6 mx-auto", maxWidthClass)}>
        <div className="flex items-center min-w-[76px]">{backButton}</div>

        <div className="flex-1 text-center min-w-0 px-2">
          {title && <h1 className="text-base font-semibold truncate">{title}</h1>}
          {subtitle && (
            <p className="text-xs text-muted-foreground truncate leading-tight mt-0.5">
              {subtitle}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end min-w-[76px]">
          {rightAction}
        </div>
      </div>
    </header>
  );
}
