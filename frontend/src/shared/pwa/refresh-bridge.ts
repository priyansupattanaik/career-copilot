import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

/** Global event dispatched whenever app data should be refreshed. */
export const DATA_REFRESH_EVENT = "career-copilot:refresh";

export interface DataRefreshDetail {
  source?: string;
  at: number;
}

/** Request a data refresh from React or non-React code without fake navigation. */
export function requestDataRefresh(source = "manual"): void {
  if (typeof window === "undefined") return;
  const detail: DataRefreshDetail = { source, at: Date.now() };
  window.dispatchEvent(new CustomEvent<DataRefreshDetail>(DATA_REFRESH_EVENT, { detail }));
}

/**
 * Returns a callback that notifies every listener (including PullToRefresh)
 * and invalidates active TanStack Query caches immediately.
 */
export function usePullToRefreshData() {
  const queryClient = useQueryClient();
  return useCallback(
    async (source = "manual") => {
      requestDataRefresh(source);
      await queryClient.invalidateQueries({ refetchType: "active" });
    },
    [queryClient],
  );
}
