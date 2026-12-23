const COVERAGE_ALGORITHM = "evidence-keyword-coverage-v6-nemotron";
const CONTRIBUTION_RULE = "exact_resume_quote_match_v3";
export const CONFIRMED_ALGORITHM = "evidence-keyword-coverage-v8-contextual";
export const LEGACY_CONFIRMED_ALGORITHM = "evidence-keyword-coverage-v7-confirmed";
export const CONFIRMED_ALGORITHMS = [LEGACY_CONFIRMED_ALGORITHM, CONFIRMED_ALGORITHM];
export function isConfirmedAlgorithm(algorithm?: string) {
  return !!algorithm && CONFIRMED_ALGORITHMS.includes(algorithm);
}
const CONFIRMED_RULE = "confirmed_resume_block_match_v1";

export type SourceIntegrity = {
  schema: string;
  algorithm: string;
  resume_revision_id: string;
  job_description_revision_id: string;
  extraction_version?: string | null;
  resume_available?: boolean;
  job_description_available?: boolean;
};

export type EvidenceRow = {
  id: string;
  analysis_id?: string;
  requirement_text: string;
  requirement_type?: string | null;
  category?: string;
  rule_id?: string;
  score_contribution?: number | null;
  resume_evidence_text?: string | null;
  resume_section?: string | null;
  resume_source_reference?: {
    resume_version_id?: string; matched_alias?: string | null; source_revision_id?: string;
    block_id?: string | null; origin?: string | null;
  } | null;
  job_description_source_reference?: { job_description_id?: string; requirement?: string; source_revision_id?: string } | null;
  match_status: string;
};

type Breakdown = {
  algorithm_version?: string;
  keyword_coverage_score?: number;
  required_score?: number;
  preferred_score?: number;
  total_terms?: number;
};

type ReportSource = {
  id: string;
  resume_version_id?: string;
  job_description_id?: string;
  overall_score: number | null;
  source_integrity?: SourceIntegrity;
  score_breakdown?: Breakdown;
  summary?: { total?: number; required_score?: number; preferred_score?: number };
};

export function scoreValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
    ? value : null;
}

export function formatReportDate(value?: string | null) {
  if (typeof value !== "string" || !value) return "Date unavailable";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  const datePart = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
  const timePart = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
  return `${datePart} · ${timePart}`;
}

function countValue(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

const evidenceCredit: Record<string, number> = { strong_match: 1, partial_match: 0.5, not_found: 0 };

export function evidenceStatus(status: string) {
  switch (status) {
    case "strong_match": return "Strong match";
    case "partial_match": return "Partial match";
    case "not_found": return "Not found";
    case "unavailable": return "Evidence unavailable";
    case "unverified": return "Unverified";
    case "not_applicable": return "Not applicable";
    default: return "Status unavailable";
  }
}

function compatibleRows(report: ReportSource, rows: EvidenceRow[]) {
  const source = report.score_breakdown;
  const rule = ruleFor(source?.algorithm_version);
  if (!source || !rule || !report.resume_version_id || !report.job_description_id) return null;
  const total = countValue(source.total_terms);
  if (total === null || total !== rows.length || (report.summary?.total != null && report.summary.total !== total)) return null;
  const terms = new Set<string>();
  const ids = new Set<string>();
  for (const row of rows) {
    const term = typeof row.requirement_text === "string" ? row.requirement_text.trim().toLowerCase() : "";
    if (!term || terms.has(term) || !row.id || ids.has(row.id) || row.analysis_id !== report.id ||
      row.rule_id !== rule || row.category !== "keyword_coverage" ||
      (row.requirement_type !== "required" && row.requirement_type !== "preferred") ||
      !Object.hasOwn(evidenceCredit, row.match_status) ||
      row.resume_source_reference?.resume_version_id !== report.resume_version_id ||
      row.job_description_source_reference?.job_description_id !== report.job_description_id ||
      row.job_description_source_reference.requirement !== row.requirement_text) return null;
    if (rule === CONFIRMED_RULE && (
      !report.source_integrity || report.source_integrity.schema !== "ats-block-evidence-v1" ||
      !isConfirmedAlgorithm(report.source_integrity.algorithm) ||
      row.resume_source_reference?.source_revision_id !== report.source_integrity.resume_revision_id ||
      row.job_description_source_reference?.source_revision_id !== report.source_integrity.job_description_revision_id ||
      (row.match_status !== "not_found" && !row.resume_source_reference?.block_id)
    )) return null;
    terms.add(term);
    ids.add(row.id);
  }
  return { required: rows.filter(row => row.requirement_type === "required").length };
}

function ruleFor(algorithm?: string) {
  if (isConfirmedAlgorithm(algorithm)) return CONFIRMED_RULE;
  return algorithm === COVERAGE_ALGORITHM ? CONTRIBUTION_RULE : null;
}

export function evidenceOrigin(row: EvidenceRow, source?: SourceIntegrity) {
  const reference = row.resume_source_reference;
  if (source?.schema !== "ats-block-evidence-v1" || !isConfirmedAlgorithm(source.algorithm) ||
    source.resume_available === false || row.rule_id !== CONFIRMED_RULE || !reference?.block_id ||
    reference.source_revision_id !== source.resume_revision_id) return "Origin unavailable";
  switch (reference.origin) {
    case "original_extracted": return "Original extracted text";
    case "candidate_added": return "Candidate-added text";
    case "candidate_modified": return "Candidate correction";
    default: return "Origin unavailable";
  }
}

export function reportMetrics(report: ReportSource, rows: EvidenceRow[], evidenceAvailable: boolean) {
  const breakdown = report.score_breakdown;
  const compatible = evidenceAvailable ? compatibleRows(report, rows) : null;
  const requiredCount = compatible?.required ?? null;
  const preferredCount = requiredCount === null ? null : rows.length - requiredCount;
  const totalWeight = requiredCount === null ? 0 : requiredCount + rows.length;
  const rule = ruleFor(breakdown?.algorithm_version);
  const knownAlgorithm = rule !== null;
  const contributions = rows.map(row => {
    if (!rule || row.rule_id !== rule || row.category !== "keyword_coverage") return null;
    return scoreValue(row.score_contribution);
  });
  let reconstructedCoverage = null;
  if (totalWeight > 0 && contributions.every((value, index) => {
    const row = rows[index];
    const weight = row.requirement_type === "required" ? 2 : 1;
    const expected = 100 * weight * evidenceCredit[row.match_status] / totalWeight;
    // Python and JavaScript can choose different ties at the fourth decimal.
    return value !== null && Math.abs(value - expected) <= 0.000050001;
  })) {
    const sum = contributions.reduce<number>((result, value) => result + (value ?? 0), 0);
    // Backend rounds the sum of the stored four-decimal contributions to two places.
    const scaled = sum * 100;
    const floor = Math.floor(scaled);
    const rounded = Math.abs(scaled - floor - 0.5) < 1e-9
      ? floor + (floor % 2) : Math.round(scaled);
    reconstructedCoverage = scoreValue(rounded / 100);
  }
  return {
    stored: scoreValue(report.overall_score),
    coverage: scoreValue(breakdown?.keyword_coverage_score) ?? reconstructedCoverage,
    required: scoreValue(breakdown?.required_score) ?? scoreValue(report.summary?.required_score),
    preferred: scoreValue(breakdown?.preferred_score) ?? scoreValue(report.summary?.preferred_score),
    counts: {
      strong: rows.filter(row => row.match_status === "strong_match").length,
      partial: rows.filter(row => row.match_status === "partial_match").length,
      missing: rows.filter(row => row.match_status === "not_found").length,
      other: rows.filter(row => !Object.hasOwn(evidenceCredit, row.match_status)).length,
    },
    complete: compatible !== null,
    knownAlgorithm,
    requiredCount,
    preferredCount,
    contributions,
  };
}
