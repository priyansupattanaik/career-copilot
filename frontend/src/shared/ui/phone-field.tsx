import { useEffect, useId, useMemo, useRef, useState } from "react";

/* ─────────────────────────────────────────────────────────────────────────
 * PhoneField — mobile number with a searchable country-code selector.
 * Search matches country name, ISO-2 code, and dial code (with or without
 * the +). Composes E.164 (`+919876543210`); `parsePhone` splits stored
 * values back by longest dial-code match. No external dependencies; flags
 * derive from ISO-2 regional indicators.
 * ───────────────────────────────────────────────────────────────────────── */

import { COUNTRIES, type Country } from "./countries";

export interface PhoneValue {
  iso2: string;
  national: string;
}

export function flagFor(iso2: string): string {
  if (!/^[A-Za-z]{2}$/.test(iso2)) return "🌐";
  return String.fromCodePoint(
    ...iso2
      .toUpperCase()
      .split("")
      .map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65),
  );
}

export function countryByIso2(iso2: string): Country {
  return COUNTRIES.find((c) => c.iso2 === iso2) ?? { iso2: "IN", name: "India", dial: "+91" };
}

/** Countries that own a shared dial code (NANP, +7, etc.). */
const PRIMARY_BY_DIAL: Record<string, string> = {
  "+1": "US",
  "+7": "RU",
  "+44": "GB",
  "+61": "AU",
};

/** Longest-dial-match parse of a stored phone value. */
export function parsePhone(value: string | null | undefined): PhoneValue {
  const raw = String(value || "").trim();
  if (!raw) return { iso2: "IN", national: "" };
  // Enrich invalid data for telemetry: include type + truncated value at producer.
  if (typeof value !== "string" && value !== null && value !== undefined) {
    throw new Error(`[phone] Invalid phone value for parsePhone: type=${typeof value}, value=${String(value).substring(0, 50)}`);
  }
  const digits = raw.replace(/[^\d+]/g, "");
  // Sort by dial length descending to prefer longest match deterministically.
  const sorted = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length);
  let best: Country | null = null;
  for (const c of sorted) {
    const dialDigits = c.dial.replace(/\D/g, "");
    const matches = digits.startsWith(`+${dialDigits}`) || digits.startsWith(dialDigits);
    if (!matches) continue;
    // First match in sorted order is longest; handle shared-code tie via PRIMARY_BY_DIAL.
    if (!best) {
      best = c;
      continue;
    }
    if (c.dial.length < best.dial.length) break;
    if (c.dial.length === best.dial.length && PRIMARY_BY_DIAL[c.dial] === c.iso2) {
      best = c;
    }
  }
  const country = best ?? countryByIso2("IN");
  const dialDigits = country.dial.replace(/\D/g, "");
  let national = (digits.startsWith("+") ? digits.slice(1) : digits)
    .slice(dialDigits.length)
    .replace(/\D/g, "");
  // Strip leading 0 that is often dialed domestically (India 0, UK 0) — producer fix for E.164.
  if (national.startsWith("0") && national.length > 6) national = national.replace(/^0+/, "");
  return { iso2: country.iso2, national };
}

export function composePhone(value: PhoneValue): string {
  const dial = countryByIso2(value.iso2).dial;
  const national = value.national.replace(/\D/g, "");
  return national ? `${dial}${national}` : "";
}

export function matchesSearch(c: Country, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const bare = q.replace(/^\+/, "");
  return (
    c.name.toLowerCase().includes(q) ||
    c.iso2.toLowerCase() === q ||
    c.iso2.toLowerCase().startsWith(bare) ||
    c.dial.replace(/\D/g, "").startsWith(bare)
  );
}

interface CountrySelectProps {
  iso2: string;
  onChange: (iso2: string) => void;
  disabled?: boolean;
  restoreFocus?: boolean;
}

export function CountrySelect({ iso2, onChange, disabled, restoreFocus }: CountrySelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const popupId = useId();
  const selected = countryByIso2(iso2);
  const results = useMemo(() => COUNTRIES.filter((c) => matchesSearch(c, query)), [query]);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onDocDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onDocEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        if (restoreFocus) triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDocDown);
    document.addEventListener("keydown", onDocEsc);
    return () => {
      document.removeEventListener("pointerdown", onDocDown);
      document.removeEventListener("keydown", onDocEsc);
    };
  }, [open, restoreFocus]);

  return (
    <div className="phone-country" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="phone-country-trigger max-md:min-h-11 touch-manipulation"
        disabled={disabled}
        aria-haspopup={restoreFocus ? "dialog" : "listbox"}
        aria-controls={restoreFocus && open ? popupId : undefined}
        aria-expanded={open}
        aria-label={`Country code: ${selected.name} ${selected.dial}`}
        onClick={() => {
          setOpen((v) => !v);
          setQuery("");
        }}
      >
        <span aria-hidden>{flagFor(selected.iso2)}</span>
        <span className="phone-country-dial">{selected.dial}</span>
        <span aria-hidden className="phone-country-caret">▾</span>
      </button>
      {open ? (
        <div className="phone-country-pop" id={restoreFocus ? popupId : undefined} role={restoreFocus ? "dialog" : "listbox"} aria-label="Country codes">
          <input
            ref={searchRef}
            className="phone-country-search text-base md:text-sm max-md:min-h-11"
            style={{ fontSize: "max(16px, 1rem)" }}
            type="text"
            placeholder="Search country or code…"
            aria-label="Search country or code"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setOpen(false);
                if (restoreFocus) triggerRef.current?.focus();
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                if (results[0]) {
                  onChange(results[0].iso2);
                  setOpen(false);
                  if (restoreFocus) triggerRef.current?.focus();
                }
              }
            }}
          />
          <div className="phone-country-list">
            {results.map((c) => (
              <button
                key={c.iso2 + c.dial}
                type="button"
                role={restoreFocus ? undefined : "option"}
                aria-selected={restoreFocus ? undefined : c.iso2 === iso2}
                aria-pressed={restoreFocus ? c.iso2 === iso2 : undefined}
                className={`phone-country-option max-md:min-h-11 touch-manipulation ${c.iso2 === iso2 ? "is-selected" : ""}`}
                onClick={() => {
                  onChange(c.iso2);
                  setOpen(false);
                  if (restoreFocus) triggerRef.current?.focus();
                }}
              >
                <span aria-hidden>{flagFor(c.iso2)}</span>
                <span className="phone-country-name">{c.name}</span>
                <span className="phone-country-dial">{c.dial}</span>
              </button>
            ))}
            {results.length === 0 ? <p className="phone-country-empty">No matches.</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export interface PhoneFieldProps {
  value: PhoneValue;
  onChange: (value: PhoneValue) => void;
  id?: string;
  required?: boolean;
  disabled?: boolean;
  label?: string;
  inputAccessibility?: { invalid?: boolean; describedBy?: string };
}

export function PhoneField({ value, onChange, id, required, disabled, label = "Mobile number", inputAccessibility }: PhoneFieldProps) {
  const national = value.national.replace(/\D/g, "");
  // Use ref to avoid stale closure on blur — producer holds latest value.
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);
  return (
    <div className="field-label">
      {label && (inputAccessibility && id
        ? <label className="phone-field-label" id={id + "-label"} htmlFor={id}>{label}</label>
        : <span className="phone-field-label" id={id ? `${id}-label` : undefined}>{label}</span>)}
      <span className="phone-field">
        <CountrySelect
          iso2={value.iso2}
          disabled={disabled}
          restoreFocus={!!inputAccessibility}
          onChange={(iso2) => onChange({ ...valueRef.current, iso2 })}
        />
        <input
          id={id}
          name={inputAccessibility ? "tel-national" : undefined}
          className="field phone-national text-base md:text-sm max-md:min-h-11"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder="98765 43210"
          aria-label={label || "Mobile number"}
          aria-labelledby={id ? `${id}-label` : undefined}
          aria-required={required ? "true" : undefined}
          aria-invalid={inputAccessibility?.invalid || undefined}
          aria-describedby={inputAccessibility && id ? [id + "-hint", inputAccessibility.describedBy].filter(Boolean).join(" ") : undefined}
          disabled={disabled}
          required={required}
          value={value.national}
          onChange={(e) => onChange({ ...valueRef.current, national: e.target.value.replace(/\D/g, "") })}
          onBlur={() => {
            const trimmed = valueRef.current.national.replace(/\D/g, "");
            if (trimmed !== valueRef.current.national) onChange({ ...valueRef.current, national: trimmed });
          }}
        />
      </span>
      <span className="phone-hint" id={inputAccessibility && id ? id + "-hint" : undefined} aria-live={inputAccessibility ? undefined : "polite"}>
        {national.length >= 6 && national.length <= 15 ? `Will be saved as ${composePhone(value)}` : "Select a country and enter 6–15 digits"}
      </span>
    </div>
  );
}

export function isValidPhone(value: PhoneValue): boolean {
  const digits = value.national.replace(/\D/g, "");
  return digits.length >= 6 && digits.length <= 15;
}
