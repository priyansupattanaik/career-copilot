import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "@/shared/ui/router-link";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { HERO_ROLES, type HeroRole } from "../landing-data";
import { KineticWords, MagneticButton, SampleTag } from "./landing-kit";

type TraceGeometry = { width: number; height: number; x1: number; y1: number; x2: number; y2: number };

const PIPELINE_NODES = [
  { icon: "resume" as const, title: "Resume Evidence", detail: "Line-to-requirement proof" },
  { icon: "interview" as const, title: "Interview Studio", detail: "Live STAR camera feedback" },
  { icon: "learning" as const, title: "Gap Study Plan", detail: "Lessons only for real gaps" },
  { icon: "jobs" as const, title: "Job Pipeline", detail: "Track saved & active roles" },
];

export function HeroBoard({ onPastChange }: { onPastChange: (past: boolean) => void }) {
  const [roleIndex, setRoleIndex] = useState(0);
  const [active, setActive] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [playing, setPlaying] = useState(true);
  const [trace, setTrace] = useState<TraceGeometry | null>(null);
  const [inView, setInView] = useState(true);

  const heroRef = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const termRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const lineRefs = useRef<(HTMLLIElement | null)[]>([]);

  const role: HeroRole = HERO_ROLES[roleIndex];
  const shown = hover ?? active;
  const shownMatch = role.matches[shown];
  const evidencedCount = role.matches.filter((m) => m.found).length;

  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setInView(entry.isIntersecting);
        onPastChange(!entry.isIntersecting && entry.boundingClientRect.top < 0);
      },
      { threshold: 0.08 },
    );
    observer.observe(hero);
    return () => observer.disconnect();
  }, [onPastChange]);

  useEffect(() => {
    if (!playing || !inView || hover !== null) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      setActive((prev) => (prev + 1) % role.matches.length);
    }, 2600);
    return () => window.clearInterval(id);
  }, [playing, inView, hover, role.matches.length]);

  useLayoutEffect(() => {
    const measure = () => {
      const board = boardRef.current;
      const from = termRefs.current[shown];
      const to = lineRefs.current[shown];
      if (!board || !from || !to) {
        setTrace(null);
        return;
      }
      const b = board.getBoundingClientRect();
      const f = from.getBoundingClientRect();
      const t = to.getBoundingClientRect();
      if (!b.width || !f.width || !t.width) {
        setTrace(null);
        return;
      }
      setTrace({
        width: b.width,
        height: b.height,
        x1: f.right - b.left + 8,
        y1: f.top + f.height / 2 - b.top,
        x2: t.left - b.left - 8,
        y2: t.top + t.height / 2 - b.top,
      });
    };
    measure();
    window.addEventListener("resize", measure);
    const raf = window.requestAnimationFrame(measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.cancelAnimationFrame(raf);
    };
  }, [shown, roleIndex]);

  function selectRole(nextIndex: number) {
    setRoleIndex(nextIndex);
    setActive(0);
    setHover(null);
    setPlaying(true);
  }

  function replayTrace() {
    setHover(null);
    setActive(0);
    setPlaying(true);
  }

  const curvePath = trace
    ? `M ${trace.x1} ${trace.y1} C ${trace.x1 + (trace.x2 - trace.x1) * 0.48} ${trace.y1}, ${trace.x1 + (trace.x2 - trace.x1) * 0.52} ${trace.y2}, ${trace.x2} ${trace.y2}`
    : "";

  return (
    <section ref={heroRef} className="lp-hero lp-hero-v3" aria-labelledby="home-hero-title">
      {/* Architectural ambient grid & top spotlight */}
      <div className="lp-hero-v3-bg" aria-hidden="true">
        <div className="lp-hero-v3-grid" />
        <div className="lp-hero-v3-glow" />
      </div>

      <div className="lp-frame lp-hero-v3-frame">
        {/* Centered kinetic display hero */}
        <div className="lp-hero-v3-head">
          <h1 id="home-hero-title" className="lp-hero-v3-title">
            <span className="lp-hero-v3-line-one"><KineticWords text="What does your" /></span>
            <span className="lp-hero-v3-accent-line">
              <KineticWords text="resume prove?" start={3} />
              <svg className="lp-hero-v3-underline" viewBox="0 0 360 18" fill="none" aria-hidden="true">
                <path
                  d="M4 13.5C92 4.5 248 2.5 356 12"
                  stroke="currentColor"
                  strokeWidth="4.2"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          </h1>

          <p className="lp-hero-v3-sub">
            See which exact resume line backs every job requirement, practise explaining it on camera, and study only
            what is missing.
          </p>

          <div className="lp-hero-v3-actions">
            <MagneticButton>
              <Link href="/resume-analysis?tab=upload" className="lp-button lp-primary">
                <span>Check my resume</span>
                <CopilotIcon name="go" size={16} aria-hidden="true" />
              </Link>
            </MagneticButton>
            <button type="button" className="lp-hero-v3-ghost" onClick={replayTrace}>
              <span className="lp-hero-v3-play-dot" aria-hidden="true" />
              <span>Replay live trace</span>
            </button>
          </div>
        </div>

        {/* 3D-perspective Obsidian Interactive Product Workspace Stage */}
        <div className="lp-stage-v3-shell">
          <div className="lp-stage-v3" role="region" aria-label="Interactive resume evidence workspace preview">
            <div className="lp-stage-v3-specular" aria-hidden="true" />

            {/* Top browser/app chrome */}
            <div className="lp-stage-v3-chrome">
              <div className="lp-stage-v3-chrome-left">
                <span className="lp-theater-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="lp-stage-v3-beacon">
                  <span className="lp-stage-v3-pulse" aria-hidden="true" />
                  Live proof trace
                </span>
              </div>

              <div className="lp-stage-v3-tabs" role="tablist" aria-label="Sample roles">
                {HERO_ROLES.map((item, i) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={i === roleIndex}
                    className={"lp-stage-v3-tab" + (i === roleIndex ? " is-active" : "")}
                    onClick={() => selectRole(i)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="lp-stage-v3-chrome-right">
                <SampleTag label="Example · Not your data" />
              </div>
            </div>

            {/* Inner app shell with miniature workspace rail + 2-pane live trace */}
            <div className="lp-stage-v3-body">
              <aside className="lp-stage-v3-rail" aria-hidden="true">
                <span className="lp-rail-dot is-active" title="Resume Evidence">
                  <CopilotIcon name="resume" size={15} />
                </span>
                <span className="lp-rail-dot" title="Interview Studio">
                  <CopilotIcon name="interview" size={15} />
                </span>
                <span className="lp-rail-dot" title="Gap Study Plan">
                  <CopilotIcon name="learning" size={15} />
                </span>
                <span className="lp-rail-dot" title="Job Pipeline">
                  <CopilotIcon name="jobs" size={15} />
                </span>
              </aside>

              <div
                ref={boardRef}
                className="lp-stage-v3-canvas"
                onMouseLeave={() => setHover(null)}
              >
                {/* Left pane: Job post */}
                <div className="lp-stage-v3-pane lp-stage-v3-pane-job">
                  <div className="lp-stage-v3-pane-head">
                    <span className="lp-stage-v3-pane-label">
                      <CopilotIcon name="jobs" size={14} aria-hidden="true" />
                      Job post
                    </span>
                    <span className="lp-stage-v3-pane-meta">{role.jobTitle}</span>
                  </div>

                  <p className="lp-stage-v3-prose">
                    {role.jobParts.map((part, idx) => {
                      if (typeof part === "string") return <span key={idx}>{part}</span>;
                      const m = role.matches[part.match];
                      const isCurrent = shown === part.match;
                      return (
                        <button
                          key={idx}
                          ref={(el) => {
                            termRefs.current[part.match] = el;
                          }}
                          type="button"
                          className={
                            "lp-stage-v3-term" +
                            (isCurrent ? " is-active" : "") +
                            (!m.found ? " is-missing" : "")
                          }
                          aria-pressed={isCurrent}
                          onMouseEnter={() => setHover(part.match)}
                          onFocus={() => setHover(part.match)}
                          onClick={() => {
                            setActive(part.match);
                            setPlaying(false);
                          }}
                        >
                          {m.term}
                        </button>
                      );
                    })}
                  </p>

                  <div className="lp-stage-v3-pane-foot">
                    <span>Click or hover any highlighted requirement to trace its resume proof.</span>
                  </div>
                </div>

                {/* Animated SVG data-flow connector with traveling packet */}
                {trace && (
                  <svg
                    className="lp-stage-v3-svg"
                    width={trace.width}
                    height={trace.height}
                    viewBox={`0 0 ${trace.width} ${trace.height}`}
                    aria-hidden="true"
                  >
                    <defs>
                      <linearGradient id="lp-v3-beam" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor={shownMatch.found ? "#c8f169" : "#f59e0b"} />
                        <stop offset="100%" stopColor={shownMatch.found ? "#34d399" : "#fb923c"} />
                      </linearGradient>
                    </defs>
                    {/* Base subtle track */}
                    <path
                      d={curvePath}
                      fill="none"
                      stroke={shownMatch.found ? "rgba(200,241,105,0.2)" : "rgba(245,158,11,0.22)"}
                      strokeWidth="3"
                      strokeLinecap="round"
                    />
                    {/* Animated luminous flow beam */}
                    <path
                      key={`${role.id}-${shown}`}
                      d={curvePath}
                      fill="none"
                      stroke="url(#lp-v3-beam)"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeDasharray={shownMatch.found ? "8 6" : "4 6"}
                      className="lp-stage-v3-beam-flow"
                    />
                    <circle
                      cx={trace.x1}
                      cy={trace.y1}
                      r="4.5"
                      fill={shownMatch.found ? "#c8f169" : "#f59e0b"}
                    />
                    <circle
                      cx={trace.x2}
                      cy={trace.y2}
                      r="5"
                      fill={shownMatch.found ? "#34d399" : "#fb923c"}
                    />
                    <circle
                      cx={trace.x2}
                      cy={trace.y2}
                      r="11"
                      fill="none"
                      stroke={shownMatch.found ? "rgba(52,211,153,0.45)" : "rgba(251,146,60,0.45)"}
                      strokeWidth="1.5"
                      className="lp-stage-v3-ring"
                    />
                  </svg>
                )}

                {/* Right pane: Resume evidence */}
                <div className="lp-stage-v3-pane lp-stage-v3-pane-resume">
                  <div className="lp-stage-v3-pane-head">
                    <span className="lp-stage-v3-pane-label">
                      <CopilotIcon name="resume" size={14} aria-hidden="true" />
                      Resume evidence
                    </span>
                    <span className="lp-stage-v3-pane-meta">Experience &amp; projects</span>
                  </div>

                  <ul className="lp-stage-v3-lines">
                    {role.matches.map((m, idx) => {
                      const isCurrent = shown === idx;
                      return (
                        <li
                          key={m.term}
                          ref={(el) => {
                            lineRefs.current[idx] = el;
                          }}
                          className={
                            "lp-stage-v3-line" +
                            (isCurrent ? " is-active" : "") +
                            (!m.found ? " is-missing" : "")
                          }
                          onMouseEnter={() => setHover(idx)}
                          onClick={() => {
                            setActive(idx);
                            setPlaying(false);
                          }}
                        >
                          <span className="lp-stage-v3-line-dot" aria-hidden="true" />
                          <div className="lp-stage-v3-line-copy">
                            <span className="lp-stage-v3-line-text">
                              {m.found ? (
                                <>
                                  {m.before}
                                  <mark>{m.highlight}</mark>
                                  {m.after}
                                </>
                              ) : (
                                <>
                                  No line names <mark>{m.term}</mark> yet — queued for your gap study plan.
                                </>
                              )}
                            </span>
                            <span className="lp-stage-v3-line-verdict">
                              {m.found ? `Evidenced · ${m.verdict}` : "Not found in resume · Honest gap"}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            </div>

            {/* Bottom telemetry status bar */}
            <div className="lp-stage-v3-footer">
              <div className="lp-stage-v3-status">
                <span
                  className={"lp-stage-v3-status-dot" + (shownMatch.found ? " is-found" : " is-gap")}
                  aria-hidden="true"
                />
                <span>
                  {shownMatch.found
                    ? `${shownMatch.term} matched — ${shownMatch.before}${shownMatch.highlight}${shownMatch.after}`
                    : `${shownMatch.term} not found yet. Only add it if you can point to real work you did.`}
                </span>
              </div>
              <div className="lp-stage-v3-meter" aria-label={`${evidencedCount} of ${role.matches.length} requirements evidenced`}>
                <span className="lp-stage-v3-meter-track">
                  <span
                    className="lp-stage-v3-meter-fill"
                    style={{ "--pct": `${Math.round((evidencedCount / role.matches.length) * 100)}%` } as CSSProperties}
                  />
                </span>
                <span className="lp-stage-v3-meter-label">
                  {evidencedCount} of {role.matches.length} evidenced
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Connected 4-node Pipeline Track */}
        <div className="lp-pipeline-v3" aria-label="Career Copilot connected workflow">
          {PIPELINE_NODES.map((node, i) => (
            <div key={node.title} className="lp-pipeline-v3-node">
              <span className="lp-pipeline-v3-ico" aria-hidden="true">
                <CopilotIcon name={node.icon} size={17} />
              </span>
              <div className="lp-pipeline-v3-copy">
                <strong>{node.title}</strong>
                <span>{node.detail}</span>
              </div>
              {i < PIPELINE_NODES.length - 1 && (
                <span className="lp-pipeline-v3-arrow" aria-hidden="true">
                  <CopilotIcon name="go" size={13} />
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function MobileCheckBar({ visible }: { visible: boolean }) {
  return (
    <div className={"lp-mobile-bar" + (visible ? " is-visible" : "")} aria-hidden={!visible}>
      <Link href="/resume-analysis?tab=upload" className="lp-mobile-cta" tabIndex={visible ? 0 : -1}>
        <span>Check my resume</span>
        <CopilotIcon name="go" size={16} aria-hidden="true" />
      </Link>
    </div>
  );
}
