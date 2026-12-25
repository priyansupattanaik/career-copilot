import { useTheme } from "@/shared/theme";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { StateLabelCrossfade } from "@/shared/ui/state-label-crossfade";

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { theme, resolvedTheme, cycleTheme } = useTheme();
  const isLight = resolvedTheme === "light";
  const label = isLight ? "Switch to dark mode" : "Switch to light mode";
  const icon = isLight ? "moon" : "sun";
  return (
    <button
      type="button"
      className={`theme-toggle${compact ? " theme-toggle-compact" : ""} touch-manipulation`}
      onClick={cycleTheme}
      aria-label={label}
      title={label}
      data-theme-toggle=""
      data-current-theme={theme}
    >
      <span className="theme-toggle-icon" aria-hidden="true">
        <CopilotIcon name={icon} size={16} />
      </span>
      {!compact && (
        <span className="theme-toggle-label">
          <StateLabelCrossfade value={isLight ? "Dark" : "Light"} options={["Dark", "Light"]} />
        </span>
      )}
    </button>
  );
}
