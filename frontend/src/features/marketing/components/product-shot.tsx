import { useEffect, useState } from "react";
import meta from "../product-shot-meta.json";

export type ShotName = "report" | "interview" | "roadmap" | "jobs" | "interview-mobile";

const sizes = meta as Record<string, { width: number; height: number }>;

function useTheme() {
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  );
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setTheme(root.dataset.theme === "dark" ? "dark" : "light");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

/** Real demo-mode screen. Light and dark files follow the page theme. */
export function ProductShot({
  name,
  alt,
  priority = false,
}: {
  name: ShotName;
  alt: string;
  priority?: boolean;
}) {
  const theme = useTheme();
  const key = `${name}-${theme}`;
  const size = sizes[key] || sizes[`${name}-light`];
  const base = `/landing/product/${key}`;
  return (
    <picture>
      <source type="image/avif" srcSet={`${base}.avif`} />
      <img
        src={`${base}.webp`}
        alt={alt}
        width={size.width}
        height={size.height}
        loading={priority ? "eager" : "lazy"}
        decoding="async"
      />
    </picture>
  );
}
