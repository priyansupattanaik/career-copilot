import { apiRequest, publicApiRequest } from "@/shared/lib/client";

export interface PublicProfileSummaryPayload {
  profile: Record<string, unknown> & { username?: string };
  highlights?: unknown[];
  experience?: unknown[];
  education?: unknown[];
  projects?: unknown[];
  skills?: unknown[];
  [key: string]: unknown;
}

export function fetchPublicProfile<T = PublicProfileSummaryPayload>(
  username: string,
  signal?: AbortSignal,
): Promise<T> {
  const path = `/public/profiles/${encodeURIComponent(username)}`;
  return publicApiRequest<T>(path, {
    cache: "no-store",
    signal,
    skipRetry: true,
  });
}

export async function fetchCurrentSessionUsername(signal?: AbortSignal): Promise<string | null> {
  const payload = await apiRequest<{ profile?: { username?: string } }>("/profile", {
    signal,
    skipRetry: true,
  });
  return payload?.profile?.username ? String(payload.profile.username) : null;
}
