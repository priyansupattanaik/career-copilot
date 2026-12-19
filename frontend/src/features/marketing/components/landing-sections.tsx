import { useState, type CSSProperties } from "react";
import { Link } from "@/shared/ui/router-link";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { InterviewDemo } from "./interview-demo";
import { KineticWords, MagneticButton, SampleTag } from "./landing-kit";
import {
  CLOSE_HEADING,
  FEATURES,
  JOURNEY_STEPS,
  MANIFESTO_HEADING,
  PRACTICE_POINTS,
  PROMISES,
  RESUME_MAP_ROWS,
  SAVED_JOBS_COLUMNS,
  STUDY_STEPS,
  type FeatureKey,
  type StageKey,
} from "../landing-data";

const WAVE_BARS = [24, 52, 78, 44, 92, 68, 86, 38, 72, 54, 82, 34];

function PillarIcon({ index }: { index: number }) {
  if (index === 0) {
    return (
      <svg className="lp-pillar-svg" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <rect x="3" y="6" width="12" height="24" rx="3" stroke="currentColor" strokeWidth="1.75" />
        <rect x="21" y="6" width="12" height="24" rx="3" stroke="currentColor" strokeWidth="1.75" />
        <path d="M15 14C17.5 14 18.5 22 21 22" stroke="#84cc16" strokeWidth="2" strokeLinecap="round" />
        <circle cx="15" cy="14" r="2" fill="#84cc16" />
        <circle cx="21" cy="22" r="2" fill="#10b981" />
      </svg>
    );
  }
  if (index === 1) {
    return (
      <svg className="lp-pillar-svg" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <circle cx="18" cy="18" r="13" stroke="currentColor" strokeWidth="1.75" strokeDasharray="4 3" />
        <path d="M13 18.5L16.5 22L23.5 14.5" stroke="#10b981" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg className="lp-pillar-svg" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <rect x="4" y="8" width="28" height="20" rx="4" stroke="currentColor" strokeWidth="1.75" />
      <path d="M10 18H13L15.5 13L18.5 23L21 16L23 18H26" stroke="#84cc16" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ResumeMapView() {
  return (
    <div className="v3-mock v3-mock-resume">
      <div className="v3-mock-bar">
        <span className="v3-mock-title">AI Engineer · Requirement map</span>
        <span className="v3-mock-pill">3 of 4 evidenced</span>
      </div>
      <div className="v3-mock-rows">
        {RESUME_MAP_ROWS.map((row) => (
          <div key={row.req} className={"v3-mock-row" + (!row.found ? " is-gap" : "")}>
            <span className="v3-mock-req">{row.req}</span>
            <span className="v3-mock-connector" aria-hidden="true" />
            <span className="v3-mock-proof">{row.proof}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function InterviewCardView() {
  return (
    <div className="v3-mock v3-mock-interview">
      <div className="v3-mock-bar">
        <span className="v3-mock-title">Live practice · Evidence review</span>
        <span className="v3-mock-sub">No score</span>
      </div>
      <p className="v3-mock-question">“Walk me through a search feature you shipped.”</p>
      <div className="v3-mock-wave" aria-hidden="true">
        {WAVE_BARS.map((h, i) => (
          <span key={i} style={{ "--h": `${h}%`, "--d": `${i * 75}ms` } as CSSProperties} />
        ))}
      </div>
      <p className="v3-mock-answer">
        The internal search was slow, so I shipped a FastAPI service that retrieves the matching documents in under
        200ms.
      </p>
      <div className="v3-mock-chips">
        <span className="v3-chip is-s">Situation</span>
        <span className="v3-chip is-a">Action</span>
        <span className="v3-chip is-r">Result</span>
      </div>
    </div>
  );
}

function StudyPlanView() {
  return (
    <div className="v3-mock v3-mock-learn">
      <div className="v3-mock-bar">
        <span className="v3-mock-title">Docker · Gap study plan</span>
        <span className="v3-mock-sub">2 of 3 done</span>
      </div>
      <div className="v3-progress-track" aria-hidden="true">
        <span className="v3-progress-fill" />
      </div>
      <ul className="v3-study-list">
        {STUDY_STEPS.map((step) => (
          <li key={step.text} className={step.done ? "is-done" : ""}>
            <span className="v3-study-dot" aria-hidden="true" />
            <span className="v3-study-text">{step.text}</span>
            <span className="v3-study-time">{step.time}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SavedJobsView() {
  return (
    <div className="v3-mock v3-mock-jobs">
      <div className="v3-kanban">
        {SAVED_JOBS_COLUMNS.map((col) => (
          <div key={col.label} className="v3-kanban-col">
            <span className="v3-kanban-label">{col.label}</span>
            {col.items.map((item) => (
              <div key={item.title} className="v3-kanban-card">
                <strong>{item.title}</strong>
                <span>{item.meta}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function StagePreview({ stage }: { stage: StageKey | FeatureKey }) {
  switch (stage) {
    case "resume":
      return <ResumeMapView />;
    case "interview":
      return <InterviewCardView />;
    case "learn":
      return <StudyPlanView />;
    case "apply":
    case "jobs":
      return <SavedJobsView />;
  }
}

export function LandingSections() {
  const [stageIndex, setStageIndex] = useState(0);
  const currentStage = JOURNEY_STEPS[stageIndex];

  return (
    <>
      {/* Band 2: Interactive 4-stage product architecture */}
      <section id="system" className="lp-journey lp-journey-v3 lp-section" aria-labelledby="system-heading">
        <div className="lp-frame">
          <div className="lp-section-head-v3">
            <h2 id="system-heading">From resume to application.</h2>
            <p>Four connected stages in one workspace. Every preview is labelled Sample — never your data.</p>
          </div>

          <div className="lp-journey-v3-grid">
            <div className="lp-journey-v3-steps" role="tablist" aria-label="Product workflow stages">
              {JOURNEY_STEPS.map((step, i) => {
                const isActive = i === stageIndex;
                return (
                  <button
                    key={step.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={"lp-journey-v3-step" + (isActive ? " is-active" : "")}
                    onClick={() => setStageIndex(i)}
                  >
                    <span className="lp-journey-v3-step-bar" aria-hidden="true" />
                    <span className="lp-journey-v3-step-tag">{step.tag}</span>
                    <strong className="lp-journey-v3-step-title">{step.title}</strong>
                    <span className="lp-journey-v3-step-copy">{step.copy}</span>
                  </button>
                );
              })}
            </div>

            <div className="lp-journey-v3-viewport">
              <div className="lp-journey-v3-chrome">
                <div className="lp-journey-v3-chrome-left">
                  <span className="lp-theater-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="lp-journey-v3-stage-name">{currentStage.shot}</span>
                </div>
                <SampleTag label="Sample" />
              </div>
              <div key={currentStage.key} className="lp-journey-v3-body v3-obsidian-surface">
                <StagePreview stage={currentStage.key} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Band 3: Cinema-grade camera interview studio */}
      <section id="practice" className="lp-practice lp-practice-v3 lp-stage-band" aria-labelledby="practice-heading">
        <div className="lp-frame">
          <div className="lp-practice-grid">
            <div className="lp-practice-copy">
              <h2 id="practice-heading">Practise saying what your resume says.</h2>
              <p>
                Answer a realistic question on camera. The session report marks where you gave a situation, an action
                and a result. It shows evidence only, with no performance score.
              </p>
              <ul className="lp-practice-points">
                {PRACTICE_POINTS.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
              <Link href="/mock-interview/preparation" className="lp-text-action">
                Sign in to start a practice interview
                <CopilotIcon name="go" size={15} aria-hidden="true" />
              </Link>
              <p className="lp-caption lp-on-stage-caption">
                Sample session with six example candidates. Not a recording of a real user.
              </p>
            </div>
            <InterviewDemo />
          </div>
        </div>
      </section>

      {/* Band 4: Architectural Manifesto */}
      <section className="promise lp-manifesto lp-manifesto-v3" aria-labelledby="manifesto-heading">
        <div className="lp-frame">
          <div className="lp-manifesto-v3-top">
            <h2 id="manifesto-heading" className="lp-manifesto-v3-title">
              <KineticWords text={MANIFESTO_HEADING} />
            </h2>
            <p className="lp-manifesto-v3-lead">
              Hiring decisions belong to teams. Our job is to show the exact line-by-line proof your resume already
              holds—and the concrete gaps worth closing before you apply.
            </p>
          </div>

          <div className="lp-manifesto-v3-grid">
            {PROMISES.map((item, idx) => (
              <article key={item.title} className="lp-pillar-v3">
                <PillarIcon index={idx} />
                <h3>{item.title}</h3>
                <p>{item.copy}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Band 5: Flagship 12-Column Asymmetric Obsidian + Porcelain Bento */}
      <section className="features lp-features lp-features-v3" aria-labelledby="features-heading">
        <div className="lp-frame">
          <div className="lp-section-head-v3">
            <h2 id="features-heading">What you get.</h2>
            <p>Every preview below is a sample. Not your data.</p>
          </div>

          <div className="lp-bento-v3">
            {FEATURES.map((item, idx) => {
              const isObsidian = idx === 0 || idx === 3;
              const spanClass = idx === 0 || idx === 3 ? "is-wide" : "is-narrow";
              return (
                <article
                  key={item.key}
                  className={
                    "lp-bento-v3-card " +
                    spanClass +
                    (isObsidian ? " is-obsidian v3-obsidian-surface" : " is-porcelain v3-porcelain-surface")
                  }
                >
                  <div className="lp-bento-v3-head">
                    <h3>{item.title}</h3>
                    <SampleTag label="Sample" />
                  </div>
                  <div className="lp-bento-v3-stage">
                    <StagePreview stage={item.key} />
                  </div>
                  <p className="lp-bento-v3-caption">{item.caption}</p>
                </article>
              );
            })}
          </div>

          <div className="lp-features-v3-foot">
            <Link href="/resume-analysis?tab=upload" className="lp-text-action">
              Sign in to upload a resume
              <CopilotIcon name="go" size={15} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      {/* Band 6: High-Impact Dark Horizon Closing CTA */}
      <section className="lp-close lp-close-v3 finish lp-stage-band" aria-labelledby="close-heading">
        <div className="lp-close-v3-grid" aria-hidden="true" />
        <div className="lp-close-v3-glow" aria-hidden="true" />
        <div className="lp-frame lp-close-v3-inner">
          <h2 id="close-heading" className="lp-close-v3-title">
            <span className="lp-close-v3-line-one"><KineticWords text={CLOSE_HEADING[0]} /></span>
            <span className="lp-close-v3-line-two">
              <KineticWords text={CLOSE_HEADING[1]} start={3} />
            </span>
          </h2>
          <p className="lp-close-v3-sub">
            Create a free account, then sign in to check your resume against any job post.
          </p>
          <div className="lp-close-v3-cta">
            <MagneticButton>
              <Link href="/resume-analysis?tab=upload" className="lp-button lp-primary">
                <span>Check my resume</span>
                <CopilotIcon name="go" size={16} aria-hidden="true" />
              </Link>
            </MagneticButton>
            <p className="lp-close-v3-account">
              Already have an account? <Link href="/sign-in">Sign in</Link>
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
