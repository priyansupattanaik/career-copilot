import type { AtsV2Report } from "../components/ats-v2-scorecard";

export function atsFixture(ready: boolean) {
  const pillar = (weight: number) => ({
    weight, score: 72, ai_feedback: "Model commentary",
    signals: { proven_in_experience: 1, skills_list_only: 2, missing_required: 1,
      experience_years: 3, dated_roles: 1, minimum_years: 4, bullets_analyzed: 2,
      quantified_bullets: 1, strong_verb_bullets: 2, word_count: 540, checks_passed: 7 },
  });
  const report: AtsV2Report = {
    verdict: ready ? "strong_fit" : null, composite_score: 76,
    pillars: { role_skill_evidence: pillar(40), experience_seniority: pillar(25),
      impact_bullet_quality: pillar(20), ats_parseability: pillar(15) },
    ai_feedback: {
      status: ready ? "ready" : "unavailable", model: "test-model", error_reason: "Offline",
      executive_summary: "Model summary", ai_score_adjustment: 4, adjustment_reason: "Reason",
      knockout_risks: [{ severity: "critical", title: "License", detail: "Check license", evidence: "License required" }],
      strengths: ["Project delivery"],
      priority_fixes: [{ section: "Projects", issue: "Scale", recommendation: "Include volume", impact_level: "high" }],
      bullet_critiques: [{ original_bullet: "Built API", critique: "Missing context", rewrite_direction: "Describe scope" }],
    },
  };
  return report;
}
