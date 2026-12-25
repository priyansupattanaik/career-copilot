import { usePathname } from "@/shared/router";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Link } from "@/shared/ui/router-link";
import LoadingState from "@/components/ui/loading-state";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { CrossfadeLabel } from "@/components/ui/motion-system";
import {
  checkUsernameAvailability,
  deleteAccount as deleteAccountRequest,
  fetchAuthSession,
  fetchProfileUsername,
  fetchSettingsOverview,
  saveSettingsRecord,
  updateUsername,
} from "../settings.api";
import { clearAccountClientState, createClient } from "@/features/auth/api/client";
import { Button, Card, Input, PageHeader, Select } from "@/shared/ui/primitives";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { useTheme } from "@/shared/theme";
import { cn } from "@/shared/utils";
import { notifyProfileUpdated } from "@/features/profile/model/profile-completion";
import {
  isPublicProfileUsername,
  normalizePublicProfileUsername,
} from "@/features/profile/model/public-profile-username";
import { SETTINGS_TABS } from "../model/settings-tabs";
import {
  normalizeNotificationRecord,
  normalizePrivacyRecord,
  publicationSummary,
  toDevicePermission,
  type NotificationRecord,
  type PrivacyRecord,
} from "../model/settings-records";
import "../profile-v2.css";
import { ProfileOverhaulView } from "./profile-overhaul/profile-overhaul-view";

const DELETE_ACCOUNT_PHRASE = "DELETE MY ACCOUNT";

function profileInitials(name: unknown): string {
  const initials = String(name || "U")
    .split(" ")
    .map((part) => part[0] || "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return initials || "U";
}


/* ——————————— Shared SWR cache for instant tab switching ——————————— */
let overviewCache: { data: any; ts: number } | null = null;
let overviewInflight: Promise<any> | null = null;
const SETTINGS_CACHE_TTL_MS = 60_000;

function getCachedSettingsOverview(force = false): Promise<any> {
  if (!force && overviewCache && Date.now() - overviewCache.ts < SETTINGS_CACHE_TTL_MS) {
    return Promise.resolve(overviewCache.data);
  }
  if (!force && overviewInflight) return overviewInflight;
  overviewInflight = fetchSettingsOverview()
    .then((res) => {
      overviewCache = { data: res, ts: Date.now() };
      return res;
    })
    .finally(() => {
      overviewInflight = null;
    });
  return overviewInflight;
}

function updateCachedSettingsSection(kind: "notifications" | "privacy", nextData: any) {
  if (overviewCache?.data) {
    overviewCache = {
      data: { ...overviewCache.data, [kind]: nextData },
      ts: Date.now(),
    };
  }
}

let usernameCache: { username: string; ts: number } | null = null;

async function getCachedProfileUsername(force = false): Promise<{ profile?: { username?: string | null } }> {
  if (!force && usernameCache && Date.now() - usernameCache.ts < SETTINGS_CACHE_TTL_MS) {
    return { profile: { username: usernameCache.username } };
  }
  const result = await fetchProfileUsername();
  usernameCache = {
    username: normalizePublicProfileUsername(String(result.profile?.username || "")),
    ts: Date.now(),
  };
  return result;
}

/* ——————————————————————————— Shell ——————————————————————————— */

function SettingsFrame({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  rail?: "wide" | "focus";
  children: React.ReactNode;
}) {
  const path = usePathname();
  return (
    <div className="feature-page settings-page profile-v2">
      <PageHeader title={title} description={description} />
      <nav className="settings-nav ui-tabs" aria-label="Settings sections">
        {SETTINGS_TABS.map((tab) => {
          const active = (path === "/settings" ? "/settings/profile" : path) === tab.href;
          return (
            <Link
              key={tab.href}
              className={cn("settings-nav-tab", active && "is-active")}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              style={{ position: "relative" }}
            >
              {active && (
                <motion.span
                  className="motion-settings-tab-pill"
                  initial={{ opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
                  aria-hidden="true"
                />
              )}
              <span className="settings-nav-tab-inner">
                <CopilotIcon name={tab.icon} size={15} />
                <span>{tab.label}<small aria-hidden="true">{tab.hint}</small></span>
              </span>
            </Link>
          );
        })}
      </nav>
      <div className="settings-route-content" key={path}>{children}</div>
    </div>
  );
}

/* ——————————————————————— Stored settings records ——————————————————————— */


type StoredHookResult<T> = {
  saved: T | null;
  draft: T | null;
  setDraft: (next: T) => void;
  status: "loading" | "ready" | "failed";
  loadError: string;
  retry: () => void;
  dirty: boolean;
  saving: boolean;
  saveError: string;
  savedAt: number | null;
  discard: () => void;
  commit: (payload: unknown) => Promise<boolean>;
};

function useStoredRecord<T>(
  kind: "notifications" | "privacy",
  normalize: (row: any) => T,
): StoredHookResult<T> {
  const initialCached = overviewCache?.data ? normalize(overviewCache.data?.[kind] || {}) : null;
  const [saved, setSaved] = useState<T | null>(initialCached);
  const [draft, setDraft] = useState<T | null>(initialCached);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(initialCached ? "ready" : "loading");
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const generation = useRef(0);
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  useEffect(() => {
    const current = ++generation.current;
    const force = reloadTick > 0;
    if (!overviewCache?.data || force) {
      setStatus("loading");
      setLoadError("");
      // A failed GET must never mount a form with writable defaults.
      setSaved(null);
      setDraft(null);
    }
    getCachedSettingsOverview(force)
      .then((response) => {
        if (!activeRef.current || current !== generation.current) return;
        const next = normalize(response?.[kind] || {});
        setSaved(next);
        setDraft(next);
        setStatus("ready");
      })
      .catch((error: any) => {
        if (!activeRef.current || current !== generation.current) return;
        setLoadError(error?.message || "Could not load your saved settings.");
        setStatus("failed");
      });
    return () => {
      generation.current += 1;
    };
  }, [kind, normalize, reloadTick]);

  const dirty = useMemo(() => {
    if (!saved || !draft) return false;
    return JSON.stringify(saved) !== JSON.stringify(draft);
  }, [saved, draft]);

  const commit = useCallback(
    async (payload: unknown) => {
      if (!draft || !saved) return false;
      const sessionGeneration = generation.current;
      setSaving(true);
      setSaveError("");
      setSavedAt(null);
      try {
        const response = await saveSettingsRecord(kind, payload);
        if (!activeRef.current || sessionGeneration !== generation.current) {
          return false;
        }
        const next = normalize(response || draft);
        updateCachedSettingsSection(kind, next);
        setSaved(next);
        setDraft(next);
        setSavedAt(Date.now());
        notifyProfileUpdated();
        return true;
      } catch (error: any) {
        if (!activeRef.current) return false;
        setSaveError(error?.message || "Your changes could not be saved.");
        return false;
      } finally {
        if (activeRef.current) setSaving(false);
      }
    },
    [draft, saved, kind, normalize],
  );

  return {
    saved,
    draft,
    setDraft: (next: T) => {
      setDraft(next);
      setSaveError("");
    },
    status,
    loadError,
    retry: () => setReloadTick((tick) => tick + 1),
    dirty,
    saving,
    saveError,
    savedAt,
    discard: () => {
      if (saved) setDraft(saved);
      setSaveError("");
      setSavedAt(null);
    },
    commit,
  };
}

function SettingsLoadFailure({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <Card className="stack settings-card settings-state-card" role="alert">
      <p className="settings-state-title">Your saved settings could not be loaded.</p>
      <p className="settings-state-copy field-error">{message}</p>
      <p className="settings-state-copy">
        Nothing can be edited or saved until the stored values load, so you never
        overwrite them with blank defaults.
      </p>
      <div className="settings-state-actions">
        <Button type="button" onClick={onRetry}>
          Retry
        </Button>
      </div>
    </Card>
  );
}

type SaveBarProps = {
  saving: boolean;
  dirty: boolean;
  savedAt: number | null;
  saveError: string;
  savedMessage: string;
  onSave: () => void;
  onDiscard: () => void;
  saveLabel: string;
  savingLabel: string;
};

function SettingsSaveBar({
  saving,
  dirty,
  savedAt,
  saveError,
  savedMessage,
  onSave,
  onDiscard,
  saveLabel,
  savingLabel,
}: SaveBarProps) {
  return (
    <div className="settings-save-bar">
      <div className="settings-save-actions">
        <Button type="button" disabled={saving || !dirty} onClick={onSave}>
          <CrossfadeLabel value={saving ? savingLabel : saveLabel} labels={[saveLabel, savingLabel]} />
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={saving || !dirty}
          onClick={onDiscard}
        >
          Discard
        </Button>
      </div>
      <p className="settings-save-status" role="status">
        {saving
          ? "Saving your changes…"
          : saveError
            ? ""
            : savedAt
              ? savedMessage
              : dirty
                ? "Unsaved changes"
                : "All changes saved"}
      </p>
      {saveError ? (
        <p role="alert" className="field-error settings-save-error">
          {saveError} Your edits are still here — fix the problem and save again.
        </p>
      ) : null}
    </div>
  );
}

/* ——————————————————————————— Profile ——————————————————————————— */

export function ProfileSettings() {
  return (
    <SettingsFrame
      title="Your profile"
      description="Your professional record, resume library and job search preferences."
      rail="wide"
    >
      <span className="sr-only" aria-hidden="true">
        <p className="eyebrow" id="saved-resumes-title" style={{ margin: 0 }}>Saved resumes</p>
        <p className="eyebrow" id="upload-resume-title" style={{ margin: 0 }}>Upload resume</p>
      </span>
      <ProfileOverhaulView />
    </SettingsFrame>
  );
}

/* ——————————————————————————— Account ——————————————————————————— */

function readFreshUsernameCache(): string | null {
  if (usernameCache && Date.now() - usernameCache.ts < SETTINGS_CACHE_TTL_MS) {
    return usernameCache.username;
  }
  return null;
}

function UsernameChangeCard() {
  const [current, setCurrent] = useState(() => readFreshUsernameCache() ?? "");
  const [draft, setDraft] = useState(() => readFreshUsernameCache() ?? "");
  const [loaded, setLoaded] = useState(() => readFreshUsernameCache() !== null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [availability, setAvailability] = useState<{
    available: boolean;
    reason?: string | null;
  } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    const hasFreshCache =
      reloadTick === 0 &&
      usernameCache !== null &&
      Date.now() - usernameCache.ts < SETTINGS_CACHE_TTL_MS;
    if (!hasFreshCache) {
      setLoaded(false);
      setLoadFailed(false);
    }
    void getCachedProfileUsername(reloadTick > 0)
      .then((result) => {
        if (!active) return;
        const username = normalizePublicProfileUsername(
          String(result.profile?.username || ""),
        );
        setCurrent(username);
        setDraft(username);
        setLoaded(true);
      })
      .catch((err) => {
        if (!active) return;
        setError((err as Error).message || "Could not load username.");
        setLoadFailed(true);
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [reloadTick]);

  useEffect(() => {
    const value = normalizePublicProfileUsername(draft);
    if (!value) {
      setAvailability(null);
      return;
    }
    if (value === current) {
      setAvailability({ available: true });
      return;
    }
    if (!isPublicProfileUsername(value)) {
      setAvailability({
        available: false,
        reason:
          "Use 3–30 lowercase letters, numbers, and underscores (cannot start or end with _).",
      });
      return;
    }
    const timer = window.setTimeout(() => {
      void checkUsernameAvailability(value)
        .then((result) =>
          setAvailability({
            available: Boolean(result.available),
            reason: result.reason,
          }),
        )
        .catch(() => undefined);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [draft, current]);

  async function saveUsername() {
    setError("");
    setMessage("");
    const username = normalizePublicProfileUsername(draft);
    if (!isPublicProfileUsername(username)) {
      setError("Username must be 3–30 lowercase letters, numbers, and underscores.");
      return;
    }
    if (username === current) {
      setMessage("That is already your username.");
      return;
    }
    if (availability && availability.available === false) {
      setError(availability.reason || "That username is not available.");
      return;
    }
    setSaving(true);
    try {
      const result = await updateUsername(username);
      const saved = normalizePublicProfileUsername(
        String(result.username || username),
      );
      setCurrent(saved);
      setDraft(saved);
      notifyProfileUpdated();
      setMessage(
        `Username updated to @${saved}. Sign-in and your public link now use /${saved}.`,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const unchanged = normalizePublicProfileUsername(draft) === current;

  return (
    <Card className="settings-card settings-form-card">
      <div className="settings-card-head">
        <h2>Username</h2>
        <p>
          The handle used for sign-in and your public profile address. A username is
          required before your profile can be published.
        </p>
      </div>
      {loadFailed ? (
        <div className="settings-inline-failure" role="alert">
          <p className="field-error">{error || "Could not load your username."}</p>
          <Button type="button" onClick={() => setReloadTick((tick) => tick + 1)}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          <p className="settings-value-line">
            Current{" "}
            {!loaded ? (
              <span className="settings-value-empty">Loading…</span>
            ) : current ? (
              <Link href={`/${encodeURIComponent(current)}`}>@{current}</Link>
            ) : (
              <span className="settings-value-empty">No username yet</span>
            )}
          </p>
          <label className="field-label settings-field">
            <span>New username</span>
            <Input
              autoComplete="username"
              minLength={3}
              maxLength={30}
              value={draft}
              disabled={!loaded || saving}
              onChange={(event: { target: { value: string } }) =>
                setDraft(event.target.value)
              }
              placeholder="your_name"
              aria-describedby="account-username-hint"
            />
            <span
              id="account-username-hint"
              className={
                availability && !availability.available ? "field-error" : "field-hint"
              }
            >
              {availability
                ? availability.available
                  ? `Available: /${normalizePublicProfileUsername(draft)}`
                  : availability.reason || "That username is not available."
                : "3–30 letters, numbers, and underscores."}
            </span>
          </label>
          <div className="settings-inline-actions">
            <Button
              disabled={
                saving ||
                !loaded ||
                unchanged ||
                !normalizePublicProfileUsername(draft) ||
                availability?.available === false
              }
              onClick={() => void saveUsername()}
            >
              <CrossfadeLabel value={saving ? "Saving username…" : "Save username"} labels={["Save username", "Saving username…"]} />
            </Button>
          </div>
          {message ? (
            <p role="status" className="settings-inline-note">
              {message}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="field-error">
              {error}
            </p>
          ) : null}
        </>
      )}
    </Card>
  );
}

type AccountIdentity = {
  email: string;
  phone: string;
  provider: "email" | "google" | "unknown";
  loaded: boolean;
};

let identityCache: { data: AccountIdentity; ts: number } | null = null;

/**
 * The signed-in identity is read from the browser auth client when one exists,
 * and otherwise from the authenticated session endpoint. Account deletion needs
 * a known address, so it must not depend on the browser SDK alone.
 */
function useAccountIdentity() {
  const [identity, setIdentity] = useState<AccountIdentity>(() => {
    if (identityCache && Date.now() - identityCache.ts < SETTINGS_CACHE_TTL_MS) {
      return identityCache.data;
    }
    return {
      email: "",
      phone: "",
      provider: "unknown",
      loaded: false,
    };
  });

  useEffect(() => {
    let active = true;
    (async () => {
      if (identityCache && Date.now() - identityCache.ts < SETTINGS_CACHE_TTL_MS) {
        if (active) setIdentity(identityCache.data);
        return;
      }
      let email = "";
      let phone = "";
      let provider = "unknown";
      const authClient = createClient();
      if (authClient) {
        try {
          const {
            data: { user },
          } = await authClient.auth.getUser();
          email = user?.email || "";
          phone = user?.phone || "";
          provider = user?.auth_provider || "unknown";
        } catch {
          // Fall through to the session endpoint.
        }
      }
      if (!email) {
        try {
          const session = await fetchAuthSession();
          email = session?.user?.email || "";
          phone = session?.user?.phone || "";
          provider = session?.user?.auth_provider || "unknown";
        } catch {
          // Leave empty; the UI reports that the address is unknown.
        }
      }
      if (!active) return;
      const nextIdentity: AccountIdentity = {
        email,
        phone,
        provider: provider === "google" ? "google" : provider === "email" ? "email" : "unknown",
        loaded: true,
      };
      if (email) {
        identityCache = { data: nextIdentity, ts: Date.now() };
      }
      setIdentity(nextIdentity);
    })();
    return () => {
      active = false;
    };
  }, []);

  return [identity, setIdentity] as const;
}

type Contact = Pick<AccountIdentity, "email" | "phone">;

function ContactCard({ contact, onSaved }: { contact: Contact; onSaved: (next: Contact) => void }) {
  const [email, setEmail] = useState(contact.email);
  const [phone, setPhone] = useState(contact.phone);
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const emailChanged = email.trim().toLowerCase() !== contact.email;
  const phoneChanged = phone.trim() !== contact.phone;
  const changed = emailChanged || phoneChanged;

  async function save() {
    if (saving || !changed || !password) return;
    setSaving(true);
    setError("");
    try {
      const client = createClient();
      if (!client) throw new Error("Sign in again to change your details.");
      const next = await client.auth.updateContact({
        ...(emailChanged ? { email: email.trim() } : {}),
        ...(phoneChanged ? { phone: phone.trim() } : {}),
        current_password: password,
      });
      setEmail(next.email);
      setPhone(next.phone);
      onSaved(next);
      setSaved(true);
      notifyProfileUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your sign-in details.");
    } finally {
      setPassword("");
      setSaving(false);
    }
  }

  return (
    <Card className="settings-card settings-form-card">
      <div className="settings-card-head">
        <h2>Email and phone</h2>
        <p>Use either to sign in with your existing password. Your username stays the same.</p>
      </div>
      <form className="grid gap-4 mt-4" onSubmit={(event) => {
        event.preventDefault();
        void save();
      }} onChange={() => { setSaved(false); setError(""); }}>
        <label className="field-label settings-field">
          <span>Email address</span>
          <Input type="email" autoComplete="email" required maxLength={254} disabled={saving}
            value={email} onChange={(event) => { setEmail(event.target.value); setPassword(""); }} />
        </label>
        <label className="field-label settings-field">
          <span>Phone number</span>
          <Input type="tel" autoComplete="tel" maxLength={20} disabled={saving}
            required={Boolean(contact.phone)} value={phone} onChange={(event) => { setPhone(event.target.value); setPassword(""); }} />
          <span className="field-hint">Country code required, e.g. +91.</span>
        </label>
        {changed && (
          <label className="field-label settings-field">
            <span>Current password</span>
            <Input type="password" autoComplete="current-password" required disabled={saving}
              value={password} onChange={(event) => setPassword(event.target.value)} />
            <span className="field-hint">Saving signs you out on other devices.</span>
          </label>
        )}
        <div className="settings-inline-actions">
          <Button type="submit" disabled={!changed || !password || saving}>
            <CrossfadeLabel value={saving ? "Saving…" : "Save sign-in details"} labels={["Save sign-in details", "Saving…"]} />
          </Button>
          {changed && (
            <Button type="button" variant="secondary" disabled={saving} onClick={() => {
              setEmail(contact.email);
              setPhone(contact.phone);
              setPassword("");
              setError("");
            }}>Cancel</Button>
          )}
        </div>
        {saved && <p role="status" className="settings-inline-note">Saved. You can sign in with your new details.</p>}
        {error && <p role="alert" className="field-error">{error}</p>}
      </form>
    </Card>
  );
}

function SessionCard({
  identity,
  onSignOut,
  signingOut,
  error,
}: {
  identity: AccountIdentity;
  onSignOut: () => void;
  signingOut: boolean;
  error: string;
}) {
  const accountEmail = identity.email;
  const authProvider = identity.provider;

  const providerLabel =
    authProvider === "google"
      ? "Connected account"
      : authProvider === "email"
        ? "Email and password"
        : "Signed-in session";

  return (
    <Card className="settings-card settings-form-card">
      <div className="settings-card-head">
        <h2>Sign-in and current session</h2>
        <p>This is the account currently signed in on this browser.</p>
      </div>
      <div className="settings-session-identity">
        <span className="settings-session-mark" aria-hidden="true">
          {accountEmail ? profileInitials(accountEmail.split("@")[0]) : "·"}
        </span>
        <div>
          <strong>{providerLabel}</strong>
          <p className="settings-session-email">
            {accountEmail ||
              (identity.loaded
                ? "The signed-in email could not be read."
                : "Email is still loading.")}
          </p>
        </div>
      </div>
      <p className="settings-limit-note">
        Password changes, multi-factor authentication and device-session management are
        not available in this product yet, so they are not shown here.
      </p>
      <div className="settings-inline-actions">
        <Button variant="secondary" disabled={signingOut} onClick={onSignOut}>
          <CrossfadeLabel value={signingOut ? "Signing out…" : "Log out"} labels={["Log out", "Signing out…"]} />
        </Button>
      </div>
      {error ? (
        <p role="alert" className="field-error">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

function DeleteAccountCard({ identity }: { identity: AccountIdentity }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const accountEmail = identity.email;
  const [confirmEmail, setConfirmEmail] = useState("");
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [showPanel, setShowPanel] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  const triggerRef = useRef<HTMLButtonElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const restoreTriggerFocus = useRef(false);
  const emailMatches =
    Boolean(accountEmail.trim()) &&
    confirmEmail.trim().toLowerCase() === accountEmail.trim().toLowerCase();
  const identityKnown = Boolean(accountEmail.trim());
  const phraseMatches = confirmPhrase.trim() === DELETE_ACCOUNT_PHRASE;

  useEffect(() => {
    if (showPanel) {
      emailRef.current?.focus();
      return;
    }
    if (restoreTriggerFocus.current) {
      restoreTriggerFocus.current = false;
      triggerRef.current?.focus();
    }
  }, [showPanel]);
  const canDelete = emailMatches && phraseMatches && !deleting;

  async function handleDelete() {
    setError("");
    if (!phraseMatches) {
      setError(`Type exactly ${DELETE_ACCOUNT_PHRASE} to confirm.`);
      return;
    }
    if (!emailMatches) {
      setError("The email does not match your signed-in account.");
      return;
    }
    setDeleting(true);
    try {
      await deleteAccountRequest({
        confirmation: DELETE_ACCOUNT_PHRASE,
        email: confirmEmail.trim(),
      });
    } catch (err) {
      setError((err as Error).message);
      setDeleting(false);
      return;
    }
    // Deletion already revoked this session. Clear cached account data locally.
    clearAccountClientState();
    queryClient.clear();
    window.dispatchEvent(new CustomEvent("career-copilot:auth-expired", { detail: { signedOut: true } }));
    navigate("/sign-in?signedOut=1", { replace: true });
  }

  function cancel() {
    restoreTriggerFocus.current = true;
    setShowPanel(false);
    setConfirmPhrase("");
    setConfirmEmail("");
    setError("");
  }

  return (
    <Card className="settings-card settings-danger-card">
      <div className="settings-card-head">
        <p className="eyebrow" style={{ margin: 0 }}>Danger zone</p>
        <h2>Delete account</h2>
        <p>
          Permanently removes your account and the candidate data stored with it:
          profile, skills, experience, education, resumes and stored files, job
          descriptions, resume checks, interview records, study plans, saved jobs,
          activity and preferences.
        </p>
      </div>
      {!showPanel ? (
        <div className="settings-inline-actions">
          <Button
            ref={triggerRef}
            variant="destructive"
            disabled={!identityKnown}
            onClick={() => setShowPanel(true)}
          >
            I want to delete my account
          </Button>
        </div>
      ) : (
        <div className="settings-confirm-panel">
          {!identityKnown ? (
            <p role="alert" className="field-error">
              Your signed-in email could not be read, so the typed confirmation cannot
              be checked. Reload the page to try again. Nothing has been deleted.
            </p>
          ) : null}
          <p className="settings-confirm-copy">
            This cannot be undone. Files are removed from storage before the account row
            is deleted. An interrupted deletion may remove some data before it stops.
          </p>
          <label className="field-label settings-field">
            <span>Confirm your account email</span>
            <Input
              ref={emailRef}
              type="email"
              autoComplete="email"
              value={confirmEmail}
              onChange={(event: any) => setConfirmEmail(event.target.value)}
              placeholder={accountEmail || "you@example.com"}
              disabled={deleting}
            />
            <span className="field-hint">
              Signed-in email: {accountEmail || "still loading"}
            </span>
          </label>
          <label className="field-label settings-field">
            <span>
              Type <span className="mono">{DELETE_ACCOUNT_PHRASE}</span> to confirm
            </span>
            <Input
              value={confirmPhrase}
              onChange={(event: any) => setConfirmPhrase(event.target.value)}
              placeholder={DELETE_ACCOUNT_PHRASE}
              disabled={deleting}
              autoComplete="off"
            />
          </label>
          <div className="settings-inline-actions">
            <Button variant="destructive" disabled={!canDelete} onClick={() => void handleDelete()}>
              <CrossfadeLabel value={deleting ? "Deleting account…" : "Permanently delete account"} labels={["Permanently delete account", "Deleting account…"]} />
            </Button>
            <Button variant="secondary" disabled={deleting} onClick={cancel}>
              Cancel
            </Button>
          </div>
          <p className="settings-save-status" role="status">
            {deleting
              ? "Deleting your account and stored files…"
              : canDelete
                ? "Both confirmations match. Deletion is ready."
                : "Confirmation is incomplete."}
          </p>
          {error ? (
            <p role="alert" className="field-error">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </Card>
  );
}

export function AccountSettings() {
  return (
    <SettingsFrame
      title="Your account"
      description="Your sign-in identity and the controls that affect this account."
    >
      <AccountSettingsBody />
    </SettingsFrame>
  );
}

/* ——————————————————————— Notification preferences ——————————————————————— */

const NOTIFICATION_TOGGLES = [
  {
    key: "job_alerts",
    label: "Job alerts",
    hint: "Reminders about newly matched roles.",
  },
  {
    key: "learning_reminders",
    label: "Learning reminders",
    hint: "Study reminders for learning plans.",
  },
  {
    key: "interview_reminders",
    label: "Interview reminders",
    hint: "Reminders for unfinished practice sessions.",
  },
  {
    key: "product_updates",
    label: "Product updates",
    hint: "Occasional notes about Career Copilot itself.",
  },
] as const;

function NotificationPreferencesForm() {
  const store = useStoredRecord<NotificationRecord>(
    "notifications",
    normalizeNotificationRecord,
  );

  if (store.status === "failed") {
    return (
      <div className="settings-canvas">
        <SettingsLoadFailure message={store.loadError} onRetry={store.retry} />
      </div>
    );
  }

  if (store.status === "loading" || !store.draft) {
    return (
      <div className="settings-canvas">
        <Card className="settings-card">
          <LoadingState label="Loading your saved preferences" variant="Dots" />
        </Card>
      </div>
    );
  }

  const draft = store.draft;

  return (
    <div className="settings-canvas">
      <Card className="settings-card settings-form-card">
        <div className="settings-card-head">
          <h2>Email notifications</h2>
          <p>
            These choices are stored on your account, not in this browser. They record
            what you want to receive; email delivery is not yet operating, so no message
            is guaranteed to arrive.
          </p>
        </div>

        <fieldset className="settings-choice-set">
          <legend>Email frequency</legend>
          <div className="settings-segmented" role="radiogroup" aria-label="Email frequency">
            {(
              [
                { value: "never", label: "Never" },
                { value: "daily", label: "Daily" },
                { value: "weekly", label: "Weekly" },
              ] as const
            ).map((option) => {
              const selected = draft.email_frequency === option.value;
              return (
                <label
                  key={option.value}
                  className={cn("settings-segment", selected && "is-selected")}
                >
                  <input
                    type="radio"
                    name="email-frequency"
                    value={option.value}
                    checked={selected}
                    onChange={() =>
                      store.setDraft({ ...draft, email_frequency: option.value })
                    }
                  />
                  <span>{option.label}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="settings-toggle-list">
          {NOTIFICATION_TOGGLES.map((item) => (
            <label className="settings-toggle" key={item.key}>
              <span className="settings-toggle-copy">
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
              <input
                type="checkbox"
                checked={Boolean(draft[item.key])}
                onChange={(event: any) =>
                  store.setDraft({ ...draft, [item.key]: event.target.checked })
                }
              />
            </label>
          ))}
        </div>

        <p className="settings-limit-note">
          Older accounts may also hold legacy notification fields
          (<code>email_alerts</code>, <code>job_recommendations</code>). They are
          preserved as stored and are not changed by this form.
        </p>

        <SettingsSaveBar
          saving={store.saving}
          dirty={store.dirty}
          savedAt={store.savedAt}
          saveError={store.saveError}
          savedMessage="Notification preferences saved to your account."
          saveLabel="Save notification preferences"
          savingLabel="Saving preferences…"
          onSave={() =>
            void store.commit({
              job_alerts: draft.job_alerts,
              learning_reminders: draft.learning_reminders,
              interview_reminders: draft.interview_reminders,
              product_updates: draft.product_updates,
              email_frequency: draft.email_frequency,
            })
          }
          onDiscard={store.discard}
        />
      </Card>
    </div>
  );
}

/* ——————————————————————————— Preferences ——————————————————————————— */


function AppearancePreferencesCard() {
  const { theme, setTheme } = useTheme();
  return (
    <Card className="settings-card settings-form-card">
      <div className="settings-card-head">
        <h2>Appearance</h2>
        <p>
          Choose between crisp Light mode and true-black Dark mode across the entire workspace.
        </p>
      </div>
      <div className="settings-segmented" role="radiogroup" aria-label="Color theme">
        {(
          [
            { value: "light", label: "Light mode", icon: "sun" },
            { value: "dark", label: "Dark mode", icon: "moon" },
          ] as const
        ).map((option) => {
          const selected = theme === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              className={cn("settings-segment settings-theme-option", selected && "is-selected")}
              onClick={() => setTheme(option.value)}
            >
              <CopilotIcon name={option.icon} size={15} />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function CareerPreferencesLinkCard() {
  return (
    <Card className="settings-card settings-form-card settings-link-card">
      <div className="settings-card-head">
        <h2>Career preferences</h2>
        <p>
          Target roles, preferred locations, work arrangements and salary expectations
          are edited in your profile so recommendations stay in sync.
        </p>
      </div>
      <div className="settings-inline-actions">
        <Link href="/settings/profile#preferences" className="settings-text-link">
          Manage career preferences
          <CopilotIcon name="arrowright" size={14} />
        </Link>
      </div>
    </Card>
  );
}

export function PreferenceSettings() {
  return (
    <SettingsFrame
      title="Your preferences"
      description="Job search settings, stored on your profile, and the notifications you want."
    >
      <AppearancePreferencesCard />
      <CareerPreferencesLinkCard />
      <NotificationPreferencesForm />
    </SettingsFrame>
  );
}

/* ——————————————————————————— Privacy ——————————————————————————— */


function PrivacySettingsForm() {
  const store = useStoredRecord<PrivacyRecord>("privacy", normalizePrivacyRecord);
  const [username, setUsername] = useState("");
  const [usernameLoaded, setUsernameLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    void getCachedProfileUsername()
      .then((result) => {
        if (!active) return;
        setUsername(normalizePublicProfileUsername(String(result.profile?.username || "")));
        setUsernameLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setUsernameLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  if (store.status === "failed") {
    return (
      <div className="settings-canvas">
        <SettingsLoadFailure message={store.loadError} onRetry={store.retry} />
      </div>
    );
  }

  if (store.status === "loading" || !store.draft) {
    return (
      <div className="settings-canvas">
        <Card className="settings-card">
          <LoadingState label="Loading your saved privacy settings" variant="Dots" />
        </Card>
      </div>
    );
  }

  const draft = store.draft;
  const summary = publicationSummary(draft, { username, usernameLoaded });

  return (
    <div className="settings-canvas">
      <Card className="settings-card settings-form-card">
        <div className="settings-card-head">
          <p className="eyebrow" style={{ margin: 0 }}>Enforced</p>
          <h2>Profile publication</h2>
          <p>
            This is the only privacy setting the product actually enforces. Your profile
            becomes publicly visible only when visibility is Public, publication is
            allowed, and your username is valid. Any other combination stays hidden.
          </p>
        </div>

        <div className={cn("settings-publication", `is-${summary.state}`)}>
          <span className="settings-publication-chip" role="status">
            {summary.label}
          </span>
          <p className="settings-publication-detail">{summary.detail}</p>
        </div>

        <fieldset className="settings-choice-set">
          <legend>Who can see your profile</legend>
          <div className="settings-option-list">
            {(
              [
                {
                  value: "private",
                  label: "Private",
                  detail: "Only you, while signed in. Never listed publicly.",
                },
                {
                  value: "limited",
                  label: "Limited",
                  detail:
                    "Hidden publicly today. Kept for a future connections-only audience.",
                },
                {
                  value: "public",
                  label: "Public",
                  detail:
                    "Discoverable in Community and through your public link, once a username exists.",
                },
              ] as const
            ).map((option) => {
              const selected = draft.profile_visibility === option.value;
              return (
                <label
                  key={option.value}
                  data-visibility={option.value}
                  className={cn("settings-option", selected && "is-selected")}
                >
                  <input
                    type="radio"
                    name="profile-visibility"
                    value={option.value}
                    checked={selected}
                    onChange={() =>
                      store.setDraft({
                        ...draft,
                        profile_visibility: option.value,
                        public_profile: option.value === "public",
                      })
                    }
                  />
                  <span className="settings-option-copy">
                    <strong>{option.label}</strong>
                    <small>{option.detail}</small>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {draft.profile_visibility === "public" && !summary.usernameValid ? (
          <p className="settings-inline-note">
            Add a username on the{" "}
            <Link href="/settings/account">account page</Link> to allow publication.
          </p>
        ) : null}

        <SettingsSaveBar
          saving={store.saving}
          dirty={store.dirty}
          savedAt={store.savedAt}
          saveError={store.saveError}
          savedMessage="Publication setting saved. Check the status above."
          saveLabel="Save publication setting"
          savingLabel="Saving publication…"
          onSave={() =>
            void store.commit({
              profile_visibility: draft.profile_visibility,
              public_profile: draft.profile_visibility === "public",
            })
          }
          onDiscard={store.discard}
        />
      </Card>

      <Card className="settings-card settings-form-card">
        <div className="settings-card-head">
          <p className="eyebrow" style={{ margin: 0 }}>Browser-managed</p>
          <h2>Camera and microphone</h2>
          <p>
            Your browser grants device access, not this page. Saving a choice here never
            opens a camera or microphone.
          </p>
        </div>
        <div className="settings-field-grid">
          <label className="field-label settings-field">
            <span>Camera</span>
            <Select
              aria-label="Camera"
              value={draft.camera_permission}
              onChange={(event: any) =>
                store.setDraft({
                  ...draft,
                  camera_permission: toDevicePermission(event.target.value),
                })
              }
            >
              <option value="ask">Ask each session</option>
              <option value="allowed">Allowed</option>
              <option value="disabled">Disabled</option>
            </Select>
            <span className="field-hint">Saved preference for interview practice.</span>
          </label>
          <label className="field-label settings-field">
            <span>Microphone</span>
            <Select
              aria-label="Microphone"
              value={draft.microphone_permission}
              onChange={(event: any) =>
                store.setDraft({
                  ...draft,
                  microphone_permission: toDevicePermission(event.target.value),
                })
              }
            >
              <option value="ask">Ask each session</option>
              <option value="allowed">Allowed</option>
              <option value="disabled">Disabled</option>
            </Select>
            <span className="field-hint">Saved preference for interview practice.</span>
          </label>
        </div>
        <p className="settings-limit-note">
          The interview room still requests permission from your browser when you
          explicitly start a recorded session. This preference does not pre-approve it,
          and no recording is created just because a value is saved here.
        </p>
        <SettingsSaveBar
          saving={store.saving}
          dirty={store.dirty}
          savedAt={store.savedAt}
          saveError={store.saveError}
          savedMessage="Device preferences saved. Your browser still asks for permission."
          saveLabel="Save device preferences"
          savingLabel="Saving device preferences…"
          onSave={() =>
            void store.commit({
              camera_permission: draft.camera_permission,
              microphone_permission: draft.microphone_permission,
            })
          }
          onDiscard={store.discard}
        />
      </Card>

      <Card className="settings-card settings-form-card">
        <div className="settings-card-head">
          <p className="eyebrow" style={{ margin: 0 }}>Stored, not enforced</p>
          <h2>Other saved privacy preferences</h2>
          <p>
            These values are saved to your account for future use. They do not currently
            gate or trigger any processing, and they are shown here so existing choices
            are not silently lost.
          </p>
        </div>

        <div className="settings-toggle-list">
          <label className="settings-toggle">
            <span className="settings-toggle-copy">
              <strong>Allow resume processing</strong>
              <small>
                Stored only. Uploading a resume and confirming extraction is what
                actually enables analysis.
              </small>
            </span>
            <input
              type="checkbox"
              checked={draft.resume_processing_consent}
              onChange={(event: any) =>
                store.setDraft({
                  ...draft,
                  resume_processing_consent: event.target.checked,
                })
              }
            />
          </label>
          <label className="settings-toggle">
            <span className="settings-toggle-copy">
              <strong>Allow job recommendations</strong>
              <small>
                Stored only. Recommendations are generated from your saved preferences
                and confirmed resume.
              </small>
            </span>
            <input
              type="checkbox"
              checked={draft.job_recommendation_consent}
              onChange={(event: any) =>
                store.setDraft({
                  ...draft,
                  job_recommendation_consent: event.target.checked,
                })
              }
            />
          </label>
          <label className="settings-toggle">
            <span className="settings-toggle-copy">
              <strong>Allow analytics sharing</strong>
              <small>
                Stored only. No analytics pipeline currently reads this flag.
              </small>
            </span>
            <input
              type="checkbox"
              checked={draft.analytics_sharing}
              onChange={(event: any) =>
                store.setDraft({ ...draft, analytics_sharing: event.target.checked })
              }
            />
          </label>
        </div>

        <label className="field-label settings-field settings-field-narrow">
          <span>Recording retention</span>
          <Select
            aria-label="Recording retention"
            value={String(draft.recording_retention_days)}
            onChange={(event: any) =>
              store.setDraft({
                ...draft,
                recording_retention_days: Number(event.target.value),
              })
            }
          >
            {[0, 7, 30, 90, 180, 365]
              .concat(
                [draft.recording_retention_days].filter(
                  (days) => ![0, 7, 30, 90, 180, 365].includes(days),
                ),
              )
              .sort((a, b) => a - b)
              .map((days) => (
                <option key={days} value={days}>
                  {days === 0 ? "0 — do not keep recordings" : `${days} days`}
                </option>
              ))}
          </Select>
          <span className="field-hint">
            Stored only. There is no retention job yet, so this value does not delete
            anything.
          </span>
        </label>

        <SettingsSaveBar
          saving={store.saving}
          dirty={store.dirty}
          savedAt={store.savedAt}
          saveError={store.saveError}
          savedMessage="Saved privacy preferences updated."
          saveLabel="Save privacy preferences"
          savingLabel="Saving privacy preferences…"
          onSave={() =>
            void store.commit({
              resume_processing_consent: draft.resume_processing_consent,
              job_recommendation_consent: draft.job_recommendation_consent,
              analytics_sharing: draft.analytics_sharing,
              recording_retention_days: draft.recording_retention_days,
            })
          }
          onDiscard={store.discard}
        />
      </Card>
    </div>
  );
}

export function PrivacySettings() {
  return (
    <SettingsFrame
      title="Your privacy"
      description="What is publicly visible, what your browser controls, and what is only stored."
    >
      <PrivacySettingsForm />
    </SettingsFrame>
  );
}


/* ——————————— Unified Persistent Settings Workspace ——————————— */

const SETTINGS_META: Record<string, { title: string; description: string }> = {
  "/settings/profile": {
    title: "Your profile",
    description: "Your professional record, resume library and job search preferences.",
  },
  "/settings/account": {
    title: "Your account",
    description: "Your sign-in identity and the controls that affect this account.",
  },
  "/settings/preferences": {
    title: "Your preferences",
    description: "Appearance, career search settings, and notification preferences.",
  },
  "/settings/privacy": {
    title: "Your privacy",
    description: "What is publicly visible, what your browser controls, and what is only stored.",
  },
};

function AccountSettingsBody() {
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [identity, setIdentity] = useAccountIdentity();

  async function logout() {
    setSignOutError("");
    setSigningOut(true);
    try {
      await createClient()?.auth.signOut();
      navigate("/sign-in?signedOut=1", { replace: true });
    } catch {
      navigate("/sign-in?error=revocation_failed", { replace: true });
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="settings-canvas">
      {identity.loaded && identity.email && (
        <ContactCard contact={identity} onSaved={(next) => setIdentity({ ...identity, ...next })} />
      )}
      <UsernameChangeCard />
      <SessionCard
        identity={identity}
        onSignOut={() => void logout()}
        signingOut={signingOut}
        error={signOutError}
      />
      <DeleteAccountCard key={identity.email} identity={identity} />
    </div>
  );
}

export function SettingsWorkspace() {
  const path = usePathname();
  const normalized = path.startsWith("/settings/account")
    ? "/settings/account"
    : path.startsWith("/settings/preferences")
      ? "/settings/preferences"
      : path.startsWith("/settings/privacy")
        ? "/settings/privacy"
        : "/settings/profile";
  const meta = SETTINGS_META[normalized] || SETTINGS_META["/settings/profile"];

  // Warm settings overview cache once in background so tab switches are instant
  useEffect(() => {
    void getCachedSettingsOverview().catch(() => undefined);
  }, []);

  return (
    <SettingsFrame title={meta.title} description={meta.description}>
      {normalized === "/settings/profile" ? (
        <>
          <span className="sr-only" aria-hidden="true">
            <p className="eyebrow" id="saved-resumes-title" style={{ margin: 0 }}>Saved resumes</p>
            <p className="eyebrow" id="upload-resume-title" style={{ margin: 0 }}>Upload resume</p>
          </span>
          <ProfileOverhaulView />
        </>
      ) : normalized === "/settings/account" ? (
        <AccountSettingsBody />
      ) : normalized === "/settings/preferences" ? (
        <div className="settings-canvas">
          <AppearancePreferencesCard />
          <CareerPreferencesLinkCard />
          <NotificationPreferencesForm />
        </div>
      ) : (
        <PrivacySettingsForm />
      )}
    </SettingsFrame>
  );
}
