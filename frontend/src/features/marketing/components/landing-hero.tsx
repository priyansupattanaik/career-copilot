import { useEffect, useRef, useState } from "react";
import { ArrowDownRight, ArrowRight, CheckCircle2, CircleAlert, Sparkles } from "lucide-react";

import { Button } from "./landing-kit";
import { HERO_ROLES, type HeroRole } from "../landing-data";

const PROOF_STRIP = [
  "Line-by-line resume mapping",
  "On-camera STAR rehearsal",
  "Gap-only study plan",
] as const;

const MARQUEE_ITEMS = [
  "01 · Line-by-line resume proof",
  "02 · Honest missing-skill gaps",
  "03 · On-camera STAR interview studio",
  "04 · Word-by-word captions & evidence marks",
  "05 · Targeted gap lessons",
  "06 · Role pipeline tracker",
] as const;

export function HeroBoard({ onPastChange }: { onPastChange?: (past: boolean) => void }) {
  const heroRef = useRef<HTMLElement>(null);
  const [roleIndex, setRoleIndex] = useState(0);
  const [matchIndex, setMatchIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);

  const role: HeroRole = HERO_ROLES[roleIndex] ?? HERO_ROLES[0];
  const activeMatch = role.matches[matchIndex] ?? role.matches[0];
  const matchedCount = role.matches.filter(m => m.found).length;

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
    if (!autoPlay) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      setMatchIndex(prev => (prev + 1) % role.matches.length);
    }, 3400);
    return () => window.clearInterval(id);
  }, [autoPlay, role.matches.length]);

  const handleSelectRole = (idx: number) => {
    setRoleIndex(idx);
    setMatchIndex(0);
    setAutoPlay(true);
  };

  const handleSelectMatch = (idx: number) => {
    setMatchIndex(idx);
    setAutoPlay(false);
  };

  return (
    <>
      <section ref={heroRef} className="lp5-hero" aria-labelledby="home-hero-title">
        <div className="lp5-shell lp5-hero-grid">
          {/* Left Editorial Column */}
          <div className="lp5-hero-copy">
            <div className="lp5-eyebrow">
              <span className="lp5-eyebrow-dot" aria-hidden="true" />
              <span>Career Evidence Workspace</span>
            </div>

            <h1 id="home-hero-title" className="lp5-hero-title">
              <span className="lp5-title-line lp5-line-1">Know what your</span>
              <span className="lp5-title-line lp5-line-2">
                resume <span className="lp5-title-accent">proves</span>
              </span>
              <span className="lp5-title-line lp5-line-3">before you apply.</span>
            </h1>

            <p className="lp5-hero-lead">
              See which exact resume line backs every job requirement, practise explaining your work
              on camera, and spend time only on the skills genuinely missing.
            </p>

            <div className="lp5-hero-actions">
              <Button href="/resume-analysis?tab=upload" variant="primary">
                <span>Check my resume</span>
                <ArrowRight size={16} aria-hidden="true" />
              </Button>
              <a href="#system" className="lp5-ghost-btn">
                <span>See how it works</span>
                <ArrowDownRight size={15} aria-hidden="true" />
              </a>
            </div>

            <ul className="lp5-hero-strip" aria-label="Core capabilities">
              {PROOF_STRIP.map(item => (
                <li key={item}>
                  <Sparkles size={13} aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Right Studio Visual + Blended Motion Overlay */}
          <div className="lp5-hero-stage" aria-label="Interactive sample resume evidence workspace">
            <div className="lp5-hero-photo-frame">
              <img
                src="/landing/visuals/hero-workspace.webp"
                alt="Minimalist desk with laptop, printed resume, and cobalt crystal refraction"
                className="lp5-hero-photo"
                width={1080}
                height={810}
                fetchPriority="high"
              />
              <div className="lp5-hero-photo-veil" aria-hidden="true" />

              {/* Top floating role bar */}
              <div className="lp5-stage-topbar">
                <div className="lp5-role-pills" role="tablist" aria-label="Sample roles">
                  {HERO_ROLES.map((r, i) => (
                    <button
                      key={r.id}
                      type="button"
                      role="tab"
                      aria-selected={i === roleIndex}
                      className={i === roleIndex ? "lp5-role-pill is-active" : "lp5-role-pill"}
                      onClick={() => handleSelectRole(i)}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <span className="lp5-sample-pill">Example · Not your data</span>
              </div>

              {/* Bottom frosted interactive evidence trace card */}
              <div className="lp5-trace-card">
                <div className="lp5-trace-head">
                  <div className="lp5-trace-meta">
                    <span className="lp5-live-pulse" aria-hidden="true" />
                    <span className="lp5-trace-role">{role.jobTitle}</span>
                  </div>
                  <span className="lp5-trace-count">
                    {matchedCount} of {role.matches.length} evidenced
                  </span>
                </div>

                {/* Requirement selector chips */}
                <div className="lp5-req-row" role="tablist" aria-label="Job requirements">
                  {role.matches.map((m, idx) => {
                    const isActive = idx === matchIndex;
                    return (
                      <button
                        key={m.term}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        className={[
                          "lp5-req-chip",
                          isActive ? "is-active" : "",
                          !m.found ? "is-gap" : "is-match",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        onClick={() => handleSelectMatch(idx)}
                      >
                        {!m.found ? (
                          <CircleAlert size={13} aria-hidden="true" />
                        ) : (
                          <CheckCircle2 size={13} aria-hidden="true" />
                        )}
                        <span>{m.term}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Animated connector + matched resume evidence */}
                <div className="lp5-trace-body" key={`${role.id}-${activeMatch.term}`}>
                  <div className="lp5-trace-beam" aria-hidden="true">
                    <svg viewBox="0 0 24 34" width="24" height="34" fill="none">
                      <path
                        d="M12 2 V30"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeDasharray="3 3"
                        className="lp5-beam-path"
                      />
                      <circle cx="12" cy="4" r="3" fill="currentColor" />
                      <circle cx="12" cy="30" r="3" fill="currentColor" />
                    </svg>
                  </div>
                  <div className="lp5-trace-detail">
                    <div className="lp5-trace-status-row">
                      <span className={!activeMatch.found ? "lp5-badge is-gap" : "lp5-badge is-match"}>
                        {!activeMatch.found ? "Honest gap" : "Resume proof"}
                      </span>
                      <span className="lp5-trace-note">{activeMatch.verdict}</span>
                    </div>
                    <p className="lp5-trace-line">
                      {!activeMatch.found
                        ? `No resume line names ${activeMatch.term} yet — added directly to your gap study plan.`
                        : `${activeMatch.before}${activeMatch.highlight}${activeMatch.after}`}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Kinetic Capability Ribbon */}
      <div className="lp5-marquee" aria-label="Workspace capabilities">
        <div className="lp5-marquee-track">
          {[0, 1].map(loop => (
            <div className="lp5-marquee-group" key={loop} aria-hidden={loop === 1}>
              {MARQUEE_ITEMS.map(item => (
                <span className="lp5-marquee-item" key={`${loop}-${item}`}>
                  {item}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

export function MobileCheckBar({ visible }: { visible: boolean }) {
  return (
    <div className={visible ? "lp5-mobile-bar is-visible" : "lp5-mobile-bar"} aria-hidden={!visible}>
      <a
        href="/resume-analysis?tab=upload"
        className="lp5-mobile-bar-link"
        tabIndex={visible ? 0 : -1}
      >
        <span>Check my resume</span>
        <ArrowRight size={15} aria-hidden="true" />
      </a>
    </div>
  );
}
