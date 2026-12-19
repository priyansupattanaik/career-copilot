import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties, type ReactNode,
} from "react";
import { Link } from "@/shared/ui/router-link";
import { CopilotIcon, type CopilotIconName } from "@/components/ui/copilot-icons";

/* Shared presentational system for the public landing page. */

export function Section({
  id,
  labelledBy,
  className = "",
  tone = "canvas",
  children,
}: {
  id?: string;
  labelledBy?: string;
  className?: string;
  tone?: "canvas" | "stage";
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      tabIndex={id ? -1 : undefined}
      aria-labelledby={labelledBy}
      className={`lp-section ${tone === "stage" ? "lp-stage-band" : ""} ${className}`.trim()}
      data-tone={tone}
    >
      <div className="lp-frame">{children}</div>
    </section>
  );
}

export function ProofNode({ label }: { label: string }) {
  return (
    <span className="lp-node">
      <i aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

/** One irregular lime stroke. The same path is the only decoration on the page. */
export function Highlighter({ children }: { children: ReactNode }) {
  return (
    <span className="lp-mark">
      {children}
      <svg className="lp-highlighter" viewBox="0 0 140 14" preserveAspectRatio="none" aria-hidden="true">
        <path pathLength="1" d="M1 9 C 14 3, 24 13, 40 7 S 64 2, 86 9 S 114 4, 138 8" />
      </svg>
    </span>
  );
}

export function SectionHeader({
  titleId,
  title,
  copy,
  node,
  className = "",
  ariaLabel,
}: {
  titleId: string;
  title: ReactNode;
  copy?: ReactNode;
  node?: string;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div className={"lp-head " + className}>
      {node ? <ProofNode label={node} /> : null}
      <h2 id={titleId} className="lp-h2" aria-label={ariaLabel}>
        {title}
      </h2>
      {copy ? <p className="lp-lede">{copy}</p> : null}
    </div>
  );
}

export function Card({
  children,
  className = "",
  as: Tag = "div",
  cardRef,
  ...rest
}: {
  children: ReactNode;
  className?: string;
  as?: "div" | "article" | "figure";
  cardRef?: React.Ref<HTMLElement>;
} & Record<string, unknown>) {
  return (
    <Tag className={"lp-card " + className} ref={cardRef as never} {...rest}>
      {children}
    </Tag>
  );
}

export function Chip({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: "neutral" | "match" | "confirmed" | "missing" | "sample";
  className?: string;
}) {
  return (
    <span className={"lp-chip " + className} data-tone={tone}>
      {children}
    </span>
  );
}

export function SampleBadge({ className = "" }: { className?: string }) {
  return (
    <span className={"lp-chip lp-sample " + className} data-tone="sample">
      Sample
    </span>
  );
}

export function Button({
  children,
  href,
  onClick,
  variant = "primary",
  magnetic = false,
  icon,
  className = "",
  type = "button",
}: {
  children: ReactNode;
  href?: string;
  onClick?: () => void;
  variant?: "primary" | "quiet";
  magnetic?: boolean;
  icon?: CopilotIconName;
  className?: string;
  type?: "button" | "submit";
}) {
  const magnetRef = useRef<HTMLSpanElement | null>(null);
  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLSpanElement>) => {
      if (!magnetic || event.pointerType === "touch") return;
      const el = magnetRef.current;
      if (!el) return;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const inner = el.querySelector<HTMLElement>(".lp-button");
      if (!inner) return;
      const rect = inner.getBoundingClientRect();
      const dx = event.clientX - (rect.left + rect.width / 2);
      const dy = event.clientY - (rect.top + rect.height / 2);
      const range = Math.max(rect.width, rect.height) / 2 + 60;
      const dist = Math.hypot(dx, dy);
      const strength = dist < range ? (1 - dist / range) * 6 : 0;
      const scale = dist > 0 ? strength / dist : 0;
      el.style.setProperty("--mx", `${(dx * scale).toFixed(2)}px`);
      el.style.setProperty("--my", `${(dy * scale).toFixed(2)}px`);
    },
    [magnetic],
  );
  const handlePointerLeave = useCallback(() => {
    magnetRef.current?.style.setProperty("--mx", "0px");
    magnetRef.current?.style.setProperty("--my", "0px");
  }, []);
  const classes = `lp-button ${variant === "primary" ? "lp-primary" : "lp-quiet"} ${className}`.trim();
  const content = (
    <>
      <span>{children}</span>
      {icon ? <CopilotIcon name={icon} size={16} /> : null}
    </>
  );
  const control = href ? (
    <Link href={href} className={classes}>
      {content}
    </Link>
  ) : (
    <button type={type} onClick={onClick} className={classes}>
      {content}
    </button>
  );
  if (!magnetic) return control;
  return (
    <span
      className="lp-magnet"
      ref={magnetRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      {control}
    </span>
  );
}

export function Stage({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={"lp-stage " + className}>{children}</div>;
}

const RAIL_NODES = ["Resume", "Interview", "Learn", "Apply"] as const;

/**
 * One continuous 2px rail in the page margin on wide screens. Nodes for
 * Resume, Interview, Learn and Apply light as their sections pass.
 */
export function ProofRail() {
  const railRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const [active, setActive] = useState(-1);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const update = () => {
      frame = 0;
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - innerHeight);
      const progress = Math.min(1, Math.max(0, scrollY / max));
      rail.style.setProperty("--p", progress.toFixed(4));
      let next = -1;
      let lastY = -Infinity;
      for (let i = 0; i < RAIL_NODES.length; i++) {
        const label = RAIL_NODES[i];
        const anchor = document.querySelector<HTMLElement>(`[data-rail-anchor="${label}"]`);
        const target = nodeRefs.current[label];
        if (!anchor || !target) continue;
        const rect = anchor.getBoundingClientRect();
        const minY = 88;
        const maxY = innerHeight - 28;
        let y = Math.max(lastY + 36, rect.top + rect.height * 0.3);
        const onScreen = rect.bottom > 0 && rect.top < innerHeight && y <= maxY + 8;
        if (onScreen) y = Math.min(maxY, Math.max(minY, y));
        lastY = onScreen ? y : lastY;
        target.style.transform = `translateY(${y.toFixed(1)}px)`;
        target.dataset.visible = onScreen ? "true" : "false";
        if (rect.top < innerHeight * 0.55) next = i;
      }
      // End dot reaches the CTA when scroll approaches the final section.
      const finish = document.querySelector<HTMLElement>(".lp-close");
      const endDot = rail.querySelector<HTMLElement>(".lp-rail-end");
      if (finish && endDot) {
        const rect = finish.getBoundingClientRect();
        endDot.style.transform = `translateY(${(rect.top + 48).toFixed(1)}px)`;
        endDot.dataset.visible = rect.top < innerHeight ? "true" : "false";
      }
      setActive(next);
    };
    const onScroll = () => {
      if (!frame && !document.hidden) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    const onVisibility = () => {
      if (!document.hidden) onScroll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (reduced.addEventListener) reduced.addEventListener("change", onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      document.removeEventListener("visibilitychange", onVisibility);
      if (reduced.removeEventListener) reduced.removeEventListener("change", onScroll);
    };
  }, []);

  return (
    <div className="lp-rail" ref={railRef} aria-hidden="true">
      <svg className="lp-rail-line" viewBox="0 0 2 100" preserveAspectRatio="none">
        <path d="M1 0 V100" pathLength="1" />
      </svg>
      {RAIL_NODES.map((label, index) => (
        <span
          key={label}
          className="lp-rail-node"
          data-active={active >= index}
          ref={(el) => {
            nodeRefs.current[label] = el;
          }}
        >
          <i />
          <span>{label}</span>
        </span>
      ))}
      <span className="lp-rail-end" data-active={active >= RAIL_NODES.length - 1}>
        <i />
      </span>
    </div>
  );
}

export function KineticWords({ text, start = 0 }: { text: string; start?: number }) {
  return (
    <>
      {text.split(" ").map((word, index) => (
        <span
          key={`${word}-${index}`}
          className="lp-word"
          style={{ "--i": start + index } as CSSProperties}
        >
          {word}
          {index < text.split(" ").length - 1 ? " " : ""}
        </span>
      ))}
    </>
  );
}

export function MagneticButton({ children }: { children: ReactNode }) {
  return <span className="lp-magnetic">{children}</span>;
}

export function SampleTag({ label = "Sample" }: { label?: string }) {
  return (
    <span className="lp-sample" aria-label={label}>
      <span>Sample</span>
      {label !== "Sample" && <span className="lp-sample-note">{label}</span>}
    </span>
  );
}
