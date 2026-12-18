import { useTheme } from "@/shared/theme";

function BrandImage({ theme, className = "" }: { theme: "light" | "dark"; className?: string }) {
  const src = `/brand/career-copilot-${theme}.svg`;
  return (
    <picture style={{ display: "contents" }}>
      <source media="(prefers-reduced-motion: reduce)" srcSet={src + "#still"} />
      <img className={`brand-mark-image ${className}`} src={src} alt="" />
    </picture>
  );
}

export function BrandMark({ compact = false, currentThemeOnly = false }: { compact?: boolean; currentThemeOnly?: boolean }) {
  const { resolvedTheme } = useTheme();
  return (
    <span className={`brand-mark${compact ? " brand-mark-compact" : ""}`} aria-hidden="true">
      {currentThemeOnly ? <BrandImage theme={resolvedTheme} /> : <>
        <BrandImage theme="light" className="brand-mark-image-light" />
        <BrandImage theme="dark" className="brand-mark-image-dark" />
      </>}
    </span>
  );
}
