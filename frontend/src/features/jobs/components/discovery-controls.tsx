import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { Button } from "@/shared/ui/workbench";
import { controls, discoveryState } from "../model/discovery";
import type { DiscoveryPreferences } from "../model/discovery";
import { getDiscoveryPreferences, setDiscoveryPreferences } from "../jobs.api";
import { currentJobsSession } from "../use-jobs-session";

export function DiscoveryControls({ state, onChange }: {
  state: ReturnType<typeof discoveryState>;
  onChange: (values: Record<string, string>) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onChange(Object.fromEntries([...data].map(([name, value]) => [name, String(value)])));
  }

  function removeFilter(field: string) {
    const next: Record<string, string> = {
      ...(field === "q" ? {} : state.q ? { q: state.q } : {}),
      ...(field === "location" ? {} : state.location ? { location: state.location } : {}),
      ...Object.fromEntries(Object.entries(state.values).filter(([key]) => key !== field)),
    };
    onChange(next);
  }

  const [sort, sortLabel, sortOptions] = controls[controls.length - 1];
  const activeEntries = [
    ...(state.location ? [["location", `Location: ${state.location}`] as const] : []),
    ...Object.entries(state.values)
      .filter(([name]) => name !== "sort")
      .map(([name, val]) => {
        const meta = controls.find(([key]) => key === name);
        const choice = meta?.[2].find(([k]) => k === val)?.[1] ?? val;
        return [name, `${meta?.[1] ?? name}: ${choice}`] as const;
      }),
  ];
  const active = activeEntries.length;
  const hasReset = Boolean(state.q || active || (state.values.sort && state.values.sort !== "relevance"));

  return (
    <form
      key={JSON.stringify([state.q, state.location, state.values])}
      className="jobs-search-form jobs-filters"
      role="search"
      aria-label="Search stored jobs"
      onSubmit={submit}
    >
      <div className="jobs-search-row">
        <div className="jobs-search-input-wrap">
          <label htmlFor="jobs-search" className="jobs-search-label">Role, company, location or skill</label>
          <input
            id="jobs-search"
            name="q"
            type="search"
            placeholder="Search jobs or skills"
            defaultValue={state.q}
            maxLength={160}
          />
        </div>
        <Button type="submit" variant="secondary" className="jobs-search-submit">
          <CopilotIcon name="search" size={16} />
          <span>Search</span>
        </Button>
      </div>

      <div className="jobs-search-options">
        <div className="jobs-filter-field jobs-sort-field">
          <label htmlFor={`discovery-${sort}`}>{sortLabel}</label>
          <select id={`discovery-${sort}`} name={sort} onChange={(event) => event.currentTarget.form?.requestSubmit()} defaultValue={state.values[sort] || "relevance"}>
            {sortOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>

        <details className="jobs-extra-filters">
          <summary>Filters{active ? ` (${active})` : ""}</summary>
          <div className="jobs-filter-grid">
            <div className="jobs-filter-field">
              <label htmlFor="discovery-location">Location</label>
              <input id="discovery-location" name="location" defaultValue={state.location} maxLength={100} placeholder="City or region" />
            </div>
            {controls.filter(([name]) => name !== "sort").map(([name, label, options]) => (
              <div className="jobs-filter-field" key={name}>
                <label htmlFor={`discovery-${name}`}>{label}</label>
                <select id={`discovery-${name}`} name={name} defaultValue={state.values[name] || ""}>
                  <option value="">Any</option>
                  {options
                    .filter(([value]) => !(state.mode === "recommended" && name === "availability" && value === "unavailable"))
                    .map(([value, copy]) => <option key={value} value={value}>{copy}</option>)}
                </select>
              </div>
            ))}
          </div>
          <Button type="submit" className="jobs-apply-filters">Apply filters</Button>
        </details>

        {hasReset ? (
          <Button type="button" variant="ghost" className="jobs-clear-btn" onClick={() => onChange({})}>
            Clear search and filters
          </Button>
        ) : null}
      </div>

      {activeEntries.length > 0 ? (
        <div className="jobs-active-chips" aria-label="Active filters">
          {activeEntries.map(([field, text]) => (
            <button
              key={field}
              type="button"
              className="jobs-filter-chip"
              onClick={() => removeFilter(field)}
              aria-label={`Remove ${text}`}
            >
              <span>{text}</span>
              <span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      ) : null}
    </form>
  );
}

export function PreferencesForm({ session, onSaved }: { session: string; onSaved: () => void }) {
  const [value, setValue] = useState<DiscoveryPreferences>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void getDiscoveryPreferences(controller.signal).then(result => {
      if (!controller.signal.aborted && currentJobsSession() === session) setValue(result);
    }).catch(err => {
      if (!controller.signal.aborted && currentJobsSession() === session) setError((err as Error).message);
    });
    return () => controller.abort();
  }, [session]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value || saving || currentJobsSession() !== session) return;
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const years = String(data.get("relevant_years") ?? "");
      const result = await setDiscoveryPreferences({
        target_role: String(data.get("target_role") ?? ""),
        relevant_years: years === "" ? null : Number(years),
        mandatory_location: String(data.get("mandatory_location") ?? ""),
        sponsorship_country: String(data.get("sponsorship_country") ?? ""),
        requires_sponsorship: data.has("requires_sponsorship"),
        hide_conflicts: data.has("hide_conflicts"),
      });
      if (currentJobsSession() === session) {
        setValue(result);
        setSaved(true);
        onSaved();
      }
    } catch (err) {
      if (currentJobsSession() === session) setError((err as Error).message);
    } finally {
      if (currentJobsSession() === session) setSaving(false);
    }
  }

  return (
    <details className="jobs-preferences">
      <summary>Discovery preferences</summary>
      <p className="jobs-pref-note">Private Jobs preferences for personalized discovery only. Experience applies to the role you enter; sponsorship applies to the stated country.</p>
      {value ? (
        <form className="jobs-filters jobs-pref-form" onSubmit={event => void save(event)}>
          <div className="jobs-filter-grid">
            <div className="jobs-filter-field">
              <label htmlFor="jobs-pref-role">Target role</label>
              <input id="jobs-pref-role" name="target_role" defaultValue={value.target_role} maxLength={100} />
            </div>
            <div className="jobs-filter-field">
              <label htmlFor="jobs-pref-years">Years of experience in that role</label>
              <input id="jobs-pref-years" name="relevant_years" type="number" min="0" max="80" step="0.5" defaultValue={value.relevant_years ?? ""} />
            </div>
            <div className="jobs-filter-field">
              <label htmlFor="jobs-pref-location">Required location</label>
              <input id="jobs-pref-location" name="mandatory_location" defaultValue={value.mandatory_location} maxLength={100} />
            </div>
            <div className="jobs-filter-field">
              <label htmlFor="jobs-pref-country">Country where sponsorship is needed</label>
              <input id="jobs-pref-country" name="sponsorship_country" defaultValue={value.sponsorship_country} maxLength={80} />
            </div>
          </div>
          <div className="jobs-pref-checks">
            <label className="jobs-check">
              <input type="checkbox" name="requires_sponsorship" defaultChecked={value.requires_sponsorship} />
              <span>I require sponsorship in that country</span>
            </label>
            <label className="jobs-check">
              <input type="checkbox" name="hide_conflicts" defaultChecked={value.hide_conflicts} />
              <span>Hide listings with a known conflict in recommendations</span>
            </label>
          </div>
          <div className="jobs-actions">
            <Button type="submit" variant="secondary" disabled={saving}>{saving ? "Saving…" : "Save preferences"}</Button>
          </div>
        </form>
      ) : null}
      {error ? <p role="alert" className="jobs-feedback-error">{error}</p> : null}
      {saved ? <p role="status" className="jobs-feedback-ok">Discovery preferences saved.</p> : null}
    </details>
  );
}
