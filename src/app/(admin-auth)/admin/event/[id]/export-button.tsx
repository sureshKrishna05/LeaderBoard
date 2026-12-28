"use client";

import { Button } from "@/components/ui/button";

/**
 * Downloads exports exclusively via the authenticated, formula-safe server
 * endpoint (`/api/events/[eventId]/export`) using ExcelJS (F-06 / F-10).
 */
export function ExportButton({
  event,
}: {
  event: { id: string; name?: string };
}) {
  return (
    <div className="flex gap-2">
      <a
        href={`/api/events/${encodeURIComponent(event.id)}/export`}
        download
        className="flex-1 min-w-[120px]"
      >
        <Button variant="outline" className="w-full cursor-pointer">
          Export XLSX
        </Button>
      </a>
      <a
        href={`/api/events/${encodeURIComponent(event.id)}/export?format=csv`}
        download
        className="min-w-[90px]"
      >
        <Button variant="outline" className="w-full cursor-pointer">
          CSV
        </Button>
      </a>
    </div>
  );
}
