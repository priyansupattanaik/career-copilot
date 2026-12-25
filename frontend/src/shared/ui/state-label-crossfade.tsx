import { motion, useReducedMotion, type Transition } from "motion/react";
import { crossfadeTransition } from "@/components/ui/motion-system";

interface StateLabelCrossfadeProps<T extends string> {
  value: T;
  options: readonly T[];
  className?: string;
}

/**
 * Layered opacity crossfade for stateful button/status labels.
 * Stacks every label option in the same grid cell so width never jumps,
 * while hiding inactive options from assistive tech, pointer events, and settled layout.
 */
export function StateLabelCrossfade<T extends string>({
  value,
  options,
  className,
}: StateLabelCrossfadeProps<T>) {
  const reduced = useReducedMotion();
  const transition: Transition = reduced ? { duration: 0 } : crossfadeTransition;
  const items = options.includes(value) ? options : [...options, value];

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
      {items.map((option) => {
        const active = option === value;
        return (
          <motion.span
            key={option}
            aria-hidden={active ? undefined : "true"}
            initial={false}
            animate={
              active
                ? { opacity: 1, scale: 1, visibility: "visible" }
                : reduced
                  ? { opacity: 0, scale: 0.96, visibility: "hidden" }
                  : {
                      opacity: 0,
                      scale: 0.96,
                      transitionEnd: { visibility: "hidden" },
                    }
            }
            transition={transition}
            style={{
              gridArea: "1 / 1",
              whiteSpace: "nowrap",
              pointerEvents: "none",
              visibility: active ? "visible" : "hidden",
            }}
          >
            {option}
          </motion.span>
        );
      })}
    </span>
  );
}
