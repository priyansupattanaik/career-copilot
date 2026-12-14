import { useEffect, useState } from "react";
import { createClient } from "@/features/auth/api/client";
import { isDemoSession } from "@/features/auth/demo-session";
import { ACCESS_TOKEN_STORAGE_KEY } from "@/shared/config";

export function interviewAuthentication(): string {
  if (isDemoSession()) return "demo";
  return localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) || "";
}

export function useInterviewOwner() {
  const [auth, setAuth] = useState(interviewAuthentication);
  const [verified, setVerified] = useState<{ auth: string; owner: string | null }>();
  useEffect(() => {
    const update = () => setAuth(interviewAuthentication());
    window.addEventListener("storage", update);
    window.addEventListener("focus", update);
    window.addEventListener("career-copilot:auth-expired", update);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("career-copilot:auth-expired", update);
    };
  }, []);
  useEffect(() => {
    let active = true;
    if (auth) {
      void createClient().auth.getUser().then(
        ({ data }) => { if (active) setVerified({ auth, owner: data.user?.id ?? null }); },
        () => { if (active) setVerified({ auth, owner: null }); },
      );
    }
    return () => { active = false; };
  }, [auth]);
  return {
    ownerId: auth && verified?.auth === auth && auth === interviewAuthentication() ? verified.owner : null,
    auth,
    loading: Boolean(auth && verified?.auth !== auth),
  };
}
