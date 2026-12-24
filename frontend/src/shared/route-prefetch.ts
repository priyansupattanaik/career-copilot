import { resolveApiBase } from "@/shared/config";
import { isPublicProfileUsername } from "@/features/profile/model/public-profile-username";

/**
 * Prefetch lazy route modules on nav hover/focus/touch so first click feels instant.
 * Loaders must match every dynamic import in App.tsx.
 */
const routeLoaders: Array<{ match: (path: string) => boolean; load: () => Promise<unknown> }> = [
  {
    match: (p) => p === "/community",
    load: () => import("@/features/community/components/community-profiles"),
  },
  {
    match: (p) => p.endsWith("/improve") && p.startsWith("/resume-analysis/report/"),
    load: () => import("@/features/resume/components/resume-improvement"),
  },
  {
    match: (p) => p === "/dashboard",
    load: () => import("@/features/dashboard/components/dashboard"),
  },
  {
    match: (p) => p === "/jobs" || p.startsWith("/jobs/"),
    load: () => import("@/features/jobs/components/jobs"),
  },
  {
    match: (p) => p === "/learning" || p.startsWith("/learning/"),
    load: () => import("@/features/learning/components/learning"),
  },
  {
    match: (p) => p === "/mock-interview/preparation" || p.startsWith("/mock-interview/preparation/"),
    load: () => import("@/features/interview/components/interview-preparation"),
  },
  {
    match: (p) => p === "/mock-interview" || p.startsWith("/mock-interview/"),
    load: () => import("@/features/interview/components/interview-flow"),
  },
  {
    match: (p) => p === "/resume-analysis" || p.startsWith("/resume-analysis/"),
    load: () => import("@/features/resume/components/resume-flow"),
  },
  {
    match: (p) => p === "/settings" || p.startsWith("/settings/"),
    load: () => import("@/features/settings/components/settings"),
  },
  {
    match: (p) => p === "/onboarding",
    load: () => import("@/features/onboarding/components/onboarding"),
  },
  {
    match: (p) => p === "/teams",
    load: () => import("@/features/marketing/components/teams"),
  },
  {
    match: (p) => p === "/privacy" || p === "/terms",
    load: () => import("@/features/marketing/components/legal-pages"),
  },
  {
    match: (p) =>
      p === "/signin" ||
      p === "/signup" ||
      p === "/sign-in" ||
      p === "/sign-up" ||
      p === "/forgot-password" ||
      p === "/reset-password" ||
      p === "/verify-email" ||
      p === "/auth/callback" ||
      p === "/auth/confirm",
    load: () => import("@/features/auth/components/auth-screen"),
  },
  {
    match: (p) => p.startsWith("/u/") || isPublicProfileUsername(p.slice(1)),
    load: () => import("@/features/profile/components/public-profile"),
  },
];

const prefetched = new Set<string>();
let backendWarmed = false;

/** Normalize hrefs so aliases and trailing slashes share one cache key. */
function normalizePath(href: string): string {
  const path = href.split("?")[0].split("#")[0] || href;
  const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return trimmed === "/settings" ? "/settings/profile" : trimmed || "/";
}

/**
 * Silently pre-warms free-tier backend (e.g. Render spin-up) on visitor entry.
 * Fire-and-forget fetch with keepalive: never awaited, zero main-thread blocking.
 */
export function warmUpBackend(): void {
  if (backendWarmed || typeof window === "undefined") return;
  backendWarmed = true;
  try {
    const base = resolveApiBase();
    void fetch(`${base}/health/live`, {
      method: "GET",
      mode: "no-cors",
      cache: "no-store",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Ignore warmup errors
  }
}

export function prefetchRoute(href: string): void {
  if (typeof window === "undefined" || !href) return;
  warmUpBackend();
  const path = normalizePath(href);
  if (prefetched.has(path)) return;
  const entry = routeLoaders.find((item) => item.match(path));
  if (!entry) return;
  prefetched.add(path);
  void entry.load().catch(() => {
    // Allow retry on next hover if chunk failed (offline, etc.).
    prefetched.delete(path);
  });
}

/** Attach hover/focus/touch prefetch intent to any element; returns a cleanup fn. */
export function prefetchOnIntent(element: HTMLElement | null, href: string): () => void {
  if (!element) return () => undefined;
  const run = () => prefetchRoute(href);
  element.addEventListener("pointerenter", run, { passive: true });
  element.addEventListener("focus", run, { passive: true });
  element.addEventListener("touchstart", run, { passive: true });
  return () => {
    element.removeEventListener("pointerenter", run);
    element.removeEventListener("focus", run);
    element.removeEventListener("touchstart", run);
  };
}

const WORKSPACE_PREFETCH_HREFS = [
  "/dashboard",
  "/resume-analysis",
  "/mock-interview",
  "/mock-interview/reports",
  "/mock-interview/preparation",
  "/learning",
  "/jobs",
  "/settings/profile",
  "/community",
];

/** Warm all workspace chunks in one idle slot — no artificial inter-route delays. */
export function prefetchWorkspace(): () => void {
  if (typeof window === "undefined") return () => undefined;
  warmUpBackend();
  const loadAll = () => {
    for (const href of WORKSPACE_PREFETCH_HREFS) prefetchRoute(href);
  };
  if (typeof window.requestIdleCallback === "function") {
    const idleId = window.requestIdleCallback(loadAll, { timeout: 600 });
    return () => window.cancelIdleCallback(idleId);
  }
  loadAll();
  return () => undefined;
}
