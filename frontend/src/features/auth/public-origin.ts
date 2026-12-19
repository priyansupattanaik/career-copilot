import { vitePublicAppOrigin } from "@/shared/config";
import { returnDestination } from "./safe-path";

/**
 * Canonical public origin for auth emails and OAuth continue URLs.
 * Loopback hosts must never be written into verification emails — those links
 * are opened on another device/network and 127.0.0.1 is unreachable there.
 */

/** Fallback public origin, sourced from VITE_PUBLIC_APP_ORIGIN (see shared/config/env.ts). */
export const CANONICAL_APP_ORIGIN = vitePublicAppOrigin();

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]);
/** Retired deploy host. It must never be used for public profile or auth links. */
const RETIRED_PUBLIC_HOSTS = new Set(["career-copilot-neon.vercel.app"]);

export function isLoopbackOrigin(origin: string | null | undefined): boolean {
  const raw = String(origin || "").trim();
  if (!raw) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return LOOPBACK_HOSTS.has(host);
  } catch {
    return false;
  }
}

function hostnameOf(origin: string): string {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Drop loopback and the retired Neon host. An empty string means "keep looking". */
function usablePublicOrigin(origin: string | null | undefined): string {
  const trimmed = String(origin || "").trim().replace(/\/$/, "");
  if (!trimmed || isLoopbackOrigin(trimmed)) return "";
  if (RETIRED_PUBLIC_HOSTS.has(hostnameOf(trimmed))) return "";
  return trimmed;
}

/**
 * Profile URL for navigation and sharing.
 * Loopback pages use the same-origin route so local Settings, Workspace, and Share
 * stay on the page being viewed. Any other host uses a validated public origin.
 * The retired Neon host is never used.
 */
export function publicProfileUrl(
  username: string,
  options?: { envOrigin?: string | null; currentOrigin?: string | null },
): string {
  const clean = String(username || "")
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/^\/+|\/+$/g, "");
  const path = clean ? `/${encodeURIComponent(clean)}` : "";
  const current =
    options && "currentOrigin" in options
      ? String(options.currentOrigin || "")
      : typeof window !== "undefined"
        ? window.location.origin
        : "";
  if (current && isLoopbackOrigin(current)) {
    return `${current.replace(/\/$/, "")}${path}`;
  }
  const origin = publicAppOrigin({
    envOrigin: options?.envOrigin,
    currentOrigin: current || null,
  });
  return `${origin}${path}`;
}

export function publicAppOrigin(options?: {
  envOrigin?: string | null;
  currentOrigin?: string | null;
}): string {
  const envOrigin = usablePublicOrigin(options?.envOrigin ?? vitePublicAppOrigin());
  if (envOrigin) return envOrigin;

  const current = usablePublicOrigin(
    options?.currentOrigin ??
      (typeof window !== "undefined" ? window.location.origin : ""),
  );
  if (current) return current;

  return CANONICAL_APP_ORIGIN;
}

export function authCallbackUrl(
  next = "/sign-in",
  options?: { envOrigin?: string | null; currentOrigin?: string | null; returnTo?: string | null },
): string {
  const url = new URL("/auth/callback", publicAppOrigin(options));
  url.searchParams.set("next", next === "/sign-in" ? next : returnDestination(next) ?? "/dashboard");
  const returnTo = returnDestination(options?.returnTo);
  if (next === "/sign-in" && returnTo) url.searchParams.set("returnTo", returnTo);
  return url.toString();
}
