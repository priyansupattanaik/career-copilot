import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

export type ThemePreference = "light" | "dark";
export type ResolvedTheme = "light" | "dark";

type ThemeContextValue = {
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  cycleTheme: () => void;
  resolvedTheme: ResolvedTheme;
};

const STORAGE_KEY = "career-copilot-theme";
const DEFAULT_THEME_VALUE: ThemeContextValue = {
  theme: "light",
  setTheme: () => undefined,
  cycleTheme: () => undefined,
  resolvedTheme: "light",
};

export const ThemeContext = createContext(DEFAULT_THEME_VALUE);

function isThemePreference(value: string | null): value is ThemePreference {
  return value === "light" || value === "dark";
}

function readPreference(): ThemePreference {
  if (typeof window === "undefined") return "light";
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isThemePreference(stored)) return stored;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

// One in-memory value so a route change cannot read storage before the click handler writes it.
let memoryTheme: ThemePreference = readPreference();

export function readStoredTheme(): ThemePreference {
  return memoryTheme;
}

export function resolveTheme(theme: ThemePreference = readStoredTheme()): ResolvedTheme {
  return theme;
}

export function applyThemeToDocument(theme: ThemePreference = readStoredTheme()): void {
  if (typeof document !== "undefined") {
    const resolved = resolveTheme(theme);
    const root = document.documentElement;
    if (root.getAttribute("data-theme") !== resolved) {
      root.setAttribute("data-theme-switching", "true");
      root.setAttribute("data-theme", resolved);
      root.style.colorScheme = resolved;
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            root.removeAttribute("data-theme-switching");
          });
        });
      } else {
        root.removeAttribute("data-theme-switching");
      }
    } else {
      root.setAttribute("data-theme", resolved);
      root.style.colorScheme = resolved;
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", resolved === "dark" ? "#000000" : "#ffffff");
    }
  }
}

function subscribeToThemeChanges(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) onChange();
  };
  const onThemeChange = () => onChange();
  window.addEventListener("storage", onStorage);
  window.addEventListener("career-copilot:theme-change", onThemeChange);
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener?.("change", onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("career-copilot:theme-change", onThemeChange);
    media?.removeEventListener?.("change", onChange);
  };
}

function commitTheme(theme: ThemePreference) {
  memoryTheme = theme;
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // The document still updates when storage is unavailable.
  }
  applyThemeToDocument(theme);
  window.dispatchEvent(new Event("career-copilot:theme-change"));
}

function prefersReducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function storeTheme(theme: ThemePreference) {
  // Commit before any view transition. A route change in the same turn must see this theme.
  commitTheme(theme);
  const start = document.startViewTransition?.bind(document);
  if (!start || prefersReducedMotion()) return;
  try {
    start(() => {
      applyThemeToDocument(theme);
    });
  } catch {
    applyThemeToDocument(theme);
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const getServerTheme = (): ThemePreference => "light";
  const theme = useSyncExternalStore(subscribeToThemeChanges, readStoredTheme, getServerTheme);
  const resolvedTheme = resolveTheme(theme);
  useEffect(() => applyThemeToDocument(readStoredTheme()), [pathname, theme]);
  const setTheme = useCallback((nextTheme: ThemePreference) => storeTheme(nextTheme), []);
  const cycleTheme = useCallback(() => {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
  }, [setTheme, theme]);
  const value = useMemo(
    () => ({ theme, setTheme, cycleTheme, resolvedTheme }),
    [cycleTheme, resolvedTheme, setTheme, theme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
