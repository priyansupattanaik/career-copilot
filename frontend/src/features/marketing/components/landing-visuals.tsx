import { useLayoutEffect, useRef, useState } from "react";

import { HERO_ROLES, type HeroRole } from "../landing-data";
import { LandingIcon } from "./landing-icons";
import {
  Chip,
  Connector,
  Counter,
  Highlighter,
  MediaFrame,
  ProofLine,
  useReducedMotion,
} from "./landing-kit";

export interface VisualProps {
  /** Scroll-scrubbed progress from 0 to 1. */
  progress?: number;
  /** Whether autoplay beats are active. */
  playing?: boolean;
}

/* ============================================================================
   V2 — Match Ring (counts to 64% + 4-item streaming checklist)
   ============================================================================ */
export function MatchRingVisual({
  percent = 64,
  items,
  activeIndex = 0,
  progress = 1,
}: {
  percent?: number;
  items: Array<{ term: string; found: boolean }>;
  activeIndex?: number;
  progress?: number;
}) {
  const reduced = useReducedMotion();
  const p = reduced ? 1 : Math.min(1, Math.max(0, progress));
  const r = 42;
  const circ = 2 * Math.PI * r;
  const shownPct = Math.round(percent * p);
  const dashOffset = circ * (1 - shownPct / 100);

  return (
    <div className="lr-v2-ring-panel">
      <div className="lr-v2-ring-wrap">
        <svg viewBox="0 0 108 108" width="108" height="108" className="lr-v2-svg" aria-hidden="true">
          <circle cx="54" cy="54" r={r} className="lr-v2-track" />
          <circle
            cx="54"
            cy="54"
            r={r}
            className="lr-v2-casing"
            strokeDasharray={circ}
            strokeDashoffset={dashOffset}
          />
          <circle
            cx="54"
            cy="54"
            r={r}
            className="lr-v2-arc"
            strokeDasharray={circ}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <div className="lr-v2-value">
          <Counter value={shownPct} suffix="%" />
        </div>
      </div>
      <p className="lr-v2-caption">Match, not a hiring prediction</p>
      <ul className="lr-v2-list">
        {items.map((item, i) => (
          <li
            key={item.term}
            className={[
              "lr-v2-row",
              i === activeIndex ? "is-active" : "",
              item.found ? "is-found" : "is-missing",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <LandingIcon name={item.found ? "check" : "dash-missing"} size={15} />
            <span className="lr-v2-term">{item.term}</span>
            <span className="lr-v2-status">{item.found ? "Found" : "Not found"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ============================================================================
   V1 + V2 — Interactive Hero Proof Board (DOM-measured connector + Match Ring)
   ============================================================================ */
export function ProofBoardVisual({
  roleIndex,
  onRoleChange,
  activeIdx,
  onSelectReq,
  replaySignal,
}: {
  roleIndex: number;
  onRoleChange: (idx: number) => void;
  activeIdx: number;
  onSelectReq: (idx: number) => void;
  replaySignal: number;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const reqRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lineRefs = useRef<Array<HTMLDivElement | null>>([]);
  const reduced = useReducedMotion();

  const [coords, setCoords] = useState<{
    from: { x: number; y: number } | null;
    to: { x: number; y: number } | null;
    w: number;
    h: number;
  }>({ from: null, to: null, w: 0, h: 0 });
  const [flipping, setFlipping] = useState(false);
  const [spot, setSpot] = useState<{ x: number; y: number; show: boolean }>({
    x: 0,
    y: 0,
    show: false,
  });

  const role: HeroRole = HERO_ROLES[roleIndex] ?? HERO_ROLES[0];
  const activeMatch = role.matches[activeIdx] ?? role.matches[0];
  const foundCount = role.matches.filter(m => m.found).length;
  const ringPct = activeMatch.found ? 64 : 64;

  const measure = () => {
    const host = boardRef.current;
    const reqEl = reqRefs.current[activeIdx];
    const lineEl = lineRefs.current[activeIdx];
    if (!host || !reqEl || !lineEl || !activeMatch.found || window.innerWidth < 768) {
      setCoords({ from: null, to: null, w: 0, h: 0 });
      return;
    }
    const hRect = host.getBoundingClientRect();
    const rRect = reqEl.getBoundingClientRect();
    const lRect = lineEl.getBoundingClientRect();
    const jobSheet = reqEl.closest(".lr-v1-sheet")?.getBoundingClientRect() ?? rRect;
    const resumeSheet = lineEl.closest(".lr-v1-sheet")?.getBoundingClientRect() ?? lRect;
    // Account for ancestor CSS scale transitions (e.g. role switch .is-flipping scale(0.985)).
    const scaleX = host.offsetWidth > 0 ? hRect.width / host.offsetWidth : 1;
    const scaleY = host.offsetHeight > 0 ? hRect.height / host.offsetHeight : 1;
    // Anchor on the sheet edges so the curve stays in the column gutter, not across the words.
    setCoords({
      from: {
        x: (jobSheet.right - hRect.left) / scaleX + 6,
        y: (rRect.top - hRect.top + rRect.height / 2) / scaleY,
      },
      to: {
        x: (resumeSheet.left - hRect.left) / scaleX - 6,
        y: (lRect.top - hRect.top + lRect.height / 2) / scaleY,
      },
      w: Math.round(host.offsetWidth || hRect.width),
      h: Math.round(host.offsetHeight || hRect.height),
    });
  };

  useLayoutEffect(() => {
    measure();
    const host = boardRef.current;
    const onResize = () => measure();
    window.addEventListener("resize", onResize);
    let ro: ResizeObserver | undefined;
    if (host && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(onResize);
      ro.observe(host);
    }
    let alive = true;
    document.fonts?.ready?.then(() => {
      if (alive) measure();
    });
    return () => {
      alive = false;
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleIndex, activeIdx, replaySignal, flipping]);

  const handleRoleSwitch = (idx: number) => {
    if (idx === roleIndex) return;
    if (!reduced) {
      setFlipping(true);
      window.setTimeout(() => setFlipping(false), 300);
    }
    onRoleChange(idx);
  };

  return (
    <MediaFrame caption="Click any requirement to trace its resume line." badge="Sample">
      <div
        className="lr-v1-root"
        onMouseMove={e => {
          if (reduced || window.matchMedia("(pointer: coarse)").matches) return;
          const rect = e.currentTarget.getBoundingClientRect();
          setSpot({ x: e.clientX - rect.left, y: e.clientY - rect.top, show: true });
        }}
        onMouseLeave={() => setSpot(s => ({ ...s, show: false }))}
      >
        {spot.show ? (
          <div
            className="lr-v1-spotlight"
            style={{ transform: `translate3d(${spot.x - 140}px, ${spot.y - 140}px, 0)` }}
            aria-hidden="true"
          />
        ) : null}

        {/* Top bar: role tabs + live counter */}
        <div className="lr-v1-bar">
          <div className="lr-v1-tabs" role="tablist" aria-label="Sample role">
            {HERO_ROLES.map((r, i) => (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={i === roleIndex}
                className={i === roleIndex ? "lr-v1-tab is-active" : "lr-v1-tab"}
                onClick={() => handleRoleSwitch(i)}
              >
                {r.label}
              </button>
            ))}
          </div>
          <div className="lr-v1-result">
            <Counter value={foundCount} /> of {role.matches.length} found
          </div>
        </div>

        {/* Main interactive grid: V1 Proof Board (Job + Resume) + V2 Match Ring */}
        <div className={flipping ? "lr-v1-layout is-flipping" : "lr-v1-layout"}>
          <div ref={boardRef} className="lr-v1-docs">
            <Connector
              from={coords.from}
              to={coords.to}
              active={activeMatch.found && !reduced}
              width={coords.w}
              height={coords.h}
            />

            {/* Job Post Sheet */}
            <div className="lr-v1-sheet">
              <div className="lr-v1-sheet-head">
                <LandingIcon name="briefcase" size={16} />
                <span>{role.jobTitle}</span>
              </div>
              <p className="lr-v1-job-text">
                {role.jobParts.map((part, idx) => {
                  if (typeof part === "string") return <span key={idx}>{part}</span>;
                  const m = role.matches[part.match];
                  const isActive = part.match === activeIdx;
                  return (
                    <button
                      key={`${role.id}-req-${part.match}`}
                      ref={el => {
                        reqRefs.current[part.match] = el;
                      }}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => onSelectReq(part.match)}
                      onMouseEnter={() => onSelectReq(part.match)}
                      onFocus={() => onSelectReq(part.match)}
                      className={[
                        "lr-v1-req",
                        isActive ? "is-active" : "",
                        m.found ? "is-found" : "is-missing",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      {m.term}
                    </button>
                  );
                })}
              </p>

              {/* Inline mobile match expansion */}
              <div className="lr-v1-mobile-match">
                {activeMatch.found ? (
                  <p>
                    <Chip tone="green" icon="check">Found</Chip>{" "}
                    {activeMatch.before}
                    <Highlighter>{activeMatch.highlight}</Highlighter>
                    {activeMatch.after}
                  </p>
                ) : (
                  <p>
                    <Chip tone="violet" icon="dash-missing">Not found</Chip> Only add it if you can
                    point to work you did.
                  </p>
                )}
              </div>
            </div>

            {/* Resume Sheet */}
            <div className="lr-v1-sheet lr-v1-resume-sheet">
              <div className="lr-v1-sheet-head">
                <LandingIcon name="document" size={16} />
                <span>Resume lines</span>
              </div>
              <div className="lr-v1-lines">
                {role.matches.map((m, idx) => {
                  const isActive = idx === activeIdx;
                  return (
                    <div
                      key={`${role.id}-line-${m.term}`}
                      ref={el => {
                        lineRefs.current[idx] = el;
                      }}
                    >
                      <ProofLine
                        matched={isActive && m.found}
                        missing={isActive && !m.found}
                        dimmed={!isActive}
                      >
                        {m.found ? (
                          <span>
                            {m.before}
                            <Highlighter active={isActive}>{m.highlight}</Highlighter>
                            {m.after}
                          </span>
                        ) : (
                          <span className="lr-v1-gap-line">
                            <span className="lr-gap-underline">{m.term}</span> — Only add it if you
                            can point to work you did.
                          </span>
                        )}
                      </ProofLine>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* V2 Match Ring */}
          <MatchRingVisual
            percent={ringPct}
            items={role.matches.map(m => ({ term: m.term, found: m.found }))}
            activeIndex={activeIdx}
            progress={1}
          />
        </div>
      </div>
    </MediaFrame>
  );
}

/* ============================================================================
   V3 — Report Sheet (Resume lines + brand marks + Found/Not found margin + Docker gap)
   ============================================================================ */
export function ReportSheetVisual({ progress = 1 }: VisualProps) {
  const reduced = useReducedMotion();
  const p = reduced ? 1 : progress;
  const rows = [
    {
      skill: "Python",
      before: "Built ",
      hit: "Python",
      after: " services for document processing.",
      found: true,
    },
    {
      skill: "FastAPI",
      before: "Shipped ",
      hit: "FastAPI",
      after: " endpoints for internal search.",
      found: true,
    },
    {
      skill: "RAG",
      before: "Connected a ",
      hit: "RAG",
      after: " retrieval workflow over manuals.",
      found: true,
    },
    {
      skill: "Docker",
      before: "No resume line names ",
      hit: "Docker",
      after: " yet.",
      found: false,
    },
  ];

  return (
    <MediaFrame caption="Line-by-line proof with honest gaps marked." badge="Sample">
      <div className="lr-v3-sheet">
        <div className="lr-v3-head">
          <span className="lr-v3-title">
            <LandingIcon name="document" size={18} />
            Resume report · AI Engineer
          </span>
          <Chip tone="green" icon="check">3 of 4 found</Chip>
        </div>
        <div className="lr-v3-rows">
          {rows.map((row, idx) => {
            const lit = p >= idx * 0.22;
            return (
              <div
                key={row.skill}
                className={[
                  "lr-v3-row",
                  lit ? "is-lit" : "",
                  row.found ? "is-found" : "is-missing",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <div className="lr-v3-text">
                  {row.before}
                  {row.found ? (
                    <Highlighter active={lit}>{row.hit}</Highlighter>
                  ) : (
                    <span className="lr-gap-underline">{row.hit}</span>
                  )}
                  {row.after}
                </div>
                <div className="lr-v3-margin">
                  <Chip
                    tone={row.found ? "green" : "violet"}
                    icon={row.found ? "check" : "dash-missing"}
                  >
                    {row.found ? "Found" : "Not found"}
                  </Chip>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </MediaFrame>
  );
}

/* ============================================================================
   V4 — Interview Scene (Word-by-word question, live SVG waveform, captions, STAR chips)
   ============================================================================ */
export function InterviewSceneVisual({ progress = 1, playing = true }: VisualProps) {
  const reduced = useReducedMotion();
  const p = reduced ? 1 : Math.min(1, Math.max(0.15, progress));
  const questionWords = ["Walk", "me", "through", "a", "search", "feature", "you", "shipped."];
  const visibleWords = Math.max(2, Math.round(questionWords.length * Math.min(1, p * 1.4)));
  const bars = [14, 28, 42, 22, 48, 34, 18, 44, 38, 24, 46, 20, 32, 16];

  return (
    <MediaFrame caption="Evidence marks on your answer. No score." badge="Sample">
      <div className="lr-v4-scene">
        <div className="lr-v4-top">
          <span className="lr-v4-role">
            <LandingIcon name="camera" size={18} />
            AI Engineer · Practice
          </span>
          <span className="lr-v4-noscore">Evidence only</span>
        </div>

        <div className="lr-v4-question">
          <span className="lr-v4-label">Question</span>
          <p className="lr-v4-qtext">
            {questionWords.slice(0, visibleWords).join(" ")}
          </p>
        </div>

        <div className="lr-v4-wave-row" aria-hidden="true">
          <LandingIcon name="mic" size={18} />
          <svg viewBox="0 0 280 54" width="280" height="54" className="lr-v4-wave">
            {bars.map((h, i) => {
              const bh = reduced ? h : Math.max(8, Math.round(h * (0.5 + 0.5 * Math.sin(p * 8 + i))));
              return (
                <rect
                  key={i}
                  x={i * 20 + 4}
                  y={27 - bh / 2}
                  width="8"
                  height={bh}
                  rx="4"
                  className={playing && !reduced ? "lr-v4-bar is-live" : "lr-v4-bar"}
                  style={{ animationDelay: `${i * 70}ms` }}
                />
              );
            })}
          </svg>
        </div>

        <div className="lr-v4-caption-box">
          <p className="lr-v4-transcript">
            “Internal search took 1.4s, so I built a FastAPI retriever that cut latency under 200ms.”
          </p>
          <div className="lr-v4-chips">
            <Chip tone={p >= 0.35 ? "lime" : "neutral"} icon="check">Situation</Chip>
            <Chip tone={p >= 0.6 ? "lime" : "neutral"} icon="check">Action</Chip>
            <Chip tone={p >= 0.85 ? "green" : "neutral"} icon="check">Result</Chip>
          </div>
        </div>
      </div>
    </MediaFrame>
  );
}

/* ============================================================================
   V5 — Roadmap (4-node Docker gap path, line draws, nodes light in turn)
   ============================================================================ */
export function RoadmapVisual({ progress = 1 }: VisualProps) {
  const reduced = useReducedMotion();
  const p = reduced ? 1 : progress;
  const nodes = [
    { label: "Docker basics", time: "10 min" },
    { label: "Write a Dockerfile", time: "12 min" },
    { label: "Build an image", time: "15 min" },
    { label: "Run a container", time: "10 min" },
  ];
  const currentIdx = Math.min(nodes.length - 1, Math.floor(p * nodes.length));

  return (
    <MediaFrame caption="Short modules generated only for missing skills." badge="Sample">
      <div className="lr-v5-roadmap">
        <div className="lr-v5-head">
          <span className="lr-v5-title">
            <LandingIcon name="route" size={18} />
            Docker gap path
          </span>
          <Chip tone="violet" icon="book">4 steps</Chip>
        </div>

        <div className="lr-v5-track-wrap">
          <svg viewBox="0 0 600 40" className="lr-v5-svg" aria-hidden="true">
            <line x1="28" y1="20" x2="572" y2="20" className="lr-v5-line-bg" />
            <line
              x1="28"
              y1="20"
              x2="572"
              y2="20"
              className="lr-v5-line-casing"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={1 - p}
            />
            <line
              x1="28"
              y1="20"
              x2="572"
              y2="20"
              className="lr-v5-line-fill"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={1 - p}
            />
          </svg>
          <ol className="lr-v5-nodes">
            {nodes.map((node, i) => {
              const done = i < currentIdx || (reduced && i < 3);
              const active = i === currentIdx;
              return (
                <li
                  key={node.label}
                  className={[
                    "lr-v5-node",
                    done ? "is-done" : "",
                    active ? "is-active" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <span className="lr-v5-dot">
                    <LandingIcon name={done ? "check" : "node"} size={15} filled={active} />
                  </span>
                  <span className="lr-v5-label">{node.label}</span>
                  <span className="lr-v5-time">{node.time}</span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </MediaFrame>
  );
}

/* ============================================================================
   V6 — Pipeline (Saved, Applied, Interview, Offer; sliding card + counters)
   ============================================================================ */
export function PipelineVisual({ progress = 1 }: VisualProps) {
  const reduced = useReducedMotion();
  const p = reduced ? 0.68 : progress;
  const cols = ["Saved", "Applied", "Interview", "Offer"] as const;
  const activeCol = Math.min(3, Math.floor(p * 3.6));
  const counts = [
    activeCol === 0 ? 3 : 2,
    activeCol === 1 ? 2 : 1,
    activeCol === 2 ? 2 : 1,
    activeCol === 3 ? 1 : 0,
  ];

  return (
    <MediaFrame caption="Move roles cleanly from saved to offer." badge="Sample">
      <div className="lr-v6-board">
        <div className="lr-v6-cols">
          {cols.map((col, idx) => (
            <div key={col} className={idx === activeCol ? "lr-v6-col is-target" : "lr-v6-col"}>
              <div className="lr-v6-col-head">
                <span>{col}</span>
                <span className="lr-v6-count">
                  <Counter value={counts[idx]} />
                </span>
              </div>
              <div className="lr-v6-cards">
                {idx === activeCol ? (
                  <div className="lr-v6-card is-moving">
                    <LandingIcon name="briefcase" size={16} />
                    <div>
                      <strong>AI Engineer</strong>
                      <span>Northstar Labs</span>
                    </div>
                  </div>
                ) : idx === 0 ? (
                  <div className="lr-v6-card">
                    <LandingIcon name="bookmark" size={16} filled />
                    <div>
                      <strong>Data Analyst</strong>
                      <span>Harbor Systems</span>
                    </div>
                  </div>
                ) : (
                  <div className="lr-v6-slot" aria-hidden="true" />
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </MediaFrame>
  );
}

/* ============================================================================
   V7 — Readiness Breakdown (Real 20 / 40 / 40 weighting + ring total)
   ============================================================================ */
export function ReadinessVisual({ progress = 1 }: VisualProps) {
  const reduced = useReducedMotion();
  const p = reduced ? 1 : progress;
  const bars = [
    { label: "Profile", weight: 20, earned: 18 },
    { label: "Resume", weight: 40, earned: 32 },
    { label: "Interview", weight: 40, earned: 28 },
  ];
  const total = Math.round(bars.reduce((acc, b) => acc + b.earned, 0) * p);
  const r = 34;
  const circ = 2 * Math.PI * r;

  return (
    <MediaFrame caption="A preparation summary" badge="Sample">
      <div className="lr-v7-box">
        <div className="lr-v7-head">
          <div className="lr-v7-ring-wrap">
            <svg viewBox="0 0 84 84" width="84" height="84" aria-hidden="true">
              <circle cx="42" cy="42" r={r} className="lr-v2-track" />
              <circle
                cx="42"
                cy="42"
                r={r}
                className="lr-v2-casing"
                strokeDasharray={circ}
                strokeDashoffset={circ * (1 - total / 100)}
              />
              <circle
                cx="42"
                cy="42"
                r={r}
                className="lr-v2-arc"
                strokeDasharray={circ}
                strokeDashoffset={circ * (1 - total / 100)}
              />
            </svg>
            <span className="lr-v7-total">
              <Counter value={total} suffix="%" />
            </span>
          </div>
          <div className="lr-v7-meta">
            <strong>20 / 40 / 40 weighting</strong>
            <span>Profile, resume, and interview</span>
          </div>
        </div>

        <div className="lr-v7-bars">
          {bars.map(b => {
            const pct = Math.round((b.earned / b.weight) * 100 * p);
            return (
              <div key={b.label} className="lr-v7-bar-row">
                <div className="lr-v7-bar-top">
                  <span>{b.label}</span>
                  <span>
                    {b.earned}/{b.weight}
                  </span>
                </div>
                <div className="lr-v7-bar-track">
                  <div className="lr-v7-bar-fill" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </MediaFrame>
  );
}

/* ============================================================================
   V8 — Public Profile Card (Interactive Publish toggle lifting card into directory row)
   ============================================================================ */
export function ProfileCardVisual() {
  const [published, setPublished] = useState(true);

  return (
    <MediaFrame caption="Publish only when you choose to share." badge="Sample">
      <div className="lr-v8-box">
        <div className="lr-v8-toggle-row">
          <span className="lr-v8-label">
            <LandingIcon name="eye" size={18} />
            Public directory
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={published}
            onClick={() => setPublished(v => !v)}
            className={published ? "lr-v8-switch is-on" : "lr-v8-switch"}
          >
            <span className="lr-v8-thumb" />
            <span className="lr-v8-switch-text">{published ? "Published" : "Private"}</span>
          </button>
        </div>

        <div className={published ? "lr-v8-card is-published" : "lr-v8-card"}>
          <div className="lr-v8-avatar" aria-hidden="true">AS</div>
          <div className="lr-v8-info">
            <strong>Ananya Sen</strong>
            <span>AI Engineer · Python, FastAPI, RAG</span>
          </div>
          <Chip tone={published ? "green" : "neutral"} icon={published ? "check" : "eye"}>
            {published ? "Listed" : "Hidden"}
          </Chip>
        </div>
      </div>
    </MediaFrame>
  );
}

/* ============================================================================
   V9 — Evidence vs Verdict Diagram (Scroll-scrubbed: "72% ?" fades, proof lines light)
   ============================================================================ */
export function EvidenceVsVerdictVisual({ progress = 1 }: VisualProps) {
  const reduced = useReducedMotion();
  const p = reduced ? 1 : progress;
  const leftOpacity = Math.max(0.9, 1 - p * 0.1);
  const lit = p >= 0.35;

  return (
    <MediaFrame caption="A number or the proof?" badge="Sample">
      <div className="lr-v9-grid">
        <div className="lr-v9-verdict" style={{ opacity: leftOpacity }}>
          <span className="lr-v9-big">72% ?</span>
          <span className="lr-v9-sub">Opaque score</span>
        </div>

        <div className="lr-v9-divider" aria-hidden="true">
          <LandingIcon name="arrow" size={20} />
        </div>

        <div className={lit ? "lr-v9-evidence is-lit" : "lr-v9-evidence"}>
          <div className="lr-v9-line">
            <span>
              Built <Highlighter active={lit}>Python</Highlighter> document pipeline.
            </span>
            <Chip tone="green" icon="check">Found</Chip>
          </div>
          <div className="lr-v9-line">
            <span>
              Shipped <Highlighter active={lit}>FastAPI</Highlighter> search endpoints.
            </span>
            <Chip tone="green" icon="check">Found</Chip>
          </div>
          <div className="lr-v9-line">
            <span>
              <span className="lr-gap-underline">Docker</span> not named yet.
            </span>
            <Chip tone="violet" icon="dash-missing">Gap</Chip>
          </div>
        </div>
      </div>
    </MediaFrame>
  );
}

/* ============================================================================
   V12 — Closing Artwork (Fan of 3 flat SVG resume sheets settling behind headline)
   ============================================================================ */
export function ClosingArtworkVisual({ settled = true }: { settled?: boolean }) {
  return (
    <div
      className={settled ? "lr-v12-fan is-settled" : "lr-v12-fan"}
      aria-hidden="true"
    >
      <svg viewBox="0 0 680 320" className="lr-v12-svg" fill="none">
        {/* Left sheet */}
        <g className="lr-v12-sheet lr-v12-s1">
          <rect x="60" y="54" width="190" height="240" rx="16" className="lr-v12-card" />
          <rect x="84" y="88" width="90" height="10" rx="5" className="lr-v12-line" />
          <rect x="84" y="116" width="136" height="10" rx="5" className="lr-v12-neon" />
          <rect x="84" y="144" width="118" height="10" rx="5" className="lr-v12-line" />
          <rect x="84" y="172" width="130" height="10" rx="5" className="lr-v12-line" />
        </g>
        {/* Right sheet */}
        <g className="lr-v12-sheet lr-v12-s3">
          <rect x="430" y="54" width="190" height="240" rx="16" className="lr-v12-card" />
          <rect x="454" y="88" width="102" height="10" rx="5" className="lr-v12-line" />
          <rect x="454" y="116" width="128" height="10" rx="5" className="lr-v12-line" />
          <rect x="454" y="144" width="138" height="10" rx="5" className="lr-v12-neon" />
          <rect x="454" y="172" width="96" height="10" rx="5" className="lr-v12-line" />
        </g>
        {/* Center sheet */}
        <g className="lr-v12-sheet lr-v12-s2">
          <rect x="245" y="26" width="190" height="260" rx="16" className="lr-v12-card" />
          <rect x="271" y="64" width="98" height="10" rx="5" className="lr-v12-line" />
          <rect x="271" y="96" width="136" height="12" rx="6" className="lr-v12-neon" />
          <rect x="271" y="128" width="124" height="10" rx="5" className="lr-v12-line" />
          <rect x="271" y="158" width="136" height="12" rx="6" className="lr-v12-neon" />
          <rect x="271" y="190" width="88" height="10" rx="5" className="lr-v12-line" />
        </g>
      </svg>
    </div>
  );
}
