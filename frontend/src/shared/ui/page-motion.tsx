import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import "./page-motion.css";

const entryForm = /^\/sign-?(in|up)$/;

// Inside Suspense so the fade begins when the destination is ready.
// Keep the router, navigation chrome, and focus targets mounted.
export function PageMotion({ workspace = false }: { workspace?: boolean }) {
  const { pathname, hash } = useLocation();
  const direction = useNavigationType();
  const navigation = useEffectEvent(() => ({ direction, hash }));
  const previous = useRef<string | null>(null);

  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = pathname;
    const visit = navigation();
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

    const el = target instanceof HTMLElement ? target : null;
    const prevWillChange = el?.style.willChange ?? "";
    if (el) el.style.willChange = "opacity";

    // Compositor-only arrival: no layout properties, no delay before content is usable.
    const animation = target.animate(
      [{ opacity: 0.9 }, { opacity: 1 }],
      {
        id: "page-arrival",
        duration: 160,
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

  return null;
}
