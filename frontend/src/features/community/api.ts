import { apiRequest } from "@/shared/lib/client";
import { ACCESS_TOKEN_STORAGE_KEY } from "@/shared/config";

/**
 * The authoritative searchable-field contract.
 *
 * Must stay identical to the database predicate and
 * `idx_profiles_public_search_trgm` (see docs/database/community-phase-3.sql) and to
 * `SEARCHABLE_PUBLIC_FIELDS` in backend/app/features/community/visibility.py.
 * Fields that are not persisted on `public.profiles` are never advertised.
 */
export const SEARCHABLE_FIELDS = ["username", "full_name", "target_role", "location"] as const;

export const SEARCH_PLACEHOLDER = "Name, username, target role or location";
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 80;

/** A discovery card. Exactly the fields the API's allowlist publishes. */
export type PublicProfileResult = {
  username: string;
  full_name?: string | null;
  avatar_url?: string | null;
  location?: string | null;
  target_role?: string | null;
  /**
   * Present only when the database derived it from a single owner-declared
   * current experience row. Never a re-labelled target role.
   */
  current_role?: string | null;
};

export type PublicProfileSearchPage = {
  items: PublicProfileResult[];
  next_cursor: string | null;
  has_more: boolean;
};

export function normalizeSearchQuery(raw: string): string {
  let value = raw.trim();
  if (value.startsWith("@")) value = value.slice(1).trim();
  return value.replace(/\s+/g, " ").slice(0, SEARCH_MAX_LENGTH);
}

export function searchPath(query: string, cursor?: string | null): string {
  const params = new URLSearchParams({
    q: normalizeSearchQuery(query),
    limit: "20",
  });
  if (cursor) params.set("cursor", cursor);
  return `/public/profiles/search?${params.toString()}`;
}

/**
 * An avatar is rendered only when it is a credential-free http(s) destination.
 * Anything else falls back to neutral initials rather than exposing a storage path.
 */
export function safeAvatarUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    if (url.username || url.password) return null;
    if (/storage\/v1\/object\/(?!sign)/i.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function initialsFor(person: Pick<PublicProfileResult, "full_name" | "username">): string {
  const source = String(person.full_name || person.username || "").trim();
  if (!source) return "?";
  const parts = source.split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() || "");
  return letters.join("") || "?";
}

export function displayNameFor(person: Pick<PublicProfileResult, "full_name" | "username">): string {
  const name = String(person.full_name || "").trim();
  return name || `@${person.username}`;
}

/** One genuine navigation action per card. */
export function profileHref(username: string): string {
  return `/${encodeURIComponent(username)}`;
}

/**
 * Session-scoped fingerprint used to reject a response that resolves after the
 * signed-in owner changed. Only a non-reversible digest is kept in memory; the
 * token itself is never stored, logged or rendered.
 */
export function sessionFingerprint(): string {
  if (typeof window === "undefined") return "server";
  const token = window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) || "";
  if (!token) return "anonymous";
  let hash = 2166136261;
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `s${(hash >>> 0).toString(36)}`;
}

export function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

export type SearchFailure = {
  kind: "rate_limited" | "unauthenticated" | "invalid_query" | "unavailable";
  message: string;
  retryAfterSeconds: number | null;
};

export function describeSearchFailure(error: unknown): SearchFailure {
  const status = statusOf(error);
  const retryAfter = (error as { retryAfter?: unknown } | null)?.retryAfter;
  const seconds = typeof retryAfter === "number" && retryAfter > 0 ? retryAfter : null;
  if (status === 429) {
    return {
      kind: "rate_limited",
      message: seconds
        ? `Too many searches. Try again in ${seconds} seconds.`
        : "Too many searches. Please wait a moment and try again.",
      retryAfterSeconds: seconds,
    };
  }
  if (status === 401) {
    return {
      kind: "unauthenticated",
      message: "Your session has expired. Sign in again to search published profiles.",
      retryAfterSeconds: null,
    };
  }
  if (status === 400 || status === 422) {
    return {
      kind: "invalid_query",
      message: "That search could not be run. Adjust the query and try again.",
      retryAfterSeconds: null,
    };
  }
  return {
    kind: "unavailable",
    message: "Search is unavailable right now. Your query has been kept.",
    retryAfterSeconds: null,
  };
}

export async function fetchPublicProfilesPage(
  query: string,
  options?: { cursor?: string | null; signal?: AbortSignal },
): Promise<PublicProfileSearchPage> {
  const payload = await apiRequest<PublicProfileSearchPage | PublicProfileResult[]>(
    searchPath(query, options?.cursor),
    { signal: options?.signal },
  );
  if (Array.isArray(payload)) {
    return { items: payload, next_cursor: null, has_more: false };
  }
  return {
    items: Array.isArray(payload?.items) ? payload.items : [],
    next_cursor: payload?.next_cursor ?? null,
    has_more: Boolean(payload?.has_more && payload?.next_cursor),
  };
}

export async function fetchPublicProfiles(
  query: string,
  signal?: AbortSignal,
): Promise<PublicProfileResult[]> {
  const page = await fetchPublicProfilesPage(query, { signal });
  return page.items;
}
