import { useEffect, useRef, useState } from "react";
import { Link } from "@/shared/ui/router-link";
import { InterviewDemo } from "./interview-demo";
import {
  Button,
  Highlighter,
  ProofNode,
  SampleBadge,
  Section,
  SectionHeader,
} from "./landing-kit";

type JourneyStep = {
  stage: string;
  title: string;
  copy: string;
};

const journeySteps: JourneyStep[] = [
  {
    stage: "Resume",
    title: "Compare line by line.",
    copy: "Each requirement points at the resume line that proves it.",
  },
  {
    stage: "Interview",
    title: "Practise the explanation.",
    copy: "The report marks situation, action and result. No score.",
  },
  {
    stage: "Learn",
    title: "Study what is missing.",
    copy: "A short plan for each gap, so the next application has more proof.",
  },
  {
    stage: "Apply",
    title: "Track the roles you save.",
    copy: "Move saved roles through your own pipeline.",
  },
];

function ResumeMiniature() {
  return (
    <div className="view view-resume-map" aria-hidden="true">
      <div className="view-meta-bar">
        <span className="view-meta-title">AI Engineer · Requirement map</span>
        <span className="view-meta-pill">3 of 4 evidenced</span>
      </div>
      <div className="view-proof-line" data-found="true">
        <span className="view-req">Python</span>
        <span className="view-connector" />
        <span className="view-resume">Built Python services for document processing.</span>
      </div>
      <div className="view-proof-line" data-found="true">
        <span className="view-req">FastAPI</span>
        <span className="view-connector" />
        <span className="view-resume">Developed FastAPI endpoints for search.</span>
      </div>
      <div className="view-proof-line" data-found="true">
        <span className="view-req">RAG</span>
        <span className="view-connector" />
        <span className="view-resume">Implemented a RAG workflow for internal search.</span>
      </div>
      <div className="view-proof-line" data-found="false">
        <span className="view-req">Docker</span>
        <span className="view-connector" />
        <span className="view-resume">Not found yet — add only if you can point to real work.</span>
      </div>
    </div>
  );
}

function InterviewMiniature() {
  return (
    <div className="view view-interview" aria-hidden="true">
      <div className="view-meta-bar">
        <span className="view-meta-title">Live practice · Evidence review</span>
        <span className="view-meta-pill">No score</span>
      </div>
      <p className="view-question">“Walk me through a search feature you shipped.”</p>
      <div className="lp-wave" aria-hidden="true">
        <i /><i /><i /><i /><i /><i /><i /><i />
      </div>
      <p className="view-answer">
        The internal search was slow, so I shipped a <mark>FastAPI</mark> service that retrieves the matching documents in under 200ms.
      </p>
      <div className="view-row">
        <span className="lp-chip" data-tone="confirmed">Situation</span>
        <span className="lp-chip" data-tone="confirmed">Action</span>
        <span className="lp-chip" data-tone="confirmed">Result</span>
      </div>
    </div>
  );
}

function LearnMiniature() {
  return (
    <div className="view view-learn" aria-hidden="true">
      <div className="view-road-head">
        <strong>Docker · Gap study plan</strong>
        <span className="view-meta-pill">2 of 3 done</span>
      </div>
      <ol className="view-steps">
        <li data-done="true">
          <span className="view-step-dot">✓</span>
          <span className="view-step-text">Write a multi-stage Dockerfile for the FastAPI service</span>
          <span className="view-step-time">12m</span>
        </li>
        <li data-done="true">
          <span className="view-step-dot">✓</span>
          <span className="view-step-text">Run and verify the container locally with compose</span>
          <span className="view-step-time">18m</span>
        </li>
        <li data-done="false">
          <span className="view-step-dot">3</span>
          <span className="view-step-text">Add the verified project bullet to your resume</span>
          <span className="view-step-time">Next</span>
        </li>
      </ol>
    </div>
  );
}

function JobsMiniature() {
  return (
    <div className="view view-jobs" aria-hidden="true">
      <div className="view-column">
        <span className="view-label">Saved</span>
        <div className="view-job">
          <strong>AI Engineer</strong>
          <span>Northstar Labs</span>
          <em>Bengaluru · Hybrid</em>
        </div>
        <div className="view-job">
          <strong>Backend Intern</strong>
          <span>Kiteworks</span>
          <em>Remote</em>
        </div>
      </div>
      <div className="view-column">
        <span className="view-label">Applied</span>
        <div className="view-job" data-active="true">
          <strong>Data Analyst</strong>
          <span>Harbor Systems</span>
          <em>Hyderabad · On-site</em>
        </div>
      </div>
      <div className="view-column">
        <span className="view-label">Interviewing</span>
        <div className="view-job" data-confirmed="true">
          <strong>Growth Analyst</strong>
          <span>Fieldnote</span>
          <em>Round 1 · Thu</em>
        </div>
      </div>
    </div>
  );
}

function StageMiniature({ stage }: { stage: string }) {
  if (stage === "Interview") return <InterviewMiniature />;
  if (stage === "Learn") return <LearnMiniature />;
  if (stage === "Apply") return <JobsMiniature />;
  return <ResumeMiniature />;
}

function Journey() {
  const sectionRef = useRef<HTMLElement>(null);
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
    const section = sectionRef.current;
    if (!section) return;
    section.style.setProperty("--journey", ((step + 1) / journeySteps.length).toFixed(4));
  }, [step]);

  useEffect(() => {
    if (reduced) return;
    const section = sectionRef.current;
    if (!section) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (typeof matchMedia === "function" && !matchMedia("(min-width: 1024px)").matches) return;
      const buttons = [...section.querySelectorAll<HTMLElement>(".journey-steps li")];
      if (!buttons.length) return;
      const mark = 160;
      let next = 0;
      buttons.forEach((button, index) => {
        if (button.getBoundingClientRect().top <= mark) next = index;
      });
      setStep(next);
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
      className="lp-journey lp-section"
      aria-labelledby="journey-title"
      data-reduced={reduced}
      data-step={step}
    >
      <div className="lp-frame">
        <SectionHeader
          titleId="journey-title"
          node="Interview"
          title={<>From resume to <Highlighter>application.</Highlighter></>}
          copy="Four samples. Each one is labelled Sample. Not your data."
        />
        <div className="journey-layout">
          <div className="journey-step-col">
            <ol className="journey-steps" aria-label="Steps">
              {journeySteps.map((item, index) => (
                <li key={item.stage} data-active={index === step} data-done={index <= step}>
                  <button
                    type="button"
                    onClick={() => setStep(index)}
                    aria-current={index === step ? "step" : undefined}
                  >
                    <ProofNode label={item.stage} />
                    <span className="journey-step-title">{item.title}</span>
                    <span className="journey-step-copy">{item.copy}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
          <div className="journey-scenes" data-rail-anchor="Interview">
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
                <figure className="journey-shot">
                  <div className="journey-shot-bar">
                    <span className="journey-shot-stage">{item.stage}</span>
                    <SampleBadge />
                  </div>
                  <StageMiniature stage={item.stage} />
                </figure>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function PracticeSection() {
  return (
    <Section id="practice" labelledBy="practice-title" tone="stage" className="lp-practice lp-stage-band">
      <div className="lp-practice-grid">
        <div className="lp-practice-copy">
          <SectionHeader
            titleId="practice-title"
            node="Practice"
            title={<>Practise saying what your <Highlighter>resume</Highlighter> says.</>}
            copy="Answer a realistic question on camera. The session report marks where you gave a situation, an action and a result. It shows evidence only, with no performance score."
          />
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

const manifestoWords = "We show the evidence. Not a verdict.".split(" ");

function DrawIcon({ kind }: { kind: "strike" | "tick" }) {
  if (kind === "tick") {
    return (
      <svg className="lp-icon-draw" viewBox="0 0 40 40" aria-hidden="true">
        <path d="M8 21 L17 30 L33 11" pathLength="1" />
      </svg>
    );
  }
  return (
    <svg className="lp-icon-draw" viewBox="0 0 40 40" aria-hidden="true">
      <path d="M7 20 H33" pathLength="1" />
      <path d="M10 14 H30" pathLength="1" />
    </svg>
  );
}

function ManifestoSection() {
  return (
    <Section className="promise lp-manifesto" tone="canvas" labelledBy="manifesto-title">
      <div className="lp-manifesto-stage">
        <SectionHeader
          titleId="manifesto-title"
          className="lp-manifesto-head"
          ariaLabel="We show the evidence. Not a verdict."
          title={
            <>
              {manifestoWords.map((word, index) => (
                <span key={`${word}-${index}`} aria-hidden="true" className="lp-word" style={{ "--i": index } as React.CSSProperties}>
                  {word === "evidence." ? <Highlighter>evidence.</Highlighter> : word}{" "}
                </span>
              ))}
            </>
          }
        />
      </div>
      <ul className="lp-honest">
        <li>
          <DrawIcon kind="strike" />
          <h3>Readiness is not a chance of being hired.</h3>
          <p>We show what your resume supports today. Hiring depends on the team, the role and the conversation.</p>
        </li>
        <li>
          <DrawIcon kind="strike" />
          <h3>Missing means not found, not a judgement.</h3>
          <p>If a requirement has no matching line, the skill may still be yours. Add it only when you can point to work you did.</p>
        </li>
        <li>
          <DrawIcon kind="tick" />
          <h3>Interview reports show evidence only.</h3>
          <p>See where your answer gave a situation, an action and a result. No pass mark, no performance score.</p>
        </li>
      </ul>
    </Section>
  );
}

const bento = [
  {
    className: "lp-bento-report lp-feature",
    caption: "Resume evidence",
    detail: "Each requirement is tied to a resume line, or marked not found.",
    anchor: "Resume" as string | undefined,
    stage: "Resume",
  },
  {
    className: "lp-bento-phone lp-feature",
    caption: "Live interview",
    detail: "A question, your answer, and evidence marks. No performance score.",
    anchor: undefined,
    stage: "Interview",
  },
  {
    className: "lp-bento-roadmap lp-feature",
    caption: "Gap study plan",
    detail: "A study plan for a gap, with lessons you can actually open.",
    anchor: "Learn",
    stage: "Learn",
  },
  {
    className: "lp-bento-jobs lp-feature",
    caption: "Saved jobs",
    detail: "Roles you save, in the stages you move them through.",
    anchor: "Apply",
    stage: "Apply",
  },
];

function FeaturesSection() {
  return (
    <Section className="features lp-features" labelledBy="features-title">
      <SectionHeader
        titleId="features-title"
        title={<>What you <Highlighter>get.</Highlighter></>}
        copy="Every preview below is a sample. Not your data."
      />
      <div className="lp-bento">
        {bento.map(item => (
          <figure key={item.caption} className={"lp-bento-item " + item.className} tabIndex={0} role="group" aria-label={item.caption} data-rail-anchor={item.anchor}>
            <figcaption>
              <span className="lp-bento-caption">{item.caption}</span>
              <SampleBadge />
            </figcaption>
            <div className="lp-bento-stage">
              <StageMiniature stage={item.stage} />
            </div>
            <p className="lp-bento-detail">{item.detail}</p>
          </figure>
        ))}
      </div>
      <div className="lp-features-foot">
        <Link className="lp-text-action" href="/resume-analysis?tab=upload">
          Sign in to upload a resume
        </Link>
      </div>
    </Section>
  );
}

const closeWords = "Know your fit.".split(" ");
const closeWordsSecond = "Show up ready.".split(" ");

function CloseSection() {
  return (
    <Section tone="stage" className="lp-close finish lp-stage-band" labelledBy="close-title">
      <div className="lp-close-inner">
        <SectionHeader
          titleId="close-title"
          ariaLabel="Know your fit. Show up ready."
          className="lp-close-head"
          title={
            <>
              <span className="lp-close-line">
                {closeWords.map((word, index) => (
                  <span key={word} aria-hidden="true" className="lp-word" style={{ "--i": index } as React.CSSProperties}>
                    {word === "fit." ? <Highlighter>fit.</Highlighter> : word}{" "}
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
            </>
          }
          copy="Create a free account, then sign in to check your resume against any job post."
        />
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
