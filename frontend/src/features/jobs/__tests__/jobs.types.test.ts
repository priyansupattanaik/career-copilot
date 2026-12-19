import { describe, expect, it } from "vitest";
import { applicationDestination, evidenceLabel, formatDisplayDate, recommendationStrengthInfo, salaryLabel, salaryStatus, type Job } from "../model/jobs.types";

const fixture: Job = { id: "fixture", title: "Fictional role", company: "Fictional company" };

describe("job evidence and destinations", () => {
  it.each(["javascript:void(0)", "data:text/html,fixture", "https://user@fixture.invalid", "/apply", "https://fixture.invalid\\fake"])("rejects %s", application_url => {
    expect(applicationDestination({ ...fixture, application_url })).toBeNull();
  });
  it("accepts an isolated absolute URL and blocks unavailable listings", () => {
    const application_url = "https://example.invalid/apply";
    expect(applicationDestination({ ...fixture, application_url })?.hostname).toBe("example.invalid");
    expect(applicationDestination({ ...fixture, application_url, availability: "catalog_unavailable" })).toBeNull();
  });
  it("shows normalized term evidence independently of score validity", () => {
    for (const match_score of [-5, 101, Infinity, NaN, null, 0]) {
      expect(evidenceLabel({ id: "rec", job: fixture, match_score, match_breakdown: {
        matched_requirements: ["Node.js", " node js ", "SQL"], missing_requirements: ["SQL", "Java"],
      } })).toBe("2 of 3 identified terms found in your resume");
      expect(evidenceLabel({ id: "rec", job: fixture, match_score })).toBeNull();
    }
  });
  it("requires compatible source units and preserves genuine zero", () => {
    expect(salaryLabel({ ...fixture, salary_min: 0 })).toBeNull();
    expect(salaryLabel({ ...fixture, salary_min: 0, salary_max: 20, salary_currency: "EUR", salary_period: "hour" })).toBe("0–20 EUR per hour");
    expect(salaryLabel({ ...fixture, salary_min: 30, salary_max: 20, salary_currency: "EUR", salary_period: "hour" })).toBeNull();
    expect(salaryStatus(fixture)).toEqual({ label: "Salary not disclosed", disclosed: false });
    expect(salaryStatus({ ...fixture, salary_min: 50000 })).toEqual({ label: "Salary information incomplete", disclosed: false });
    expect(formatDisplayDate("invalid-date")).toBeNull();
  });
  it("labels title-only matches and recommendation strength levels explicitly", () => {
    expect(recommendationStrengthInfo({
      id: "r1",
      job: fixture,
      match_breakdown: { title_only: true, recommendation_strength: "title_only" },
    })).toMatchObject({ kind: "title_only", label: "Title match only", tone: "warn" });
    expect(recommendationStrengthInfo({
      id: "r2",
      job: fixture,
      match_breakdown: { title_only: false, recommendation_strength: "supported_skills" },
    })).toMatchObject({ kind: "supported_skills", label: "Supported skills", tone: "ok" });
    expect(recommendationStrengthInfo({
      id: "r3",
      job: fixture,
      match_breakdown: { title_only: false, recommendation_strength: "partial_skill_evidence" },
    })).toMatchObject({ kind: "partial_skill_evidence", label: "Partial skill evidence", tone: "neutral" });
  });
});

