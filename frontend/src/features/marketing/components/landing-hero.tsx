import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { Link } from "@/shared/ui/router-link";
import {
  Button,
  Card,
  Chip,
  Highlighter,
  SampleBadge,
  Section,
} from "./landing-kit";

type Role = {
  name: string;
  job: string;
  post: [string, string, string, string, string];
  terms: [string, string, string, string];
  lines: [string, string, string];
};

const roles: Role[] = [
  {
    name: "Software",
    job: "AI Engineer",
    post: [
      "We are hiring an AI Engineer. You will write ",
      " services for document processing, ship ",
      " endpoints for search, connect a ",
      " workflow for internal search and package it with ",
      " for local deployments.",
    ],
    terms: ["Python", "FastAPI", "RAG", "Docker"],
    lines: [
      "Built Python services for document processing.",
      "Developed FastAPI endpoints for search.",
      "Implemented a RAG workflow for internal search.",
    ],
  },
  {
    name: "Data",
    job: "Data Analyst",
    post: [
      "We are hiring a Data Analyst. You will write ",
      " queries for cohort analysis, clean sales records in ",
      ", build ",
      " dashboards for regional teams and model larger datasets with ",
      ".",
    ],
    terms: ["SQL", "pandas", "Tableau", "Spark"],
    lines: [
      "Wrote SQL queries for cohort analysis.",
      "Cleaned sales records in pandas.",
      "Created Tableau dashboards for regional teams.",
    ],
  },
  {
    name: "Marketing",
    job: "Growth Marketer",
    post: [
      "We are hiring a Growth Marketer. You will lead ",
      " audits for product pages, track campaign conversions in ",
      ", design email campaigns in ",
      " and outline landing tests in ",
      ".",
    ],
    terms: ["SEO", "GA4", "HubSpot", "Figma"],
    lines: [
      "Led SEO audits for product pages.",
      "Tracked campaign conversions in GA4.",
      "Designed email campaigns in HubSpot.",
    ],
  },
];

const workflowNodes = [
  { href: "#system", icon: "resume", title: "Resume Evidence", note: "Requirement-to-line trace" },
  { href: "#practice", icon: "interview", title: "Interview Studio", note: "On-camera STAR breakdown" },
  { href: "#system", icon: "learning", title: "Gap Study Plan", note: "Targeted lessons per gap" },
  { href: "#system", icon: "jobs", title: "Job Pipeline", note: "Track saved & active roles" },
] as const;

function useReducedMotion() {
  const [reduced, setReduced] = useState(
    () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return reduced;
}

type Trace = { path: string; x1: number; y1: number; x2: number; y2: number; width: number; height: number };

export function HeroBoard({ onPastChange }: { onPastChange: (past: boolean) => void }) {
  const sectionRef = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const reqRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lineRefs = useRef<Array<HTMLParagraphElement | null>>([]);
  const reduced = useReducedMotion();
  const [role, setRole] = useState(0);
  const [active, setActive] = useState(0);
  const [auto, setAuto] = useState(true);
  const [pass, setPass] = useState(0);
  const [entered, setEntered] = useState(false);
  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden,
  );
  const gutterRef = useRef<HTMLDivElement>(null);
  const [trace, setTrace] = useState<Trace | null>(null);
  const current = roles[role];
  const foundCount = current.lines.length;

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const past = entry.boundingClientRect.bottom <= 0;
          onPastChange(past);
          if (entry.isIntersecting) setEntered(true);
          setInView(entry.isIntersecting && entry.intersectionRatio >= 0.3);
        }
      },
      { threshold: [0, 0.3] },
    );
    observer.observe(el);
    const onVisibility = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [onPastChange]);

  useEffect(() => {
    if (!entered || !inView || !pageVisible || reduced || !auto) return;
    if (active >= 3) return;
    const timer = window.setTimeout(() => setActive(value => Math.min(3, value + 1)), 1200);
    return () => window.clearTimeout(timer);
  }, [entered, inView, pageVisible, reduced, auto, active, pass]);

  const measureTrace = () => {
    const gutter = gutterRef.current;
    if (!gutter || reduced) {
      setTrace(null);
      return;
    }
    if (typeof matchMedia === "function" && matchMedia("(max-width: 820px)").matches) {
      setTrace(null);
      return;
    }
    const req = reqRefs.current[active];
    const line = lineRefs.current[active];
    if (!req || !line) {
      setTrace(null);
      return;
    }
    const g = gutter.getBoundingClientRect();
    if (g.width < 12) {
      setTrace(null);
      return;
    }
    const y1 = req.getBoundingClientRect().top + req.getBoundingClientRect().height / 2 - g.top;
    const y2 = line.getBoundingClientRect().top + line.getBoundingClientRect().height / 2 - g.top;
    const width = g.width;
    const height = g.height;
    const mid = width / 2;
    setTrace({
      path: `M 0 ${y1.toFixed(1)} C ${mid.toFixed(1)} ${y1.toFixed(1)}, ${mid.toFixed(1)} ${y2.toFixed(1)}, ${width.toFixed(1)} ${y2.toFixed(1)}`,
      x1: 0,
      y1,
      x2: width,
      y2,
      width,
      height,
    });
  };

  useLayoutEffect(() => {
    measureTrace();
    const board = boardRef.current;
    if (!board) return;
    const ro = new ResizeObserver(() => measureTrace());
    ro.observe(board);
    window.addEventListener("resize", measureTrace);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measureTrace);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, role, reduced, pass]);

  const select = (index: number) => {
    setAuto(false);
    setActive(index);
  };

  const replay = () => {
    setPass(value => value + 1);
    setActive(0);
    setAuto(true);
    setEntered(true);
  };

  const missing = active === 3;
  const isMatched = !missing;
  const resultText = missing
    ? `${current.terms[3]} not found yet. Only add it if you can point to real work you did.`
    : `${current.terms[active]} matched — ${current.lines[active]}`;

  return (
    <Section className="lp-hero lp-hero-v2 proof" labelledBy="home-hero-title">
      <div ref={sectionRef as never} className="lp-hero-v2-inner">
        <div className="lp-hero-v2-copy">
          <h1
            id="home-hero-title"
            className="lp-display lp-display-v2"
            aria-label="What does your resume prove?"
          >
            {["What", "does", "your", "resume"].map((word, index) => (
              <span
                key={word}
                aria-hidden="true"
                className="lp-hero-word-clip"
              >
                <span
                  className="lp-hero-word"
                  style={{ "--wi": index } as React.CSSProperties}
                >
                  {word}
                </span>
              </span>
            ))}
            <span aria-hidden="true" className="lp-hero-word-clip lp-hero-word-mark">
              <span
                className="lp-hero-word"
                style={{ "--wi": 4 } as React.CSSProperties}
              >
                <Highlighter>prove?</Highlighter>
              </span>
            </span>
          </h1>
          <p className="lp-hero-v2-lede">
            See which exact resume line backs every job requirement, practise explaining it on camera, and study only what is missing.
          </p>
          <div className="lp-actions lp-actions-v2">
            <Button href="/resume-analysis?tab=upload" icon="go" magnetic>
              Check my resume
            </Button>
            <Button variant="quiet" onClick={replay}>
              Replay live trace
            </Button>
          </div>
        </div>

        <Card className="lp-board lp-theater" data-rail-anchor="Resume">
          <div className="lp-theater-chrome">
            <div className="lp-theater-left">
              <span className="lp-theater-dots" aria-hidden="true">
                <i /><i /><i />
              </span>
              <span className="lp-theater-status">
                <span className="lp-beacon" aria-hidden="true" />
                Live proof trace
              </span>
            </div>

            <div className="lp-segmented roles lp-theater-roles" role="group" aria-label="Sample role">
              {roles.map(({ name }, index) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={role === index}
                  onClick={() => {
                    setRole(index);
                    select(0);
                  }}
                >
                  {name}
                </button>
              ))}
            </div>

            <div className="lp-hero-meta lp-theater-meta">
              <SampleBadge />
              <span className="lp-caption">Example · Not your data</span>
            </div>
          </div>

          <div
            className="lp-board-grid lp-theater-grid"
            ref={boardRef}
            key={`${role}-${pass}`}
            data-matched={isMatched ? "true" : "false"}
          >
            <div className="lp-sheet lp-theater-pane lp-sheet-job">
              <header className="lp-sheet-head">
                <Chip tone="neutral" className="lp-theater-chip">
                  <CopilotIcon name="jobs" size={15} /> Job post
                </Chip>
                <span className="lp-theater-role-tag">{current.job}</span>
              </header>
              <div className="requirements" role="group" aria-label="Job requirements">
                <p className="lp-post lp-theater-post">
                  {current.post[0]}
                  {current.terms.map((term, index) => (
                    <span key={term}>
                      <button
                        type="button"
                        ref={el => {
                          reqRefs.current[index] = el;
                        }}
                        className="req lp-theater-req"
                        aria-pressed={active === index}
                        data-missing={index === 3 ? "true" : undefined}
                        onPointerEnter={event => {
                          if (event.pointerType === "mouse") select(index);
                        }}
                        onFocus={() => select(index)}
                        onClick={() => select(index)}
                      >
                        {term}
                      </button>
                      {current.post[index + 1]}
                    </span>
                  ))}
                </p>
              </div>
              <div className="lp-theater-hint">
                Click or hover any highlighted term to trace its evidence.
              </div>
            </div>

            <div className="lp-gutter lp-theater-gutter" ref={gutterRef} aria-hidden="true">
              {trace ? (
                <svg
                  key={`${role}-${active}-${pass}`}
                  className="trace lp-theater-trace"
                  data-missing={missing ? "true" : "false"}
                  viewBox={`0 0 ${trace.width} ${trace.height}`}
                >
                  <path className="lp-trace-rail" d={trace.path} />
                  <path className="lp-trace-beam" pathLength="1" d={trace.path} />
                  <circle className="lp-trace-start" cx={trace.x1 + 3} cy={trace.y1} r="3" />
                  <circle className="lp-trace-end-ring" cx={trace.x2 - 4} cy={trace.y2} r="7" />
                  <circle className="lp-trace-end" cx={trace.x2 - 4} cy={trace.y2} r="3.5" />
                </svg>
              ) : null}
            </div>

            <div className="lp-sheet lp-theater-pane lp-sheet-resume">
              <header className="lp-sheet-head">
                <Chip tone="neutral" className="lp-theater-chip">
                  <CopilotIcon name="resume" size={15} /> Resume
                </Chip>
                <span className="lp-theater-role-tag">Experience &amp; projects</span>
              </header>
              <div className="lp-resume-lines lp-theater-lines">
                {current.lines.map((line, index) => {
                  const [before, after] = line.split(current.terms[index]);
                  const lit = active === index && isMatched;
                  return (
                    <p
                      key={line}
                      ref={el => {
                        lineRefs.current[index] = el;
                      }}
                      data-lit={lit}
                      data-dim={active !== index}
                    >
                      <span className="lp-theater-line-main">
                        <span className="lp-line-dot" aria-hidden="true" />
                        <span>
                          {before}
                          <mark>{current.terms[index]}</mark>
                          {after}
                        </span>
                      </span>
                      <span className="lp-line-why">
                        Evidenced · Proves {current.terms[index]} with named work
                      </span>
                    </p>
                  );
                })}
                <p
                  ref={el => {
                    lineRefs.current[3] = el;
                  }}
                  className="lp-resume-empty"
                  data-lit={missing ? "true" : "false"}
                  data-dim={!missing}
                >
                  <span className="lp-theater-line-main">
                    <span className="lp-line-dot lp-line-dot-gap" aria-hidden="true" />
                    <span>
                      No line names <span className="lp-missing-mark">{current.terms[3]}</span> yet — queued for your gap study plan.
                    </span>
                  </span>
                </p>
              </div>
            </div>
          </div>

          <div className="lp-result lp-theater-foot result" role="status" data-missing={missing}>
            <div className="lp-theater-verdict">
              <span className="lp-result-mark" aria-hidden="true" data-missing={missing} />
              <p>{resultText}</p>
            </div>
            <div className="lp-theater-meter">
              <span className="lp-theater-meter-bar" aria-hidden="true">
                <i style={{ width: `${(foundCount / 4) * 100}%` }} />
              </span>
              <p className="lp-result-count">
                <strong>{foundCount}</strong> of 4 requirements evidenced
              </p>
            </div>
          </div>
        </Card>

        <nav className="lp-workflow-ribbon" aria-label="Product stages">
          {workflowNodes.map((node, idx) => (
            <a key={node.title} href={node.href} className="lp-workflow-node">
              <span className="lp-workflow-icon" aria-hidden="true">
                <CopilotIcon name={node.icon} size={18} />
              </span>
              <span className="lp-workflow-copy">
                <strong>{node.title}</strong>
                <span>{node.note}</span>
              </span>
              {idx < workflowNodes.length - 1 ? (
                <span className="lp-workflow-arrow" aria-hidden="true">→</span>
              ) : null}
            </a>
          ))}
        </nav>
      </div>
    </Section>
  );
}

export function MobileCheckBar({ visible }: { visible: boolean }) {
  const [suppressed, setSuppressed] = useState(false);
  useEffect(() => {
    const nodes = [".lp-close", ".lp-footer"]
      .map(selector => document.querySelector(selector))
      .filter((node): node is Element => Boolean(node));
    const covering = new Set<Element>();
    let field = false;
    let menu = false;
    const sync = () => setSuppressed(field || menu || covering.size > 0);
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.08) covering.add(entry.target);
        else covering.delete(entry.target);
      }
      sync();
    }, { threshold: [0, 0.08] });
    nodes.forEach(node => observer.observe(node));
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      field = target instanceof HTMLElement && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
      sync();
    };
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      field = next instanceof HTMLElement && Boolean(next.closest("input, textarea, select, [contenteditable='true']"));
      sync();
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    const sheet = document.querySelector(".lh-sheet");
    const menuObserver = new MutationObserver(() => {
      menu = document.querySelector(".lh-sheet")?.getAttribute("data-open") === "true";
      sync();
    });
    if (sheet) menuObserver.observe(sheet, { attributes: true, attributeFilter: ["data-open"] });
    return () => {
      observer.disconnect();
      menuObserver.disconnect();
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);
  if (!visible || suppressed) return null;
  return (
    <div className="mobile-check">
      <Link className="lp-button lp-primary" href="/resume-analysis?tab=upload">
        <span>Check my resume</span>
        <CopilotIcon name="go" size={16} />
      </Link>
    </div>
  );
}
