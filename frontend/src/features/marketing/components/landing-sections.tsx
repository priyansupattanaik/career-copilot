import { useEffect, useRef, useState } from "react";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { Link } from "@/shared/ui/router-link";
import { InterviewDemo } from "./interview-demo";
import {
  Button,
  Card,
  Chip,
  ProofNode,
  SampleBadge,
  Section,
  SectionHeader,
} from "./landing-kit";

/* ---------- Journey: four product scenes ---------- */

type JourneyStep = {
  stage: string;
  title: string;
  copy: string;
  view: React.ReactNode;
};

function ResumeReportView() {
  return (
    <div className="view view-report" aria-hidden="true">
      <div className="view-row">
        <Chip tone="confirmed">3 found</Chip>
        <Chip tone="missing">1 not found</Chip>
      </div>
      {[
        ["Python services", "Built Python services for document processing.", true],
        ["FastAPI endpoints", "Developed FastAPI endpoints for search.", true],
        ["RAG workflow", "Implemented a RAG workflow for internal search.", true],
        ["Docker", "Not found in your resume", false],
      ].map(([req, line, found]) => (
        <div className="view-proof-line" key={String(req)} data-found={found}>
          <span className="view-req">{req}</span>
          <span className="view-connector" />
          <span className="view-resume">{line}</span>
        </div>
      ))}
    </div>
  );
}

function InterviewMiniView() {
  const heights = [8, 16, 11, 22, 14, 26, 10, 19, 13, 24, 9, 15];
  return (
    <div className="view view-interview" aria-hidden="true">
      <p className="view-label">Interviewer</p>
      <p className="view-question">“How did you improve search?”</p>
      <div className="lp-wave">
        {heights.map((height, index) => (
          <i key={index} style={{ height }} />
        ))}
      </div>
      <p className="view-label">Example answer</p>
      <p className="view-answer">
        <mark data-mark="situation">In my project, search missed common queries.</mark>{" "}
        <mark data-mark="action">I compared results against a set of sample queries.</mark>{" "}
        <mark data-mark="result">The result was a shorter, clearer result list.</mark>
      </p>
      <div className="view-row">
        <Chip tone="confirmed">Situation</Chip>
        <Chip tone="confirmed">Action</Chip>
        <Chip tone="confirmed">Result</Chip>
      </div>
    </div>
  );
}

function RoadmapView() {
  return (
    <div className="view view-roadmap" aria-hidden="true">
      <div className="view-road-head">
        <strong>Docker basics</strong>
        <span className="lp-caption">Study plan</span>
      </div>
      <ol className="view-steps">
        {[
          ["Read: images and layers", true],
          ["Write a Dockerfile", true],
          ["Build an image", false],
          ["Run a container", false],
        ].map(([label, done], index) => (
          <li key={String(label)} data-done={done} style={{ animationDelay: `${index * 60}ms` }}>
            <span className="view-step-dot">{done ? <CopilotIcon name="check" size={14} /> : null}</span>
            {label}
          </li>
        ))}
      </ol>
    </div>
  );
}

function JobsPipelineView() {
  return (
    <div className="view view-jobs" aria-hidden="true">
      {[
        ["Saved", ["AI Engineer · Sample", "Backend Engineer · Sample"]],
        ["Applied", ["Data Analyst · Sample"]],
        ["Interview", ["Platform Engineer · Sample"]],
      ].map(([column, items], index) => (
        <div className="view-column" key={String(column)} style={{ animationDelay: `${index * 60}ms` }}>
          <p className="view-label">{column}</p>
          {(items as string[]).map(item => (
            <span className="view-job" key={item}>
              {item}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

const journeySteps: JourneyStep[] = [
  {
    stage: "Resume",
    title: "Compare your resume to the job, line by line.",
    copy: "Each requirement points to the resume line that proves it. Gaps are marked not found, not failed.",
    view: <ResumeReportView />,
  },
  {
    stage: "Interview",
    title: "Practise explaining the work behind each claim.",
    copy: "Answer real questions on camera. The report marks where you gave situation, action and result — evidence only, no score.",
    view: <InterviewMiniView />,
  },
  {
    stage: "Learn",
    title: "Follow a plan for the skills that are missing.",
    copy: "A short path of steps for each gap, so the next application has more proof.",
    view: <RoadmapView />,
  },
  {
    stage: "Apply",
    title: "Keep track of the roles you apply to.",
    copy: "Save roles, move them through your pipeline and come back to the next step.",
    view: <JobsPipelineView />,
  },
];

function Journey() {
  const sectionRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [reduced, setReduced] = useState(
    () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(query.matches);
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (reduced) return;
    const track = trackRef.current;
    if (!track) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (typeof matchMedia === "function" && !matchMedia("(min-width: 1024px)").matches) return;
      const rect = track.getBoundingClientRect();
      const span = Math.max(1, rect.height - innerHeight);
      const progress = Math.min(1, Math.max(0, -rect.top / span));
      setStep(Math.min(journeySteps.length - 1, Math.floor(progress * journeySteps.length)));
    };
    const onScroll = () => {
      if (!frame && !document.hidden) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [reduced]);

  useEffect(() => {
    const root = sectionRef.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.intersectionRatio >= 0.4) entry.target.setAttribute("data-seen", "");
        }
      },
      { threshold: 0.4 },
    );
    root.querySelectorAll(".journey-scene").forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <section
      ref={sectionRef as never}
      id="system"
      tabIndex={-1}
      className="lp-journey"
      aria-labelledby="journey-title"
      data-reduced={reduced}
      data-step={step}
    >
      <div className="lp-frame">
        <SectionHeader
          titleId="journey-title"
          node="Interview"
          title="From resume to application."
          copy="Four real product views show the path. Each one is a sample."
        />
      </div>
      <div className="journey-track" ref={trackRef}>
        <div className="journey-sticky" data-rail-anchor="Interview">
          <div className="lp-frame journey-layout">
            <ol className="journey-steps" aria-label="Steps">
              {journeySteps.map((item, index) => (
                <li key={item.stage} data-active={index === step}>
                  <button
                    type="button"
                    onClick={() => {
                      const track = trackRef.current;
                      if (!track || (typeof matchMedia === "function" && !matchMedia("(min-width: 1024px)").matches)) return;
                      const top = track.getBoundingClientRect().top + window.scrollY;
                      const span = Math.max(1, track.offsetHeight - window.innerHeight);
                      window.scrollTo({
                        top: top + ((index + 0.5) / journeySteps.length) * span,
                        behavior: reduced ? "auto" : "smooth",
                      });
                    }}
                    aria-current={index === step ? "step" : undefined}
                  >
                    <ProofNode label={item.stage} />
                    <span className="journey-step-title">{item.title}</span>
                    <span className="journey-step-copy">{item.copy}</span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="journey-scenes">
              {journeySteps.map((item, index) => (
                <article
                  key={item.stage}
                  className="journey-scene"
                  data-index={index}
                  data-active={index === step}
                >
                  <div className="journey-scene-copy">
                    <ProofNode label={item.stage} />
                    <h3>{item.title}</h3>
                    <p>{item.copy}</p>
                  </div>
                  <Card className="journey-card">
                    <header className="journey-card-head">
                      <h3>{item.stage}</h3>
                      <SampleBadge />
                    </header>
                    {item.view}
                  </Card>
                </article>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------- Practice (inverted stage) ---------- */

export function PracticeSection() {
  return (
    <Section
      id="practice"
      labelledBy="practice-title"
      tone="stage"
      className="lp-practice lp-stage-band"
    >
      <div className="lp-practice-grid">
        <div className="lp-practice-copy">
          <ProofNode label="Practice" />
          <h2 id="practice-title" className="lp-h2">
            Practise saying what your resume says.
          </h2>
          <p className="lp-lede">
            Answer a realistic question on camera. The session report marks where you gave a
            situation, an action and a result. It shows evidence only, with no performance score.
          </p>
          <ul className="lp-practice-points">
            <li>
              <i aria-hidden="true" />
              Camera and microphone check before you start
            </li>
            <li>
              <i aria-hidden="true" />
              Word-by-word captions with evidence labels
            </li>
            <li>
              <i aria-hidden="true" />
              A clear review of each answer
            </li>
          </ul>
          <Link href="/mock-interview/preparation" className="lp-text-action">
            Sign in to start a practice interview
          </Link>
          <p className="lp-caption lp-on-stage-caption">
            Sample session with six example candidates. Not a recording of a real user.
          </p>
        </div>
        <InterviewDemo />
      </div>
    </Section>
  );
}

/* ---------- Manifesto: evidence, not a verdict ---------- */

const manifestoWords = "We show the evidence. Not a verdict.".split(" ");

function DrawIcon({ kind }: { kind: "readiness" | "notfound" | "evidence" }) {
  if (kind === "readiness") {
    return (
      <svg className="lp-icon-draw" viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="14" pathLength="1" />
        <path d="M11 29 L29 11" pathLength="1" />
      </svg>
    );
  }
  if (kind === "notfound") {
    return (
      <svg className="lp-icon-draw" viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="17" cy="17" r="9" pathLength="1" />
        <path d="M24 24 L34 34" pathLength="1" />
        <path d="M10 17 H24" pathLength="1" strokeDasharray="0.12 0.12" />
      </svg>
    );
  }
  return (
    <svg className="lp-icon-draw" viewBox="0 0 40 40" aria-hidden="true">
      <rect x="7" y="5" width="26" height="30" rx="3" pathLength="1" />
      <path d="M13 14 H27 M13 20 H27 M13 26 H21" pathLength="1" />
    </svg>
  );
}

function ManifestoSection() {
  return (
    <Section className="promise lp-manifesto" labelledBy="manifesto-title">
      <h2 id="manifesto-title" className="lp-manifesto-title" aria-label="We show the evidence. Not a verdict.">
        {manifestoWords.map((word, index) => (
          <span key={`${word}-${index}`} aria-hidden="true" className="lp-word" style={{ "--i": index } as React.CSSProperties}>
            {word}{" "}
          </span>
        ))}
      </h2>
      <p className="lp-manifesto-lede">
        Career Copilot is built for freshers who want to know what their resume proves. It does
        not score you, rank you or guess your chances.
      </p>
      <ul className="lp-honest">
        <li>
          <DrawIcon kind="readiness" />
          <h3>Readiness is not a chance of being hired.</h3>
          <p>We show what your resume supports today. Hiring depends on the team, the role and the conversation.</p>
        </li>
        <li>
          <DrawIcon kind="notfound" />
          <h3>Missing means not found, not a judgement.</h3>
          <p>If a requirement has no matching line, the skill may still be yours. Add it only when you can point to work you did.</p>
        </li>
        <li>
          <DrawIcon kind="evidence" />
          <h3>Interview reports show evidence only.</h3>
          <p>See where your answer gave a situation, an action and a result. No pass mark, no performance score.</p>
        </li>
      </ul>
    </Section>
  );
}

/* ---------- What you get: asymmetric feature layout ---------- */

function FeaturesSection() {
  return (
    <Section className="features lp-features" labelledBy="features-title">
      <SectionHeader
        titleId="features-title"
        title="What you get."
        copy="Every view below is a sample, not your data. The same views appear once you sign in."
      />
      <div className="lp-feature-grid">
        <Card as="article" className="lp-feature lp-feature-wide">
          <header className="lp-feature-head">
            <h3>Resume match</h3>
            <SampleBadge />
          </header>
          <p>Pick a job post and see which resume lines prove each requirement.</p>
          <div className="loop loop-match" aria-hidden="true">
            <div className="loop-terms">
              <Chip tone="match">Python</Chip>
              <Chip tone="match">FastAPI</Chip>
              <Chip tone="match">RAG</Chip>
              <Chip tone="missing">Docker</Chip>
            </div>
            <p className="loop-line">
              <mark>Python</mark> services for document processing.
            </p>
            <p className="loop-count">3 of 4 requirements found</p>
          </div>
        </Card>

        <Card as="article" className="lp-feature lp-feature-tall">
          <header className="lp-feature-head">
            <h3>Interview practice</h3>
            <SampleBadge />
          </header>
          <p>Rehearse an answer and see where you gave evidence.</p>
          <div className="loop loop-interview" aria-hidden="true">
            <p className="loop-question">“How did you improve search?”</p>
            <div className="lp-wave">
              {[8, 16, 10, 22, 13, 24, 9, 17, 12, 20].map((h, i) => (
                <i key={i} style={{ height: h }} />
              ))}
            </div>
            <div className="loop-tags">
              <Chip tone="confirmed">Situation</Chip>
              <Chip tone="confirmed">Action</Chip>
              <Chip tone="confirmed">Result</Chip>
            </div>
          </div>
        </Card>

        <Card as="article" className="lp-feature lp-feature-learn" data-rail-anchor="Learn">
          <header className="lp-feature-head">
            <h3>Study plan</h3>
            <SampleBadge />
          </header>
          <p>Work through the gaps one step at a time.</p>
          <div className="loop loop-plan" aria-hidden="true">
            <p className="loop-plan-title">Docker basics</p>
            <ol>
              <li data-done="true">Read: images and layers</li>
              <li data-done="true">Write a Dockerfile</li>
              <li>Build an image</li>
            </ol>
          </div>
        </Card>

        <Card as="article" className="lp-feature lp-feature-jobs" data-rail-anchor="Apply">
          <header className="lp-feature-head">
            <h3>Job tracking</h3>
            <SampleBadge />
          </header>
          <p>Save roles and move them through your own pipeline.</p>
          <div className="loop loop-jobs" aria-hidden="true">
            {["Saved", "Applied", "Interview"].map((stage, index) => (
              <div className="loop-stage" key={stage} data-active={index === 0}>
                <span>{stage}</span>
                <Chip tone="neutral">Role · Sample</Chip>
              </div>
            ))}
          </div>
        </Card>
      </div>
      <div className="lp-features-foot">
        <Link className="lp-text-action" href="/resume-analysis?tab=upload">
          Sign in to upload a resume
        </Link>
      </div>
    </Section>
  );
}

/* ---------- Close (second inverted stage) ---------- */

const closeWords = "Know your fit.".split(" ");
const closeWordsSecond = "Show up ready.".split(" ");

function CloseSection() {
  return (
    <Section tone="stage" className="lp-close finish lp-stage-band" labelledBy="close-title">
      <div className="lp-close-inner">
        <h2 id="close-title" className="lp-close-title" aria-label="Know your fit. Show up ready.">
          <span className="lp-close-line">
            {closeWords.map((word, index) => (
              <span key={word} aria-hidden="true" className="lp-word" style={{ "--i": index } as React.CSSProperties}>
                {word}{" "}
              </span>
            ))}
          </span>
          <span className="lp-close-line lp-close-line-two">
            {closeWordsSecond.map((word, index) => (
              <span key={word} aria-hidden="true" className="lp-word" style={{ "--i": index + closeWords.length } as React.CSSProperties}>
                {word}{" "}
              </span>
            ))}
          </span>
        </h2>
        <p className="lp-close-copy">
          Create an account, then sign in to check your resume against a real job post.
        </p>
        <Button href="/sign-up" icon="go" magnetic className="lp-close-cta">
          Check my resume
        </Button>
        <p className="lp-close-account">
          Already have an account? <Link href="/sign-in">Sign in</Link>
        </p>
      </div>
    </Section>
  );
}

export function LandingSections() {
  return (
    <>
      <Journey />
      <PracticeSection />
      <ManifestoSection />
      <FeaturesSection />
      <CloseSection />
    </>
  );
}

export { ManifestoSection, FeaturesSection, CloseSection };
