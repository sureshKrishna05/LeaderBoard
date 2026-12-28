"use client";

import { useEffect } from "react";

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      process.env.NODE_ENV !== "production"
    ) {
      return;
    }

    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => {
        // Trigger immediate update check to retire legacy Workbox caches (F-11)
        void reg.update();
      })
      .catch(() => {
        // Non-fatal
      });
  }, []);

  return null;
}

export function clearLegacyPrivateCaches() {
  if (typeof window === "undefined") return;
  if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({
      type: "CLEAR_PRIVATE_CACHES",
    });
  }
  if ("caches" in window) {
    void caches.keys().then((keys) => {
      for (const k of keys) {
        if (!k.startsWith("steam-score-static-")) {
          void caches.delete(k);
        }
      }
    });
  }
}
