import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { getProfile, patchProfile } from "@/features/profile/api";
import { notifyProfileUpdated } from "@/features/profile/model/profile-completion";
import { ACCESS_TOKEN_STORAGE_KEY } from "@/shared/config";

import {
  EMPTY_ORIGIN,
  originDraftFromProfile,
  originIsDirty,
  originProfileFromResponse,
  planOriginSave,
  type OriginDraft,
  type OriginField,
} from "../model/draft";
import "../onboarding.css";

const FIELD_LABEL: Record<OriginField, string> = {
  full_name: "Full name",
  headline: "Professional headline",
  phone: "Phone",
  location: "Location",
  current_role: "Current role",
  bio: "Bio",
};

const SHORT_FIELDS: OriginField[] = ["full_name", "headline", "phone", "location", "current_role"];

function sessionToken(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) || "";
}

function clearWorkspaceBootstrapCache(): void {
  try {
    window.sessionStorage.removeItem("career_copilot_bootstrap_cache");
  } catch {
    /* ignore */
  }
}

export function Onboarding() {
  const navigate = useNavigate();
  const loadGeneration = useRef(0);
  const saveGeneration = useRef(0);
  const savingRef = useRef(false);
  const [baseline, setBaseline] = useState<OriginDraft>(EMPTY_ORIGIN);
  const [draft, setDraft] = useState<OriginDraft>(EMPTY_ORIGIN);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [status, setStatus] = useState("");
  const [nameError, setNameError] = useState("");

  useEffect(() => {
    function invalidate() {
      loadGeneration.current += 1;
      saveGeneration.current += 1;
      savingRef.current = false;
      setLoading(false);
      setLoaded(false);
      setBaseline(EMPTY_ORIGIN);
      setDraft(EMPTY_ORIGIN);
      setSaveError("");
      setNameError("");
      setStatus("");
    }
    window.addEventListener("career-copilot:auth-expired", invalidate);
    return () => window.removeEventListener("career-copilot:auth-expired", invalidate);
  }, []);

  async function loadProfile(generation: number, token: string) {
    setLoading(true);
    setLoaded(false);
    setLoadError("");
    setBaseline(EMPTY_ORIGIN);
    setDraft(EMPTY_ORIGIN);
    try {
      const payload = await getProfile<{ profile?: Record<string, unknown> }>();
      if (generation !== loadGeneration.current || sessionToken() !== token) return;
      const next = originDraftFromProfile(payload.profile);
      setBaseline(next);
      setDraft(next);
      setLoaded(true);
    } catch (error) {
      if (generation !== loadGeneration.current || sessionToken() !== token) return;
      setLoadError((error as Error).message || "Your profile could not be loaded.");
      setLoaded(false);
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }

  useEffect(() => {
    const generation = ++loadGeneration.current;
    void loadProfile(generation, sessionToken());
  }, []);

  function retryLoad() {
    const generation = ++loadGeneration.current;
    void loadProfile(generation, sessionToken());
  }

  function updateField(key: OriginField, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    if (key === "full_name") setNameError("");
  }

  function skip() {
    if (savingRef.current) return;
    navigate("/dashboard");
  }

  async function save() {
    if (savingRef.current || !loaded) return;
    const trimmedName = draft.full_name.trim();
    if (!trimmedName) {
      setNameError("Full name is required.");
      setSaveError("");
      return;
    }
    const generation = ++saveGeneration.current;
    const token = sessionToken();
    savingRef.current = true;
    setSaving(true);
    setSaveError("");
    setNameError("");
    setStatus("Saving profile…");
    const stillMine = () => generation === saveGeneration.current && sessionToken() === token;
    try {
      const latestPayload = await getProfile<{ profile?: Record<string, unknown> }>();
      if (!stillMine()) return;
      const latest = originDraftFromProfile(latestPayload.profile);
      const plan = planOriginSave(baseline, draft, latest);
      const conflictNames = plan.conflicts.map((key) => FIELD_LABEL[key]).join(", ");
      if (Object.keys(plan.patch).length === 0) {
        setBaseline(latest);
        setDraft((current) => {
          const next = { ...latest };
          plan.conflicts.forEach((key) => {
            next[key] = current[key];
          });
          return next;
        });
        setStatus(
          plan.conflicts.length
            ? `A newer saved value was kept for ${conflictNames}. Nothing else was written.`
            : "No profile changes to save.",
        );
        return;
      }
      const saved = await patchProfile(plan.patch);
      if (!stillMine()) return;
      const reconciled = originProfileFromResponse(saved);
      clearWorkspaceBootstrapCache();
      notifyProfileUpdated();
      if (plan.conflicts.length) {
        setBaseline(reconciled);
        setDraft((current) => {
          const next = { ...reconciled };
          plan.conflicts.forEach((key) => {
            next[key] = current[key];
          });
          return next;
        });
        setStatus(`Profile changes were saved. A newer value was kept for ${conflictNames}.`);
        return;
      }
      setBaseline(reconciled);
      setDraft(reconciled);
      setStatus("Profile saved.");
      navigate("/resume-analysis?tab=upload");
    } catch (error) {
      if (!stillMine()) return;
      setStatus("");
      setSaveError((error as Error).message || "Your profile could not be saved.");
    } finally {
      if (generation === saveGeneration.current) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  }

  const dirty = loaded && originIsDirty(baseline, draft);

  return (
    <main id="main-content" className="origin">
      <div className="origin-card">
        <p className="origin-brand">Career Copilot</p>
        <p className="origin-eyebrow">Profile setup</p>
        <h1 className="origin-title">Build your professional profile.</h1>
        <p className="origin-lead">
          Only your name is required. We save the fields you change.
        </p>
        <p className="origin-note">Profile visibility stays the same.</p>
        <p className="origin-note">Leaving or refreshing discards unsaved changes.</p>

        <section className="origin-panel" aria-busy={loading || saving}>
          {loading ? <p className="origin-status">Loading your profile…</p> : null}
          {!loading && loadError ? (
            <>
              <p className="origin-alert" role="alert">
                {loadError}
              </p>
              <div className="origin-actions">
                <button type="button" className="origin-primary" onClick={retryLoad}>
                  Retry
                </button>
              </div>
            </>
          ) : null}
          {!loading && loaded ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <progress className="origin-progress" aria-label="Required profile fields completed" max={1} value={draft.full_name.trim() ? 1 : 0} />
              <div className="origin-grid">
                <h2 className="origin-group">1. Your details</h2>
                {SHORT_FIELDS.map((key) => (
                  <label className="origin-field" key={key} htmlFor={`origin-${key}`}>
                    <span className="origin-field-meta">
                      <span>{FIELD_LABEL[key]}</span>
                      <span className="origin-flag">{key === "full_name" ? "Required" : "Optional"}</span>
                    </span>
                    <input
                      id={`origin-${key}`}
                      name={key}
                      value={draft[key]}
                      autoComplete={key === "full_name" ? "name" : key === "phone" ? "tel" : "on"}
                      aria-invalid={key === "full_name" && nameError ? true : undefined}
                      aria-describedby={key === "full_name" && nameError ? "origin-name-error" : undefined}
                      onChange={(event) => updateField(key, event.target.value)}
                    />
                  </label>
                ))}
                <h2 className="origin-group">2. Introduce yourself</h2>
                <label className="origin-field origin-span" htmlFor="origin-bio">
                  <span className="origin-field-meta">
                    <span>Bio</span>
                    <span className="origin-flag">Optional</span>
                  </span>
                  <textarea
                    id="origin-bio"
                    name="bio"
                    value={draft.bio}
                    onChange={(event) => updateField("bio", event.target.value)}
                  />
                </label>
              </div>
              {dirty ? (
                <p className="origin-status" role="status">
                  You have unsaved changes.
                </p>
              ) : null}
              {nameError ? (
                <p id="origin-name-error" className="origin-alert" role="alert">
                  {nameError}
                </p>
              ) : null}
              {saveError ? (
                <p className="origin-alert" role="alert">
                  {saveError}
                </p>
              ) : null}
              {status ? (
                <p className="origin-status" role="status">
                  {status}
                </p>
              ) : null}
              <div className="origin-actions">
                <button type="submit" className="origin-primary" disabled={saving}>
                  {saving ? "Saving…" : saveError ? "Retry save" : "Save profile"}
                </button>
                <button type="button" className="origin-secondary-action" onClick={skip} disabled={saving}>
                  Skip for now
                </button>
              </div>
            </form>
          ) : null}
        </section>
      </div>
    </main>
  );
}

