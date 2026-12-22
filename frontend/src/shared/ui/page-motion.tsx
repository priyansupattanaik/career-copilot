import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { createPortal } from "react-dom";
import "./page-motion.css";

const entryForm = /^\/sign-?(in|up)$/;

// Inside Suspense so the animation begins when the destination is ready.
// Keep the router, navigation chrome and focus targets mounted throughout.
export function PageMotion({ workspace = false }: { workspace?: boolean }) {
  const { pathname, hash } = useLocation();
  const direction = useNavigationType();
  const navigation = useEffectEvent(() => ({ direction, hash }));
  const previous = useRef<string | null>(null);

  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = pathname;
    const visit = navigation();
    // Filters, section anchors and history restoration own their scroll positions.
    if (visit.direction !== "POP" && !visit.hash && from !== pathname) {
      window.scrollTo({ top: 0, behavior: "instant" });
      if (workspace) document.querySelector(".workbench-main")?.scrollTo({ top: 0, behavior: "instant" });
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reduced.matches || (from && entryForm.test(from) && entryForm.test(pathname))) return;

    const target = workspace
      ? document.querySelector(".settings-route-content")
        ?? document.querySelector(".workbench-route-content")
      : document.querySelector("#root main") ?? document.getElementById("root");
    if (!target?.animate) return;

    // Public pages can contain fixed controls. Only translate the workspace body.
    const reverse = visit.direction === "POP" && from && from !== pathname;
    const compact = window.innerWidth <= 640;
    const drift = compact ? 6 : 10;
    const offset = reverse ? -drift : drift;
    const el = target instanceof HTMLElement ? target : null;
    const prevWillChange = el?.style.willChange ?? "";
    if (el) el.style.willChange = workspace ? "transform, opacity" : "opacity";

    const animation = target.animate(
      [
        {
          opacity: workspace ? 0.55 : 0.78,
          ...(workspace && { transform: `translate3d(0, ${offset}px, 0)` }),
        },
        {
          opacity: 1,
          ...(workspace && { transform: "translate3d(0, 0, 0)" }),
        },
      ],
      {
        id: "page-arrival",
        duration: compact ? 280 : 320,
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
      },
    );
    const cleanup = () => {
      if (el) el.style.willChange = prevWillChange;
    };
    const cancel = () => {
      animation.cancel();
      cleanup();
    };
    animation.addEventListener("finish", cleanup, { once: true });
    animation.addEventListener("cancel", cleanup, { once: true });
    reduced.addEventListener("change", cancel);
    return () => {
      reduced.removeEventListener("change", cancel);
      animation.removeEventListener("finish", cleanup);
      animation.removeEventListener("cancel", cleanup);
      cancel();
    };
  }, [pathname, workspace]);

  return createPortal(
    <div key={pathname} aria-hidden="true" className="page-light-trail" />,
    document.body,
  );
}
