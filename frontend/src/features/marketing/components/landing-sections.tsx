import { useEffect, useRef, useState } from "react";

import { Link } from "@/shared/ui/router-link";
import { InterviewDemo } from "./interview-demo";
import { LandingIcon, type LandingIconName } from "./landing-icons";
import {
  Button,
  Highlighter,
  KineticText,
  Reveal,
  Section,
  SectionHeader,
  Stage,
  useReducedMotion,
} from "./landing-kit";
import {
  ClosingArtworkVisual,
  EvidenceVsVerdictVisual,
  InterviewSceneVisual,
  PipelineVisual,
  ProfileCardVisual,
  ReadinessVisual,
  ReportSheetVisual,
  RoadmapVisual,
} from "./landing-visuals";

const STORY_CHAPTERS: Array<{
  key: "resume" | "interview" | "learn" | "apply";
  label: string;
  line: string;
  icon: LandingIconName;
}> = [
  { key: "resume", label: "Resume", line: "Proof, line by line.", icon: "document" },
  { key: "interview", label: "Interview", line: "Practise the explanation.", icon: "camera" },
  { key: "learn", label: "Learn", line: "Study what is missing.", icon: "route" },
  { key: "apply", label: "Apply", line: "Track every role.", icon: "briefcase" },
];

const PRACTICE_LABELS: Array<{ label: string; icon: LandingIconName }> = [
  { label: "Camera check", icon: "camera" },
  { label: "Live captions", icon: "wave" },
  { label: "Evidence marks", icon: "check" },
];

const MANIFESTO_STATEMENTS: Array<{ text: string; icon: LandingIconName }> = [
  { text: "Readiness is not a chance of being hired.", icon: "check" },
  { text: "Missing means not found, not failed.", icon: "dash-missing" },
  { text: "Interview reports show evidence, not scores.", icon: "eye" },
];

const FAQ_ITEMS = [
  {
    q: "Does Career Copilot predict whether I will be hired?",
    a: "No. It maps job requirements to exact lines on your resume and flags what is not found. Hiring decisions always belong to teams.",
  },
  {
    q: "How does the readiness summary work?",
    a: "Readiness combines three real preparation areas: Profile (20%), Resume evidence (40%), and Interview practice (40%). It summarizes progress, never a hiring probability.",
  },
  {
    q: "Are the people in the interview preview real users?",
    a: "No. Every preview on this page uses labelled sample data and AI-generated interview candidates. Your own sessions stay private inside your account.",
  },
  {
    q: "Is my profile public by default?",
    a: "No. Your workspace stays private until you explicitly switch your public profile to published in settings.",
  },
] as const;

/* ============================================================================
   1. Pinned 300vh Story Stage (#system) — V3, V4, V5, V6 scrubbed by scroll
   ============================================================================ */
function StorySection() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [progress, setProgress] = useState(reduced ? 1 : 0);
  const [manualIdx, setManualIdx] = useState<number | null>(null);

  useEffect(() => {
    if (reduced) {
      setProgress(1);
      return;
    }
    const el = wrapRef.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const rect = el.getBoundingClientRect();
      const total = Math.max(1, el.offsetHeight - window.innerHeight);
      const scrolled = Math.min(total, Math.max(0, -rect.top));
      setProgress(scrolled / total);
      setManualIdx(null);
    };
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, [reduced]);

  const activeIdx = manualIdx ?? Math.min(3, Math.floor(progress * 4));
  const chapterProgress =
    manualIdx !== null
      ? 1
      : Math.min(1, Math.max(0, (progress - activeIdx * 0.25) / 0.25));

  const renderVisual = (idx: number, p: number) => {
    if (idx === 0) return <ReportSheetVisual progress={p} />;
    if (idx === 1) return <InterviewSceneVisual progress={p} playing={!reduced} />;
    if (idx === 2) return <RoadmapVisual progress={p} />;
    return <PipelineVisual progress={p} />;
  };

  return (
    <Section id="system" dataSection="story" className="lr-story-section">
      {/* Desktop pinned scroll-scrubbed stage */}
      <div ref={wrapRef} className="lr-story-pin-wrap">
        <div className="lr-story-sticky">
          <SectionHeader
            headingId="system-heading"
            heading={
              <>
                From <Highlighter>resume</Highlighter> to application.
              </>
            }
          />

          <div className="lr-story-grid">
            <div className="lr-story-chapters">
              <div className="lr-story-rail" aria-hidden="true">
                <div
                  className="lr-story-rail-fill"
                  style={{ transform: `scaleY(${Math.max(0.08, (activeIdx + 1) / 4)})` }}
                />
              </div>
              <div className="lr-story-list" role="tablist" aria-label="Workspace stages">
                {STORY_CHAPTERS.map((ch, idx) => {
                  const isActive = idx === activeIdx;
                  return (
                    <button
                      key={ch.key}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={isActive ? "lr-chapter-btn is-active" : "lr-chapter-btn"}
                      onClick={() => setManualIdx(idx)}
                    >
                      <span className="lr-chapter-icon">
                        <LandingIcon name={ch.icon} size={20} />
                      </span>
                      <span className="lr-chapter-text">
                        <strong>{ch.label}</strong>
                        <span>{ch.line}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lr-story-stage" key={activeIdx}>
              {renderVisual(activeIdx, Math.max(0.2, chapterProgress))}
            </div>
          </div>
        </div>
      </div>

      {/* Mobile stacked chapters */}
      <div className="lr-story-mobile">
        <SectionHeader
          heading={
            <>
              From <Highlighter>resume</Highlighter> to application.
            </>
          }
        />
        <div className="lr-story-mobile-tabs" role="tablist" aria-label="Product chapters">
          {STORY_CHAPTERS.map((ch, idx) => (
            <button
              key={ch.key}
              type="button"
              role="tab"
              aria-selected={activeIdx === idx}
              className={`lr-mobile-tab${activeIdx === idx ? " is-active" : ""}`}
              onClick={() => setManualIdx(idx)}
            >
              <LandingIcon name={ch.icon} size={16} />
              <span>{ch.label}</span>
            </button>
          ))}
        </div>
        <div className="lr-story-mobile-item" role="tabpanel">
          <div className="lr-chapter-mobile-head">
            <span className="lr-chapter-icon">
              <LandingIcon name={STORY_CHAPTERS[activeIdx].icon} size={20} />
            </span>
            <div>
              <h3>{STORY_CHAPTERS[activeIdx].label}</h3>
              <p>{STORY_CHAPTERS[activeIdx].line}</p>
            </div>
          </div>
          {renderVisual(activeIdx, 1)}
        </div>
      </div>
    </Section>
  );
}

/* ============================================================================
   2. Evidence vs Verdict Band (V9) — Scroll-scrubbed, <= 20 words
   ============================================================================ */
function EvidenceVsVerdictSection() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [progress, setProgress] = useState(reduced ? 1 : 0.3);

  useEffect(() => {
    if (reduced) {
      setProgress(1);
      return;
    }
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || 900;
      const p = Math.min(1, Math.max(0, (vh * 0.85 - r.top) / (vh * 0.55)));
      setProgress(p);
    };
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, [reduced]);

  return (
    <Section dataSection="evidence-vs-verdict" className="lr-v9-section">
      <div ref={ref}>
        <SectionHeader
          align="center"
          heading={
            <>
              A score hides the work. <Highlighter>Proof</Highlighter> shows it.
            </>
          }
        />
        <EvidenceVsVerdictVisual progress={progress} />
      </div>
    </Section>
  );
}

/* ============================================================================
   3. Practice Stage (#practice) — InterviewDemo + 3 icon labels + curtain
   ============================================================================ */
function PracticeSection() {
  return (
    <Stage id="practice" dataSection="practice" className="lr-practice-stage">
      <div className="lr-practice-top">
        <SectionHeader
          headingId="practice-heading"
          heading={
            <>
              Practise saying what your <Highlighter>resume</Highlighter> says.
            </>
          }
          line="Answer on camera or by typing. Evidence only, no score."
        />

        <ul className="lr-icon-pills" aria-label="Practice highlights">
          {PRACTICE_LABELS.map(item => (
            <li key={item.label} className="lr-icon-pill">
              <LandingIcon name={item.icon} size={18} />
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="lr-practice-film">
        <InterviewDemo />
        <p className="lr-ai-note">Sample · AI-generated people. Not your data.</p>
      </div>
    </Stage>
  );
}

/* ============================================================================
   4. Readiness & Profile (V7 + V8 side by side)
   ============================================================================ */
function ReadinessAndProfileSection() {
  return (
    <Section dataSection="readiness-profile" className="lr-dual-section">
      <div className="lr-dual-grid">
        <Reveal className="lr-dual-col">
          <h2 className="lr-dual-title">
            <LandingIcon name="spark" size={22} />
            <span>Readiness breakdown.</span>
          </h2>
          <ReadinessVisual progress={1} />
        </Reveal>

        <Reveal delay={90} className="lr-dual-col">
          <h2 className="lr-dual-title">
            <LandingIcon name="eye" size={22} />
            <span>Public profile.</span>
          </h2>
          <ProfileCardVisual />
        </Reveal>
      </div>
    </Section>
  );
}

/* ============================================================================
   5. Manifesto — 96-124px scroll-brightening words + 3 crisp statements
   ============================================================================ */
function ManifestoSection() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [progress, setProgress] = useState(reduced ? 1 : 0.25);

  const words = ["We", "show", "the", "evidence.", "Not", "a", "verdict."];

  useEffect(() => {
    if (reduced) {
      setProgress(1);
      return;
    }
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || 900;
      const p = Math.min(1, Math.max(0, (vh * 0.88 - r.top) / (vh * 0.55)));
      setProgress(p);
    };
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, [reduced]);

  return (
    <Section dataSection="manifesto" className="lr-manifesto-section">
      <div ref={ref} className="lr-manifesto-inner">
        <h2
          className="lr-manifesto-display"
          aria-label="We show the evidence. Not a verdict."
        >
          {words.map((w, i) => {
            const lit = reduced || progress >= i / words.length;
            const isEvidence = w.toLowerCase().startsWith("evidence");
            return (
              <span
                key={`${w}-${i}`}
                aria-hidden="true"
                className={lit ? "lr-m-word is-lit" : "lr-m-word"}
              >
                {isEvidence ? <Highlighter active={lit}>{w}</Highlighter> : w}
                {i < words.length - 1 ? " " : ""}
              </span>
            );
          })}
        </h2>

        <ul className="lr-manifesto-list">
          {MANIFESTO_STATEMENTS.map(stmt => (
            <li key={stmt.text} className="lr-manifesto-item">
              <span className="lr-manifesto-icon">
                <LandingIcon name={stmt.icon} size={20} />
              </span>
              <span>{stmt.text}</span>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

/* ============================================================================
   6. FAQ — 4 collapsed items, verified answers <= 30 words
   ============================================================================ */
function FaqSection() {
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  return (
    <Section dataSection="faq" dataFaq className="lr-faq-section">
      <SectionHeader heading="Common questions." />
      <div className="lr-faq-list">
        {FAQ_ITEMS.map((item, idx) => {
          const isOpen = openIdx === idx;
          return (
            <div key={item.q} className={isOpen ? "lr-faq-item is-open" : "lr-faq-item"}>
              <button
                type="button"
                className="lr-faq-trigger"
                aria-expanded={isOpen}
                onClick={() => setOpenIdx(isOpen ? null : idx)}
              >
                <span>{item.q}</span>
                <span className="lr-faq-plus" aria-hidden="true">
                  {isOpen ? "−" : "+"}
                </span>
              </button>
              {isOpen ? <p className="lr-faq-answer">{item.a}</p> : null}
            </div>
          );
        })}
      </div>
    </Section>
  );
}

/* ============================================================================
   7. Closing Stage — V12 fanned resume artwork + giant kinetic headline + magnetic CTA
   ============================================================================ */
function ClosingSection() {
  return (
    <Stage dataSection="closing" className="lr-closing-stage">
      <div className="lr-closing-inner">
        <ClosingArtworkVisual settled />
        <div className="lr-closing-content">
          <KineticText
            as="h2"
            text="Know your fit. Show up ready."
            mode="words"
            className="lr-closing-title"
          />
          <div className="lr-closing-actions">
            <Button
              href="/resume-analysis?tab=upload"
              variant="primary"
              icon="arrow"
              magnetic
            >
              Check my resume
            </Button>
          </div>
          <p className="lr-closing-line">
            Create an account, then <Link href="/sign-in">sign in</Link>.
          </p>
        </div>
      </div>
    </Stage>
  );
}

export function LandingSections() {
  return (
    <>
      <StorySection />
      <EvidenceVsVerdictSection />
      <PracticeSection />
      <ReadinessAndProfileSection />
      <ManifestoSection />
      <FaqSection />
      <ClosingSection />
    </>
  );
}
