export const ORIGIN_FIELDS = [
  "full_name",
  "headline",
  "phone",
  "location",
  "current_role",
  "bio",
] as const;

export type OriginField = (typeof ORIGIN_FIELDS)[number];

export type OriginDraft = Record<OriginField, string>;

export const EMPTY_ORIGIN: OriginDraft = {
  full_name: "",
  headline: "",
  phone: "",
  location: "",
  current_role: "",
  bio: "",
};

export function normalizeOriginText(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function originDraftFromProfile(profile: Record<string, unknown> | null | undefined): OriginDraft {
  const source = profile && typeof profile === "object" ? profile : {};
  return {
    full_name: normalizeOriginText(source.full_name),
    headline: normalizeOriginText(source.headline),
    phone: normalizeOriginText(source.phone),
    location: normalizeOriginText(source.location),
    current_role: normalizeOriginText(source.current_role),
    bio: normalizeOriginText(source.bio),
  };
}

export function originProfileFromResponse(payload: unknown): OriginDraft {
  if (!payload || typeof payload !== "object") return { ...EMPTY_ORIGIN };
  const record = payload as Record<string, unknown>;
  const nested = record.profile;
  if (nested && typeof nested === "object") return originDraftFromProfile(nested as Record<string, unknown>);
  return originDraftFromProfile(record);
}

export function originIsDirty(baseline: OriginDraft, draft: OriginDraft): boolean {
  return ORIGIN_FIELDS.some((key) => normalizeOriginText(draft[key]) !== normalizeOriginText(baseline[key]));
}

export type OriginSavePlan = {
  patch: Partial<Record<OriginField, string>>;
  conflicts: OriginField[];
};

/** Send only changed, non-empty fields that still match the loaded baseline. */
export function planOriginSave(baseline: OriginDraft, draft: OriginDraft, latest: OriginDraft): OriginSavePlan {
  const patch: Partial<Record<OriginField, string>> = {};
  const conflicts: OriginField[] = [];
  for (const key of ORIGIN_FIELDS) {
    const base = normalizeOriginText(baseline[key]);
    const next = normalizeOriginText(draft[key]);
    const server = normalizeOriginText(latest[key]);
    if (next === base) continue;
    if (server !== base) {
      conflicts.push(key);
      continue;
    }
    if (!next) continue;
    patch[key] = next;
  }
  return { patch, conflicts };
}
