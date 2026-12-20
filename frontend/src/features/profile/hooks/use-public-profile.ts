import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isDemoSession } from "@/features/auth/demo-session";
import {
  fetchCurrentSessionUsername,
  fetchPublicProfile,
} from "@/features/profile/api/public-profile.api";
import { normalizePublicProfileUsername } from "@/features/profile/model/public-profile-username";
import { ACCESS_TOKEN_STORAGE_KEY } from "@/shared/config";
import { ApiError } from "@/shared/lib/errors";
import { profileKeys } from "@/shared/lib/query-keys";

export interface PublicProfileViewState<T> {
  username: string;
  status: "loading" | "ready" | "unavailable" | "failure";
  data: T | null;
}

export function usePublicProfile<T extends { profile?: { username?: string } }>(
  requestedUsername: string,
  attempt: number,
): {
  view: PublicProfileViewState<T>;
  isLoggedIn: boolean;
  sessionUsername: string | null;
} {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [sessionUsername, setSessionUsername] = useState<string | null>(null);

  useEffect(() => {
    const demo = isDemoSession();
    const hasToken = Boolean(window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY));
    setIsLoggedIn(demo || hasToken);
    if (!hasToken || demo) return;

    const controller = new AbortController();
    void fetchCurrentSessionUsername(controller.signal)
      .then((username) => {
        if (!controller.signal.aborted && username) {
          setSessionUsername(username);
        }
      })
      .catch(() => undefined);

    return () => controller.abort();
  }, []);

  const query = useQuery<T>({
    queryKey: [...profileKeys.publicProfile(requestedUsername), attempt],
    queryFn: ({ signal }) => fetchPublicProfile<T>(requestedUsername, signal),
    enabled: Boolean(requestedUsername),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  });

  let view: PublicProfileViewState<T>;
  if (query.isPending || query.isFetching) {
    view = { username: requestedUsername, status: "loading", data: null };
  } else if (query.isError) {
    const status = query.error instanceof ApiError ? query.error.status : 0;
    view = {
      username: requestedUsername,
      status: status === 404 ? "unavailable" : "failure",
      data: null,
    };
  } else if (query.data) {
    const returned = normalizePublicProfileUsername(String(query.data?.profile?.username || ""));
    if (!returned || returned !== requestedUsername) {
      view = { username: requestedUsername, status: "unavailable", data: null };
    } else {
      view = { username: requestedUsername, status: "ready", data: query.data };
    }
  } else {
    view = { username: requestedUsername, status: "unavailable", data: null };
  }

  return { view, isLoggedIn, sessionUsername };
}
