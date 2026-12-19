import { useEffect, useRef, useState } from "react";

import { HERO_ROLES } from "../landing-data";
import { LandingIcon } from "./landing-icons";
import { Button, KineticText, useReducedMotion } from "./landing-kit";
import { ProofBoardVisual } from "./landing-visuals";

export function HeroBoard({ onPastChange }: { onPastChange?: (past: boolean) => void }) {
  const heroRef = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const [roleIndex, setRoleIndex] = useState(0);
  const [activeIdx, setActiveIdx] = useState(0);
  const [demoRunning, setDemoRunning] = useState(!reduced);
  const [replaySignal, setReplaySignal] = useState(0);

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

  // One automatic demo pass through the 4 requirements (900ms apart), then waits.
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
              href="/resume-analysis?tab=upload"
              variant="primary"
              icon="arrow"
              viewTransitionName="resume-cta"
            >
              Check my resume
            </Button>
            <Button variant="quiet" onClick={handleReplay} icon="spark">
              Replay
            </Button>
          </div>

          <p className="lr-micro">Sample shown. Sign in to try yours.</p>
        </div>

        <div className="lr-hero-board">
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
