import { describe, expect, it } from "vitest";
import { CONFIRMED_ALGORITHM, evidenceOrigin, evidenceStatus, formatReportDate, reportMetrics, scoreValue, type EvidenceRow } from "../report-metrics";

const report = {
  id: "a",
  resume_version_id: "r",
  job_description_id: "j",
  overall_score: 0,
  score_breakdown: {
    algorithm_version: "evidence-keyword-coverage-v6-nemotron",
    required_score: 100,
    preferred_score: 50,
    total_terms: 2,
  },
  summary: { total: 2 },
};

function evidence(term: string, type: string, status: string, contribution: number): EvidenceRow {
  return {
    id: term,
    analysis_id: "a",
    requirement_text: term,
    requirement_type: type,
    category: "keyword_coverage",
    rule_id: "exact_resume_quote_match_v3",
    score_contribution: contribution,
    match_status: status,
    resume_source_reference: { resume_version_id: "r" },
    job_description_source_reference: { job_description_id: "j", requirement: term },
  };
}

const strong = evidence("Python", "required", "strong_match", 66.6667);
const partial = evidence("SQL", "preferred", "partial_match", 16.6667);

describe("report presentation", () => {
  it("keeps zero and rejects unavailable, malformed and out-of-range values", () => {
    expect(scoreValue(0)).toBe(0);
    expect(scoreValue(100)).toBe(100);
    for (const value of [null, undefined, "95", NaN, Infinity, -1, 100.01]) expect(scoreValue(value)).toBeNull();
    expect(formatReportDate("invalid")).toBe("Date unavailable");
  });

  it("reconstructs only compatible complete weighted evidence and preserves the separate stored value", () => {
    expect(reportMetrics(report, [strong, partial], true)).toMatchObject({
      stored: 0, coverage: 83.33, required: 100, preferred: 50,
      counts: { strong: 1, partial: 1, missing: 0, other: 0 },
      complete: true, requiredCount: 1, preferredCount: 1,
    });
    expect(reportMetrics(report, [partial], true).coverage).toBeNull();
    expect(reportMetrics(report, [strong, partial], false).coverage).toBeNull();
    expect(reportMetrics(report, [strong, { ...partial, score_contribution: null }], true).coverage).toBeNull();
    expect(reportMetrics(report, [strong, { ...partial, score_contribution: 20 }], true).coverage).toBeNull();
    expect(reportMetrics(report, [strong, { ...partial, analysis_id: "b" }], true).coverage).toBeNull();
    expect(reportMetrics(report, [strong, strong], true).coverage).toBeNull();
    expect(reportMetrics({ ...report, summary: { total: 1 } }, [strong, partial], true).coverage).toBeNull();
  });

  it("uses authoritative coverage even when evidence cannot be loaded", () => {
    const direct = { ...report, score_breakdown: { ...report.score_breakdown, keyword_coverage_score: 0 } };
    expect(reportMetrics(direct, [], false)).toMatchObject({ stored: 0, coverage: 0, complete: false });
  });

  it("uses only known evidence tiers in legacy counts", () => {
    const unknown = { ...strong, match_status: "future_status" };
    const legacy = { id: "a", overall_score: 43, summary: { total: 10 } };
    expect(reportMetrics(legacy, [partial, unknown], true)).toMatchObject({
      coverage: null, complete: false, counts: { strong: 0, partial: 1, missing: 0, other: 1 },
      requiredCount: null, preferredCount: null,
    });
    expect(evidenceStatus("unavailable")).toBe("Evidence unavailable");
    expect(evidenceStatus("future_status")).toBe("Status unavailable");
  });

  it("distinguishes an empty compatible bucket from numeric zero coverage", () => {
    const one = { ...report, score_breakdown: { ...report.score_breakdown, total_terms: 1 }, summary: { total: 1 } };
    expect(reportMetrics(one, [evidence("Python", "required", "not_found", 0)], true)).toMatchObject({
      coverage: 0, requiredCount: 1, preferredCount: 0, counts: { strong: 0, partial: 0, missing: 1, other: 0 },
    });
  });

  it("shows v7 contribution and origin only under the expected immutable references", () => {
    const source = {
      schema: "ats-block-evidence-v1", algorithm: CONFIRMED_ALGORITHM,
      resume_revision_id: "rr", job_description_revision_id: "jr",
    };
    const v7 = {
      ...report, source_integrity: source,
      score_breakdown: { ...report.score_breakdown, algorithm_version: CONFIRMED_ALGORITHM },
    };
    const revised = [strong, partial].map(row => ({
      ...row,
      rule_id: "confirmed_resume_block_match_v1",
      resume_source_reference: { ...row.resume_source_reference, source_revision_id: "rr", block_id: row.id, origin: "candidate_added" },
      job_description_source_reference: { ...row.job_description_source_reference, source_revision_id: "jr" },
    }));
    expect(reportMetrics(v7, revised, true)).toMatchObject({ coverage: 83.33, complete: true, contributions: [66.6667, 16.6667] });
    expect(evidenceOrigin(revised[0], source)).toBe("Candidate-added text");
    expect(evidenceOrigin(revised[0], { ...source, resume_revision_id: "wrong" })).toBe("Origin unavailable");
    expect(evidenceOrigin(strong, source)).toBe("Origin unavailable");
  });
});
