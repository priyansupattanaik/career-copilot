import * as Sentry from "@sentry/react";

export type TelemetryEventName =
  | "signup_completed"
  | "resume_uploaded"
  | "ats_analysis_completed"
  | "interview_started"
  | "interview_completed";

type TelemetryPrimitive = string | number | boolean;
export type TelemetryProps = Record<string, TelemetryPrimitive>;

const BLOCKED_PROP_KEYS = new Set([
  "email",
  "user_email",
  "token",
  "access_token",
  "refresh_token",
  "authorization",
  "password",
  "resume",
  "resume_text",
  "job_description",
  "jd",
  "transcript",
  "answer",
  "prompt",
]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const QUERY_TOKEN_RE = /([?&](?:token|access_token|refresh_token|code|apikey|api_key|secret)=)[^&\s"']+/gi;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;

let sentryInitialized = false;

function isPlaceholder(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    !normalized ||
    normalized.includes("placeholder") ||
    normalized.includes("your-dsn") ||
    normalized.includes("example.com") ||
    normalized.includes("replace-with")
  );
}

function scrubString(value: string): string {
  return value
    .replace(BEARER_RE, "$1[REDACTED]")
    .replace(QUERY_TOKEN_RE, "$1[REDACTED]")
    .replace(EMAIL_RE, "[REDACTED_EMAIL]");
}

function sanitizeProps(props?: TelemetryProps): Record<string, TelemetryPrimitive> {
  if (!props) return {};
  const clean: Record<string, TelemetryPrimitive> = {};
  for (const [key, value] of Object.entries(props)) {
    if (BLOCKED_PROP_KEYS.has(key.toLowerCase())) continue;
    clean[key] = typeof value === "string" ? scrubString(value) : value;
  }
  return clean;
}

function getAnalyticsOptOut(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem("career_copilot_analytics_opt_out") === "1";
  } catch {
    return false;
  }
}

export function initTelemetry(): void {
  if (sentryInitialized || typeof window === "undefined") return;
  const dsn = String(import.meta.env.VITE_SENTRY_DSN ?? "").trim();
  if (isPlaceholder(dsn)) return;

  try {
    Sentry.init({
      dsn,
      tracesSampleRate: 0.1,
      environment: import.meta.env.MODE,
      beforeSend(event) {
        if (event.request?.headers) {
          delete event.request.headers.authorization;
          delete event.request.headers.Authorization;
          delete event.request.headers.cookie;
          delete event.request.headers.Cookie;
        }
        if (event.request?.url) {
          event.request.url = scrubString(event.request.url);
        }
        if (event.request?.query_string && typeof event.request.query_string === "string") {
          event.request.query_string = scrubString(event.request.query_string);
        }
        if (event.user) {
          delete event.user.email;
          delete event.user.ip_address;
        }
        if (event.message) {
          event.message = scrubString(event.message);
        }
        return event;
      },
    });
    sentryInitialized = true;
  } catch {
    // Fail open: telemetry must never block rendering.
  }
}

export function captureException(error: unknown, context?: TelemetryProps): void {
  if (!sentryInitialized) return;
  try {
    const cleanContext = sanitizeProps(context);
    Sentry.captureException(error, {
      extra: Object.keys(cleanContext).length > 0 ? cleanContext : undefined,
    });
  } catch {
    // Fail open.
  }
}

export function trackEvent(name: TelemetryEventName, props?: TelemetryProps): void {
  if (typeof window === "undefined" || getAnalyticsOptOut()) return;
  const apiKey = String(import.meta.env.VITE_POSTHOG_KEY ?? "").trim();
  if (isPlaceholder(apiKey)) return;

  const host = String(import.meta.env.VITE_POSTHOG_HOST ?? "https://us.i.posthog.com")
    .trim()
    .replace(/\/+$/, "");
  const payload = JSON.stringify({
    api_key: apiKey,
    event: name,
    distinct_id: "anonymous",
    properties: {
      ...sanitizeProps(props),
      $process_person_profile: false,
      app: "career-copilot",
    },
  });

  try {
    const url = `${host}/capture/`;
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([payload], { type: "application/json" });
      navigator.sendBeacon(url, blob);
      return;
    }
    void fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Fail open.
  }
}
