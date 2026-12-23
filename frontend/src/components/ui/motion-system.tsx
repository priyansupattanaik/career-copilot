/**
 * Physical motion identity for the whole app.
 * Spatial UI uses springs. Opacity uses asymmetric deceleration or acceleration.
 * Symmetric ease-in-out is not used for interactive or spatial motion.
 */
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import type { Transition, Variants } from "motion/react";

const easeEnter = [0.16, 1, 0.3, 1] as const;
const easeExit = [0.4, 0, 1, 1] as const;

/** Pointer tracking, drag, and cursor follow. Tight, lag-free, no visible delay. */
export const SPRING_TRACK = {
  type: "spring" as const,
  stiffness: 460,
  damping: 36,
  mass: 0.6,
};

/** Press, toggle, and card snap. One subtle overshoot, then settle. */
export const SPRING_SNAP = {
  type: "spring" as const,
  stiffness: 360,
  damping: 26,
  mass: 0.8,
};

/** Sheets, drawers, modals, and large panels. Soft and composed. */
export const SPRING_PANEL = {
  type: "spring" as const,
  stiffness: 240,
  damping: 30,
  mass: 1,
};

/** Exits. Overdamped so a dismissal never bounces back. */
export const SPRING_EXIT = {
  type: "spring" as const,
  stiffness: 420,
  damping: 44,
  mass: 0.8,
};

export const motionTokens = {
  duration: {
    instant: 0.12,
    fast: 0.18,
    normal: 0.34,
    slow: 0.48,
    cinematic: 1.05,
  },
  easing: {
    smooth: easeEnter,
    sharp: easeExit,
    out: easeEnter,
  },
  distance: {
    xs: 4,
    sm: 6,
    md: 8,
    lg: 12,
  },
  scale: {
    subtle: 0.985,
    press: 0.98,
    pop: 1,
  },
};

export const springs = {
  track: SPRING_TRACK,
  snap: SPRING_SNAP,
  panel: SPRING_PANEL,
  exit: SPRING_EXIT,
  pointer: SPRING_TRACK,
  landing: SPRING_SNAP,
  instant: { duration: 0.12, ease: easeEnter } satisfies Transition,
  snappy: SPRING_TRACK,
  fluid: SPRING_SNAP,
  gentle: SPRING_PANEL,
};

export const premiumTransition = {
  micro: { duration: 0.12, ease: easeEnter } satisfies Transition,
  quick: { duration: 0.18, ease: easeEnter } satisfies Transition,
  card: SPRING_SNAP,
  standard: SPRING_PANEL,
  slow: SPRING_PANEL,
  exit: SPRING_EXIT,
};

/** Opacity eases out; scale uses the snap spring. Width stays locked by the grid. */
export const crossfadeTransition: Transition = {
  opacity: { duration: 0.18, ease: easeEnter },
  scale: SPRING_SNAP,
};

export const POINTER_SPRING_TRANSITION: Transition = SPRING_TRACK;
export const LANDING_SPRING_TRANSITION: Transition = SPRING_SNAP;
export const PANEL_SPRING_TRANSITION: Transition = SPRING_PANEL;
export const EXIT_SPRING_TRANSITION: Transition = SPRING_EXIT;

export const FLUID_SPRING_TRANSITION: Transition = SPRING_SNAP;
export const FAST_SPRING_TRANSITION: Transition = SPRING_TRACK;
export const GENTLE_SPRING_TRANSITION: Transition = SPRING_PANEL;
export const BOUNCE_SPRING_TRANSITION: Transition = SPRING_SNAP;

export const RADIUS = {
  panel: 20,
  card: 16,
  control: 12,
  sheet: 24,
} as const;

/** inner = max(4, outer - padding). Nested corners stay concentric. */
export function innerRadius(outerRadius: number, padding: number): number {
  return Math.max(4, outerRadius - padding);
}

export type CrossfadeItem = {
  id: string;
  label: ReactNode;
};

type CrossfadeLabelProps = {
  value: string;
  labels?: readonly string[];
  items?: readonly CrossfadeItem[];
  className?: string;
};

/**
 * Layers every label in one grid cell. Opacity and a 0.96–1 scale crossfade.
 * The cell width is the widest label, so the control does not jump.
 */
export function CrossfadeLabel({ value, labels, items, className }: CrossfadeLabelProps) {
  const reduced = useReducedMotion();
  const stack: readonly CrossfadeItem[] =
    items ?? (labels ?? [value]).map((label) => ({ id: label, label }));
  const transition: Transition = reduced ? { duration: 0 } : crossfadeTransition;

  return (
    <span
      className={className}
      style={{
        display: "inline-grid",
        alignItems: "center",
        justifyItems: "center",
        verticalAlign: "middle",
      }}
    >
      {stack.map((item) => {
        const active = item.id === value;
        return (
          <motion.span
            key={item.id}
            aria-hidden={active ? undefined : true}
            initial={false}
            animate={{
              opacity: active ? 1 : 0,
              scale: active ? 1 : 0.96,
            }}
            transition={transition}
            style={{
              gridArea: "1 / 1",
              whiteSpace: "nowrap",
              pointerEvents: "none",
            }}
          >
            {item.label}
          </motion.span>
        );
      })}
    </span>
  );
}

export const pageTransitionVariants: Variants = {
  initial: { opacity: 0 },
  animate: {
    opacity: 1,
    transition: { duration: 0.22, ease: easeEnter },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.16, ease: easeExit },
  },
};

export const staggerContainerVariants: Variants = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.036,
      delayChildren: 0.02,
    },
  },
};

export const staggerItemVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.22, ease: easeEnter },
  },
};

export const dropdownMenuVariants: Variants = {
  initial: { opacity: 0, scale: 0.98 },
  animate: {
    opacity: 1,
    scale: 1,
    transition: SPRING_SNAP,
  },
  exit: {
    opacity: 0,
    scale: 0.98,
    transition: SPRING_EXIT,
  },
};

export const modalBackdropVariants: Variants = {
  initial: { opacity: 0 },
  animate: {
    opacity: 1,
    transition: { duration: 0.28, ease: easeEnter },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.18, ease: easeExit },
  },
};

export const modalPanelVariants: Variants = {
  initial: { opacity: 0, scale: 0.985 },
  animate: {
    opacity: 1,
    scale: 1,
    transition: SPRING_PANEL,
  },
  exit: {
    opacity: 0,
    scale: 0.99,
    transition: SPRING_EXIT,
  },
};

export const sheetVariants: Variants = {
  initial: { opacity: 0, x: 12 },
  animate: { opacity: 1, x: 0, transition: SPRING_PANEL },
  exit: {
    opacity: 0,
    x: 8,
    transition: SPRING_EXIT,
  },
};

export const buttonTapTransition = { scale: motionTokens.scale.press };
export const buttonHoverTransition = { y: 0 };
export const cardHoverTransition = {
  y: 0,
  transition: premiumTransition.quick,
};
