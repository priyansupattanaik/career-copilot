import "../ats-v2-scorecard.css";

const titles = {
  role_skill_evidence: "Role & Skill Evidence",
  experience_seniority: "Experience & Seniority Fit",
  impact_bullet_quality: "Impact & Bullet Quality",
  ats_parseability: "ATS Parseability & Structure",
};
const verdicts = {
  strong_fit: "Strong Fit",
  tailor_before_applying: "Tailor Before Applying",
  high_rejection_risk: "High Rejection Risk",
};
type Key = keyof typeof titles;
type Pillar = {
  score: number;
  weight: number;
  signals: Record<string, string | number | boolean | string[]>;
  ai_feedback: string | null;
};
export type AtsV2Report = {
  composite_score: number;
  verdict: keyof typeof verdicts | null;
  pillars: Record<Key, Pillar>;
  ai_feedback: {
    status: "ready" | "unavailable";
    model: string | null;
    error_reason: string | null;
    executive_summary: string | null;
    ai_score_adjustment: number;
    adjustment_reason: string | null;
    knockout_risks: { severity: "critical" | "warning"; title: string; detail: string; evidence: string }[];
    strengths: string[];
    priority_fixes: { section: string; impact_level: "high" | "medium" | "low"; issue: string; recommendation: string }[];
    bullet_critiques: { original_bullet: string; critique: string; rewrite_direction: string }[];
  };
};

function signals(key: Key, s: Pillar["signals"]) {
  switch (key) {
    case "role_skill_evidence":
      return [`${s.proven_in_experience} proven in experience`, `${s.skills_list_only} listed only`, `${s.missing_required} required missing`];
    case "experience_seniority":
      return [`${s.experience_years} yrs detected`, `${s.dated_roles} ${s.dated_roles === 1 ? "dated role" : "dated roles"}`, `${s.minimum_years} yrs target`];
    case "impact_bullet_quality":
      return [`${s.bullets_analyzed} bullets`, `${s.quantified_bullets} quantified`, `${s.strong_verb_bullets} strong verbs`];
    case "ats_parseability":
      return [`${s.word_count} words`, `${s.checks_passed} checks passed`];
  }
}

export function AtsV2Scorecard({ report }: { report: AtsV2Report }) {
  const { ai_feedback: ai, verdict } = report;
  const ready = ai.status === "ready";
  const delta = ai.ai_score_adjustment;
  return <section id="screening" className="ats2" aria-label="ATS screening">
    <header>
      <div>
        {verdict && <span data-tone={verdict}>{verdicts[verdict]}</span>}
        <span>{ready ? `Powered by NVIDIA AI · ${ai.model}` : "4-Pillar ATS · NVIDIA AI Unavailable"}</span>
      </div>
      <p><b>{report.composite_score}</b> / 100</p>
      <p>{ready ? ai.executive_summary : <>Live NVIDIA AI feedback is unavailable. {ai.error_reason}</>}</p>
      {ready && delta !== 0 && <p><span>AI calibration {delta > 0 ? "+" : ""}{delta} pts</span> {ai.adjustment_reason}</p>}
    </header>
    {ready && ai.knockout_risks.length > 0 && <article>
      <h2>Screening risks</h2>
      {ai.knockout_risks.map((risk, i) => <div key={i}>
        <h3><span data-tone={risk.severity}>{risk.severity}</span> {risk.title}</h3>
        <p>{risk.detail}</p><blockquote>{risk.evidence}</blockquote>
      </div>)}
    </article>}
    <div className="ats2-grid">
      {(Object.keys(titles) as Key[]).map(key => {
        const p = report.pillars[key];
        return <article key={key}>
          <h3>{titles[key]}</h3>
          <div className="ats2-row">
            <strong data-tone={p.score >= 80 ? "strong_fit" : p.score >= 50 ? "warning" : "critical"}>{p.score}%</strong>
            Weight {p.weight}%
          </div>
          <div className="ats2-track"><div style={{ width: p.score + "%" }} /></div>
          <div className="ats2-row">{signals(key, p.signals).map(label => <span key={label}>{label}</span>)}</div>
          {ready && <p>{p.ai_feedback}</p>}
          {key === "ats_parseability" && Array.isArray(p.signals.structural_issues) && p.signals.structural_issues.length > 0 &&
            <details><summary>Checks to review</summary><ul>{p.signals.structural_issues.map(check =>
              <li key={check}>{check === "healthy_word_count" ? "180–1,300 words" : check.replace(/^has_/, "").replaceAll("_", " ")}</li>
            )}</ul></details>}
          {key === "impact_bullet_quality" && Array.isArray(p.signals.sample_weak_bullets) && p.signals.sample_weak_bullets.length > 0 &&
            <details><summary>Review flagged bullets</summary>{p.signals.sample_weak_bullets.map((line, i) =>
              <blockquote key={i}>{line}</blockquote>
            )}</details>}
        </article>;
      })}
    </div>
    {ready && <>
      <h2>How your score breaks down</h2>
      <div className="ats2-grid">
        {ai.strengths.length > 0 && <article>
          <h2>Verified Strengths (NVIDIA AI)</h2>
          <ul>{ai.strengths.map((text, i) => <li key={i}>{text}</li>)}</ul>
        </article>}
        {ai.priority_fixes.length > 0 && <article>
          <h2>Priority Fixes (NVIDIA AI)</h2>
          {ai.priority_fixes.map((fix, i) => <div key={i}>
            <div className="ats2-row"><span>{fix.section}</span><span data-tone={fix.impact_level}>{fix.impact_level} impact</span></div>
            <h3>{fix.issue}</h3><p>{fix.recommendation}</p>
          </div>)}
        </article>}
      </div>
      {ai.bullet_critiques.length > 0 && <h2>Resume Bullet Critiques (NVIDIA AI)</h2>}
      {ai.bullet_critiques.map((item, i) => <article key={i}>
        <blockquote>{item.original_bullet}</blockquote>
        <p>{item.critique}</p><strong>{item.rewrite_direction}</strong>
      </article>)}
    </>}
  </section>;
}
