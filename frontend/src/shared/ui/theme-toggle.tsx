import { useTheme } from "@/shared/theme";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { CrossfadeLabel } from "@/components/ui/motion-system";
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
      <CrossfadeLabel
        className="theme-toggle-icon"
        value={icon}
        items={[
          { id: "moon", label: <CopilotIcon name="moon" size={16} /> },
          { id: "sun", label: <CopilotIcon name="sun" size={16} /> },
        ]}
      />
      {!compact && (
        <span className="theme-toggle-label">
          <StateLabelCrossfade value={isLight ? "Dark" : "Light"} options={["Dark", "Light"]} />
        </span>
      )}
    </button>
  );
}
