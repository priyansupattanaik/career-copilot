import { useState } from "react";
import { ArrowRight, CheckCircle2, CircleAlert, Clock3, Layers, Mic, Target } from "lucide-react";

import { Link } from "@/shared/ui/router-link";
import { InterviewDemo } from "./interview-demo";
import { Button } from "./landing-kit";
import {
  JOURNEY_STEPS,
  MANIFESTO_HEADING,
  PRACTICE_POINTS,
  PROMISES,
  RESUME_MAP_ROWS,
  SAVED_JOBS_COLUMNS,
  STUDY_STEPS,
  type StageKey,
} from "../landing-data";

const STAGE_VISUALS: Record<
  StageKey,
  { src: string; alt: string; caption: string; tag: string }
> = {
  resume: {
    src: "/landing/visuals/evidence-desk.webp",
    alt: "Textured paper sheets with an optical glass magnifying bar refracting cobalt light",
    caption: "Every job requirement paired with its exact resume line.",
    tag: "Stage 01 · Evidence",
  },
  interview: {
    src: "/landing/visuals/interview-studio.webp",
    alt: "Calm minimalist desk set up with a studio monitor and microphone for video interview practice",
    caption: "Practise out loud on camera with word-by-word captions.",
    tag: "Stage 02 · Studio",
  },
  learn: {
    src: "/landing/visuals/growth-plan.webp",
    alt: "Three ascending linen-bound study notebooks beside a brushed stylus and glass prism",
    caption: "Short, focused lessons generated strictly for missing skills.",
    tag: "Stage 03 · Study Plan",
  },
  apply: {
    src: "/landing/visuals/hero-workspace.webp",
    alt: "Minimalist desk with laptop, printed resume, and crystal paperweight",
    caption: "Move saved roles from Saved to Applied to Interviewing.",
    tag: "Stage 04 · Pipeline",
  },
};

const ROLE_TRACKS = [
  {
    id: "eng",
    label: "Software & AI",
    role: "AI Engineer",
    proof: "Built Python services for document processing and shipped FastAPI endpoints.",
    gap: "Docker containerization not yet listed — 12 min multi-stage Dockerfile lesson queued.",
    prompt: "Walk me through a search or retrieval feature you shipped in production.",
  },
  {
    id: "data",
    label: "Data & Analytics",
    role: "Data Analyst",
    proof: "Wrote recurring SQL cohort queries and built executive KPI dashboards in Power BI.",
    gap: "A/B experiment design not named on resume — hypothesis-testing drill queued.",
    prompt: "Tell me about an analysis where the data contradicted a stakeholder's assumption.",
  },
  {
    id: "growth",
    label: "Product & Growth",
    role: "Growth Specialist",
    proof: "Ran onboarding email lifecycle campaigns and tracked activation funnels in GA4.",
    gap: "Paid acquisition attribution model missing — multi-touch breakdown lesson queued.",
    prompt: "Describe an experiment you ran to improve activation and what you changed next.",
  },
] as const;

function StageLivePreview({ stage }: { stage: StageKey }) {
  if (stage === "resume") {
    return (
      <div className="lp5-preview-box">
        <div className="lp5-preview-head">
          <span>AI Engineer · Requirement map</span>
          <span className="lp5-pill-ok">3 of 4 evidenced</span>
        </div>
        <ul className="lp5-preview-list">
          {RESUME_MAP_ROWS.map(row => (
            <li key={row.req} className={!row.found ? "is-gap" : "is-match"}>
              <span className="lp5-preview-key">
                {!row.found ? <CircleAlert size={14} aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
                {row.req}
              </span>
              <span className="lp5-preview-val">{row.proof}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (stage === "interview") {
    return (
      <div className="lp5-preview-box">
        <div className="lp5-preview-head">
          <span>Camera session · Evidence review</span>
          <span className="lp5-pill-neutral">No performance score</span>
        </div>
        <p className="lp5-preview-quote">
          “Walk me through a search feature you shipped and what changed after launch.”
        </p>
        <p className="lp5-preview-transcript">
          “The internal search was slow at 1.4s, so I built a FastAPI retrieval service with hybrid
          ranking that brought median response time under 200ms.”
        </p>
        <div className="lp5-star-tags">
          <span>Situation</span>
          <span>Action</span>
          <span>Result</span>
        </div>
      </div>
    );
  }

  if (stage === "learn") {
    return (
      <div className="lp5-preview-box">
        <div className="lp5-preview-head">
          <span>Docker · Targeted gap study plan</span>
          <span className="lp5-pill-ok">2 of 3 complete</span>
        </div>
        <ul className="lp5-study-list">
          {STUDY_STEPS.map(step => (
            <li key={step.text} className={step.done ? "is-done" : "is-next"}>
              <span className="lp5-study-title">{step.text}</span>
              <span className="lp5-study-time">
                <Clock3 size={12} aria-hidden="true" />
                {step.time}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="lp5-preview-box">
      <div className="lp5-preview-head">
        <span>Active roles · Application pipeline</span>
        <span className="lp5-pill-neutral">3 stages</span>
      </div>
      <div className="lp5-pipeline-grid">
        {SAVED_JOBS_COLUMNS.map(col => (
          <div key={col.label} className="lp5-pipeline-col">
            <p className="lp5-pipeline-label">{col.label}</p>
            {col.items.map(item => (
              <div key={item.title} className="lp5-pipeline-item">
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

function WorkspaceTheater() {
  const [active, setActive] = useState<StageKey>("resume");
  const currentStep = JOURNEY_STEPS.find(s => s.key === active) ?? JOURNEY_STEPS[0];
  const visual = STAGE_VISUALS[active];

  return (
    <section id="system" className="lp5-section lp5-theater" aria-labelledby="system-heading">
      <div className="lp5-shell">
        <div className="lp5-section-header">
          <p className="lp5-kicker">The Workspace</p>
          <h2 id="system-heading" className="lp5-h2">
            Four connected stages, one quiet workflow.
          </h2>
          <p className="lp5-subhead">
            Move from raw resume to prepared interview without switching tools. Every preview below
            is an Example — Not your data.
          </p>
        </div>

        {/* Horizontal Architectural Tab Rail */}
        <div className="lp5-tab-rail" role="tablist" aria-label="Workspace stages">
          {JOURNEY_STEPS.map((step, idx) => {
            const isSelected = step.key === active;
            return (
              <button
                key={step.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={isSelected ? "lp5-tab-btn is-active" : "lp5-tab-btn"}
                onClick={() => setActive(step.key)}
              >
                <span className="lp5-tab-num">0{idx + 1}</span>
                <span className="lp5-tab-label">{step.tag}</span>
              </button>
            );
          })}
        </div>

        {/* Split Visual + Interactive Stage Panel */}
        <div className="lp5-theater-card" key={active}>
          <div className="lp5-theater-media">
            <img
              src={visual.src}
              alt={visual.alt}
              className="lp5-theater-img"
              width={1080}
              height={810}
              loading="lazy"
            />
            <div className="lp5-theater-img-veil" aria-hidden="true" />
            <div className="lp5-theater-img-badge">
              <span>{visual.tag}</span>
              <p>{visual.caption}</p>
            </div>
          </div>

          <div className="lp5-theater-body">
            <div className="lp5-theater-meta-row">
              <span className="lp5-theater-kicker">{currentStep.tag}</span>
              <span className="lp5-sample-inline">Example · Not your data</span>
            </div>
            <h3 className="lp5-h3">{currentStep.title}</h3>
            <p className="lp5-body">{currentStep.copy}</p>
            <StageLivePreview stage={active} />
          </div>
        </div>
      </div>
    </section>
  );
}

function EditorialStories() {
  return (
    <section className="lp5-section lp5-stories" aria-label="Product walkthrough">
      <div className="lp5-shell lp5-stories-stack">
        {/* Story 1: Resume Evidence Desk */}
        <article className="lp5-story-row">
          <div className="lp5-story-media">
            <img
              src="/landing/visuals/evidence-desk.webp"
              alt="Optical glass magnifier highlighting a line on textured cream resume paper"
              className="lp5-story-img"
              width={1080}
              height={810}
              loading="lazy"
            />
            <div className="lp5-story-float">
              <div className="lp5-float-icon">
                <Target size={15} aria-hidden="true" />
              </div>
              <div>
                <strong>Line-level match trace</strong>
                <span>3 requirements evidenced · 1 honest gap</span>
              </div>
            </div>
          </div>

          <div className="lp5-story-copy">
            <p className="lp5-kicker">01 · Resume Proof</p>
            <h2 className="lp5-h2">See every claim backed by real work.</h2>
            <p className="lp5-body">
              Instead of reducing your background to an opaque percentage, Career Copilot lines up
              each requirement in a job posting against the exact sentence on your resume that
              proves it—and flags what is genuinely missing.
            </p>
            <ul className="lp5-check-list">
              <li>
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>Direct requirement-to-bullet verification with zero black-box scoring</span>
              </li>
              <li>
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>Honest gap detection so you only add skills you actually built</span>
              </li>
            </ul>
            <Link href="/resume-analysis?tab=upload" className="lp5-text-link">
              <span>Upload a resume to try it</span>
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </article>

        {/* Story 2: On-Camera Interview Studio (#practice) */}
        <article id="practice" className="lp5-practice-band" aria-labelledby="practice-heading">
          <div className="lp5-practice-head">
            <div>
              <p className="lp5-kicker lp5-kicker-light">02 · Video Interview Studio</p>
              <h2 id="practice-heading" className="lp5-h2 lp5-h2-light">
                Practise saying what your resume says.
              </h2>
            </div>
            <div className="lp5-practice-aside">
              <p className="lp5-body lp5-body-light">
                Answer realistic role questions on camera. Review your word-by-word transcript with
                Situation, Action, and Result evidence marks—never an arbitrary grade.
              </p>
              <ul className="lp5-practice-points">
                {PRACTICE_POINTS.map(point => (
                  <li key={point}>
                    <Mic size={13} aria-hidden="true" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="lp5-practice-stage">
            <InterviewDemo />
          </div>
        </article>

        {/* Story 3: Study Plan & Growth */}
        <article className="lp5-story-row lp5-story-reverse">
          <div className="lp5-story-media">
            <img
              src="/landing/visuals/growth-plan.webp"
              alt="Ascending linen notebooks and glass prism on warm limestone"
              className="lp5-story-img"
              width={1080}
              height={810}
              loading="lazy"
            />
            <div className="lp5-story-float">
              <div className="lp5-float-icon">
                <Layers size={15} aria-hidden="true" />
              </div>
              <div>
                <strong>Gap-only study sprint</strong>
                <span>Docker multi-stage build · 12 min · Next up</span>
              </div>
            </div>
          </div>

          <div className="lp5-story-copy">
            <p className="lp5-kicker">03 · Targeted Growth</p>
            <h2 className="lp5-h2">Study only what is missing, then track every role.</h2>
            <p className="lp5-body">
              Every missing requirement turns into a compact, practical lesson so your next
              application carries verifiable proof. Keep all saved, applied, and interviewing roles
              organized in one calm workspace.
            </p>
            <ul className="lp5-check-list">
              <li>
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>Focused 12–18 minute modules tied directly to real job gaps</span>
              </li>
              <li>
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>Clean Saved, Applied, and Interviewing role tracker</span>
              </li>
            </ul>
            <Link href="/learning" className="lp5-text-link">
              <span>Explore study plans</span>
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </article>
      </div>
    </section>
  );
}

function RoleTrackExplorer() {
  const [trackId, setTrackId] = useState<(typeof ROLE_TRACKS)[number]["id"]>("eng");
  const track = ROLE_TRACKS.find(t => t.id === trackId) ?? ROLE_TRACKS[0];

  return (
    <section className="lp5-section lp5-tracks" aria-labelledby="tracks-heading">
      <div className="lp5-shell">
        <div className="lp5-tracks-top">
          <div>
            <p className="lp5-kicker">Across Disciplines</p>
            <h2 id="tracks-heading" className="lp5-h2">
              See what Career Copilot uncovers for your track.
            </h2>
          </div>
          <div className="lp5-track-pills" role="tablist" aria-label="Career tracks">
            {ROLE_TRACKS.map(t => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={t.id === trackId}
                className={t.id === trackId ? "lp5-track-pill is-active" : "lp5-track-pill"}
                onClick={() => setTrackId(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="lp5-track-grid" key={track.id}>
          <div className="lp5-track-card">
            <span className="lp5-badge is-match">Evidenced on resume</span>
            <h3>{track.role} · Verified proof</h3>
            <p>{track.proof}</p>
          </div>
          <div className="lp5-track-card">
            <span className="lp5-badge is-gap">Honest gap queued</span>
            <h3>Targeted study module</h3>
            <p>{track.gap}</p>
          </div>
          <div className="lp5-track-card">
            <span className="lp5-badge is-neutral">On-camera rehearsal</span>
            <h3>Likely interview prompt</h3>
            <p>“{track.prompt}”</p>
          </div>
        </div>
      </div>
    </section>
  );
}

function EditorialPrinciples() {
  return (
    <section className="lp5-section lp5-principles" aria-labelledby="principles-heading">
      <div className="lp5-shell lp5-principles-grid">
        <div className="lp5-principles-lead">
          <p className="lp5-kicker">Our Standard</p>
          <h2 id="principles-heading" className="lp5-h2">
            {MANIFESTO_HEADING}
          </h2>
          <p className="lp5-body">
            Hiring decisions belong to teams. Our job is to show the exact line-by-line proof your
            resume already holds—and the concrete gaps worth closing before you apply.
          </p>
        </div>

        <ol className="lp5-principles-list">
          {PROMISES.map((item, idx) => (
            <li key={item.title} className="lp5-principle-item">
              <span className="lp5-principle-num">0{idx + 1}</span>
              <div>
                <h3>{item.title}</h3>
                <p>{item.copy}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function ClosingBanner() {
  return (
    <section className="lp5-section lp5-close-wrap" aria-labelledby="closing-heading">
      <div className="lp5-shell">
        <div className="lp5-close-banner">
          <img
            src="/landing/visuals/hero-workspace.webp"
            alt=""
            aria-hidden="true"
            className="lp5-close-bg"
            width={1080}
            height={810}
            loading="lazy"
          />
          <div className="lp5-close-veil" aria-hidden="true" />
          <div className="lp5-close-content">
            <div className="lp5-close-copy">
              <p className="lp5-kicker lp5-kicker-light">Get Started</p>
              <h2 id="closing-heading" className="lp5-close-title">
                Walk into your next application with proof.
              </h2>
              <p className="lp5-close-sub">
                Create a free account to map your resume against any job post and practise on
                camera.
              </p>
            </div>
            <div className="lp5-close-actions">
              <Button href="/resume-analysis?tab=upload" variant="primary">
                <span>Check my resume</span>
                <ArrowRight size={16} aria-hidden="true" />
              </Button>
              <p className="lp5-close-signin">
                Already have an account? <Link href="/sign-in">Sign in</Link>
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function LandingSections() {
  return (
    <>
      <WorkspaceTheater />
      <EditorialStories />
      <RoleTrackExplorer />
      <EditorialPrinciples />
      <ClosingBanner />
    </>
  );
}
