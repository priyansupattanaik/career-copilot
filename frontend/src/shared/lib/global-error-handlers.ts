import { logger } from "@/shared/lib/logger";
import { captureException } from "@/shared/lib/telemetry";

let isInstalled = false;

/**
 * Register process-wide handlers for errors outside the React tree.
 * Safe to call more than once; handlers are installed only once.
 */
export function installGlobalErrorHandlers(): void {
  if (isInstalled || typeof window === "undefined") return;
  isInstalled = true;

  window.addEventListener("error", (event) => {
    const err = event.error ?? event.message;
    logger.error("global", "Uncaught error", err, {
      source: event.filename,
      line: event.lineno,
      column: event.colno,
    });
    captureException(err, {
      source: event.filename || "window",
      line: event.lineno,
      column: event.colno,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    logger.error("global", "Unhandled promise rejection", event.reason);
    captureException(event.reason, { source: "unhandledrejection" });
  });
}
