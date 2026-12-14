import {
  isPublicProfileUsername,
  normalizePublicProfileUsername,
} from "@/features/profile/model/public-profile-username";

export type NotificationFrequency = "never" | "daily" | "weekly";

export type NotificationRecord = {
  job_alerts: boolean;
  learning_reminders: boolean;
  interview_reminders: boolean;
  product_updates: boolean;
  email_frequency: NotificationFrequency;
};

export type DevicePermission = "ask" | "allowed" | "disabled";
export type ProfileVisibility = "private" | "limited" | "public";

export type PrivacyRecord = {
  profile_visibility: ProfileVisibility;
  public_profile: boolean;
  camera_permission: DevicePermission;
  microphone_permission: DevicePermission;
  recording_retention_days: number;
  resume_processing_consent: boolean;
  job_recommendation_consent: boolean;
  analytics_sharing: boolean;
};

export function normalizeNotificationRecord(row: unknown): NotificationRecord {
  const source = (row || {}) as Record<string, unknown>;
  const frequency = String(source.email_frequency || "weekly");
  return {
    job_alerts: Boolean(source.job_alerts),
    learning_reminders: Boolean(source.learning_reminders),
    interview_reminders: Boolean(source.interview_reminders),
    product_updates: Boolean(source.product_updates),
    email_frequency:
      frequency === "never" || frequency === "daily" ? frequency : "weekly",
  };
}

export function toDevicePermission(value: unknown): DevicePermission {
  return value === "allowed" || value === "disabled" ? value : "ask";
}

export function toProfileVisibility(value: unknown): ProfileVisibility {
  return value === "public" || value === "limited" ? value : "private";
}

export function normalizePrivacyRecord(row: unknown): PrivacyRecord {
  const source = (row || {}) as Record<string, unknown>;
  const days = Number(source.recording_retention_days ?? 0);
  return {
    profile_visibility: toProfileVisibility(source.profile_visibility),
    public_profile: Boolean(source.public_profile),
    camera_permission: toDevicePermission(source.camera_permission),
    microphone_permission: toDevicePermission(source.microphone_permission),
    recording_retention_days:
      Number.isFinite(days) && days >= 0 && days <= 365 ? days : 0,
    resume_processing_consent: Boolean(source.resume_processing_consent),
    job_recommendation_consent: Boolean(source.job_recommendation_consent),
    analytics_sharing: Boolean(source.analytics_sharing),
  };
}

export type PublicationSummary = {
  state: "public" | "blocked" | "limited" | "private";
  label: string;
  detail: string;
  published: boolean;
  usernameValid: boolean;
};

/**
 * The only privacy rule the product actually enforces: a profile is public only
 * when the saved visibility is Public, publication is allowed, and the username
 * is valid. Every other combination is hidden.
 */
export function publicationSummary(
  record: Pick<PrivacyRecord, "profile_visibility" | "public_profile">,
  inputs: { username: string; usernameLoaded: boolean },
): PublicationSummary {
  const normalizedUsername = normalizePublicProfileUsername(inputs.username);
  const usernameValid = isPublicProfileUsername(normalizedUsername);
  // A username that could not be loaded cannot be trusted, so nothing is
  // presented as published until the saved state is actually known.
  const published =
    record.profile_visibility === "public" &&
    record.public_profile &&
    usernameValid &&
    inputs.usernameLoaded;

  if (published) {
    return {
      state: "public",
      label: "Published",
      detail: `Discoverable in Community and at /${normalizedUsername}.`,
      published,
      usernameValid,
    };
  }
  if (record.profile_visibility === "public") {
    return {
      state: "blocked",
      label: "Not published",
      detail: !inputs.usernameLoaded
        ? "Public is selected, but the username could not be confirmed. Your profile stays hidden."
        : !usernameValid
          ? "Public is selected, but a valid username is required. Your profile stays hidden until you set one."
          : "Public is selected, but publication is not allowed for this account yet. Your profile stays hidden.",
      published,
      usernameValid,
    };
  }
  if (record.profile_visibility === "limited") {
    return {
      state: "limited",
      label: "Not published",
      detail:
        "Limited is not publicly discoverable under the current policy. There is no connections-only audience yet.",
      published,
      usernameValid,
    };
  }
  return {
    state: "private",
    label: "Not published",
    detail:
      "Private profiles are unavailable through public profile pages and Community search.",
    published,
    usernameValid,
  };
}
