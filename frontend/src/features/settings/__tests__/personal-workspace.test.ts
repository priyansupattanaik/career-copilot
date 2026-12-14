import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  normalizeNotificationRecord,
  normalizePrivacyRecord,
  publicationSummary,
  toDevicePermission,
  toProfileVisibility,
} from "../model/settings-records";

const SETTINGS_DIR = path.resolve(__dirname, "..");

const PRIVATE = { profile_visibility: "private" as const, public_profile: false };

describe("publicationSummary — enforced publication states", () => {
  it("publishes only with public visibility, allowed publication and a valid username", () => {
    const summary = publicationSummary(
      { profile_visibility: "public", public_profile: true },
      { username: "ada_lovelace", usernameLoaded: true },
    );
    expect(summary.state).toBe("public");
    expect(summary.published).toBe(true);
    expect(summary.detail).toContain("/ada_lovelace");
  });

  it("stays hidden when public is selected without a username", () => {
    const summary = publicationSummary(
      { profile_visibility: "public", public_profile: true },
      { username: "", usernameLoaded: true },
    );
    expect(summary.published).toBe(false);
    expect(summary.state).toBe("blocked");
    expect(summary.detail).toMatch(/valid username/);
  });

  it("stays hidden when the username is unconfirmed", () => {
    const summary = publicationSummary(
      { profile_visibility: "public", public_profile: true },
      { username: "ada_lovelace", usernameLoaded: false },
    );
    expect(summary.published).toBe(false);
    expect(summary.state).toBe("blocked");
  });

  it("never treats limited visibility as published", () => {
    const summary = publicationSummary(
      { profile_visibility: "limited", public_profile: false },
      { username: "ada_lovelace", usernameLoaded: true },
    );
    expect(summary.published).toBe(false);
    expect(summary.state).toBe("limited");
    expect(summary.detail).toMatch(/not publicly discoverable/i);
    expect(summary.detail).toMatch(/no connections-only/i);
  });

  it("never publishes a private profile even with a username", () => {
    const summary = publicationSummary(PRIVATE, {
      username: "ada_lovelace",
      usernameLoaded: true,
    });
    expect(summary.published).toBe(false);
    expect(summary.state).toBe("private");
  });

  it("does not publish a conflicting public visibility without stored consent", () => {
    const summary = publicationSummary(
      { profile_visibility: "public", public_profile: false },
      { username: "ada_lovelace", usernameLoaded: true },
    );
    expect(summary.published).toBe(false);
  });
});

describe("settings record normalization", () => {
  it("defaults new notification categories to off without inventing consent", () => {
    expect(normalizeNotificationRecord({})).toEqual({
      job_alerts: false,
      learning_reminders: false,
      interview_reminders: false,
      product_updates: false,
      email_frequency: "weekly",
    });
  });

  it("preserves every stored notification frequency", () => {
    expect(normalizeNotificationRecord({ email_frequency: "never" }).email_frequency).toBe("never");
    expect(normalizeNotificationRecord({ email_frequency: "daily" }).email_frequency).toBe("daily");
    expect(normalizeNotificationRecord({ email_frequency: "weekly" }).email_frequency).toBe("weekly");
  });

  it("coerces unknown notification frequency to weekly", () => {
    expect(normalizeNotificationRecord({ email_frequency: "monthly" }).email_frequency).toBe(
      "weekly",
    );
  });

  it("normalizes privacy values without granting publication", () => {
    const record = normalizePrivacyRecord({ profile_visibility: "nonsense" });
    expect(record.profile_visibility).toBe("private");
    expect(record.public_profile).toBe(false);
    expect(record.camera_permission).toBe("ask");
    expect(record.microphone_permission).toBe("ask");
    expect(record.recording_retention_days).toBe(0);
  });

  it("preserves valid stored privacy values", () => {
    const record = normalizePrivacyRecord({
      profile_visibility: "limited",
      public_profile: true,
      camera_permission: "disabled",
      microphone_permission: "allowed",
      recording_retention_days: 30,
      resume_processing_consent: true,
      job_recommendation_consent: true,
      analytics_sharing: true,
    });
    expect(record).toEqual({
      profile_visibility: "limited",
      public_profile: true,
      camera_permission: "disabled",
      microphone_permission: "allowed",
      recording_retention_days: 30,
      resume_processing_consent: true,
      job_recommendation_consent: true,
      analytics_sharing: true,
    });
  });

  it("clamps out-of-range retention days to zero", () => {
    expect(normalizePrivacyRecord({ recording_retention_days: 400 }).recording_retention_days).toBe(0);
    expect(normalizePrivacyRecord({ recording_retention_days: -5 }).recording_retention_days).toBe(0);
  });

  it("exposes narrow permission parsers", () => {
    expect(toDevicePermission("allowed")).toBe("allowed");
    expect(toDevicePermission("granted")).toBe("ask");
    expect(toProfileVisibility("public")).toBe("public");
    expect(toProfileVisibility(undefined)).toBe("private");
  });
});

describe("Personal Workspace source guarantees", () => {
  const settingsSource = fs.readFileSync(
    path.join(SETTINGS_DIR, "components/settings.tsx"),
    "utf-8",
  );

  it("renders exactly one page heading through the shared PageHeader", () => {
    expect(settingsSource.match(/<PageHeader/g)?.length).toBe(1);
    expect(settingsSource).not.toContain("<h1");
  });

  it("separates enforced, browser-managed and stored-only privacy controls", () => {
    expect(settingsSource).toContain("Enforced");
    expect(settingsSource).toContain("Browser-managed");
    expect(settingsSource).toContain("Stored, not enforced");
  });

  it("does not claim notification delivery works", () => {
    expect(settingsSource).toMatch(/email delivery is not yet operating/i);
  });

  it("does not claim a retention job exists", () => {
    expect(settingsSource).toMatch(/no retention job/i);
  });

  it("keeps the typed account-deletion confirmation phrase", () => {
    expect(settingsSource).toContain('const DELETE_ACCOUNT_PHRASE = "DELETE MY ACCOUNT"');
  });

  it("exposes discard and dirty-state feedback for stored forms", () => {
    expect(settingsSource).toContain("Discard");
    expect(settingsSource).toContain("Unsaved changes");
  });

  it("never offers password, MFA or session-management controls", () => {
    expect(settingsSource).toMatch(/not available in this product yet/i);
    expect(settingsSource).not.toMatch(/Change password/i);
  });
});
