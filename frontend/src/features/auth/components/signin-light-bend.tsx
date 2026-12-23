import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { animate, motion, useMotionValue, useTransform } from "motion/react";
import { BrandMark } from "@/components/ui/brand-mark";
import {
  SIGN_IN_LIGHT_BEND_DURATION_MS,
  SIGN_IN_LIGHT_BEND_EVENT,
  consumeSignInLightBend,
  peekSignInLightBend,
  readReducedMotionPreference,
} from "@/features/auth/signin-light-bend";
import { motionTokens } from "@/components/ui/motion-system";

const EXIT_MS = Math.round(motionTokens.duration.fast * 1000);
const TOTAL_S = (SIGN_IN_LIGHT_BEND_DURATION_MS + EXIT_MS) / 1000;

export function SignInLightBend({ ambient = false }: { ambient?: boolean }) {
  if (!ambient) return <WorkspaceTransition />;
  return (
    <div className="auth-light" aria-hidden="true">
      <div className="auth-mesh" />
      <svg viewBox="0 0 800 900" preserveAspectRatio="none" fill="none">
        {Array.from({ length: 22 }, (_, i) => (
          <path key={i} d={`M-60 ${640 + i * 7} C240 ${656 - i * 15} 460 ${610 + i * 8} 850 ${75 + i * 15}`} />
        ))}
      </svg>
    </div>
  );
}

function WorkspaceTransition() {
  const [mounted, setMounted] = useState(false);
  const progress = useMotionValue(0);
  const opacity = useTransform(progress, [0, 0.12, 0.82, 1], [0, 1, 1, 0]);
  const playingRef = useRef(false);
  const controls = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let alive = true;

    const stop = () => {
      controls.current?.stop();
      controls.current = null;
    };

    const dismiss = () => {
      stop();
      playingRef.current = false;
      consumeSignInLightBend();
      progress.set(0);
      if (alive) setMounted(false);
    };

    const start = () => {
      if (playingRef.current) return;
      if (readReducedMotionPreference()) {
        consumeSignInLightBend();
        return;
      }
      playingRef.current = true;
      stop();
      progress.set(0);
      if (alive) setMounted(true);
      controls.current = animate(progress, 1, {
        duration: TOTAL_S,
        ease: "linear",
        onComplete: () => {
          if (!alive) return;
          playingRef.current = false;
          consumeSignInLightBend();
          progress.set(0);
          setMounted(false);
        },
      });
    };

    if (peekSignInLightBend()) start();
    const onArm = () => start();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    window.addEventListener(SIGN_IN_LIGHT_BEND_EVENT, onArm);
    window.addEventListener("keydown", onKey);
    return () => {
      alive = false;
      window.removeEventListener(SIGN_IN_LIGHT_BEND_EVENT, onArm);
      window.removeEventListener("keydown", onKey);
      stop();
      playingRef.current = false;
    };
  }, [progress]);

  useEffect(() => {
    if (!mounted) return;
    const previousOverflow = document.body.style.overflow;
    const root = document.getElementById("root");
    const previousActive = document.activeElement;
    document.body.style.overflow = "hidden";
    root?.setAttribute("inert", "");
    if (previousActive instanceof HTMLElement) previousActive.blur();
    return () => {
      document.body.style.overflow = previousOverflow;
      root?.removeAttribute("inert");
    };
  }, [mounted]);

  if (typeof document === "undefined" || !mounted) return null;

  return createPortal(
    <motion.div
      className="signin-light-bend"
      style={{ opacity }}
      data-testid="signin-light-bend"
      role="status"
      aria-live="polite"
      aria-label="Entering your workspace"
    >
      <div className="signin-light-bend__veil" />
      <div className="signin-light-bend__warp" aria-hidden="true" />
      <div className="signin-light-bend__spectrum" aria-hidden="true">
        <span className="signin-light-bend__chroma is-r" />
        <span className="signin-light-bend__chroma is-g" />
        <span className="signin-light-bend__chroma is-b" />
      </div>
      <div className="signin-light-bend__caustics" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </div>
      <div className="signin-light-bend__crease" aria-hidden="true" />
      <div className="signin-light-bend__iris" aria-hidden="true" />
      <div className="signin-light-bend__mark">
        <span className="signin-light-bend__glass">
          <BrandMark compact />
        </span>
        <p>Opening workspace</p>
      </div>
    </motion.div>,
    document.body,
  );
}
