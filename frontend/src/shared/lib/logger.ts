import { isDevBuild } from "@/shared/config/env";

export type LogLevel = "debug" | "info" | "warn" | "error";

type LogContext = Record<string, unknown>;

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/** debug/info are development-only; warn/error always report. */
const MIN_LEVEL: LogLevel = isDevBuild ? "debug" : "warn";

function errorToRecord(error: unknown): LogContext {
  if (error instanceof Error) {
    return {
      errorName: error.name,
      errorMessage: error.message,
      ...(isDevBuild && error.stack ? { stack: error.stack } : {}),
    };
  }
  return { errorMessage: typeof error === "string" ? error : "Unknown error" };
}

function emit(level: LogLevel, scope: string, message: string, context?: LogContext): void {
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[MIN_LEVEL]) return;
  const record: LogContext = {
    level,
    scope,
    message,
    timestamp: new Date().toISOString(),
    ...(context ?? {}),
  };
  const logger = level === "debug" ? console.debug : console[level];
  logger(`[${scope}] ${message}`, record);
}

/**
 * Structured, environment-aware logger.
 * Use `logger.error(scope, message, { error })` instead of raw console calls.
 * Never pass secrets or raw payloads in context.
 */
export const logger = {
  debug: (scope: string, message: string, context?: LogContext) => emit("debug", scope, message, context),
  info: (scope: string, message: string, context?: LogContext) => emit("info", scope, message, context),
  warn: (scope: string, message: string, context?: LogContext) => emit("warn", scope, message, context),
  error: (scope: string, message: string, error?: unknown, context?: LogContext) =>
    emit("error", scope, message, {
      ...(error !== undefined ? errorToRecord(error) : {}),
      ...(context ?? {}),
    }),
};
