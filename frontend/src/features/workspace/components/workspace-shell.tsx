import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { matchPath, useLocation, useNavigate } from "react-router-dom";
import { BrandMark } from "@/components/ui/brand-mark";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { createClient } from "@/features/auth/api/client";
import { isDemoSession } from "@/features/auth/demo-session";
import { publicProfileUrl } from "@/features/auth/public-origin";
import { normalizePublicProfileUsername } from "@/features/profile/model/public-profile-username";
import { useWorkspaceBootstrap } from "@/features/workspace/bootstrap-context";
import { DEMO_COOKIE_NAME } from "@/shared/config";
import { prefetchRoute, prefetchWorkspace } from "@/shared/route-prefetch";
import { routes } from "@/shared/routes";
import { Link } from "@/shared/ui/router-link";
import { ThemeToggle } from "@/shared/ui/theme-toggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Sheet,
  SheetClose,
  SheetContent,
  SheetTrigger,
  ToastProvider,
  TooltipProvider,
} from "@/shared/ui/workbench";

const destinations = {
  dashboard: { href: routes.dashboard, label: "Dashboard", icon: "dashboard" },
  resume: { href: routes.resume, label: "Resume Analysis", icon: "resume" },
  interview: { href: routes.interview, label: "Mock Interview", icon: "interview" },
  learning: { href: routes.learning, label: "Learning Path", icon: "learning" },
  jobs: { href: routes.jobs, label: "Recommended Jobs", icon: "jobs" },
  community: { href: routes.community, label: "Community", icon: "community" },
  settings: { href: routes.settings, match: "/settings", label: "Settings", icon: "settings" },
} as const;

const { dashboard, resume, interview, learning, jobs, community, settings } = destinations;
const primary = [dashboard, resume, interview, learning, jobs, community];
const mobile = [
  { destination: dashboard, shortLabel: "Today" },
  { destination: resume, shortLabel: "Resume" },
  { destination: interview, shortLabel: "Interview" },
  { destination: jobs, shortLabel: "Jobs" },
];
const more = [learning, community, settings];
const detailRoutes = [
  ["/jobs/saved", "Saved jobs"],
  ["/jobs/:jobId", "Job details"],
  ["/learning/:pathId", "Learning details"],
  ["/mock-interview/preparation", "Preparation"],
  ["/mock-interview/setup", "Setup"],
  ["/mock-interview/report/:sessionId", "Report"],
  ["/mock-interview/session/:sessionId", "Session"],
  ["/resume-analysis/new", "New analysis"],
  ["/resume-analysis/report/:reportId/improve", "Resume improvement"],
  ["/resume-analysis/report/:reportId", "Report"],
  ["/settings/profile", "Profile"],
  ["/settings/account", "Account"],
  ["/settings/preferences", "Preferences"],
  ["/settings/privacy", "Privacy"],
] as const;

function currentLocation(pathname: string, item: (typeof destinations)[keyof typeof destinations]) {
  if (pathname === item.href) return "page";
  const match = "match" in item ? item.match : item.href;
  if (pathname === match || pathname.startsWith(`${match}/`)) return "location";
}

function WorkspaceLogo({ onNavigate }: { onNavigate: (event: MouseEvent<HTMLAnchorElement>, href: string) => void }) {
  return (
    <Link
      href={routes.dashboard}
      className="workbench-logo-link"
      onMouseEnter={() => prefetchRoute(routes.dashboard)}
      onFocus={() => prefetchRoute(routes.dashboard)}
      onClick={(event) => onNavigate(event, routes.dashboard)}
      aria-label="Career Copilot dashboard"
    >

      <BrandMark compact currentThemeOnly />
      <span className="workbench-logo-text">Career Copilot</span>
    </Link>
  );
}

type CommandSegment = "all" | "goto" | "actions" | "jobs" | "people";
type CommandEntry = { href: string; label: string; segment: Exclude<CommandSegment, "all">; hint?: string };

const COMMAND_ENTRIES: CommandEntry[] = [
  { href: routes.dashboard, label: "Today (Dashboard)", segment: "goto", hint: "G D" },
  { href: routes.resume, label: "Resume Analysis", segment: "goto", hint: "G R" },
  { href: routes.interview, label: "Mock Interview", segment: "goto", hint: "G I" },
  { href: routes.jobs, label: "Jobs", segment: "goto", hint: "G J" },
  { href: routes.learning, label: "Learning Plan", segment: "goto", hint: "G L" },
  { href: routes.community, label: "Community", segment: "goto", hint: "G C" },
  { href: routes.settings, label: "Settings", segment: "goto", hint: "G S" },
  { href: "/resume-analysis/new", label: "New resume check", segment: "actions" },
  { href: "/mock-interview/setup", label: "Start mock interview", segment: "actions" },
  { href: "/settings/profile", label: "Edit profile", segment: "actions" },
  { href: "/settings/privacy", label: "Privacy & public profile", segment: "actions" },
  { href: "/jobs", label: "Explore open roles", segment: "jobs" },
  { href: "/jobs/saved", label: "Saved jobs pipeline", segment: "jobs" },
  { href: "/community", label: "Browse public profiles", segment: "people" },
  { href: "/teams", label: "Meet the Career Copilot team", segment: "people" },
];

const SHORTCUT_LIST = [
  { keys: "Ctrl / ⌘ K", desc: "Open search & command palette" },
  { keys: "G then D", desc: "Go to Today (Dashboard)" },
  { keys: "G then R", desc: "Go to Resume Analysis" },
  { keys: "G then I", desc: "Go to Mock Interview" },
  { keys: "G then J", desc: "Go to Jobs" },
  { keys: "G then L", desc: "Go to Learning" },
  { keys: "G then C", desc: "Go to Community" },
  { keys: "G then S", desc: "Go to Settings" },
  { keys: "?", desc: "Toggle keyboard shortcuts" },
];

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

function WorkspaceSearch() {
  const [open, setOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [segment, setSegment] = useState<CommandSegment>("all");
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [recentHrefs, setRecentHrefs] = useState<string[]>(() => {
    try {
      const raw = window.sessionStorage.getItem("cc-recent-cmd");
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);

  const q = query.trim().toLowerCase();
  const filtered = COMMAND_ENTRIES.filter((entry) => {
    if (segment !== "all" && entry.segment !== segment) return false;
    if (!q) return true;
    return entry.label.toLowerCase().includes(q) || (entry.hint?.toLowerCase().includes(q) ?? false);
  });

  const activeIdx = filtered.length ? Math.min(selectedIdx, filtered.length - 1) : 0;

  function goTo(href: string) {
    setOpen(false);
    setQuery("");
    setSelectedIdx(0);
    setRecentHrefs((prev) => {
      const next = [href, ...prev.filter((h) => h !== href)].slice(0, 4);
      try { window.sessionStorage.setItem("cc-recent-cmd", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
    navigate(href);
  }

  useEffect(() => {
    if (open) {
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    let gPending = false;
    let gTimer = 0;

    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !event.repeat) {
        event.preventDefault();
        setShortcutsOpen(false);
        setOpen((prev) => !prev);
        return;
      }
      if (event.key === "Escape") {
        if (open) setOpen(false);
        if (shortcutsOpen) setShortcutsOpen(false);
        return;
      }
      if (isEditableTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (open || document.querySelector('[role="dialog"]')) return;

      if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      const key = event.key.toLowerCase();
      if (gPending) {
        gPending = false;
        window.clearTimeout(gTimer);
        const map: Record<string, string> = {
          d: routes.dashboard,
          r: routes.resume,
          i: routes.interview,
          j: routes.jobs,
          l: routes.learning,
          c: routes.community,
          s: routes.settings,
        };
        if (map[key]) {
          event.preventDefault();
          navigate(map[key]);
        }
        return;
      }
      if (key === "g") {
        gPending = true;
        gTimer = window.setTimeout(() => { gPending = false; }, 900);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(gTimer);
    };
  }, [navigate, open, shortcutsOpen]);

  const recentEntries = recentHrefs
    .map((href) => COMMAND_ENTRIES.find((c) => c.href === href))
    .filter((x): x is CommandEntry => Boolean(x));

  return (
    <>
      <button
        type="button"
        className="tr-search-pill workspace-search"
        aria-keyshortcuts="Control+k Meta+k"
        onClick={() => setOpen(true)}
      >
        <CopilotIcon name="search" size={16} />
        <span>Search or jump to…</span>
        <kbd className="workspace-search-kbd">Ctrl K</kbd>
      </button>

      {open ? (
        <div
          className="tr-palette-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Search and command palette"
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
        >
          <div className="tr-palette-sheet">
            <div className="tr-palette-input-row">
              <CopilotIcon name="search" size={18} />
              <input
                ref={inputRef}
                className="tr-palette-input"
                aria-label="Search or jump to a page or action"
                placeholder="Search or jump to…"
                value={query}
                onChange={(e) => { setQuery(e.target.value); setSelectedIdx(0); }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSelectedIdx((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSelectedIdx((i) => Math.max(0, i - 1));
                  } else if (e.key === "Enter" && !e.nativeEvent.isComposing && filtered[activeIdx]) {
                    e.preventDefault();
                    goTo(filtered[activeIdx].href);
                  }
                }}
              />
              <button type="button" className="tr-block-toggle" onClick={() => setOpen(false)}>Esc</button>
            </div>
            <div className="tr-palette-tabs" role="tablist" aria-label="Search categories">
              {(["all", "goto", "actions", "jobs", "people"] as CommandSegment[]).map((seg) => (
                <button
                  key={seg}
                  type="button"
                  role="tab"
                  aria-selected={segment === seg}
                  className={`tr-palette-tab${segment === seg ? " is-active" : ""}`}
                  onClick={() => { setSegment(seg); setSelectedIdx(0); }}
                >
                  {seg === "all" ? "All" : seg === "goto" ? "Go to" : seg === "actions" ? "Actions" : seg === "jobs" ? "Jobs" : "People"}
                </button>
              ))}
            </div>
            <nav className="tr-palette-list" aria-label="Search results">
              {!q && segment === "all" && recentEntries.length > 0 ? (
                <div style={{ padding: "4px 8px 8px" }}>
                  <div className="tr-block-mono" style={{ padding: "4px 6px" }}>Recent</div>
                  {recentEntries.map((item) => (
                    <button key={`recent-${item.href}`} type="button" className="tr-palette-item" onClick={() => goTo(item.href)}>
                      <span>{item.label}</span>
                      <span className="tr-palette-item-meta">{item.hint ?? "Recent"}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {filtered.map((item, idx) => (
                <button
                  key={item.href}
                  type="button"
                  className={`tr-palette-item${idx === activeIdx ? " is-selected" : ""}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => goTo(item.href)}
                >
                  <span>{item.label}</span>
                  <span className="tr-palette-item-meta">{item.hint ?? item.segment}</span>
                </button>
              ))}
              {filtered.length === 0 ? (
                <p role="status" style={{ padding: "16px 12px", margin: 0, color: "var(--wb-text-secondary)" }}>
                  No matches. Try “resume”, “interview”, or “jobs”.
                </p>
              ) : null}
            </nav>
            <div className="tr-palette-footer">
              <span>↑↓ Navigate · Enter Open · Esc Close</span>
              <span>Press ? for shortcuts</span>
            </div>
          </div>
        </div>
      ) : null}

      {shortcutsOpen ? (
        <div
          className="tr-palette-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard shortcuts"
          onClick={(e) => { if (e.target === e.currentTarget) setShortcutsOpen(false); }}
        >
          <div className="tr-palette-sheet">
            <div className="tr-palette-input-row" style={{ justifyContent: "space-between" }}>
              <strong>Keyboard shortcuts</strong>
              <button type="button" className="tr-block-toggle" onClick={() => setShortcutsOpen(false)}>Esc</button>
            </div>
            <div className="tr-palette-list">
              {SHORTCUT_LIST.map((s) => (
                <div key={s.keys} className="tr-palette-item" style={{ cursor: "default" }}>
                  <span>{s.desc}</span>
                  <kbd className="modern-rail-kbd">{s.keys}</kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}


export function WorkspaceShell({ children, rail = "standard" }: { children: ReactNode; rail?: "standard" | "wide" }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { data: bootstrap } = useWorkspaceBootstrap();
  const main = useRef<HTMLElement>(null);
  const moreContent = useRef<HTMLDivElement>(null);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const overlayOrigin = useRef<string | null>(null);
  const resumeRouteFocus = useRef<(() => void) | null>(null);
  const nextFocus = useRef<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [isScrolled, setIsScrolled] = useState(() => window.scrollY > 8);
  const [moreForPath, setMoreForPath] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try { return window.localStorage.getItem("cc-sidebar-collapsed") === "1"; } catch { return false; }
  });
  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try { window.localStorage.setItem("cc-sidebar-collapsed", next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  }
  if (moreForPath && moreForPath !== pathname) setMoreForPath(null);
  const moreOpen = moreForPath === pathname;
  const fullName = bootstrap?.profile?.full_name?.trim() || "Your account";
  const initials = fullName.split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("").toUpperCase();
  const avatarUrl = bootstrap?.profile?.avatar_url;
  const username = normalizePublicProfileUsername(bootstrap?.profile?.username || "");
  const publicProfileHref = username ? publicProfileUrl(username) : routes.settings;
  const category = [...primary, settings].find((item) => currentLocation(pathname, item));
  const moreActive = more.some((item) => currentLocation(pathname, item));
  const detail = detailRoutes.find(([pattern]) => matchPath(pattern, pathname))?.[1];
  const currentTitle = detail ?? category?.label ?? "Workspace";

  useEffect(() => {
    prefetchWorkspace();
    function onScroll() {
      setIsScrolled(window.scrollY > 8);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.title = `${currentTitle} · Career Copilot`;
  }, [currentTitle]);

  useEffect(() => {
    if (!moreOpen) return;
    const desktop = window.matchMedia("(min-width: 861px) and (min-height: 480px)");
    function closeAtDesktop() {
      if (desktop.matches) setMoreForPath(null);
    }
    desktop.addEventListener("change", closeAtDesktop);
    return () => desktop.removeEventListener("change", closeAtDesktop);
  }, [moreOpen]);

  useEffect(() => {
    const target = main.current;
    if (!target || !nextFocus.current) return;
    if (nextFocus.current !== pathname) {
      nextFocus.current = null;
      return;
    }
    let frame = 0;
    function focusWhenReady() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (nextFocus.current !== pathname || overlayOrigin.current !== null || !target || target.querySelector("[data-workspace-loading]")) return;
        nextFocus.current = null;
        if (!target.contains(document.activeElement)) target.focus({ preventScroll: true });
      });
    }
    resumeRouteFocus.current = focusWhenReady;
    const observer = new MutationObserver(focusWhenReady);
    observer.observe(target, { childList: true, subtree: true });
    focusWhenReady();
    return () => {
      resumeRouteFocus.current = null;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [pathname]);

  function markNavigation(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (href.startsWith("/") && !href.startsWith("//") && href !== pathname) nextFocus.current = href;
    setMoreForPath(null);
  }

  function restoreOverlayFocus(event: Event, trigger: HTMLButtonElement | null) {
    event.preventDefault();
    const origin = overlayOrigin.current;
    overlayOrigin.current = null;
    if (origin !== window.location.pathname) {
      resumeRouteFocus.current?.();
      return;
    }
    if (trigger?.getClientRects().length) trigger.focus({ preventScroll: true });
    else main.current?.focus({ preventScroll: true });
  }

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await createClient()?.auth.signOut();
      document.cookie = `${DEMO_COOKIE_NAME}=; Max-Age=0; Path=/; SameSite=Lax`;
      navigate("/sign-in?signedOut=1", { replace: true });
    } catch {
      navigate("/sign-in?error=revocation_failed", { replace: true });
    } finally {
      setLoggingOut(false);
    }
  }

  const avatar = (
    <span className="workbench-avatar-art" aria-hidden="true">
      {avatarUrl ? <img src={avatarUrl} alt="" /> : initials}
    </span>
  );

  return (
    <TooltipProvider delayDuration={200}>
      <div className={`workspace workbench-shell${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`} data-marked="" data-workspace-rail={rail} data-area={category?.icon}>
        <ToastProvider>
          <a href="#main" className="wb-skip-link" onClick={(event) => {
            if (!main.current) return;
            event.preventDefault();
            main.current.focus();
            main.current.scrollIntoView({ block: "start" });
          }}>
            Skip to content
          </a>
          <aside className="modern-rail" aria-label="Workspace sidebar">
                <div className="workbench-mobile-brand modern-rail-header">
                  <WorkspaceLogo onNavigate={markNavigation} />
                  <button
                    type="button"
                    className="tr-shell-collapse-btn"
                    onClick={toggleSidebar}
                    aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                    aria-pressed={sidebarCollapsed}
                    title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                  >
                    <span aria-hidden="true">{sidebarCollapsed ? "»" : "«"}</span>
                  </button>
                </div>
                  <nav className="marked-nav modern-rail-scroll" aria-label="Primary">
                    <div className="modern-rail-group">
                      <span className="modern-rail-section-title">Workspace</span>
                      {[
                        { item: dashboard, label: "Today", hint: "G D" },
                        { item: resume, label: "Resume", hint: "G R" },
                        { item: interview, label: "Interview", hint: "G I" },
                        { item: learning, label: "Learning", hint: "G L" },
                        { item: jobs, label: "Jobs", hint: "G J" },
                      ].map(({ item, label, hint }) => {
                        const active = Boolean(currentLocation(pathname, item));
                        return (
                          <Link key={item.href} href={item.href} aria-current={currentLocation(pathname, item)}
                            title={sidebarCollapsed ? `${label} (${hint})` : label}
                            onClick={event => markNavigation(event, item.href)}
                            onFocus={() => prefetchRoute(item.href)} onMouseEnter={() => prefetchRoute(item.href)}>
                            <span className="workbench-rail-icon"><CopilotIcon name={item.icon} size={19} active={active} /></span>
                            <span className="modern-rail-label">{label}</span>
                            <kbd className="modern-rail-kbd">{hint}</kbd>
                          </Link>
                        );
                      })}
                    </div>
                    <div className="modern-rail-group">
                      <span className="modern-rail-section-title">Network</span>
                      {[
                        { item: community, label: "Community", hint: "G C" },
                      ].map(({ item, label, hint }) => {
                        const active = Boolean(currentLocation(pathname, item));
                        return (
                          <Link key={item.href} href={item.href} aria-current={currentLocation(pathname, item)}
                            title={sidebarCollapsed ? `${label} (${hint})` : label}
                            onClick={event => markNavigation(event, item.href)}
                            onFocus={() => prefetchRoute(item.href)} onMouseEnter={() => prefetchRoute(item.href)}>
                            <span className="workbench-rail-icon"><CopilotIcon name={item.icon} size={19} active={active} /></span>
                            <span className="modern-rail-label">{label}</span>
                            <kbd className="modern-rail-kbd">{hint}</kbd>
                          </Link>
                        );
                      })}
                    </div>
                  </nav>
                  <div className="modern-rail-footer">
                    <nav className="marked-nav modern-rail-utility" aria-label="Account and settings">
                      <Link href={settings.href} aria-current={currentLocation(pathname, settings)}
                        title={sidebarCollapsed ? "Settings (G S)" : "Settings"}
                        onClick={event => markNavigation(event, settings.href)}
                        onFocus={() => prefetchRoute(settings.href)} onMouseEnter={() => prefetchRoute(settings.href)}>
                        <span className="workbench-rail-icon"><CopilotIcon name={settings.icon} size={19} active={Boolean(currentLocation(pathname, settings))} /></span>
                        <span className="modern-rail-label">Settings</span>
                        <kbd className="modern-rail-kbd">G S</kbd>
                      </Link>
                    </nav>
                    <div className="modern-rail-account">
                      <Link href={publicProfileHref} className="modern-rail-user" title={fullName}
                        onClick={event => markNavigation(event, publicProfileHref)}>
                        {avatar}
                        <span className="modern-rail-user-meta">
                          <strong>{fullName}</strong>
                          <small>{username ? `@${username}` : "Workspace"}</small>
                        </span>
                      </Link>
                      <button
                        type="button"
                        className="modern-rail-signout"
                        onClick={() => void logout()}
                        disabled={loggingOut}
                        aria-label={loggingOut ? "Signing out" : "Log out"}
                        title="Log out"
                      >
                        <CopilotIcon name="logout" size={16} />
                      </button>
                    </div>
                  </div>
          </aside>
          <div className="workbench-main">
            <header className={`workbench-topbar${isScrolled ? " is-scrolled" : ""}`}>
              <div className="workbench-topbar-inner">
                <span className="workspace-context" data-subpage={pathname !== routes.dashboard ? "true" : undefined}>
                  {pathname === routes.dashboard ? (
                    bootstrap?.profile?.full_name?.trim() ? "Good to see you, " + fullName.split(/\s+/)[0] : "Today"
                  ) : detail && category && pathname !== category.href ? (
                    <span className="workspace-breadcrumb">
                      <Link href={category.href} className="workspace-breadcrumb-parent" onClick={(event) => markNavigation(event, category.href)}>
                        {category.label}
                      </Link>
                      <span className="workspace-breadcrumb-sep" aria-hidden="true">/</span>
                      <span className="workspace-breadcrumb-current">{detail}</span>
                    </span>
                  ) : (
                    currentTitle
                  )}
                </span>
                <div className="workbench-topbar-actions">
                  <WorkspaceSearch />
                  <ThemeToggle compact />
                  {isDemoSession() ? <span className="workbench-demo-badge">Demo workspace</span> : null}
                  <DropdownMenu onOpenChange={(open) => { if (open) overlayOrigin.current = pathname; }}>
                    <DropdownMenuTrigger asChild>
                      <button ref={accountTrigger} type="button" className="workbench-avatar-btn" aria-label={`Account menu for ${fullName}`}>
                        <span aria-hidden="true">{avatar}</span>
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuPortal>
                      <DropdownMenuContent
                        align="end" side="bottom" collisionPadding={12} data-workspace-overlay=""
                        className="workbench-account-menu"
                        onCloseAutoFocus={(event) => restoreOverlayFocus(event, accountTrigger.current)}
                      >
                        <div className="workbench-account-identity">
                          {avatar}
                          <div><strong>{fullName}</strong>{username ? <small>@{username}</small> : null}</div>
                        </div>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem asChild>
                          <Link href={publicProfileHref} onClick={(event) => markNavigation(event, publicProfileHref)}>
                            <CopilotIcon name="account" size={16} /> View profile
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link href={routes.settings} onClick={(event) => markNavigation(event, routes.settings)}>
                            <CopilotIcon name="edit" size={16} /> Profile settings
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link href="/settings/account" onClick={(event) => markNavigation(event, "/settings/account")}>
                            <CopilotIcon name="settings" size={16} /> Settings
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem isDanger onSelect={() => void logout()} disabled={loggingOut}>
                          <CopilotIcon name="logout" size={16} /> {loggingOut ? "Signing out…" : "Log out"}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenuPortal>
                  </DropdownMenu>
                </div>
              </div>
            </header>
            <main id="main" ref={main} tabIndex={-1} aria-label={currentTitle} className="workbench-content">
              <div key={pathname} className="workbench-route-content">{children}</div>
            </main>
          </div>
          <Sheet open={moreOpen} onOpenChange={(open) => {
            if (open) overlayOrigin.current = pathname;
            setMoreForPath(open ? pathname : null);
          }}>
            <nav className="workbench-bottom-bar" aria-label="Mobile Primary">
              {mobile.map(({ destination, shortLabel }) => {
                const active = Boolean(currentLocation(pathname, destination));
                return (
                  <Link
                    key={destination.href}
                    href={destination.href}
                    aria-label={destination.label}
                    aria-current={currentLocation(pathname, destination)}
                    onClick={(event) => markNavigation(event, destination.href)}
                    className="workbench-tab-slot" data-area={destination.icon}
                  >
                    <span className="workbench-tab-icon">
                      <CopilotIcon name={destination.icon} size={22} active={active} />
                    </span>
                    <span className="workbench-tab-label">{shortLabel}</span>
                  </Link>
                );
              })}
              <SheetTrigger asChild>
                <button
                  ref={moreTrigger}
                  type="button"
                  className={`workbench-tab-slot${moreActive ? " is-active" : ""}`}
                  aria-label="More navigation options"
                  aria-current={moreActive ? "location" : moreOpen ? "true" : undefined}
                >
                  <span className="workbench-tab-icon">
                    <CopilotIcon name="more" size={22} active={moreActive || moreOpen} />
                  </span>
                  <span className="workbench-tab-label">More</span>
                </button>
              </SheetTrigger>
            </nav>
            <SheetContent
              ref={moreContent}
              title="More workspace pages"
              className="workbench-more-sheet"
              aria-describedby={undefined}
              onOpenAutoFocus={(event) => {
                const nav = moreContent.current?.querySelector("nav");
                const firstAction = nav?.querySelector<HTMLElement>("[aria-current]") ?? nav?.querySelector<HTMLElement>("a");
                if (firstAction) {
                  event.preventDefault();
                  firstAction.focus();
                }
              }}
              onCloseAutoFocus={(event) => restoreOverlayFocus(event, moreTrigger.current)}
            >
              <SheetClose className="workbench-sheet-close" aria-label="Close more navigation">
                <CopilotIcon name="close" size={18} />
              </SheetClose>
              <nav aria-label="More destinations" className="workbench-more-nav">
                {more.map((item) => {
                  const active = Boolean(currentLocation(pathname, item));
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className="workbench-nav-item" data-area={item.icon}
                      aria-current={currentLocation(pathname, item)}
                      onClick={(event) => markNavigation(event, item.href)}
                    >
                      <span className="workbench-nav-icon"><CopilotIcon name={item.icon} size={20} active={active} /></span>
                      <span className="workbench-nav-label">{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
              <div className="workbench-more-footer">
                <button type="button" className="wb-button wb-button-destructive" onClick={() => void logout()} disabled={loggingOut}>
                  <CopilotIcon name="logout" size={16} /> {loggingOut ? "Signing out…" : "Log out"}
                </button>
              </div>
            </SheetContent>
          </Sheet>
        </ToastProvider>
      </div>
    </TooltipProvider>
  );
}
