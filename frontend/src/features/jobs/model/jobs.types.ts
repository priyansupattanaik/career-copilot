import type { RequirementEvidence } from "./discovery";

export type Eligibility = {
  status: "explicit_conflict" | "no_stated_conflict" | "insufficient_information" | "not_applicable";
  conflicts?: string[];
  mandatory_min_years?: number | null;
  sponsorship?: "available" | "unavailable" | "not_stated" | "ambiguous";
  destination_country?: string | null;
  mandatory_location?: string | null;
  work_authorization?: string | null;
  source_text?: string | null;
};

export type Job = {
  id: string;
  title: string;
  company: string;
  company_logo_url?: string | null;
  company_domain?: string | null;
  location?: string | null;
  work_mode?: string | null;
  employment_type?: string | null;
  description?: string | null;
  requirements?: string[] | null;
  application_url?: string | null;
  destination_kind?: "provider_listing" | "source_reported" | null;
  published_at?: string | null;
  retrieved_at?: string | null;
  last_observed_at?: string | null;
  expires_at?: string | null;
  availability?: "unknown" | "source_reports_active" | "source_reports_unavailable" | "catalog_unavailable";
  salary_min?: number | null;
  salary_max?: number | null;
  salary_currency?: string | null;
  salary_period?: string | null;
  source?: string | null;
  original_source?: string | null;
  source_label?: string | null;
  published_at_precision?: "datetime" | "date" | null;
  eligibility_evidence?: Omit<Eligibility, "status"> | null;
};

export type SavedJobStatus = "saved" | "applied" | "interviewing" | "offer" | "rejected" | "withdrawn" | "dismissed";

export type SavedJobRow = {
  job_id?: string;
  status?: SavedJobStatus | string | null;
  notes?: string | null;
  saved_at?: string | null;
  updated_at?: string | null;
  jobs?: Job | null;
};

export type RecommendationStrength = "supported_skills" | "partial_skill_evidence" | "title_only" | "no_evidence";

export type Recommendation = {
  id: string;
  job: Job;
  match_score?: number | null;
  match_breakdown?: {
    matched_requirements?: string[];
    missing_requirements?: string[];
    role_evidence_hits?: number;
    requirement_evidence?: RequirementEvidence[];
    title_only?: boolean;
    recommendation_strength?: RecommendationStrength;
    requirement_coverage?: number;
  };
  eligibility?: Eligibility;
};

export function recommendationStrengthInfo(rec?: Recommendation): {
  kind: RecommendationStrength;
  label: string;
  explanation: string;
  tone: "ok" | "neutral" | "warn";
} | null {
  const breakdown = rec?.match_breakdown;
  if (!breakdown) return null;
  const kind: RecommendationStrength | undefined =
    breakdown.recommendation_strength ?? (breakdown.title_only ? "title_only" : undefined);
  if (!kind) return null;
  switch (kind) {
    case "supported_skills":
      return {
        kind,
        label: "Supported skills",
        explanation: "Your confirmed resume supports multiple listed requirements for this role.",
        tone: "ok",
      };
    case "partial_skill_evidence":
      return {
        kind,
        label: "Partial skill evidence",
        explanation: "Your resume supports some listed requirements, with remaining terms unverified.",
        tone: "neutral",
      };
    case "title_only":
      return {
        kind,
        label: "Title match only",
        explanation: "Matched by job title only — no listed requirements were verified in your resume.",
        tone: "warn",
      };
    case "no_evidence":
      return {
        kind,
        label: "No skill evidence",
        explanation: "No listed requirements were verified in your confirmed resume.",
        tone: "neutral",
      };
  }
}

export function isPipelineStatus(status?: string | null) {
  return ["saved", "applied", "interviewing", "offer", "rejected", "withdrawn"].includes(status ?? "saved");
}

export function applicationDestination(job: Job) {
  if (job.availability === "source_reports_unavailable" || job.availability === "catalog_unavailable") return null;
  const raw = job.application_url;
  if (!raw || !/^https?:\/\//i.test(raw) || /[\s\\]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.hostname && !url.username && !url.password && ["http:", "https:"].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

export function salaryLabel(job: Job) {
  const { salary_min: min, salary_max: max, salary_currency: currency, salary_period: period } = job;
  if (!currency || !/^[A-Z]{3}$/.test(currency) || !period || !["hour", "day", "week", "month", "year"].includes(period)) return null;
  if ([min, max].some(value => value != null && (!Number.isFinite(value) || value < 0))) return null;
  if ((min == null && max == null) || (min != null && max != null && min > max)) return null;
  const amount = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
  const range = min != null && max != null ? `${amount(min)}–${amount(max)}` : min != null ? `From ${amount(min)}` : `Up to ${amount(max!)}`;
  return `${range} ${currency} per ${period}`;
}

export function salaryStatus(job: Job): { label: string; disclosed: boolean } {
  const formatted = salaryLabel(job);
  if (formatted) return { label: formatted, disclosed: true };
  const hasAny = [job.salary_min, job.salary_max, job.salary_currency, job.salary_period].some(v => v != null && v !== "");
  return { label: hasAny ? "Salary information incomplete" : "Salary not disclosed", disclosed: false };
}

export function formatDisplayDate(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const PLATFORM_LABELS: Record<string, string> = {
  linkedin: "LinkedIn",
  indeed: "Indeed",
  naukri: "Naukri",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  remotive: "Remotive",
  remoteok: "RemoteOK",
  jobicy: "Jobicy",
  himalayas: "Himalayas",
  freelancermap: "Freelancermap",
  glassdoor: "Glassdoor",
  ziprecruiter: "ZipRecruiter",
  wellfound: "Wellfound",
};

/** Visible job text. Tags are removed so a description never renders raw HTML. */
export function plainJobText(value?: string | null): string {
  if (!value) return "";
  const withoutBlocks = value.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const withBreaks = withoutBlocks
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|ul|ol)>/gi, "\n");
  const stripped = withBreaks.replace(/<[^>]+>/g, "");
  const decoded = stripped
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'");
  return decoded
    .split("\n")
    .map(line => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

export function sourcePlatformLabel(job: Job) {
  if (job.source_label) return job.source_label;
  const original = job.original_source?.trim();
  if ((job.source ?? "").toLowerCase() === "freehire") {
    const originalLabel = original && original.toLowerCase() !== "freehire"
      ? PLATFORM_LABELS[original.toLowerCase()] ?? original
      : "";
    return originalLabel ? `${originalLabel} via FreeHire` : "via FreeHire";
  }
  const raw = (job.source ?? original ?? "").toLowerCase();
  if (!raw) return "Source not stated";
  return PLATFORM_LABELS[raw] ?? raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function formatFullPosted(value?: string | null, precision?: "datetime" | "date" | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  const date = new Date(value);
  return precision === "date"
    ? date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
    : date.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function postedTimeLabel(value?: string | null, precision?: "datetime" | "date" | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  const posted = new Date(value);
  const now = new Date();
  if (precision === "date") {
    const utcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    const days = Math.max(0, Math.round((utcDay(now) - utcDay(posted)) / 86400000));
    if (days === 0) return "Posted today";
    if (days === 1) return "Posted yesterday";
    return `Posted ${days} days ago`;
  }
  const seconds = Math.max(0, Math.floor((now.getTime() - posted.getTime()) / 1000));
  if (seconds < 60) return "Posted just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `Posted ${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Posted ${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `Posted ${days} day${days === 1 ? "" : "s"} ago`;
}

export function evidenceLabel(rec?: Recommendation) {
  if (!rec?.match_breakdown) return null;
  if (Array.isArray(rec.match_breakdown.requirement_evidence)) {
    const terms = rec.match_breakdown.requirement_evidence;
    return terms.length
      ? `${terms.filter(term => term.outcome === "supported").length} of ${terms.length} listed terms supported by resume wording`
      : "No structured terms supplied";
  }
  const key = (term: string) => term.trim().toLowerCase().replace(/\.js\b/g, " js").replace(/\s+/g, " ");
  const distinct = (terms?: string[]) => new Set((Array.isArray(terms) ? terms : []).filter(term => typeof term === "string" && term.trim()).map(key));
  const matched = distinct(rec.match_breakdown.matched_requirements);
  const total = new Set([...matched, ...distinct(rec.match_breakdown.missing_requirements)]).size;
  return total > 0 ? `${matched.size} of ${total} identified terms found in your resume` : "No requirement terms identified";
}
