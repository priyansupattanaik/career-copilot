import { useTheme } from "@/shared/theme";
import { CopilotIcon } from "@/components/ui/copilot-icons";

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { theme, resolvedTheme, cycleTheme } = useTheme();
  const isLight = resolvedTheme === "light";
  const label = isLight ? "Switch to dark mode" : "Switch to light mode";
  return (
    <button
      type="button"
      className={`theme-toggle${compact ? " theme-toggle-compact" : ""}`}
      onClick={cycleTheme}
      aria-label={label}
      title={label}
      data-theme-toggle=""
      data-current-theme={theme}
    >
      <CopilotIcon name={isLight ? "moon" : "sun"} size={16} />
      {!compact && <span className="theme-toggle-label">{isLight ? "Dark" : "Light"}</span>}
    </button>
  );
}
