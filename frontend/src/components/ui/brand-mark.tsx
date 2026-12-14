import { useTheme } from "@/shared/theme";

function CurrentBrandImage() {
  const { resolvedTheme } = useTheme();
  return <img className="brand-mark-image" src={`/brand/career-copilot-${resolvedTheme}.png`} alt="" />;
}

export function BrandMark({ compact = false, currentThemeOnly = false }: { compact?: boolean; currentThemeOnly?: boolean }) {
  return (
    <span className={`brand-mark${compact ? " brand-mark-compact" : ""}`} aria-hidden="true">
      {currentThemeOnly ? <CurrentBrandImage /> : <>
        <img className="brand-mark-image brand-mark-image-light" src="/brand/career-copilot-light.png" alt="" />
        <img className="brand-mark-image brand-mark-image-dark" src="/brand/career-copilot-dark.png" alt="" />
      </>}
    </span>
  );
}
