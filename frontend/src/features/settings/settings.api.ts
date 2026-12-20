import { apiRequest } from "@/shared/lib/client";
import type {
  AutofillApplyPayload,
  AutofillParseResponse,
} from "./components/profile-overhaul/profile-overhaul.types";

export type SettingsOverviewResponse = Record<string, unknown>;

export function deleteAccount(body: { confirmation: string; email: string | null }) {
  return apiRequest<void>("/account", {
    method: "DELETE",
    timeoutMs: 180000,
    body: JSON.stringify(body),
  });
}

export function saveSettingsRecord(kind: "notifications" | "privacy", payload: unknown) {
  return apiRequest<unknown>(`/settings/${kind}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function fetchSettingsOverview() {
  return apiRequest<SettingsOverviewResponse>("/settings");
}

export function fetchProfileUsername() {
  return apiRequest<{ profile?: { username?: string | null } }>("/profile");
}

export function checkUsernameAvailability(username: string) {
  return apiRequest<{ available?: boolean; reason?: string | null }>(
    `/profile/username/availability?username=${encodeURIComponent(username)}`,
  );
}

export function updateUsername(username: string) {
  return apiRequest<{ username?: string }>("/profile/username", {
    method: "PATCH",
    body: JSON.stringify({ username }),
  });
}

export function fetchAuthSession() {
  return apiRequest<{ user?: { email?: string | null; phone?: string | null; auth_provider?: string | null } }>(
    "/auth/session",
    { method: "POST" },
  );
}

export function parseProfileAutofill(params: {
  resumeId: string;
  onlyFillEmpty: boolean;
  signal?: AbortSignal;
}) {
  return apiRequest<AutofillParseResponse>("/profile/autofill/parse", {
    timeoutMs: 90000,
    method: "POST",
    body: JSON.stringify({
      resume_id: params.resumeId,
      only_fill_empty: params.onlyFillEmpty,
    }),
    signal: params.signal,
  });
}

export function applyProfileAutofill(body: { resumeId: string; changes: AutofillApplyPayload }) {
  return apiRequest<{
    applied?: {
      about: boolean;
      skills: number;
      experience: number;
      education: number;
      links: number;
      avatar: boolean;
    };
  }>("/profile/autofill/apply", {
    timeoutMs: 60000,
    method: "POST",
    body: JSON.stringify({
      resume_id: body.resumeId,
      changes: body.changes,
    }),
  });
}
