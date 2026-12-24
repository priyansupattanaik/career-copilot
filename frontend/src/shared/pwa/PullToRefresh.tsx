import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { DATA_REFRESH_EVENT } from "./refresh-bridge";
import "./pull-to-refresh.css";

const MAX_PULL = 88;
const TRIGGER_THRESHOLD = 58;
const MIN_REFRESH_MS = 450;
const SETTLE_MS = 300;
const RING_RADIUS = 18.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

type PullPhase = "idle" | "pulling" | "refreshing" | "settling";

interface PullToRefreshProps {
  children: ReactNode;
  disabled?: boolean;
}

interface GestureState {
  active: boolean;
  confirmedVertical: boolean;
  startX: number;
  startY: number;
  damped: number;
  vibrated: boolean;
}

const MODAL_SELECTORS = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[aria-modal="true"]',
  "[data-radix-popper-content-wrapper]",
].join(", ");

const SKIP_TARGET_SELECTOR = [
  "[data-no-ptr]",
  '[role="dialog"]',
  '[role="alertdialog"]',
  "input",
  "textarea",
  "select",
  '[contenteditable]:not([contenteditable="false"])',
  '[role="slider"]',
].join(", ");

const VIEWPORT_QUERIES = [
  "(any-pointer: coarse)",
  "(pointer: coarse)",
  "(max-width: 860px)",
];

function isTouchOrMobileViewport(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return VIEWPORT_QUERIES.some((query) => window.matchMedia(query).matches);
}

function isLiveInterviewPath(path: string): boolean {
  return path === "/mock-interview/live" || path.startsWith("/mock-interview/live/");
}

function isVisibleOverlay(node: Element): boolean {
  if (node.hasAttribute("hidden") || node.getAttribute("aria-hidden") === "true") {
    return false;
  }
  const state = node.getAttribute("data-state");
  if (state === "closed" || state === "inactive") return false;
  if (node instanceof HTMLElement) {
    const childState = node.querySelector<HTMLElement>("[data-state]")?.getAttribute("data-state");
    if (childState === "closed" || childState === "inactive") return false;
  }
  const style = window.getComputedStyle(node);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    style.opacity === "0"
  ) {
    return false;
  }
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function hasOpenModalDialog(): boolean {
  if (typeof document === "undefined") return false;
  for (const node of document.querySelectorAll(MODAL_SELECTORS)) {
    if (isVisibleOverlay(node)) return true;
  }
  return false;
}

function shouldSkipTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(SKIP_TARGET_SELECTOR)) return true;

  let node: Element | null = target;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node instanceof HTMLElement) {
      const style = window.getComputedStyle(node);
      const isHorizontalScroller =
        (style.overflowX === "auto" ||
          style.overflowX === "scroll" ||
          style.overflowX === "overlay") &&
        node.scrollWidth > node.clientWidth + 1;
      if (isHorizontalScroller) return true;
    }
    node = node.parentElement;
  }
  return false;
}

function areScrollContainersAtTop(target: EventTarget | null): boolean {
  if (typeof window === "undefined") return false;
  if (
    window.scrollY > 0 ||
    document.documentElement.scrollTop > 0 ||
    document.body.scrollTop > 0
  ) {
    return false;
  }

  const candidates = new Set<HTMLElement>();
  let node = target instanceof Element ? target : null;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node instanceof HTMLElement) candidates.add(node);
    node = node.parentElement;
  }
  for (const selector of ["#main", ".workbench-main", "[data-ptr-scroll]"]) {
    document.querySelectorAll<HTMLElement>(selector).forEach((el) => candidates.add(el));
  }

  for (const el of candidates) {
    if (el.scrollTop <= 0) continue;
    const style = window.getComputedStyle(el);
    if (
      style.overflowY === "auto" ||
      style.overflowY === "scroll" ||
      style.overflowY === "overlay"
    ) {
      return false;
    }
  }
  return true;
}

/** Monotonic rubber-band curve: reaches ~58px at ~118px of raw drag. */
function computeDampedPull(rawDy: number): number {
  if (rawDy <= 0) return 0;
  return MAX_PULL * (1 - Math.exp(-rawDy / 110));
}

export function PullToRefresh({ children, disabled = false }: PullToRefreshProps) {
  const queryClient = useQueryClient();
  const location = useLocation();

  const rootRef = useRef<HTMLDivElement>(null);
  const indicatorWrapRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const arcRef = useRef<SVGCircleElement>(null);
  const iconRef = useRef<SVGSVGElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const [phase, setPhase] = useState<PullPhase>("idle");
  const [viewportEnabled, setViewportEnabled] = useState(false);

  const disabledRef = useRef(disabled);
  const pathnameRef = useRef(location.pathname);
  const phaseRef = useRef<PullPhase>("idle");
  const visualRef = useRef<{ distance: number; phase: PullPhase }>({
    distance: 0,
    phase: "idle",
  });
  const rafRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const gestureRef = useRef<GestureState>({
    active: false,
    confirmedVertical: false,
    startX: 0,
    startY: 0,
    damped: 0,
    vibrated: false,
  });

  const isLiveRoute = isLiveInterviewPath(location.pathname);
  const isEnabled = viewportEnabled && !disabled && !isLiveRoute;

  useEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);

  useEffect(() => {
    pathnameRef.current = location.pathname;
  }, [location.pathname]);

  useEffect(() => {
    mountedRef.current = true;
    const mediaLists = VIEWPORT_QUERIES.map((query) => window.matchMedia(query));
    const update = () => setViewportEnabled(isTouchOrMobileViewport());
    update();
    mediaLists.forEach((list) => list.addEventListener?.("change", update));
    return () => {
      mountedRef.current = false;
      mediaLists.forEach((list) => list.removeEventListener?.("change", update));
    };
  }, []);

  // Listen for refresh requests from ANY source (e.g. install prompt, other UI).
  useEffect(() => {
    const onRefreshEvent = () => {
      void queryClient.invalidateQueries({ refetchType: "active" });
    };
    window.addEventListener(DATA_REFRESH_EVENT, onRefreshEvent);
    return () => window.removeEventListener(DATA_REFRESH_EVENT, onRefreshEvent);
  }, [queryClient]);

  useEffect(() => {
    function setPhaseSync(next: PullPhase) {
      phaseRef.current = next;
      visualRef.current.phase = next;
      if (mountedRef.current) setPhase(next);
    }

    function writeDataAttributes(distance: number, currentPhase: PullPhase) {
      const root = rootRef.current;
      if (!root) return;
      root.setAttribute("data-ptr-distance", distance.toFixed(2));
      root.setAttribute("data-ptr-phase", currentPhase);
      root.setAttribute("data-ptr-active", currentPhase === "idle" ? "false" : "true");
    }

    function applyVisual(distance: number, currentPhase: PullPhase) {
      const progress = Math.min(1, Math.max(0, distance / TRIGGER_THRESHOLD));
      const isResting = currentPhase === "idle" || currentPhase === "settling";

      const indicatorOffset = isResting
        ? -64
        : Math.min(MAX_PULL, distance) - 44;
      const indicatorOpacity = currentPhase === "refreshing"
        ? 1
        : isResting
          ? 0
          : Math.min(1, progress * 1.15);
      const badgeScale = currentPhase === "refreshing"
        ? 1
        : isResting
          ? 0.68
          : 0.68 + 0.32 * progress;

      const wrap = indicatorWrapRef.current;
      if (wrap) {
        wrap.style.transform = `translate3d(-50%, ${indicatorOffset}px, 0)`;
        wrap.style.opacity = String(indicatorOpacity);
      }
      const badge = badgeRef.current;
      if (badge) {
        badge.style.transform = `scale(${badgeScale})`;
      }
      const arc = arcRef.current;
      if (arc) {
        arc.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
        arc.style.strokeDashoffset = `${RING_CIRCUMFERENCE * (1 - progress)}`;
      }
      const icon = iconRef.current;
      if (icon) {
        icon.style.transform = `rotate(${progress * 220}deg)`;
      }
      const content = contentRef.current;
      if (content) {
        content.style.transform =
          currentPhase === "idle"
            ? ""
            : `translate3d(0, ${(distance * 0.45).toFixed(2)}px, 0)`;
      }
    }

    function scheduleVisual(distance: number, currentPhase: PullPhase) {
      visualRef.current = { distance, phase: currentPhase };
      // Synchronous attribute write keeps DOM assertions deterministic; styles
      // are only painted once per animation frame.
      writeDataAttributes(distance, currentPhase);
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const visual = visualRef.current;
        applyVisual(visual.distance, visual.phase);
      });
    }

    function settle() {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      // Paint the pulled transform before enabling the spring-settle transition.
      applyVisual(visualRef.current.distance, visualRef.current.phase);
      indicatorWrapRef.current?.classList.remove("is-pulling");
      indicatorWrapRef.current?.classList.add("is-settling");
      contentRef.current?.classList.add("is-settling");
      setPhaseSync("settling");
      writeDataAttributes(0, "settling");
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        applyVisual(0, "settling");
      });
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        indicatorWrapRef.current?.classList.remove("is-settling");
        contentRef.current?.classList.remove("is-settling");
        setPhaseSync("idle");
        applyVisual(0, "idle");
        writeDataAttributes(0, "idle");
      }, SETTLE_MS);
    }

    function resetGesture() {
      gestureRef.current = {
        active: false,
        confirmedVertical: false,
        startX: 0,
        startY: 0,
        damped: 0,
        vibrated: false,
      };
    }

    function abortGesture() {
      const wasPulling = phaseRef.current === "pulling";
      resetGesture();
      if (wasPulling) settle();
    }

    function isPtrAllowed(): boolean {
      if (disabledRef.current) return false;
      if (!isTouchOrMobileViewport()) return false;
      if (isLiveInterviewPath(pathnameRef.current)) return false;
      if (isLiveInterviewPath(window.location.pathname)) return false;
      return true;
    }

    async function finishRefresh() {
      setPhaseSync("refreshing");
      scheduleVisual(TRIGGER_THRESHOLD, "refreshing");
      indicatorWrapRef.current?.classList.remove("is-pulling", "is-settling");
      contentRef.current?.classList.remove("is-settling");

      const startedAt = Date.now();
      try {
        window.dispatchEvent(
          new CustomEvent(DATA_REFRESH_EVENT, {
            detail: { source: "pull-to-refresh", at: startedAt },
          }),
        );
        // invalidateQueries with refetchType "active" marks stale and refetches
        // active queries immediately (deduping in-flight requests).
        await queryClient.invalidateQueries({ refetchType: "active" });
      } catch {
        // Refresh errors must never leave the indicator stuck.
      }
      if (!mountedRef.current) return;

      const remaining = Math.max(0, MIN_REFRESH_MS - (Date.now() - startedAt));
      if (remaining > 0) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, remaining));
      }
      if (!mountedRef.current) return;
      settle();
    }

    function onTouchStart(event: TouchEvent) {
      if (!isPtrAllowed() || hasOpenModalDialog() || event.touches.length !== 1) {
        abortGesture();
        return;
      }
      if (
        phaseRef.current === "refreshing" ||
        phaseRef.current === "settling" ||
        shouldSkipTarget(event.target) ||
        !areScrollContainersAtTop(event.target)
      ) {
        resetGesture();
        return;
      }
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
      const gesture = gestureRef.current;
      if (!gesture.active) return;

      if (
        !isPtrAllowed() ||
        hasOpenModalDialog() ||
        event.touches.length > 1 ||
        shouldSkipTarget(event.target)
      ) {
        abortGesture();
        return;
      }

      const touch = event.touches[0];
      const dx = touch.clientX - gesture.startX;
      const dy = touch.clientY - gesture.startY;

      if (!gesture.confirmedVertical) {
        if (dy <= 0) {
          // Upward or neutral gesture: release immediately for native scrolling.
          if (dy < 0 || Math.abs(dx) > 0) abortGesture();
          return;
        }
        if (Math.abs(dx) > Math.abs(dy)) {
          abortGesture();
          return;
        }
        if (!areScrollContainersAtTop(event.target)) {
          abortGesture();
          return;
        }
        gesture.confirmedVertical = true;
        // CRITICAL: claim native scroll on the FIRST downward vertical move
        // (even dy >= 1), while the event is still cancelable.
        if (event.cancelable) event.preventDefault();
      } else if (event.cancelable && dy > 0) {
        event.preventDefault();
      }

      if (dy <= 0) {
        abortGesture();
        return;
      }
      // When !event.cancelable we never call preventDefault (native owns the
      // scroll), but we still update the visual distance where possible.

      const damped = computeDampedPull(dy);
      gesture.damped = damped;
      if (phaseRef.current !== "pulling") {
        indicatorWrapRef.current?.classList.remove("is-settling");
        contentRef.current?.classList.remove("is-settling");
        setPhaseSync("pulling");
      }
      scheduleVisual(damped, "pulling");

      if (damped >= TRIGGER_THRESHOLD && !gesture.vibrated) {
        gesture.vibrated = true;
        try {
          navigator.vibrate?.(12);
        } catch {
          // Ignore vibration errors on unsupported browsers.
        }
      }
    }

    function onTouchEnd() {
      const gesture = gestureRef.current;
      if (!gesture.active) return;
      const shouldRefresh =
        gesture.confirmedVertical && gesture.damped >= TRIGGER_THRESHOLD;
      const wasPulling = phaseRef.current === "pulling";
      resetGesture();
      if (shouldRefresh) {
        void finishRefresh();
      } else if (wasPulling) {
        settle();
      }
    }

    function onTouchCancel() {
      const wasPulling = phaseRef.current === "pulling";
      resetGesture();
      if (wasPulling) settle();
    }

    writeDataAttributes(0, "idle");

    window.addEventListener("touchstart", onTouchStart, { passive: true, capture: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false, capture: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true, capture: true });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true, capture: true });

    return () => {
      window.removeEventListener("touchstart", onTouchStart, true);
      window.removeEventListener("touchmove", onTouchMove, true);
      window.removeEventListener("touchend", onTouchEnd, true);
      window.removeEventListener("touchcancel", onTouchCancel, true);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
    };
  }, [queryClient]);

  const isRefreshing = phase === "refreshing";

  return (
    <div
      ref={rootRef}
      className="cc-ptr-root"
      data-ptr-enabled={isEnabled ? "true" : "false"}
    >
      <div
        ref={indicatorWrapRef}
        className={`cc-ptr-indicator-wrap${phase === "pulling" ? " is-pulling" : ""}${phase === "settling" ? " is-settling" : ""}`}
        style={{
          transform: "translate3d(-50%, -64px, 0)",
          opacity: 0,
        }}
        aria-hidden={!isRefreshing}
        role={isRefreshing ? "status" : undefined}
        aria-label={isRefreshing ? "Refreshing content" : undefined}
      >
        <div ref={badgeRef} className="cc-ptr-badge" style={{ transform: "scale(0.68)" }}>
          {isRefreshing ? (
            <span className="cc-ptr-spinner" />
          ) : (
            <>
              <svg className="cc-ptr-ring" viewBox="0 0 44 44" aria-hidden="true">
                <circle className="cc-ptr-progress-track" cx="22" cy="22" r={RING_RADIUS} />
                <circle
                  ref={arcRef}
                  className="cc-ptr-progress-arc"
                  cx="22"
                  cy="22"
                  r={RING_RADIUS}
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={RING_CIRCUMFERENCE}
                />
              </svg>
              <svg
                ref={iconRef}
                className="cc-ptr-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ transform: "rotate(0deg)" }}
              >
                <path d="M21 12a9 9 0 1 1-3.1-6.8" />
                <polyline points="21 3 21 9 15 9" />
              </svg>
            </>
          )}
        </div>
      </div>
      <div
        ref={contentRef}
        className={`cc-ptr-content${phase === "settling" ? " is-settling" : ""}`}
      >
        {children}
      </div>
    </div>
  );
}
