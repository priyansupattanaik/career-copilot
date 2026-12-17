import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { matchPath, useLocation, useNavigate } from "react-router-dom";
import { buildDashboardView } from "@/features/dashboard";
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
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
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
  { destination: dashboard, shortLabel: "Home" },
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
      <span className="workbench-logo-mark"><BrandMark compact /></span>
      <span className="workbench-logo-text">Career Copilot</span>
    </Link>
  );
}

const commands = [
  ...primary,
  { href: "/resume-analysis/new", label: "New resume analysis" },
  { href: "/mock-interview/setup", label: "Set up mock interview" },
  { href: "/jobs/saved", label: "Saved jobs" },
  ...["Profile", "Account", "Preferences", "Privacy"].map((name) => ({
    href: "/settings/" + name.toLowerCase(), label: name + " settings",
  })),
  { href: "/teams", label: "Teams" },
];

function WorkspaceSearch() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const results = commands.filter(({ label }) => label.toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !event.repeat) {
        event.preventDefault();
        if (!document.querySelector('[role="dialog"]')) setOpen(true);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  return (
    <Sheet open={open} onOpenChange={(value) => { setOpen(value); setQuery(""); }}>
      <SheetTrigger className="workspace-search" aria-keyshortcuts="Control+k Meta+k">Search</SheetTrigger>
      <SheetContent className="workspace-palette" title="Search workspace" showHandle={false} aria-describedby={undefined}>
        <input aria-label="Find a page or action" placeholder="Find a page or action" value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && results.length) {
              setOpen(false);
              setQuery("");
              navigate(results[0].href);
            }
          }} />
        <SheetClose className="workspace-search">Close</SheetClose>
        <nav aria-label="Search results">
          {results.map(({ href, label }) => (
            <SheetClose asChild key={href}><Link href={href}>{label}</Link></SheetClose>
          ))}
          {!results.length && <p role="status">No matches. Try “resume” or “jobs”.</p>}
        </nav>
      </SheetContent>
    </Sheet>
  );
}

const visitedTitles = new Set<string>();

export function WorkspaceShell({ children, rail = "standard" }: { children: ReactNode; rail?: "standard" | "wide" }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { data: bootstrap } = useWorkspaceBootstrap();
  const main = useRef<HTMLElement>(null);
  const next = bootstrap ? buildDashboardView(bootstrap).next : null;
  const markedPage = pathname === routes.dashboard || Boolean(matchPath("/resume-analysis/report/:reportId", pathname));
  const focusMode = pathname.startsWith("/mock-interview/session/");
  useEffect(() => {
    if (markedPage || focusMode || visitedTitles.has(pathname) || !main.current) return;
    const container = main.current;
    function reveal() {
      const title = container.querySelector("h1");
      if (!title) return;
      visitedTitles.add(pathname);
      title.classList.add("workspace-title-enter");
      observer.disconnect();
    }
    const observer = new MutationObserver(reveal);
    observer.observe(container, { subtree: true, childList: true });
    reveal();
    return () => observer.disconnect();
  }, [focusMode, markedPage, pathname]);
  const moreContent = useRef<HTMLDivElement>(null);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const overlayOrigin = useRef<string | null>(null);
  const resumeRouteFocus = useRef<(() => void) | null>(null);
  const nextFocus = useRef<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [isScrolled, setIsScrolled] = useState(() => window.scrollY > 8);
  const [moreForPath, setMoreForPath] = useState<string | null>(null);
  if (moreForPath && moreForPath !== pathname) setMoreForPath(null);
  const moreOpen = moreForPath === pathname;
  const fullName = bootstrap?.profile?.full_name?.trim() || "Your account";
  const initials = fullName.split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("").toUpperCase();
  const avatarUrl = bootstrap?.profile?.avatar_url;
  const username = normalizePublicProfileUsername(bootstrap?.profile?.username || "");
  const publicProfileHref = username ? publicProfileUrl(username) : routes.settings;
  const category = [...primary, settings].find((item) => currentLocation(pathname, item));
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
    const desktop = window.matchMedia("(min-width: 768px) and (min-height: 480px)");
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
      navigate("/");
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
      <div className="workspace workbench-shell" data-marked={markedPage || undefined} data-workspace-rail={rail} data-area={category?.icon}>
        <ToastProvider>
          <a href="#main" className="wb-skip-link" onClick={(event) => {
            if (!main.current) return;
            event.preventDefault();
            main.current.focus();
            main.current.scrollIntoView({ block: "start" });
          }}>
            Skip to content
          </a>
          {!markedPage && <aside className="workbench-sidebar" aria-label="Workspace navigation">
            <div className="workbench-sidebar-header"><WorkspaceLogo onNavigate={markNavigation} /></div>
            <nav className="workbench-sidebar-nav" aria-label="Primary">
              <span className="workbench-nav-group" aria-hidden="true">Workspace</span>
              {[...primary, settings].map((item) => (
                <Tooltip key={item.href}>
                  <TooltipTrigger asChild>
                    <Link
                      href={item.href}
                      aria-label={item.label}
                      aria-current={currentLocation(pathname, item)}
                      className="workbench-nav-item" data-area={item.icon}
                      onClick={(event) => markNavigation(event, item.href)}
                      onMouseEnter={() => prefetchRoute(item.href)}
                      onFocus={() => prefetchRoute(item.href)}
                    >
                      <span className="workbench-nav-icon"><CopilotIcon name={item.icon} size={18} /></span>
                      <span className="workbench-nav-label">{item.label}</span>
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="right">{item.label}</TooltipContent>
                </Tooltip>
              ))}
            </nav>
          </aside>}
          <div className="workbench-main">
            <header className={`workbench-topbar${isScrolled ? " is-scrolled" : ""}`}>
              <div className="workbench-topbar-inner">
                <div className="workbench-mobile-brand"><WorkspaceLogo onNavigate={markNavigation} /></div>
                {markedPage ? (
                  <nav className="marked-nav" aria-label="Primary">
                    {[resume, interview, jobs, learning, community].map((item, index) => (
                      <Link key={item.href} href={item.href} aria-current={currentLocation(pathname, item)}
                        onClick={event => markNavigation(event, item.href)}
                        onFocus={() => prefetchRoute(item.href)} onMouseEnter={() => prefetchRoute(item.href)}>
                        {["Resume", "Interview", "Jobs", "Learn", "Community"][index]}
                      </Link>
                    ))}
                  </nav>
                ) : <nav className="workbench-breadcrumb" aria-label="Breadcrumb">
                  <ol>
                    <li><Link href={routes.dashboard} onClick={(event) => markNavigation(event, routes.dashboard)}>Workspace</Link></li>
                    {detail && category ? (
                      <li><Link href={category === settings ? "/settings" : category.href} onClick={(event) => markNavigation(event, category.href)}>{category.label}</Link></li>
                    ) : null}
                    <li aria-current="page" title={currentTitle}>{currentTitle}</li>
                  </ol>
                </nav>}
                <div className="workbench-topbar-actions">
                  <WorkspaceSearch />
                  {isDemoSession() ? <span className="workbench-demo-badge">Demo workspace</span> : null}
                  <DropdownMenu onOpenChange={(open) => { if (open) overlayOrigin.current = pathname; }}>
                    <DropdownMenuTrigger asChild>
                      <button ref={accountTrigger} type="button" className="workbench-avatar-btn" aria-label={`Account menu for ${fullName}`}>
                        {avatar}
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
              {!markedPage && next && !focusMode && pathname !== routes.dashboard && pathname !== next.actionHref && (
                <Link className="workspace-next" href={next.actionHref}>Next step · {next.actionLabel} →</Link>
              )}
              <div key={pathname} className="workbench-route-content">{children}</div>
            </main>
          </div>
          <Sheet open={moreOpen} onOpenChange={(open) => {
            if (open) overlayOrigin.current = pathname;
            setMoreForPath(open ? pathname : null);
          }}>
            <nav className="workbench-bottom-bar" aria-label="Mobile Primary">
              {mobile.map(({ destination, shortLabel }) => (
                <Link
                  key={destination.href}
                  href={destination.href}
                  aria-label={destination.label}
                  aria-current={currentLocation(pathname, destination)}
                  onClick={(event) => markNavigation(event, destination.href)}
                  className="workbench-tab-slot" data-area={destination.icon}
                >
                  <CopilotIcon name={destination.icon} size={20} />
                  <span className="workbench-tab-label">{shortLabel}</span>
                </Link>
              ))}
              <SheetTrigger asChild>
                <button
                  ref={moreTrigger}
                  type="button"
                  className={`workbench-tab-slot${more.some((item) => currentLocation(pathname, item)) ? " is-active" : ""}`}
                  aria-label="More navigation options"
                >
                  <CopilotIcon name="menu" size={20} />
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
                {more.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="workbench-nav-item" data-area={item.icon}
                    aria-current={currentLocation(pathname, item)}
                    onClick={(event) => markNavigation(event, item.href)}
                  >
                    <span className="workbench-nav-icon"><CopilotIcon name={item.icon} size={18} /></span>
                    <span className="workbench-nav-label">{item.label}</span>
                  </Link>
                ))}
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
