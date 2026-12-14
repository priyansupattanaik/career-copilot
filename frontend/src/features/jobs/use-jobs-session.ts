import { useEffect, useState, useSyncExternalStore } from "react";
import { createClient } from "@/features/auth/api/client";
import { isDemoSession } from "@/features/auth/demo-session";
import { ACCESS_TOKEN_STORAGE_KEY } from "@/shared/config";

const events = ["storage", "focus", "pageshow", "career-copilot:auth-expired"];
const legacyPrefix = "career_copilot_job_recs_v1:";

export function currentJobsSession() {
  return isDemoSession() ? "demo" : window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) || "";
}

function subscribe(notify: () => void) {
  for (const event of events) window.addEventListener(event, notify);
  document.addEventListener("visibilitychange", notify);
  return () => {
    for (const event of events) window.removeEventListener(event, notify);
    document.removeEventListener("visibilitychange", notify);
  };
}

export function useJobsSession() {
  const session = useSyncExternalStore(subscribe, currentJobsSession, () => "");
  const [verified, setVerified] = useState<{ session: string; owner: string | null }>();
  useEffect(() => {
    try {
      const storage = window.sessionStorage;
      for (let index = storage.length - 1; index >= 0; index--) {
        const key = storage.key(index);
        if (key?.startsWith(legacyPrefix)) storage.removeItem(key);
      }
    } catch {
      // Storage is optional. Jobs never reads or writes cached recommendation content.
    }
    if (!session) return;
    let active = true;
    void createClient().auth.getUser().then(
      ({ data }) => { if (active) setVerified({ session, owner: data.user?.id ?? null }); },
      () => { if (active) setVerified({ session, owner: null }); },
    );
    return () => { active = false; };
  }, [session]);
  return {
    session,
    loading: Boolean(session && verified?.session !== session),
    owner: session && session === currentJobsSession() && verified?.session === session ? verified.owner : null,
  };
}

