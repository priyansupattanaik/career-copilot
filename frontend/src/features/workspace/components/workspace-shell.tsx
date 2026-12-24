import { MotionConfig, motion } from "motion/react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { matchPath, useLocation, useNavigate } from "react-router-dom";
import { BrandMark } from "@/components/ui/brand-mark";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { createClient } from "@/features/auth/api/client";
import { isDemoSession } from "@/features/auth/demo-session";
import { publicProfileUrl } from "@/features/auth/public-origin";
import { normalizePublicProfileUsername } from "@/features/profile/model/public-profile-username";
import { useWorkspaceBootstrap } from "@/features/workspace/bootstrap-context";
import { ProfileCompletionAssistant } from "@/features/workspace/components/profile-completion-assistant";
import { DEMO_COOKIE_NAME } from "@/shared/config";
import { usePwaInstall } from "@/shared/pwa/use-pwa-install";
import { prefetchRoute, prefetchWorkspace } from "@/shared/route-prefetch";
import { routes } from "@/shared/routes";
import { Link } from "@/shared/ui/router-link";
import { ThemeToggle } from "@/shared/ui/theme-toggle";
import { useTheme } from "@/shared/theme";
import { CrossfadeLabel, SPRING_PANEL, SPRING_TRACK } from "@/components/ui/motion-system";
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
  ["/mock-interview/live", "Live interview"],
  ["/mock-interview/reports", "Reports"],
  ["/mock-interview/report/:sessionId", "Report"],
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

/** Warm route chunks on hover, keyboard focus, and touch down — never on click. */
function prefetchProps(href: string | readonly string[]) {
  const prefetch = () => {
    if (typeof href === "string") prefetchRoute(href);
    else href.forEach(prefetchRoute);
  };
  return {
    onPointerEnter: prefetch,
    onFocus: prefetch,
    onTouchStart: prefetch,
  };
}

function WorkspaceLogo({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="workbench-logo-link workbench-logo-toggle"
      onClick={onToggle}
      aria-expanded={!collapsed}
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      title={collapsed ? "Click to expand sidebar" : "Click to collapse sidebar"}
    >
      <BrandMark compact currentThemeOnly />
      <span className="workbench-logo-text">Career Copilot</span>
    </button>
  );
}

export function WorkspaceShell({ children, rail = "standard" }: { children: ReactNode; rail?: "standard" | "wide" }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const pwaInstall = usePwaInstall({ pathname });
  const { data: bootstrap } = useWorkspaceBootstrap();
  const main = useRef<HTMLElement>(null);
  const moreContent = useRef<HTMLDivElement>(null);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const overlayOrigin = useRef<string | null>(null);
  const resumeRouteFocus = useRef<(() => void) | null>(null);
  const nextFocus = useRef<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const { resolvedTheme, cycleTheme } = useTheme();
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
    const cancelPrefetch = prefetchWorkspace();
    function onScroll() {
      setIsScrolled(window.scrollY > 8 || (main.current?.parentElement?.scrollTop ?? 0) > 8);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelPrefetch?.();
      window.removeEventListener("scroll", onScroll);
    };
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
    <MotionConfig reducedMotion="user">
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
          <motion.aside
            className="modern-rail"
            aria-label="Workspace sidebar"
            initial={false}
            animate={{ width: sidebarCollapsed ? 76 : 244 }}
            transition={SPRING_PANEL}
          >
                <div className="workbench-mobile-brand modern-rail-header">
                  <WorkspaceLogo collapsed={sidebarCollapsed} onToggle={toggleSidebar} />
                </div>
                  <nav className="marked-nav modern-rail-scroll" aria-label="Primary">
                    <div className="modern-rail-group">
                      <span className="modern-rail-section-title">Workspace</span>
                      {[
                        { item: dashboard, label: "Today" },
                        { item: resume, label: "Resume" },
                        { item: interview, label: "Interview" },
                        { item: learning, label: "Learning" },
                        { item: jobs, label: "Jobs" },
                      ].map(({ item, label }) => {
                        const active = Boolean(currentLocation(pathname, item));
                        return (
                          <Link key={item.href} href={item.href} aria-current={currentLocation(pathname, item)}
                            title={label}
                            className="modern-rail-link"
                            onClick={event => markNavigation(event, item.href)}
                            {...prefetchProps(item.href)}>
                            {active && (
                              <motion.span
                                layoutId="sidebar-active-pill"
                                className="modern-rail-active-pill"
                                transition={SPRING_TRACK}
                                aria-hidden="true"
                              />
                            )}
                            <span className="workbench-rail-icon"><CopilotIcon name={item.icon} size={19} active={active} /></span>
                            <span className="modern-rail-label">{label}</span>
                          </Link>
                        );
                      })}
                    </div>
                    <div className="modern-rail-group">
                      <span className="modern-rail-section-title">Network</span>
                      {[
                        { item: community, label: "Community" },
                      ].map(({ item, label }) => {
                        const active = Boolean(currentLocation(pathname, item));
                        return (
                          <Link key={item.href} href={item.href} aria-current={currentLocation(pathname, item)}
                            title={label}
                            className="modern-rail-link"
                            onClick={event => markNavigation(event, item.href)}
                            {...prefetchProps(item.href)}>
                            {active && (
                              <motion.span
                                layoutId="sidebar-active-pill"
                                className="modern-rail-active-pill"
                                transition={SPRING_TRACK}
                                aria-hidden="true"
                              />
                            )}
                            <span className="workbench-rail-icon"><CopilotIcon name={item.icon} size={19} active={active} /></span>
                            <span className="modern-rail-label">{label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </nav>
                  <div className="modern-rail-footer">
                    <nav className="marked-nav modern-rail-utility" aria-label="Account and settings">
                      <Link href={settings.href} aria-current={currentLocation(pathname, settings)}
                        title="Settings"
                        className="modern-rail-link"
                        onClick={event => markNavigation(event, settings.href)}
                        {...prefetchProps(settings.href)}>
                        {Boolean(currentLocation(pathname, settings)) && (
                          <motion.span
                            layoutId="sidebar-active-pill"
                            className="modern-rail-active-pill"
                            transition={SPRING_TRACK}
                            aria-hidden="true"
                          />
                        )}
                        <span className="workbench-rail-icon"><CopilotIcon name={settings.icon} size={19} active={Boolean(currentLocation(pathname, settings))} /></span>
                        <span className="modern-rail-label">Settings</span>
                      </Link>
                    </nav>
                    <div className="modern-rail-account">
                      <Link href={publicProfileHref} className="modern-rail-user" title={fullName}
                        onClick={event => markNavigation(event, publicProfileHref)}
                        {...prefetchProps(publicProfileHref)}>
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
                        {...prefetchProps("/sign-in")}
                        disabled={loggingOut}
                        aria-label={loggingOut ? "Signing out" : "Log out"}
                        title="Log out"
                      >
                        <CopilotIcon name="logout" size={16} />
                      </button>
                    </div>
                  </div>
          </motion.aside>
          <div className="workbench-main" onScroll={(event) => setIsScrolled(event.currentTarget.scrollTop > 8)}>
            <header className={`workbench-topbar${isScrolled ? " is-scrolled" : ""}`}>
              <div className="workbench-topbar-inner">
                <span className="workspace-context" data-subpage={pathname !== routes.dashboard ? "true" : undefined}>
                  {pathname === routes.dashboard ? (
                    bootstrap?.profile?.full_name?.trim() ? "Good to see you, " + fullName.split(/\s+/)[0] : "Today"
                  ) : detail && category && pathname !== category.href ? (
                    <span className="workspace-breadcrumb">
                      <Link href={category.href} className="workspace-breadcrumb-parent" onClick={(event) => markNavigation(event, category.href)} {...prefetchProps(category.href)}>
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
                  <div id="profile-reminder-slot" />
                  <ThemeToggle />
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
                          <Link href={publicProfileHref} onClick={(event) => markNavigation(event, publicProfileHref)} {...prefetchProps(publicProfileHref)}>
                            <CopilotIcon name="account" size={16} /> View profile
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link href={routes.settings} onClick={(event) => markNavigation(event, routes.settings)} {...prefetchProps(routes.settings)}>
                            <CopilotIcon name="edit" size={16} /> Profile settings
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link href="/settings/account" onClick={(event) => markNavigation(event, "/settings/account")} {...prefetchProps("/settings/account")}>
                            <CopilotIcon name="settings" size={16} /> Settings
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => cycleTheme()}>
                          <CrossfadeLabel
                            value={resolvedTheme === "light" ? "dark" : "light"}
                            items={[
                              { id: "dark", label: <span className="workbench-label-swap"><CopilotIcon name="moon" size={16} /> Switch to dark mode</span> },
                              { id: "light", label: <span className="workbench-label-swap"><CopilotIcon name="sun" size={16} /> Switch to light mode</span> },
                            ]}
                          />
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem isDanger onSelect={() => void logout()} disabled={loggingOut} {...prefetchProps("/sign-in")}>
                          <CopilotIcon name="logout" size={16} /> <CrossfadeLabel value={loggingOut ? "Signing out…" : "Log out"} labels={["Signing out…", "Log out"]} />
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenuPortal>
                  </DropdownMenu>
                </div>
              </div>
            </header>
            <main id="main" ref={main} tabIndex={-1} aria-label={currentTitle} className="workbench-content">
              <div className="workbench-route-content">
                {children}
              </div>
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
                    {...prefetchProps(destination.href)}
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
                  {...prefetchProps(more.map((item) => item.href))}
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
                      {...prefetchProps(item.href)}
                    >
                      <span className="workbench-nav-icon"><CopilotIcon name={item.icon} size={20} active={active} /></span>
                      <span className="workbench-nav-label">{item.label}</span>
                    </Link>
                  );
                })}
                {!pwaInstall.isStandalone && pwaInstall.platform !== "desktop" ? (
                  <button
                    type="button"
                    className="workbench-nav-item"
                    onClick={() => {
                      setMoreForPath(null);
                      pwaInstall.openTutorial();
                    }}
                  >
                    <span className="workbench-nav-icon"><CopilotIcon name="download" size={20} /></span>
                    <span className="workbench-nav-label">Install App</span>
                  </button>
                ) : null}
              </nav>
              <div className="workbench-more-footer">
                <button type="button" className="wb-button wb-button-destructive" onClick={() => void logout()} disabled={loggingOut} {...prefetchProps("/sign-in")}>
                  <CopilotIcon name="logout" size={16} /> <CrossfadeLabel value={loggingOut ? "Signing out…" : "Log out"} labels={["Signing out…", "Log out"]} />
                </button>
              </div>
            </SheetContent>
          </Sheet>
          <ProfileCompletionAssistant />
        </ToastProvider>
      </div>
    </TooltipProvider>
    </MotionConfig>
  );
}
