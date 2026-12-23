import { BrandMark } from "@/components/ui/brand-mark";
import { Link } from "@/shared/ui/router-link";
import { ThemeToggle } from "@/shared/ui/theme-toggle";
import { useEffect, useRef, useState } from "react";
import { CrossfadeLabel } from "@/components/ui/motion-system";
import { useNavigate } from "react-router-dom";

import { getProfile, patchProfile } from "@/features/profile/profile.api";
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

const FIELD_PLACEHOLDER: Record<OriginField, string> = {
  full_name: "e.g. Priya Sharma",
  headline: "e.g. Backend Engineer · Python & FastAPI",
  phone: "e.g. +91 98765 43210",
  location: "e.g. Bengaluru, India",
  current_role: "e.g. Software Engineer",
  bio: "Briefly describe your recent work and target role.",
};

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
  const [step, setStep] = useState(0);
  const [savedComplete, setSavedComplete] = useState(false);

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
      setStatus("Your profile is saved.");
      setSavedComplete(true);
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
  const firstName = draft.full_name.trim().split(/\s+/)[0] || "";
  const totalSteps = 4;
  const pct = savedComplete ? 100 : Math.round(((step + 1) / totalSteps) * 100);
  const roleChips = ["Software Engineer", "Backend Engineer", "Data Analyst", "Product Designer", "Growth Marketer"];

  function nextStep() {
    if (step === 0 && !draft.full_name.trim()) {
      setNameError("Full name is required.");
      return;
    }
    setNameError("");
    setStep((s) => Math.min(totalSteps - 1, s + 1));
  }

  return (
    <div className="origin tr-onboard">
      <header className="origin-header">
        <div className="origin-header-inner">
          <Link className="origin-brand-link" href="/dashboard" aria-label="Career Copilot workspace">
            <BrandMark compact currentThemeOnly />
            <span>Career Copilot</span>
          </Link>
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <button type="button" className="tr-block-toggle" onClick={skip} disabled={saving}>
              Skip for now
            </button>
            <ThemeToggle compact />
          </div>
        </div>
      </header>

      <div className="tr-onboard-top">
        <div className="tr-onboard-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Onboarding progress">
          <div className="tr-onboard-fill" style={{ width: `${pct}%` }} />
        </div>
        <span className="tr-onboard-step-label">
          {savedComplete ? "DONE" : `STEP ${step + 1} OF ${totalSteps}`}
        </span>
      </div>

      <main id="main-content" className="tr-onboard-body">
        {loading ? <p className="origin-status">Loading your profile…</p> : null}
        {!loading && loadError ? (
          <div className="tr-block">
            <p className="origin-alert" role="alert">{loadError}</p>
            <button type="button" className="wb-btn-primary" style={{ padding: "10px 20px" }} onClick={retryLoad}>
              Retry
            </button>
          </div>
        ) : null}

        {!loading && loaded && savedComplete ? (
          <div className="tr-block" style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
            <span className="tr-block-mono">PROFILE READY</span>
            <h1 className="tr-onboard-heading">Your profile is saved.</h1>
            <p style={{ margin: 0, color: "var(--wb-text-secondary)", fontSize: "17px" }}>
              {firstName ? `Welcome, ${firstName}. ` : ""}Pick where you want to start. You can edit your profile anytime in Settings.
            </p>
            <div style={{ display: "grid", gap: "10px" }}>
              <Link href="/resume-analysis?tab=upload" className="wb-btn-primary" style={{ padding: "14px 20px", textAlign: "center", textDecoration: "none" }}>
                Upload a resume →
              </Link>
              <Link href="/jobs" className="tr-block-toggle" style={{ padding: "12px 18px", textAlign: "center", textDecoration: "none", opacity: 1 }}>
                Explore jobs
              </Link>
              <Link href="/mock-interview" className="tr-block-toggle" style={{ padding: "12px 18px", textAlign: "center", textDecoration: "none", opacity: 1 }}>
                Practise an interview
              </Link>
              <Link href="/dashboard" className="tr-block-toggle" style={{ padding: "10px 18px", textAlign: "center", textDecoration: "none", opacity: 0.85 }}>
                Go to Today
              </Link>
            </div>
          </div>
        ) : null}

        {!loading && loaded && !savedComplete ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (step < totalSteps - 1) {
                nextStep();
              } else {
                void save();
              }
            }}
            style={{ display: "flex", flexDirection: "column", gap: "20px" }}
          >
            {step === 0 ? (
              <>
                <span className="tr-onboard-step-label">REQUIRED · STEP 1</span>
                <h1 className="tr-onboard-heading">What should we call you?</h1>
                <p style={{ margin: 0, color: "var(--wb-text-secondary)" }}>
                  Only your name is required. You can edit everything later in Settings.
                </p>
                <input
                  id="origin-full_name"
                  name="full_name"
                  className="tr-onboard-input"
                  value={draft.full_name}
                  placeholder={FIELD_PLACEHOLDER.full_name}
                  autoComplete="name"
                  aria-label="Full name"
                  aria-invalid={nameError ? true : undefined}
                  aria-describedby={nameError ? "origin-name-error" : undefined}
                  onChange={(event) => updateField("full_name", event.target.value)}
                />
              </>
            ) : null}

            {step === 1 ? (
              <>
                <span className="tr-onboard-step-label">OPTIONAL · STEP 2</span>
                <h1 className="tr-onboard-heading">
                  {firstName ? `Nice to meet you, ${firstName}. What role fits best?` : "What role fits best?"}
                </h1>
                <div className="tr-onboard-chips" role="group" aria-label="Role suggestions">
                  {roleChips.map((role) => (
                    <button
                      key={role}
                      type="button"
                      className={`tr-onboard-chip${draft.current_role === role ? " is-picked" : ""}`}
                      onClick={() => updateField("current_role", role)}
                    >
                      {role}
                    </button>
                  ))}
                </div>
                <input
                  id="origin-current_role"
                  name="current_role"
                  className="tr-onboard-input"
                  value={draft.current_role}
                  placeholder={FIELD_PLACEHOLDER.current_role}
                  aria-label="Current role"
                  onChange={(event) => updateField("current_role", event.target.value)}
                />
                <input
                  id="origin-headline"
                  name="headline"
                  className="tr-onboard-input"
                  value={draft.headline}
                  placeholder={FIELD_PLACEHOLDER.headline}
                  aria-label="Professional headline"
                  onChange={(event) => updateField("headline", event.target.value)}
                />
              </>
            ) : null}

            {step === 2 ? (
              <>
                <span className="tr-onboard-step-label">OPTIONAL · STEP 3</span>
                <h1 className="tr-onboard-heading">Where are you based?</h1>
                <input
                  id="origin-location"
                  name="location"
                  className="tr-onboard-input"
                  value={draft.location}
                  placeholder={FIELD_PLACEHOLDER.location}
                  aria-label="Location"
                  onChange={(event) => updateField("location", event.target.value)}
                />
                <input
                  id="origin-phone"
                  name="phone"
                  className="tr-onboard-input"
                  value={draft.phone}
                  placeholder={FIELD_PLACEHOLDER.phone}
                  autoComplete="tel"
                  aria-label="Phone"
                  onChange={(event) => updateField("phone", event.target.value)}
                />
              </>
            ) : null}

            {step === 3 ? (
              <>
                <span className="tr-onboard-step-label">OPTIONAL · FINAL STEP</span>
                <h1 className="tr-onboard-heading">Add a short bio.</h1>
                <textarea
                  id="origin-bio"
                  name="bio"
                  rows={4}
                  className="tr-onboard-textarea"
                  value={draft.bio}
                  placeholder={FIELD_PLACEHOLDER.bio}
                  aria-label="Bio"
                  onChange={(event) => updateField("bio", event.target.value)}
                />
              </>
            ) : null}

            {dirty ? <p className="origin-status" role="status">You have unsaved changes.</p> : null}
            {nameError ? <p id="origin-name-error" className="origin-alert" role="alert">{nameError}</p> : null}
            {saveError ? <p className="origin-alert" role="alert">{saveError}</p> : null}
            {status ? <p className="origin-status" role="status">{status}</p> : null}

            <div className="tr-onboard-actions">
              <button
                type="button"
                className="tr-block-toggle"
                style={{ padding: "12px 18px", opacity: step === 0 ? 0.35 : 1 }}
                disabled={step === 0 || saving}
                onClick={() => setStep((s) => Math.max(0, s - 1))}
              >
                ← Back
              </button>
              <div style={{ display: "flex", gap: "10px" }}>
                {step > 0 && step < totalSteps - 1 ? (
                  <button type="button" className="tr-block-toggle" style={{ padding: "12px 18px", opacity: 1 }} onClick={nextStep}>
                    Skip step
                  </button>
                ) : null}
                <button type="submit" className="wb-btn-primary" style={{ padding: "12px 24px", minHeight: 44 }} disabled={saving}>
                  <CrossfadeLabel
                    value={step < totalSteps - 1 ? "Continue →" : saving ? "Saving…" : saveError ? "Retry save" : "Save profile"}
                    labels={["Continue →", "Saving…", "Retry save", "Save profile"]}
                  />
                </button>
              </div>
            </div>
          </form>
        ) : null}
      </main>
    </div>
  );
}
