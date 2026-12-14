export const DISCOVERY_ALGORITHM = "evidence-aware-relevance-v2";
export const PAGE_SIZE = 20;
export const controls = [
  ["work_mode", "Work mode", [["remote", "Remote"], ["hybrid", "Hybrid"], ["onsite", "On-site"]]],
  ["employment", "Employment type", [["full-time", "Full time"], ["part-time", "Part time"], ["contract", "Contract"], ["internship", "Internship"], ["temporary", "Temporary"]]],
  ["experience", "Mandatory experience", [["stated", "Minimum stated"], ["unknown", "Minimum unknown"]]],
  ["sponsorship", "Sponsorship statement", [["available", "Available"], ["unavailable", "Unavailable"], ["not_stated", "Not stated"], ["ambiguous", "Ambiguous"]]],
  ["posted_days", "Published within", [["7", "7 days"], ["30", "30 days"], ["90", "90 days"]]],
  ["availability", "Listing availability", [["active", "Source reports active"], ["unavailable", "Unavailable"], ["unknown", "Unknown"]]],
  ["sort", "Sort by", [["relevance", "Relevance"], ["published", "Latest published"], ["retrieved", "First retrieved, newest first"]]],
] as const;

export function discoveryState(params: URLSearchParams) {
  const clean = (value: string | null, max: number) => (value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").slice(0, max);
  const values: Record<string, string> = {};
  const mode = params.get("mode") === "recommended" ? "recommended" : "explore";
  for (const [field, , choices] of controls) {
    const value = params.get(field);
    if (choices.some(([key]) => key === value) && value) values[field] = value;
  }
  if (mode === "recommended" && values.availability === "unavailable") delete values.availability;
  const q = clean(params.get("q"), 160).split(" ").slice(0, 12).join(" ");
  const location = clean(params.get("location"), 100);
  const requested = params.get("page") ?? "1";
  const page = /^\d{1,4}$/.test(requested) ? Math.max(1, Math.min(5001, Number(requested))) : 1;
  return { mode, page, q, location, values } as const;
}

export type DiscoveryPreferences = {
  target_role: string;
  relevant_years: number | null;
  mandatory_location: string;
  sponsorship_country: string;
  requires_sponsorship: boolean;
  hide_conflicts: boolean;
};

export type RequirementEvidence = {
  term: string;
  outcome: "supported" | "negated" | "planned" | "ambiguous" | "not_found";
  source: "confirmed_resume";
  method: string;
};

