import { useEffect, useRef, useState } from "react";

import { HERO_ROLES } from "../landing-data";
import { LandingIcon } from "./landing-icons";
import { Button, KineticText, useReducedMotion } from "./landing-kit";
import { ProofBoardVisual } from "./landing-visuals";

const SAMPLE_LEVELS = ["New grad / Early", "Mid-level", "Senior"];
const SAMPLE_GOALS = ["Check resume gaps", "Practise interview", "Plan what to study"];
const SAMPLE_TIMES = ["15 min today", "This week", "Over a month"];

function TryBeforeSignupModal({
  initialRole,
  onClose,
}: {
  initialRole: number;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  const [roleIdx, setRoleIdx] = useState(initialRole);
  const [level, setLevel] = useState(SAMPLE_LEVELS[0]);
  const [goal, setGoal] = useState(SAMPLE_GOALS[0]);
  const [timeBudget, setTimeBudget] = useState(SAMPLE_TIMES[0]);

  const role = HERO_ROLES[roleIdx] ?? HERO_ROLES[0];
  const found = role.matches.filter(m => m.found);
  const missing = role.matches.filter(m => !m.found);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pct = step === 0 ? 33 : step === 1 ? 66 : 100;

  return (
    <div
      className="tr-try-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Try a sample resume check"
      data-try-flow=""
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="tr-try-card">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
          <span className="tr-block-mono">SAMPLE · STEP {step + 1} OF 3</span>
          <button type="button" className="tr-block-toggle" onClick={onClose} aria-label="Close sample flow">
            Esc
          </button>
        </div>

        <div className="tr-onboard-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="tr-onboard-fill" style={{ width: `${pct}%` }} />
        </div>

        {step === 0 ? (
          <>
            <h2 style={{ margin: 0, fontSize: "28px", letterSpacing: "-0.025em" }}>Pick a sample role.</h2>
            <p style={{ margin: 0, color: "var(--wb-text-secondary)", fontSize: "15px" }}>
              Your choices only pick which sample report to preview. Nothing is stored or sent.
            </p>
            <div className="tr-onboard-chips" role="radiogroup" aria-label="Sample role">
              {HERO_ROLES.map((r, idx) => (
                <button
                  key={r.id}
                  type="button"
                  role="radio"
                  aria-checked={roleIdx === idx}
                  className={`tr-onboard-chip${roleIdx === idx ? " is-picked" : ""}`}
                  onClick={() => setRoleIdx(idx)}
                >
                  {r.label} — {r.jobTitle}
                </button>
              ))}
            </div>
            <div className="tr-onboard-actions">
              <button type="button" className="tr-block-toggle" onClick={onClose}>Cancel</button>
              <button type="button" className="wb-btn-primary" style={{ padding: "12px 22px" }} onClick={() => setStep(1)}>
                Continue →
              </button>
            </div>
          </>
        ) : null}

        {step === 1 ? (
          <>
            <h2 style={{ margin: 0, fontSize: "28px", letterSpacing: "-0.025em" }}>Tailor the sample preview.</h2>
            <div>
              <p className="tr-block-mono" style={{ margin: "0 0 8px" }}>Experience level</p>
              <div className="tr-onboard-chips">
                {SAMPLE_LEVELS.map(v => (
                  <button key={v} type="button" className={`tr-onboard-chip${level === v ? " is-picked" : ""}`} onClick={() => setLevel(v)}>
                    {v}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="tr-block-mono" style={{ margin: "0 0 8px" }}>What you want first</p>
              <div className="tr-onboard-chips">
                {SAMPLE_GOALS.map(v => (
                  <button key={v} type="button" className={`tr-onboard-chip${goal === v ? " is-picked" : ""}`} onClick={() => setGoal(v)}>
                    {v}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="tr-block-mono" style={{ margin: "0 0 8px" }}>Time available</p>
              <div className="tr-onboard-chips">
                {SAMPLE_TIMES.map(v => (
                  <button key={v} type="button" className={`tr-onboard-chip${timeBudget === v ? " is-picked" : ""}`} onClick={() => setTimeBudget(v)}>
                    {v}
                  </button>
                ))}
              </div>
            </div>
            <div className="tr-onboard-actions">
              <button type="button" className="tr-block-toggle" onClick={() => setStep(0)}>← Back</button>
              <button type="button" className="wb-btn-primary" style={{ padding: "12px 22px" }} onClick={() => setStep(2)}>
                Build sample report →
              </button>
            </div>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "12px" }}>
              <h2 style={{ margin: 0, fontSize: "26px", letterSpacing: "-0.025em" }}>Sample report · {role.jobTitle}</h2>
              <span className="tr-block-mono">{found.length} OF {role.matches.length} FOUND</span>
            </div>
            <p style={{ margin: 0, color: "var(--wb-text-secondary)", fontSize: "14px" }}>
              Previewing {level.toLowerCase()} · {goal.toLowerCase()} · {timeBudget.toLowerCase()}.
            </p>
            <div style={{ display: "grid", gap: "10px" }}>
              {role.matches.map(m => (
                <div
                  key={m.term}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "12px",
                    padding: "12px 14px",
                    borderRadius: "12px",
                    border: "1px solid var(--wb-divider)",
                  }}
                >
                  <div>
                    <strong style={{ display: "block", fontSize: "15px" }}>{m.term}</strong>
                    <span style={{ fontSize: "14px", color: "var(--wb-text-secondary)" }}>
                      {m.found ? `${m.before}${m.highlight}${m.after}` : "Not found in sample resume — only add if you did the work."}
                    </span>
                  </div>
                  <span
                    className="tr-block-mono"
                    style={{
                      padding: "4px 10px",
                      borderRadius: "999px",
                      backgroundColor: m.found ? "#19e67a" : "#b07cff",
                      color: "#0a0a0a",
                      fontWeight: 700,
                      flexShrink: 0,
                    }}
                  >
                    {m.found ? "FOUND" : "GAP"}
                  </span>
                </div>
              ))}
            </div>
            <div
              style={{
                padding: "16px",
                borderRadius: "14px",
                border: "1px solid var(--wb-divider)",
                display: "flex",
                flexDirection: "column",
                gap: "12px",
              }}
            >
              <strong style={{ fontSize: "16px" }}>
                This was a sample. Create an account to check your own resume.
              </strong>
              <p style={{ margin: 0, fontSize: "14px", color: "var(--wb-text-secondary)" }}>
                {missing.length} gap item highlighted above. Your choices here were not saved or sent.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
                <a
                  href="/sign-up"
                  className="wb-btn-primary"
                  style={{ padding: "12px 22px", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: "8px" }}
                >
                  Create account →
                </a>
                <a
                  href="/sign-in"
                  className="tr-block-toggle"
                  style={{ padding: "12px 18px", textDecoration: "none", opacity: 1 }}
                >
                  Sign in
                </a>
                <button type="button" className="tr-block-toggle" onClick={() => setStep(0)}>
                  Try another sample
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function HeroBoard({ onPastChange }: { onPastChange?: (past: boolean) => void }) {
  const heroRef = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const [roleIndex, setRoleIndex] = useState(0);
  const [activeIdx, setActiveIdx] = useState(0);
  const [demoRunning, setDemoRunning] = useState(!reduced);
  const [replaySignal, setReplaySignal] = useState(0);
  const [tryOpen, setTryOpen] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });

  const role = HERO_ROLES[roleIndex] ?? HERO_ROLES[0];

  useEffect(() => {
    const el = heroRef.current;
    if (!el || !onPastChange) return;
    const observer = new IntersectionObserver(
      entries => {
        const entry = entries[0];
        if (entry) onPastChange(!entry.isIntersecting);
      },
      { threshold: 0.08 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [onPastChange]);

  useEffect(() => {
    if (!demoRunning || reduced) return;
    let step = 0;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      step += 1;
      if (step >= role.matches.length) {
        setDemoRunning(false);
        window.clearInterval(id);
        return;
      }
      setActiveIdx(step);
    }, 900);
    return () => window.clearInterval(id);
  }, [demoRunning, reduced, role.matches.length, replaySignal]);

  const handleSelectReq = (idx: number) => {
    setDemoRunning(false);
    setActiveIdx(idx);
  };

  const handleRoleChange = (idx: number) => {
    setDemoRunning(false);
    setRoleIndex(idx);
    setActiveIdx(0);
  };

  const handleReplay = () => {
    setActiveIdx(0);
    setReplaySignal(s => s + 1);
    if (!reduced) setDemoRunning(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reduced) return;
    const r = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - r.left) / Math.max(1, r.width) - 0.5;
    const ny = (e.clientY - r.top) / Math.max(1, r.height) - 0.5;
    setTilt({ rx: Number((-ny * 4).toFixed(2)), ry: Number((nx * 4).toFixed(2)) });
  };

  return (
    <section
      ref={heroRef}
      data-surface="canvas"
      data-section="hero"
      className="lr-section lr-canvas lr-hero"
      aria-labelledby="home-hero-title"
    >
      <div className="lr-frame lr-hero-grid">
        <div className="lr-hero-copy">
          <KineticText
            id="home-hero-title"
            as="h1"
            text="What does your resume prove?"
            mode="words"
            weightHover
            className="lr-display"
          />

          <p className="lr-lead">Pick a job. See which line backs each requirement.</p>

          <div className="lr-hero-actions">
            <Button
              variant="primary"
              icon="arrow"
              onClick={() => setTryOpen(true)}
            >
              Check my resume
            </Button>
            <Button variant="quiet" onClick={handleReplay} icon="spark">
              Replay
            </Button>
          </div>

          <p className="lr-micro">Sample shown. Sign in to try yours.</p>
        </div>

        <div
          className="lr-hero-board"
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setTilt({ rx: 0, ry: 0 })}
          style={
            reduced
              ? undefined
              : {
                  transform: `perspective(1200px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
                  transition: "transform 220ms cubic-bezier(0.16, 1, 0.3, 1)",
                }
          }
        >
          <ProofBoardVisual
            roleIndex={roleIndex}
            onRoleChange={handleRoleChange}
            activeIdx={activeIdx}
            onSelectReq={handleSelectReq}
            replaySignal={replaySignal}
          />
        </div>
      </div>

      <a href="#system" className="lr-scroll-cue" aria-label="Scroll to how it works">
        <LandingIcon name="arrow" size={18} />
      </a>

      {tryOpen ? (
        <TryBeforeSignupModal initialRole={roleIndex} onClose={() => setTryOpen(false)} />
      ) : null}
    </section>
  );
}

export function MobileCheckBar({ visible }: { visible: boolean }) {
  const [suppressed, setSuppressed] = useState(false);

  useEffect(() => {
    const check = () => {
      const closing = document.querySelector("[data-section='closing']");
      const footer = document.querySelector("footer");
      const menuOpen = document.querySelector(".lh-sheet[data-open='true'], [aria-modal='true']");
      const activeTag = document.activeElement?.tagName;
      const inputFocused = activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT";
      const inView = (el: Element | null) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.top < window.innerHeight && r.bottom > 0;
      };
      setSuppressed(Boolean(menuOpen || inputFocused || inView(closing) || inView(footer)));
    };
    check();
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("focusin", check);
    window.addEventListener("focusout", check);
    return () => {
      window.removeEventListener("scroll", check);
      window.removeEventListener("focusin", check);
      window.removeEventListener("focusout", check);
    };
  }, []);

  const show = visible && !suppressed;

  return (
    <div className={show ? "lr-mobile-bar is-visible" : "lr-mobile-bar"} aria-hidden={!show}>
      <a
        href="/resume-analysis?tab=upload"
        className="lr-mobile-bar-btn"
        tabIndex={show ? 0 : -1}
      >
        <span>Check my resume</span>
        <LandingIcon name="arrow" size={16} />
      </a>
    </div>
  );
}
