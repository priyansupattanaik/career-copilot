import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import "./pull-to-refresh.css";

const MAX_PULL = 96;
const TRIGGER_THRESHOLD = 62;
const MIN_SETTLE_MS = 450;

type PullPhase = "idle" | "pulling" | "refreshing" | "settling";

interface PullToRefreshProps {
  children: ReactNode;
  disabled?: boolean;
}

function isTouchOrMobileViewport(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(any-pointer: coarse)").matches ||
    window.matchMedia("(pointer: coarse)").matches ||
    window.matchMedia("(max-width: 860px)").matches
  );
}

function hasOpenModalDialog(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector('[role="dialog"][data-state="open"], [aria-modal="true"]'),
  );
}

function areScrollContainersAtTop(target: EventTarget | null): boolean {
  if (typeof window === "undefined") return false;
  if (window.scrollY > 0) return false;

  const mainEl = document.getElementById("main");
  if (mainEl && mainEl.scrollTop > 0) return false;

  const workbenchMain = document.querySelector<HTMLElement>(".workbench-main");
  if (workbenchMain && workbenchMain.scrollTop > 0) return false;

  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== document.body) {
    if (node.scrollTop > 0) {
      const style = window.getComputedStyle(node);
      if (style.overflowY === "auto" || style.overflowY === "scroll") {
        return false;
      }
    }
    node = node.parentElement;
  }

  return true;
}

function computeDampedPull(rawDy: number): number {
  if (rawDy <= 0) return 0;
  return MAX_PULL * (1 - Math.exp(-rawDy / 140));
}

export function PullToRefresh({ children, disabled = false }: PullToRefreshProps) {
  const queryClient = useQueryClient();
  const rootRef = useRef<HTMLDivElement>(null);

  const [pullDistance, setPullDistance] = useState(0);
  const [phase, setPhase] = useState<PullPhase>("idle");

  const disabledRef = useRef(disabled);
  const phaseRef = useRef<PullPhase>("idle");

  useEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const gestureRef = useRef<{
    active: boolean;
    confirmedVertical: boolean;
    startX: number;
    startY: number;
    damped: number;
    vibrated: boolean;
  }>({
    active: false,
    confirmedVertical: false,
    startX: 0,
    startY: 0,
    damped: 0,
    vibrated: false,
  });

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;

    function resetGesture() {
      gestureRef.current.active = false;
      gestureRef.current.confirmedVertical = false;
      gestureRef.current.damped = 0;
      gestureRef.current.vibrated = false;
    }

    function onTouchStart(event: TouchEvent) {
      if (disabledRef.current) return;
      if (phaseRef.current === "refreshing" || phaseRef.current === "settling") return;
      if (!isTouchOrMobileViewport()) return;
      if (hasOpenModalDialog()) return;
      if (event.touches.length !== 1) return;

      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-no-ptr], [role="dialog"]')) return;
      if (!areScrollContainersAtTop(event.target)) return;

      const touch = event.touches[0];
      gestureRef.current = {
        active: true,
        confirmedVertical: false,
        startX: touch.clientX,
        startY: touch.clientY,
        damped: 0,
        vibrated: false,
      };
    }

    function onTouchMove(event: TouchEvent) {
      const g = gestureRef.current;
      if (!g.active) return;

      if (disabledRef.current || hasOpenModalDialog() || event.touches.length > 1) {
        resetGesture();
        setPullDistance(0);
        setPhase("idle");
        return;
      }

      const touch = event.touches[0];
      const dx = touch.clientX - g.startX;
      const dy = touch.clientY - g.startY;

      if (!g.confirmedVertical) {
        if (dy <= 0) {
          if (Math.abs(dy) > 4) resetGesture();
          return;
        }
        if (Math.abs(dx) > Math.abs(dy)) {
          resetGesture();
          return;
        }
        if (dy < 6) return;
        if (!areScrollContainersAtTop(event.target)) {
          resetGesture();
          return;
        }
        g.confirmedVertical = true;
      }

      if (dy <= 0) {
        g.damped = 0;
        setPullDistance(0);
        setPhase("idle");
        return;
      }

      if (event.cancelable) {
        event.preventDefault();
      }

      const damped = computeDampedPull(dy);
      g.damped = damped;

      if (damped >= TRIGGER_THRESHOLD && !g.vibrated) {
        g.vibrated = true;
        try {
          navigator.vibrate?.(12);
        } catch {
          // Ignore vibration errors on unsupported browsers
        }
      }

      setPhase("pulling");
      setPullDistance(damped);
    }

    async function finishRefresh() {
      setPhase("refreshing");
      setPullDistance(TRIGGER_THRESHOLD);

      const startedAt = Date.now();
      try {
        window.dispatchEvent(new CustomEvent("career-copilot:refresh"));
        await queryClient.invalidateQueries();
      } finally {
        const elapsed = Date.now() - startedAt;
        const remaining = Math.max(0, MIN_SETTLE_MS - elapsed);
        if (remaining > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, remaining));
        }
        setPhase("settling");
        setPullDistance(0);
        window.setTimeout(() => {
          setPhase((current) => (current === "settling" ? "idle" : current));
        }, 300);
      }
    }

    function onTouchEnd() {
      const g = gestureRef.current;
      if (!g.active) return;

      const shouldRefresh = g.confirmedVertical && g.damped >= TRIGGER_THRESHOLD;
      resetGesture();

      if (shouldRefresh) {
        void finishRefresh();
      } else if (phaseRef.current === "pulling") {
        setPhase("settling");
        setPullDistance(0);
        window.setTimeout(() => {
          setPhase((current) => (current === "settling" ? "idle" : current));
        }, 300);
      }
    }

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [queryClient]);

  const progress = Math.min(1, pullDistance / TRIGGER_THRESHOLD);
  const isRefreshing = phase === "refreshing";
  const isPulling = phase === "pulling";
  const isSettling = phase === "settling";
  const isActive = isPulling || isRefreshing || isSettling;

  const indicatorOffsetY = isActive ? Math.min(MAX_PULL, pullDistance) - 44 : -64;
  const indicatorOpacity = isRefreshing ? 1 : Math.min(1, progress * 1.15);
  const badgeScale = isRefreshing ? 1 : 0.68 + 0.32 * progress;
  const iconRotation = progress * 220;

  return (
    <div ref={rootRef} className="cc-ptr-root">
      <div
        className={`cc-ptr-indicator-wrap${isPulling ? " is-pulling" : ""}${isSettling ? " is-settling" : ""}`}
        style={{
          transform: `translate3d(-50%, ${indicatorOffsetY}px, 0)`,
          opacity: isActive ? indicatorOpacity : 0,
        }}
        aria-hidden={!isRefreshing}
        role={isRefreshing ? "status" : undefined}
        aria-label={isRefreshing ? "Refreshing content" : undefined}
      >
        <div
          className="cc-ptr-badge"
          style={{
            transform: `scale(${badgeScale})`,
          }}
        >
          {isRefreshing ? (
            <span className="cc-ptr-spinner" />
          ) : (
            <svg
              className="cc-ptr-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ transform: `rotate(${iconRotation}deg)` }}
            >
              <path d="M21 12a9 9 0 1 1-3.1-6.8" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
          )}
        </div>
      </div>
      <div
        className={`cc-ptr-content${isSettling ? " is-settling" : ""}`}
        style={
          pullDistance > 0
            ? { transform: `translate3d(0, ${pullDistance * 0.45}px, 0)` }
            : undefined
        }
      >
        {children}
      </div>
    </div>
  );
}
