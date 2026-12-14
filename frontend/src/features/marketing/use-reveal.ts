import { useEffect, useRef } from "react";

export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    if (preference.matches) return;

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      if (!preference.matches && !element.matches(":focus-within")) {
        element.dataset.reveal = "entered";
      }
      observer.disconnect();
    }, { rootMargin: "0px 0px -32px 0px", threshold: 0 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return ref;
}
