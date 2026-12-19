import { APP_AUTH_TIMEOUT_MS } from "@/features/auth/api/timeout";
import { publicApiRequest } from "@/shared/lib/client";

export interface UsernameAvailabilityResponse {
  available?: boolean;
  reason?: string;
  suggestions?: unknown;
}

export function checkUsernameAvailability(
  username: string,
  signal?: AbortSignal,
): Promise<UsernameAvailabilityResponse> {
  const query = new URLSearchParams({ username }).toString();
  return publicApiRequest<UsernameAvailabilityResponse>(`/public/username-availability?${query}`, {
    signal,
    timeoutMs: APP_AUTH_TIMEOUT_MS,
    skipRetry: true,
  });
}
