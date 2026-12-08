"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const REFRESH_INTERVAL_MS = 6_000;

export default function AdminResultsAutoRefresh() {
  const router = useRouter();

  useEffect(() => {
    const refreshWhenVisible = () => {
      const resultsPanel = document.querySelector<HTMLElement>('[data-event-tab-panel="results"]');
      if (document.visibilityState === "visible" && resultsPanel && !resultsPanel.hidden) {
        router.refresh();
      }
    };

    const interval = window.setInterval(refreshWhenVisible, REFRESH_INTERVAL_MS);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [router]);

  return <small className="muted">Actualización automática cada 6 segundos mientras Resultados está visible.</small>;
}
