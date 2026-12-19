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

const WAVE_BARS = [24, 52, 74, 42, 86, 62, 78, 38, 68, 50, 76, 32];

function ResumeMapView() {
  return (
    <div className="v4-mock">
      <div className="v4-mock-bar">
        <span className="v4-mock-title">AI Engineer · Requirement map</span>
        <span className="v4-mock-pill">3 of 4 evidenced</span>
      </div>
      <div className="v4-mock-rows">
        {RESUME_MAP_ROWS.map((row) => (
          <div key={row.req} className={"v4-mock-row" + (!row.found ? " is-gap" : "")}>
            <span className="v4-mock-req">{row.req}</span>
            <span className="v4-mock-connector" aria-hidden="true" />
            <span className="v4-mock-proof">{row.proof}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function InterviewCardView() {
  return (
    <div className="v4-mock">
      <div className="v4-mock-bar">
        <span className="v4-mock-title">Live practice · Evidence review</span>
        <span className="v4-mock-sub">No score</span>
      </div>
      <p className="v4-mock-question">“Walk me through a search feature you shipped.”</p>
      <div className="v4-mock-wave" aria-hidden="true">
        {WAVE_BARS.map((h, i) => (
          <span key={i} style={{ "--h": `${h}%`, "--d": `${i * 80}ms` } as CSSProperties} />
        ))}
      </div>
      <p className="v4-mock-answer">
        The internal search was slow, so I shipped a FastAPI service that retrieves the matching documents in under
        200ms.
      </p>
      <div className="v4-mock-chips">
        <span className="v4-chip">Situation</span>
        <span className="v4-chip">Action</span>
        <span className="v4-chip">Result</span>
      </div>
    </div>
  );
}

function StudyPlanView() {
  return (
    <div className="v4-mock">
      <div className="v4-mock-bar">
        <span className="v4-mock-title">Docker · Gap study plan</span>
        <span className="v4-mock-sub">2 of 3 done</span>
      </div>
      <div className="v4-progress-track" aria-hidden="true">
        <span className="v4-progress-fill" />
      </div>
      <ul className="v4-study-list">
        {STUDY_STEPS.map((step) => (
          <li key={step.text} className={step.done ? "is-done" : ""}>
            <span className="v4-study-dot" aria-hidden="true" />
            <span className="v4-study-text">{step.text}</span>
            <span className="v4-study-time">{step.time}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SavedJobsView() {
  return (
    <div className="v4-mock">
      <div className="v4-kanban">
        {SAVED_JOBS_COLUMNS.map((col) => (
          <div key={col.label} className="v4-kanban-col">
            <span className="v4-kanban-label">{col.label}</span>
            {col.items.map((item) => (
              <div key={item.title} className="v4-kanban-card">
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
      {/* Band 2: Interactive 4-stage workflow paired with architectural staircase visual */}
      <section id="system" className="lp-journey lp-journey-v4 lp-section" aria-labelledby="system-heading">
        <div className="lp-frame">
          <div className="lp-section-head-v4">
            <h2 id="system-heading">From resume to application.</h2>
            <p>Four connected stages in one workspace. Every preview is labelled Sample — never your data.</p>
          </div>

          <div className="lp-journey-v4-grid">
            <div className="lp-journey-v4-steps" role="tablist" aria-label="Product workflow stages">
              {JOURNEY_STEPS.map((step, i) => {
                const isActive = i === stageIndex;
                return (
                  <button
                    key={step.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={"lp-journey-v4-step" + (isActive ? " is-active" : "")}
                    onClick={() => setStageIndex(i)}
                  >
                    <span className="lp-journey-v4-step-bar" aria-hidden="true" />
                    <span className="lp-journey-v4-step-tag">{step.tag}</span>
                    <strong className="lp-journey-v4-step-title">{step.title}</strong>
                    <span className="lp-journey-v4-step-copy">{step.copy}</span>
                  </button>
                );
              })}
            </div>

            <div className="lp-journey-v4-viewport">
              <div className="lp-journey-v4-art">
                <img
                  src="/landing/visuals/workflow-steps.webp"
                  alt=""
                  className="lp-journey-v4-art-img"
                  loading="lazy"
                  decoding="async"
                />
                <div className="lp-journey-v4-art-veil" />
                <div className="lp-journey-v4-art-bar">
                  <span className="lp-journey-v4-stage-name">{currentStage.shot}</span>
                  <SampleTag label="Sample" />
                </div>
              </div>
              <div key={currentStage.key} className="lp-journey-v4-body">
                <StagePreview stage={currentStage.key} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Band 3: Refined Camera Interview Studio */}
      <section id="practice" className="lp-practice lp-practice-v4 lp-stage-band" aria-labelledby="practice-heading">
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

      {/* Band 4: Editorial Manifesto with Optical Prism Studio Visual */}
      <section className="promise lp-manifesto lp-manifesto-v4" aria-labelledby="manifesto-heading">
        <div className="lp-frame">
          <div className="lp-manifesto-v4-hero">
            <div className="lp-manifesto-v4-copy">
              <h2 id="manifesto-heading" className="lp-manifesto-v4-title">
                <KineticWords text={MANIFESTO_HEADING} />
              </h2>
              <p className="lp-manifesto-v4-lead">
                Hiring decisions belong to teams. Our job is to show the exact line-by-line proof your resume already
                holds—and the concrete gaps worth closing before you apply.
              </p>
            </div>
            <div className="lp-manifesto-v4-visual" aria-hidden="true">
              <img
                src="/landing/visuals/manifesto-prism.webp"
                alt=""
                className="lp-manifesto-v4-img"
                loading="lazy"
                decoding="async"
              />
            </div>
          </div>

          <div className="lp-manifesto-v4-grid">
            {PROMISES.map((item) => (
              <article key={item.title} className="lp-pillar-v4">
                <h3>{item.title}</h3>
                <p>{item.copy}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Band 5: Calm Harmonized 12-Column Product Bento */}
      <section className="features lp-features lp-features-v4" aria-labelledby="features-heading">
        <div className="lp-frame">
          <div className="lp-section-head-v4">
            <h2 id="features-heading">What you get.</h2>
            <p>Every preview below is a sample. Not your data.</p>
          </div>

          <div className="lp-bento-v4">
            {FEATURES.map((item, idx) => {
              const spanClass = idx === 0 || idx === 3 ? "is-wide" : "is-narrow";
              return (
                <article key={item.key} className={"lp-bento-v4-card " + spanClass}>
                  <div className="lp-bento-v4-head">
                    <h3>{item.title}</h3>
                    <SampleTag label="Sample" />
                  </div>
                  <div className="lp-bento-v4-stage">
                    <StagePreview stage={item.key} />
                  </div>
                  <p className="lp-bento-v4-caption">{item.caption}</p>
                </article>
              );
            })}
          </div>

          <div className="lp-features-v4-foot">
            <Link href="/resume-analysis?tab=upload" className="lp-text-action">
              Sign in to upload a resume
              <CopilotIcon name="go" size={15} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      {/* Band 6: Serene Atmospheric Closing CTA */}
      <section className="lp-close lp-close-v4 finish lp-stage-band" aria-labelledby="close-heading">
        <div className="lp-close-v4-bg" aria-hidden="true">
          <img src="/landing/visuals/manifesto-prism.webp" alt="" loading="lazy" decoding="async" />
          <div className="lp-close-v4-veil" />
        </div>
        <div className="lp-frame lp-close-v4-inner">
          <h2 id="close-heading" className="lp-close-v4-title">
            <span className="lp-close-v4-line-one">
              <KineticWords text={CLOSE_HEADING[0]} />
            </span>
            <span className="lp-close-v4-line-two">
              <KineticWords text={CLOSE_HEADING[1]} start={3} />
            </span>
          </h2>
          <p className="lp-close-v4-sub">
            Create a free account, then sign in to check your resume against any job post.
          </p>
          <div className="lp-close-v4-cta">
            <MagneticButton>
              <Link href="/resume-analysis?tab=upload" className="lp-button lp-primary">
                <span>Check my resume</span>
                <CopilotIcon name="go" size={16} aria-hidden="true" />
              </Link>
            </MagneticButton>
            <p className="lp-close-v4-account">
              Already have an account? <Link href="/sign-in">Sign in</Link>
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
