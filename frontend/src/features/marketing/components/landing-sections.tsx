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
import { ProductShot, type ShotName } from "./product-shot";

type JourneyStep = {
  stage: string;
  title: string;
  copy: string;
  shot: ShotName;
  alt: string;
};

const journeySteps: JourneyStep[] = [
  {
    stage: "Resume",
    title: "Compare line by line.",
    copy: "Each requirement points at the resume line that proves it.",
    shot: "report",
    alt: "Sample resume analysis report",
  },
  {
    stage: "Interview",
    title: "Practise the explanation.",
    copy: "The report marks situation, action and result. No score.",
    shot: "interview",
    alt: "Sample live interview session",
  },
  {
    stage: "Learn",
    title: "Study what is missing.",
    copy: "A short plan for each gap, so the next application has more proof.",
    shot: "roadmap",
    alt: "Sample learning roadmap",
  },
  {
    stage: "Apply",
    title: "Track the roles you save.",
    copy: "Move saved roles through your own pipeline.",
    shot: "jobs",
    alt: "Sample saved jobs pipeline",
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
    const section = sectionRef.current;
    if (!track || !section) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (typeof matchMedia === "function" && !matchMedia("(min-width: 1024px)").matches) return;
      const rect = track.getBoundingClientRect();
      const span = Math.max(1, rect.height - innerHeight);
      const progress = Math.min(1, Math.max(0, -rect.top / span));
      const index = Math.min(journeySteps.length - 1, Math.floor(progress * journeySteps.length));
      const local = progress * journeySteps.length - index;
      setStep(index);
      track.style.setProperty("--journey", progress.toFixed(4));
      section.style.setProperty("--shift", ((local - 0.5) * 16).toFixed(2));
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
          copy="Four sample screens from the product. Each one is labelled Sample."
        />
      </div>
      <div className="journey-track" ref={trackRef}>
        <div className="journey-sticky" data-rail-anchor="Interview">
          <div className="lp-frame journey-layout">
            <div className="journey-step-col">
            <ol className="journey-steps" aria-label="Steps">
              {journeySteps.map((item, index) => (
                <li key={item.stage} data-active={index === step} data-done={index <= step}>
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
            </div>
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
                  <figure className="journey-shot">
                    <ProductShot name={item.shot} alt={item.alt} />
                    <SampleBadge />
                  </figure>
                </article>
              ))}
            </div>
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
    <Section className="promise lp-manifesto lp-stage-band" tone="stage" labelledBy="manifesto-title">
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
    className: "lp-bento-report",
    shot: "report" as const,
    alt: "Sample resume analysis report",
    caption: "Resume analysis report",
    detail: "Each requirement is tied to a resume line, or marked not found.",
    anchor: undefined as string | undefined,
  },
  {
    className: "lp-bento-phone",
    shot: "interview-mobile" as const,
    alt: "Sample interview session on a phone",
    caption: "Live interview session",
    detail: "A question, your answer, and evidence marks. No performance score.",
    anchor: undefined,
  },
  {
    className: "lp-bento-jobs",
    shot: "jobs" as const,
    alt: "Sample saved jobs pipeline",
    caption: "Saved jobs pipeline",
    detail: "Roles you save, in the stages you move them through.",
    anchor: "Apply",
  },
  {
    className: "lp-bento-roadmap",
    shot: "roadmap" as const,
    alt: "Sample learning roadmap",
    caption: "Learning roadmap",
    detail: "A study plan for a gap, with lessons you can actually open.",
    anchor: "Learn",
  },
];

function FeaturesSection() {
  return (
    <Section className="features lp-features" labelledBy="features-title">
      <SectionHeader
        titleId="features-title"
        title={<>What you <Highlighter>get.</Highlighter></>}
        copy="Every screen below is a sample from the product, not your data."
      />
      <div className="lp-bento">
        {bento.map(item => (
          <figure key={item.caption} className={"lp-bento-item " + item.className} tabIndex={0} role="group" aria-label={item.caption} data-rail-anchor={item.anchor}>
            <ProductShot name={item.shot} alt={item.alt} />
            <figcaption>
              <span className="lp-bento-caption">{item.caption}</span>
              <span className="lp-bento-detail">{item.detail}</span>
            </figcaption>
            <SampleBadge />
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
          copy="Create an account, then sign in to check your resume against a real job post."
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
