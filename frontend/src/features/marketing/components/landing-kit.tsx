import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";

import { LandingIcon, type LandingIconName } from "./landing-icons";

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false,
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

export function Section({
  id,
  surface = "canvas",
  className = "",
  label,
  dataFaq,
  dataSpace,
  dataSection,
  children,
}: {
  id?: string;
  surface?: "canvas" | "stage";
  className?: string;
  label?: string;
  dataFaq?: boolean;
  dataSpace?: boolean;
  dataSection?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      data-surface={surface}
      data-faq={dataFaq ? "" : undefined}
      data-space={dataSpace ? "" : undefined}
      data-section={dataSection ?? id}
      aria-label={label}
      className={["lr-section", surface === "stage" ? "lr-stage" : "lr-canvas", className]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="lr-frame">{children}</div>
    </section>
  );
}

/**
 * True-black Stage band with scroll-scrubbed clip-path curtain entry.
 */
export function Stage({
  id,
  className = "",
  label,
  dataSection,
  children,
}: {
  id?: string;
  className?: string;
  label?: string;
  dataSection?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const [insetPct, setInsetPct] = useState(0);

  useEffect(() => {
    if (reduced) {
      setInsetPct(0);
      return;
    }
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight || 900;
      // Scrub from 4% horizontal inset down to 0% as the band enters the viewport
      const progress = Math.min(1, Math.max(0, (vh - rect.top) / (vh * 0.42)));
      setInsetPct(Number(((1 - progress) * 3.5).toFixed(2)));
    };
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [reduced]);

  const clipStyle =
    !reduced && insetPct > 0.05
      ? { clipPath: `inset(0 ${insetPct}% 0 ${insetPct}% round 20px)` }
      : undefined;

  return (
    <section
      ref={ref}
      id={id}
      data-surface="stage"
      data-section={dataSection ?? id}
      aria-label={label}
      style={clipStyle}
      className={["lr-section", "lr-stage", className].filter(Boolean).join(" ")}
    >
      <div className="lr-frame">{children}</div>
    </section>
  );
}

export function SectionHeader({
  heading,
  line,
  headingId,
  align = "left",
}: {
  heading: ReactNode;
  line?: string;
  headingId?: string;
  align?: "left" | "center";
}) {
  return (
    <header className={align === "center" ? "lr-header is-center" : "lr-header"}>
      <h2 id={headingId} className="lr-h2">
        {heading}
      </h2>
      {line ? <p className="lr-line">{line}</p> : null}
    </header>
  );
}

export function Card({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={["lr-card", className].filter(Boolean).join(" ")}>{children}</div>;
}

export function Chip({
  tone = "neutral",
  icon,
  children,
  className = "",
}: {
  tone?: "neutral" | "lime" | "green" | "violet";
  icon?: LandingIconName;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={["lr-chip", `is-${tone}`, className].filter(Boolean).join(" ")}>
      {icon ? <LandingIcon name={icon} size={15} /> : null}
      <span>{children}</span>
    </span>
  );
}

/**
 * Inline highlighter using background-image gradient + box-decoration-break: clone.
 * Never an absolutely positioned overlay.
 */
export function Highlighter({
  children,
  active = true,
}: {
  children: ReactNode;
  active?: boolean;
}) {
  return (
    <span className={active ? "lr-hl is-drawn" : "lr-hl"}>{children}</span>
  );
}

/**
 * Primary / Quiet button with optional magnetic offset (max 8px) and View Transitions navigation.
 */
export function Button({
  href,
  onClick,
  variant = "primary",
  icon,
  magnetic = false,
  className = "",
  type = "button",
  viewTransitionName,
  children,
}: {
  href?: string;
  onClick?: () => void;
  variant?: "primary" | "quiet";
  icon?: LandingIconName;
  magnetic?: boolean;
  className?: string;
  type?: "button" | "submit";
  viewTransitionName?: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  const handleMove = (e: MouseEvent<HTMLElement>) => {
    if (!magnetic || reduced) return;
    if (window.matchMedia("(pointer: coarse)").matches) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = ((e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2)) * 8;
    const dy = ((e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2)) * 8;
    setOffset({
      x: Math.max(-8, Math.min(8, dx)),
      y: Math.max(-8, Math.min(8, dy)),
    });
  };

  const handleLeave = () => {
    if (offset.x !== 0 || offset.y !== 0) setOffset({ x: 0, y: 0 });
  };

  const cls = [
    "lr-btn",
    variant === "primary" ? "lp-primary lr-btn-primary" : "lr-btn-quiet",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const style =
    offset.x || offset.y || viewTransitionName
      ? {
          transform: offset.x || offset.y ? `translate3d(${offset.x}px, ${offset.y}px, 0)` : undefined,
          viewTransitionName,
        }
      : undefined;

  const inner = (
    <>
      <span>{children}</span>
      {icon ? <LandingIcon name={icon} size={16} /> : null}
    </>
  );

  if (href) {
    const isInternal = href.startsWith("/");
    return (
      <a
        href={href}
        className={cls}
        style={style}
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
        onClick={e => {
          if (!isInternal || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          const doc = document as Document & {
            startViewTransition?: (cb: () => void) => void;
          };
          if (!reduced && typeof doc.startViewTransition === "function") {
            doc.startViewTransition(() => navigate(href));
          } else {
            navigate(href);
          }
        }}
      >
        {inner}
      </a>
    );
  }

  return (
    <button
      type={type}
      className={cls}
      style={style}
      onClick={onClick}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
    >
      {inner}
    </button>
  );
}

/**
 * MediaFrame: wraps every visual with a dedicated non-overlapping caption row ("Sample" + 3-8 word caption).
 */
export function MediaFrame({
  caption,
  badge = "Sample",
  className = "",
  children,
}: {
  caption: string;
  badge?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <figure className={["lr-media-frame", className].filter(Boolean).join(" ")}>
      <div className="lr-media-canvas" data-visual-sample="">
        {children}
      </div>
      <figcaption className="lr-media-caption">
        <span className="lr-sample-pill">{badge}</span>
        <span className="lr-caption-text">{caption}</span>
      </figcaption>
    </figure>
  );
}

export function Reveal({
  className = "",
  delay = 0,
  children,
}: {
  className?: string;
  delay?: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced);

  useEffect(() => {
    if (reduced) {
      setShown(true);
      return;
    }
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      entries => {
        if (entries[0]?.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [reduced]);

  return (
    <div
      ref={ref}
      style={delay ? { transitionDelay: `${delay}ms` } : undefined}
      className={["lr-reveal", shown ? "is-shown" : "", className].filter(Boolean).join(" ")}
    >
      {children}
    </div>
  );
}

/**
 * KineticText: splits words/letters for masked rise + optional cursor-proximity variable weight shift.
 * Keeps full sentence on aria-label and pieces aria-hidden so screen readers read cleanly.
 */
export function KineticText({
  text,
  as = "h1",
  id,
  mode = "words",
  weightHover = false,
  className = "",
}: {
  text: string;
  as?: "h1" | "h2" | "p" | "span";
  id?: string;
  mode?: "words" | "letters";
  weightHover?: boolean;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const tokens = mode === "letters" ? Array.from(text) : text.split(" ");
  const Tag = as;

  return (
    <Tag id={id} aria-label={text} className={["lr-kinetic", className].filter(Boolean).join(" ")}>
      {tokens.map((tok, i) => {
        const dist = hoverIdx === null ? 99 : Math.abs(hoverIdx - i);
        const wght =
          weightHover && !reduced && hoverIdx !== null
            ? dist === 0
              ? 780
              : dist === 1
                ? 680
                : 580
            : undefined;
        return (
          <span
            key={`${tok}-${i}`}
            aria-hidden="true"
            className="lr-kinetic-mask"
            onMouseEnter={weightHover ? () => setHoverIdx(i) : undefined}
            onMouseLeave={weightHover ? () => setHoverIdx(null) : undefined}
          >
            <span
              className="lr-kinetic-tok"
              style={{
                transitionDelay: reduced ? undefined : `${Math.min(i * 35, 320)}ms`,
                fontVariationSettings: wght ? `"wght" ${wght}` : undefined,
              }}
            >
              {tok === " " ? "\u00A0" : tok}
              {mode === "words" && i < tokens.length - 1 ? "\u00A0" : ""}
            </span>
          </span>
        );
      })}
    </Tag>
  );
}

export function ProofLine({
  matched,
  missing,
  dimmed,
  children,
}: {
  matched?: boolean;
  missing?: boolean;
  dimmed?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={[
        "lr-proof-line",
        matched ? "is-matched" : "",
        missing ? "is-missing" : "",
        dimmed ? "is-dimmed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </div>
  );
}

export function Counter({
  value,
  suffix = "",
  duration = 600,
}: {
  value: number;
  suffix?: string;
  duration?: number;
}) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    if (reduced) {
      setShown(value);
      prevRef.current = value;
      return;
    }
    const startVal = prevRef.current;
    const delta = value - startVal;
    if (delta === 0) return;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(startVal + delta * eased));
      if (t < 1) {
        raf = window.requestAnimationFrame(tick);
      } else {
        prevRef.current = value;
      }
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [value, duration, reduced]);

  return (
    <span className="lr-counter">
      {shown}
      {suffix}
    </span>
  );
}

/**
 * DOM-measured SVG connector with neon casing in light mode and neon lime stroke in dark mode.
 */
export function Connector({
  from,
  to,
  active,
  width,
  height,
}: {
  from: { x: number; y: number } | null;
  to: { x: number; y: number } | null;
  active: boolean;
  width: number;
  height: number;
}) {
  if (!from || !to || !active || width <= 0 || height <= 0) return null;
  const midX = (from.x + to.x) / 2;
  const d = `M ${from.x} ${from.y} C ${midX} ${from.y}, ${midX} ${to.y}, ${to.x} ${to.y}`;
  return (
    <svg
      className="lr-connector-svg"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      {/* Neon casing under-stroke (visible in light mode so neon reads with AA ink core) */}
      <path d={d} className="lr-connector-casing" pathLength={1} />
      <path d={d} className="lr-connector-core" pathLength={1} />
      <circle cx={from.x} cy={from.y} r="4.5" className="lr-connector-dot" />
      <circle cx={to.x} cy={to.y} r="4.5" className="lr-connector-dot" />
    </svg>
  );
}

/**
 * V11 — Continuous 2px vertical proof rail in the >= 1440px margin.
 */
export function ProofRail() {
  const [progress, setProgress] = useState(0);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) {
      setProgress(1);
      return;
    }
    let raf = 0;
    const update = () => {
      raf = 0;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      setProgress(Math.min(1, Math.max(0, window.scrollY / max)));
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

  const stops = [0.12, 0.36, 0.62, 0.86];

  return (
    <aside className="lr-proof-rail" aria-hidden="true">
      <div className="lr-rail-track">
        <div
          className="lr-rail-fill"
          style={{ transform: `scaleY(${progress})` }}
        />
        {stops.map((stop, idx) => (
          <span
            key={stop}
            className={progress >= stop ? "lr-rail-dot is-lit" : "lr-rail-dot"}
            style={{ top: `${stop * 100}%` }}
            data-idx={idx}
          />
        ))}
      </div>
    </aside>
  );
}
