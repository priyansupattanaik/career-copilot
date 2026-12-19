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
    }, 2800);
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
    <section ref={heroRef} className="lp-hero lp-hero-v4" aria-labelledby="home-hero-title">
      <div className="lp-frame lp-hero-v4-frame">
        {/* Calm editorial centered hero header */}
        <div className="lp-hero-v4-head">
          <h1 id="home-hero-title" className="lp-hero-v4-title">
            <span className="lp-hero-v4-line-one">
              <KineticWords text="What does your" />
            </span>
            <span className="lp-hero-v4-line-two">
              <KineticWords text="resume prove?" start={3} />
            </span>
          </h1>

          <p className="lp-hero-v4-sub">
            See which exact resume line backs every job requirement, practise explaining it on camera, and study only
            what is missing.
          </p>

          <div className="lp-hero-v4-actions">
            <MagneticButton>
              <Link href="/resume-analysis?tab=upload" className="lp-button lp-primary">
                <span>Check my resume</span>
                <CopilotIcon name="go" size={16} aria-hidden="true" />
              </Link>
            </MagneticButton>
            <button type="button" className="lp-hero-v4-ghost" onClick={replayTrace}>
              <span className="lp-hero-v4-play-dot" aria-hidden="true" />
              <span>Replay live trace</span>
            </button>
          </div>
        </div>

        {/* Editorial Visual + Frosted Product Showcase Frame */}
        <div className="lp-stage-v4" role="region" aria-label="Interactive resume evidence workspace preview">
          {/* Blended studio visual backdrop with gentle ambient drift */}
          <div className="lp-stage-v4-art" aria-hidden="true">
            <img
              src="/landing/visuals/hero-evidence.webp"
              alt=""
              className="lp-stage-v4-art-img"
              loading="eager"
              decoding="async"
            />
            <div className="lp-stage-v4-art-veil" />
          </div>

          {/* Crisp minimal toolbar */}
          <div className="lp-stage-v4-chrome">
            <div className="lp-stage-v4-chrome-left">
              <span className="lp-stage-v4-beacon">
                <span className="lp-stage-v4-pulse" aria-hidden="true" />
                Live proof trace
              </span>
            </div>

            <div className="lp-stage-v4-tabs" role="tablist" aria-label="Sample roles">
              {HERO_ROLES.map((item, i) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={i === roleIndex}
                  className={"lp-stage-v4-tab" + (i === roleIndex ? " is-active" : "")}
                  onClick={() => selectRole(i)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="lp-stage-v4-chrome-right">
              <SampleTag label="Example · Not your data" />
            </div>
          </div>

          {/* Frosted-glass 2-pane interactive workspace */}
          <div
            ref={boardRef}
            className="lp-stage-v4-canvas"
            onMouseLeave={() => setHover(null)}
          >
            {/* Left pane: Job post */}
            <div className="lp-stage-v4-pane">
              <div className="lp-stage-v4-pane-head">
                <span className="lp-stage-v4-pane-label">
                  <CopilotIcon name="jobs" size={14} aria-hidden="true" />
                  Job post
                </span>
                <span className="lp-stage-v4-pane-meta">{role.jobTitle}</span>
              </div>

              <p className="lp-stage-v4-prose">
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
                        "lp-stage-v4-term" +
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

              <div className="lp-stage-v4-pane-foot">
                Click or hover any highlighted requirement to trace its resume proof.
              </div>
            </div>

            {/* Subtle animated sage-emerald SVG connector */}
            {trace && (
              <svg
                className="lp-stage-v4-svg"
                width={trace.width}
                height={trace.height}
                viewBox={`0 0 ${trace.width} ${trace.height}`}
                aria-hidden="true"
              >
                <path
                  d={curvePath}
                  fill="none"
                  stroke={shownMatch.found ? "rgba(15, 118, 110, 0.16)" : "rgba(180, 83, 9, 0.18)"}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
                <path
                  key={`${role.id}-${shown}`}
                  d={curvePath}
                  fill="none"
                  stroke={shownMatch.found ? "#0f766e" : "#b45309"}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray={shownMatch.found ? "7 6" : "4 6"}
                  className="lp-stage-v4-beam"
                />
                <circle cx={trace.x1} cy={trace.y1} r="4" fill={shownMatch.found ? "#0f766e" : "#b45309"} />
                <circle cx={trace.x2} cy={trace.y2} r="4.5" fill={shownMatch.found ? "#059669" : "#d97706"} />
                <circle
                  cx={trace.x2}
                  cy={trace.y2}
                  r="10"
                  fill="none"
                  stroke={shownMatch.found ? "rgba(5, 150, 105, 0.35)" : "rgba(217, 119, 6, 0.35)"}
                  strokeWidth="1.5"
                  className="lp-stage-v4-ring"
                />
              </svg>
            )}

            {/* Right pane: Resume evidence */}
            <div className="lp-stage-v4-pane">
              <div className="lp-stage-v4-pane-head">
                <span className="lp-stage-v4-pane-label">
                  <CopilotIcon name="resume" size={14} aria-hidden="true" />
                  Resume evidence
                </span>
                <span className="lp-stage-v4-pane-meta">Experience &amp; projects</span>
              </div>

              <ul className="lp-stage-v4-lines">
                {role.matches.map((m, idx) => {
                  const isCurrent = shown === idx;
                  return (
                    <li
                      key={m.term}
                      ref={(el) => {
                        lineRefs.current[idx] = el;
                      }}
                      className={
                        "lp-stage-v4-line" +
                        (isCurrent ? " is-active" : "") +
                        (!m.found ? " is-missing" : "")
                      }
                      onMouseEnter={() => setHover(idx)}
                      onClick={() => {
                        setActive(idx);
                        setPlaying(false);
                      }}
                    >
                      <span className="lp-stage-v4-line-dot" aria-hidden="true" />
                      <div className="lp-stage-v4-line-copy">
                        <span className="lp-stage-v4-line-text">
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
                        <span className="lp-stage-v4-line-verdict">
                          {m.found ? `Evidenced · ${m.verdict}` : "Not found in resume · Honest gap"}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          {/* Quiet telemetry footer */}
          <div className="lp-stage-v4-footer">
            <div className="lp-stage-v4-status">
              <span
                className={"lp-stage-v4-status-dot" + (shownMatch.found ? " is-found" : " is-gap")}
                aria-hidden="true"
              />
              <span>
                {shownMatch.found
                  ? `${shownMatch.term} matched — ${shownMatch.before}${shownMatch.highlight}${shownMatch.after}`
                  : `${shownMatch.term} not found yet. Only add it if you can point to real work you did.`}
              </span>
            </div>
            <div className="lp-stage-v4-meter" aria-label={`${evidencedCount} of ${role.matches.length} requirements evidenced`}>
              <span className="lp-stage-v4-meter-track">
                <span
                  className="lp-stage-v4-meter-fill"
                  style={{ "--pct": `${Math.round((evidencedCount / role.matches.length) * 100)}%` } as CSSProperties}
                />
              </span>
              <span className="lp-stage-v4-meter-label">
                {evidencedCount} of {role.matches.length} evidenced
              </span>
            </div>
          </div>
        </div>

        {/* Calm 4-stage workflow strip */}
        <div className="lp-pipeline-v4" aria-label="Career Copilot connected workflow">
          {PIPELINE_NODES.map((node) => (
            <div key={node.title} className="lp-pipeline-v4-node">
              <span className="lp-pipeline-v4-ico" aria-hidden="true">
                <CopilotIcon name={node.icon} size={16} />
              </span>
              <div className="lp-pipeline-v4-copy">
                <strong>{node.title}</strong>
                <span>{node.detail}</span>
              </div>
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
