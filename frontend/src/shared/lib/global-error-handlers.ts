import { logger } from "@/shared/lib/logger";

let isInstalled = false;

/**
 * Register process-wide handlers for errors outside the React tree.
 * Safe to call more than once; handlers are installed only once.
 */
export function installGlobalErrorHandlers(): void {
  if (isInstalled || typeof window === "undefined") return;
  isInstalled = true;

  window.addEventListener("error", (event) => {
    logger.error("global", "Uncaught error", event.error ?? event.message, {
      source: event.filename,
      line: event.lineno,
      column: event.colno,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    logger.error("global", "Unhandled promise rejection", event.reason);
  });
}
