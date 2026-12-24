import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useLocation } from "react-router-dom";
import { AnimatePresence, motion, type Variants } from "motion/react";
import { Link } from "@/shared/ui/router-link";
import { BrandMark } from "@/components/ui/brand-mark";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { useTheme } from "@/shared/theme";
import { prefetchRoute } from "@/shared/route-prefetch";
import { SPRING_EXIT, SPRING_PANEL, SPRING_SNAP } from "@/components/ui/motion-system";
import { snap, spring, stepSpring } from "../liquid-spring";
import "../liquid-header.css";

// Asymmetric deceleration / acceleration only — never symmetric ease-in-out.
const EASE_ENTER = [0.16, 1, 0.3, 1] as const;
const EASE_EXIT = [0.4, 0, 1, 1] as const;

type Rect = { x: number; y: number; w: number; h: number };

const PLATFORM_PAGES = [
  { href: "/resume-analysis?tab=upload", label: "Compare resume", copy: "See which requirements your experience supports." },
  { href: "/mock-interview/preparation", label: "Practice interview", copy: "Practise explaining the work behind each claim." },
  { href: "/learning", label: "Study plan", copy: "Follow a learning path for the skills you want to strengthen." },
  { href: "/jobs", label: "Jobs", copy: "Save opportunities and track the roles you are considering." },
] as const;

const TABLET_EXTRAS = [
  { href: "/community", label: "Community", copy: "Find a profile." },
  { href: "/teams", label: "Team", copy: "The people behind Career Copilot." },
] as const;

const MOBILE_PRODUCT = [
  ["Resume check", "/resume-analysis?tab=upload"],
  ["Practice interview", "/mock-interview/preparation"],
  ["Study plan", "/learning"],
  ["Jobs", "/jobs"],
] as const;

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return matches;
}

// The bar surface follows the theme, so the mark uses the theme-matched artwork.
function HeaderMark() {
  return <BrandMark compact currentThemeOnly />;
}

function ThemeMorph() {
  const { theme, resolvedTheme, cycleTheme } = useTheme();
  const label = theme === "light" ? "Theme: light. Switch to dark mode." : "Theme: dark. Switch to light mode.";
  return (
    <button type="button" className="lh-theme" data-mode={resolvedTheme} onClick={cycleTheme} aria-label={label} title={label}>
      <span className="lh-theme-ico" />
    </button>
  );
}

function Arrow() {
  return (
    <span className="lh-arrow" aria-hidden="true">
      <CopilotIcon name="go" size={16} className="lh-arrow-a" />
      <CopilotIcon name="go" size={16} className="lh-arrow-b" />
    </span>
  );
}

export function LiquidHeader({ className }: { className?: string }) {
  const { pathname } = useLocation();
  const atHome = pathname === "/";
  const SectionLink = atHome ? "a" : Link;
  const sectionHref = (id: string) => (atHome ? "#" + id : "/#" + id);

  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const coarse = useMedia("(pointer: coarse)");
  const compact = useMedia("(max-width: 767px)");
  const tablet = useMedia("(min-width: 768px) and (max-width: 1023px)");
  const [keyboardMode, setKeyboardMode] = useState(false);
  const [filterOk, setFilterOk] = useState(true);
  const flat = reduced || keyboardMode || !filterOk;

  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [platformOpen, setPlatformOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuMounted, setMenuMounted] = useState(false);
  const [menuProductOpen, setMenuProductOpen] = useState(false);
  // Hover/press tracking lives in refs so pointer travel never re-renders the header.
  const activeKeyRef = useRef<string | null>(null);
  const pressedRef = useRef(false);
  const triggerDownRef = useRef(false);
  const restoreFocusRef = useRef(false);

  const headerRef = useRef<HTMLElement>(null);
  const kickRef = useRef<() => void>(() => {});
  const barRef = useRef<HTMLDivElement>(null);
  const gooRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const platformBtnRef = useRef<HTMLButtonElement>(null);
  const platformWrapRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const platformId = useId();
  const menuId = useId();
  const menuProductId = useId();

  // Geometry measured from the real DOM, relative to the bar.
  const geo = useRef<{ logo: Rect; nav: Rect; actions: Rect; menu: Rect; items: Map<string, Rect>; bar: Rect } | null>(null);
  const blobRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const ctaWrapRef = useRef<HTMLSpanElement>(null);
  const ctaBox = useRef<{ cx: number; cy: number; w: number; h: number } | null>(null);

  const springs = useRef({
    hx: spring(), hw: spring(), ho: spring(0), sq: spring(1),
    sep: spring(0), ctaX: spring(0), ctaY: spring(0),
  });
  const raf = useRef(0);
  const lastT = useRef(0);
  const flags = useRef({ flat, coarse, compact });
  useEffect(() => { flags.current = { flat, coarse, compact }; }, [flat, coarse, compact]);

  // Geometry lives on the goo box. Frames only restyle the moving blobs.
  const setStatic = (name: string, value: string) => gooRef.current?.style.setProperty("--" + name, value);
  const setBlob = (name: string, prop: "transform" | "opacity" | "width", value: string) => {
    const el = blobRefs.current[name];
    if (el) el.style[prop] = value;
  };

  const paintStatic = useCallback(() => {
    const g = geo.current;
    const goo = gooRef.current;
    if (!g || !goo) return;
    const put = (name: string, r: Rect) => {
      setStatic(name + "-x", r.x.toFixed(2) + "px");
      setStatic(name + "-y", r.y.toFixed(2) + "px");
      setStatic(name + "-w", r.w.toFixed(2) + "px");
      setStatic(name + "-h", r.h.toFixed(2) + "px");
    };
    put("logo", g.logo);
    put("nav", g.nav);
    put("act", g.actions);
    put("menu", g.menu);
    // Necks bridge the gaps (unsplit geometry); the split animates them with transforms.
    const neck = (name: string, from: number, to: number) => {
      setStatic(name + "-x", (from - 10).toFixed(2) + "px");
      setStatic(name + "-w", Math.max(0, to - from + 20).toFixed(2) + "px");
    };
    neck("na", g.logo.x + g.logo.w, g.nav.x);
    neck("nb", g.nav.x + g.nav.w, g.actions.x);
    neck("nm", g.logo.x + g.logo.w, g.menu.x);
  }, []);

  const paint = useCallback(() => {
    const g = geo.current;
    const header = headerRef.current;
    if (!g || !header) return;
    const s = springs.current;
    const sep = s.sep.x;
    const shift = 16 * sep;
    const px = (v: number) => v.toFixed(2) + "px";
    setBlob("logo", "transform", "translateX(" + px(-shift) + ")");
    setBlob("act", "transform", "translateX(" + px(shift) + ")");
    setBlob("menu", "transform", "translateX(" + px(shift) + ")");
    // Neck na: left edge follows the logo (translate -shift), right edge stays on the nav.
    const naW = Math.max(0, g.nav.x - (g.logo.x + g.logo.w) + 20);
    setBlob("na", "transform", "translateX(" + px(-shift) + ") scale(" + (naW > 0 ? ((naW + shift) / naW).toFixed(4) : "1") + ", " + (1 - sep).toFixed(3) + ")");
    // Neck nb: left edge stays on the nav, right edge follows the actions.
    const nbW = Math.max(0, g.actions.x - (g.nav.x + g.nav.w) + 20);
    setBlob("nb", "transform", "scale(" + (nbW > 0 ? ((nbW + shift) / nbW).toFixed(4) : "1") + ", " + (1 - sep).toFixed(3) + ")");
    // Neck nm (mobile): both ends move apart.
    const nmW = Math.max(0, g.menu.x - (g.logo.x + g.logo.w) + 20);
    setBlob("nm", "transform", "translateX(" + px(-shift) + ") scale(" + (nmW > 0 ? ((nmW + 2 * shift) / nmW).toFixed(4) : "1") + ", " + (1 - sep).toFixed(3) + ")");
    const sepText = sep.toFixed(3);
    if (header.dataset.sep !== sepText) header.dataset.sep = sepText;
    const stretch = Math.min(0.35, Math.abs(s.hx.v) / 2600);
    const hw = Math.max(0, s.hw.x);
    setBlob("hover", "width", px(hw));
    setBlob("hover", "transform", "translateX(" + px(s.hx.x) + ") scale(" + (1 + stretch).toFixed(3) + ", " + (s.sq.x * (1 - stretch * 0.5)).toFixed(3) + ")");
    const ho = Math.max(0, Math.min(1, s.ho.x)).toFixed(3);
    setBlob("hover", "opacity", ho);
    if (header.dataset.hovO !== ho) header.dataset.hovO = ho;
    const reach = "translate(" + px(s.ctaX.x) + ", " + px(s.ctaY.x) + ")";
    setBlob("cta", "transform", reach);
    if (ctaWrapRef.current) ctaWrapRef.current.style.transform = reach;
  }, []);

  const tickRef = useRef<(now: number) => void>(() => {});
  const tick = useCallback((now: number) => {
    raf.current = 0;
    if (document.hidden) return;
    // Substep so a slow frame (the goo filter can cost tens of ms) still
    // advances the springs by wall-clock time. A single 100ms Euler step explodes.
    // A 0ms callback must not look "settled", and a slow goo frame must catch up.
    // Substeps stay at 16ms: one 100ms Euler step blows up. Cap at half a second.
    const raw = lastT.current ? (now - lastT.current) / 1000 : 1 / 60;
    if (raw <= 0) {
      raf.current = requestAnimationFrame(tickRef.current);
      return;
    }
    const elapsed = Math.min(0.5, raw);
    lastT.current = now;
    const s = springs.current;
    let moving = false;
    let remain = elapsed;
    while (remain > 0.0001) {
      const dt = Math.min(0.016, remain);
      remain -= dt;
      moving = stepSpring(s.hx, dt, 320, 24) || moving;
      moving = stepSpring(s.hw, dt, 320, 26) || moving;
      moving = stepSpring(s.ho, dt, 260, 30) || moving;
      moving = stepSpring(s.sq, dt, 520, 22) || moving;
      moving = stepSpring(s.sep, dt, 170, 28) || moving;
      moving = stepSpring(s.ctaX, dt, 220, 20) || moving;
      moving = stepSpring(s.ctaY, dt, 220, 20) || moving;
    }
    if (Math.abs(s.sep.t - s.sep.x) < 0.03) snap(s.sep);
    paint();
    if (moving) raf.current = requestAnimationFrame(tickRef.current);
    else lastT.current = 0;
  }, [paint]);

  useEffect(() => { tickRef.current = tick; }, [tick]);

  const kick = useCallback(() => {
    if (flags.current.flat) {
      const s = springs.current;
      for (const k of Object.keys(s) as (keyof typeof s)[]) snap(s[k]);
      paint();
      return;
    }
    if (!raf.current && !document.hidden) {
      lastT.current = 0;
      raf.current = requestAnimationFrame(tickRef.current);
    }
  }, [paint]);
  useEffect(() => { kickRef.current = kick; }, [kick]);

  const measure = useCallback(() => {
    const bar = barRef.current;
    if (!bar) return;
    blobRefs.current = {};
    bar.querySelectorAll<HTMLSpanElement>("[data-lh-blob]").forEach((el) => { blobRefs.current[el.dataset.lhBlob ?? ""] = el; });
    ctaWrapRef.current = bar.querySelector<HTMLSpanElement>("[data-lh-cta-wrap]");
    const b = bar.getBoundingClientRect();
    const rel = (el: Element | null): Rect => {
      if (!el) return { x: 0, y: 0, w: 0, h: 0 };
      const r = el.getBoundingClientRect();
      return { x: r.left - b.left, y: r.top - b.top, w: r.width, h: r.height };
    };
    const visible = (el: Element | null) => Boolean(el && (el as HTMLElement).getClientRects().length);
    const pad = (r: Rect, px: number, py: number): Rect => ({ x: r.x - px, y: r.y - py, w: r.w + px * 2, h: r.h + py * 2 });
    const brand = bar.querySelector<HTMLElement>('[data-lh="brand"]');
    const logo = pad(rel(brand), 16, 6);
    const navEl = navRef.current;
    const navVisible = visible(navEl);
    const nav = navVisible ? pad(rel(navEl), 8, 6) : { x: b.width / 2, y: logo.y, w: 0, h: logo.h };
    const menuVisible = visible(menuBtnRef.current);
    const actions = pad(rel(actionsRef.current), 8, 6);
    const menu = menuVisible ? pad(rel(menuBtnRef.current), 2, 2) : actions;
    const items = new Map<string, Rect>();
    bar.querySelectorAll<HTMLElement>("[data-lh-item]").forEach((el) => {
      if (visible(el)) items.set(el.dataset.lhItem ?? "", rel(el));
    });
    geo.current = { logo, nav: navVisible ? nav : logo, actions, menu, items, bar: { x: b.left, y: b.top, w: b.width, h: b.height } };
    paintStatic();
    const goo = gooRef.current;
    if (goo) {
      setStatic("--bar-h".slice(2), b.height.toFixed(2) + "px");
      const ind = navVisible ? rel(navEl) : null;
      if (ind) {
        setStatic("hov-y", (ind.y + 4).toFixed(2) + "px");
        setStatic("hov-h", (ind.h - 8).toFixed(2) + "px");
      }
    }
    const cta = bar.querySelector<HTMLElement>('[data-lh-item="cta"]');
    if (cta && cta.getClientRects().length) {
      const cr = rel(cta);
      // Cached for the magnetic CTA so pointer moves never read layout.
      ctaBox.current = { cx: b.left + cr.x + cr.w / 2, cy: b.top + cr.y + cr.h / 2, w: cr.w, h: cr.h };
      setStatic("ctab-x", (cr.x - 8).toFixed(2) + "px");
      setStatic("ctab-y", (cr.y - 4).toFixed(2) + "px");
      setStatic("ctab-w", (cr.w + 16).toFixed(2) + "px");
      setStatic("ctab-h", (cr.h + 8).toFixed(2) + "px");
    } else {
      ctaBox.current = null;
    }
    // Place the indicator instantly on first measure.
    const s = springs.current;
    const activeKey = activeKeyRef.current;
    if (activeKey) {
      const r = items.get(activeKey);
      if (r) { s.hx.t = r.x; s.hw.t = r.w; if (s.ho.t !== 1) { s.ho.t = 1; queueMicrotask(() => kickRef.current()); } }
    }
    paint();
  }, [paint, paintStatic]);

  useLayoutEffect(() => { measure(); }, [measure, compact, tablet, scrolled]);

  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    let scheduled = 0;
    const queue = () => {
      if (scheduled) return;
      scheduled = requestAnimationFrame(() => { scheduled = 0; measure(); });
    };
    const ro = new ResizeObserver(queue);
    ro.observe(bar);
    [navRef.current, actionsRef.current].forEach((el) => el && ro.observe(el));
    bar.querySelectorAll<HTMLElement>("[data-lh-item], [data-lh]").forEach((el) => ro.observe(el));
    const remeasure = queue;
    document.fonts?.ready.then(remeasure);
    document.fonts?.addEventListener?.("loadingdone", remeasure);
    window.addEventListener("resize", remeasure);
    window.addEventListener("orientationchange", remeasure);
    const mo = new MutationObserver(remeasure);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      if (scheduled) cancelAnimationFrame(scheduled);
      ro.disconnect();
      mo.disconnect();
      document.fonts?.removeEventListener?.("loadingdone", remeasure);
      window.removeEventListener("resize", remeasure);
      window.removeEventListener("orientationchange", remeasure);
    };
  }, [measure]);

  // Filter support probe: if the goo filter cannot be applied, fall back to solid shapes.
  useEffect(() => {
    try {
      const probe = document.createElement("div");
      probe.style.filter = "url(#goo)";
      const ok = typeof SVGFEColorMatrixElement !== "undefined" && probe.style.filter !== "";
      if (!ok) setFilterOk(false);
    } catch {
      setFilterOk(false);
    }
  }, []);

  // Input modality: keyboard-only mode uses the flat fallback.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Tab") setKeyboardMode(true); };
    const onPointer = () => setKeyboardMode(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);

  // Scroll: split past 80px, hide on fast downward scroll, show on upward scroll.
  useEffect(() => {
    let last = window.scrollY;
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      void last;
      last = y;
      const split = y > 48;
      setScrolled(split);
      springs.current.sep.t = split ? 1 : 0;
      // Keep header fixed and fluidly visible at all scroll positions.
      setHidden(false);
      kick();
    };
    const onScroll = () => { if (!frame && !document.hidden) frame = requestAnimationFrame(update); };
    update();
    // Upward wheel deltas on WebKit arrive in small pieces and never cross -8 in one frame.
    let up = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) {
        up += e.deltaY;
        if (up < -8) { setHidden(false); up = 0; }
      } else up = 0;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", onWheel);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [kick]);

  // WebKit applies scrollY before it fires "scroll" (often ~300ms later). While motion
  // is reduced there is no spring to hide that gap, so sample the position directly.
  useEffect(() => {
    if (!reduced) return;
    let last = window.scrollY;
    let watch = 0;
    const sample = () => {
      watch = 0;
      if (document.hidden) return;
      const y = window.scrollY;
      if (y !== last) {
        last = y;
        const split = y > 80;
        setScrolled(split);
        springs.current.sep.t = split ? 1 : 0;
        kick();
      }
      watch = requestAnimationFrame(sample);
    };
    watch = requestAnimationFrame(sample);
    return () => cancelAnimationFrame(watch);
  }, [reduced, kick]);

  useEffect(() => { springs.current.sep.t = scrolled ? 1 : 0; kick(); }, [scrolled, flat, kick]);

  // Stop the loop while the tab is hidden; resume if anything is unsettled.
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        if (raf.current) cancelAnimationFrame(raf.current);
        raf.current = 0;
      } else {
        kick();
        window.dispatchEvent(new Event('scroll'));
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      if (raf.current) cancelAnimationFrame(raf.current);
      // StrictMode remounts effects: clear the id so later kicks can schedule again.
      raf.current = 0;
    };
  }, [kick]);

  // Hover / focus indicator target, driven imperatively (no React state).
  const setActive = useCallback((key: string | null) => {
    if (activeKeyRef.current === key) return;
    activeKeyRef.current = key;
    const s = springs.current;
    const r = key ? geo.current?.items.get(key) : undefined;
    if (r) {
      if (s.ho.x < 0.01 || flags.current.coarse || flags.current.flat) { snap(s.hx, r.x); snap(s.hw, r.w); }
      s.hx.t = r.x;
      s.hw.t = r.w;
      s.ho.t = 1;
    } else {
      s.ho.t = 0;
    }
    kick();
  }, [kick]);
  const setPress = useCallback((on: boolean) => {
    if (pressedRef.current === on) return;
    pressedRef.current = on;
    springs.current.sq.t = on ? 0.78 : 1;
    kick();
  }, [kick]);

  // Platform panel: outside pointerdown, Escape, focus leaving.
  // Explicitly ignoring the trigger prevents a pointerdown/click double toggle.
  useEffect(() => {
    if (!platformOpen) return;
    const inTriggerOrWrap = (target: EventTarget | null) => {
      const node = target instanceof Node ? target : null;
      return Boolean(
        (node && platformWrapRef.current?.contains(node)) ||
        (node && platformBtnRef.current?.contains(node)),
      );
    };
    const onDown = (e: PointerEvent) => {
      if (inTriggerOrWrap(e.target)) return;
      setPlatformOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setPlatformOpen(false);
        platformBtnRef.current?.focus();
      }
    };
    // focusin, not blur: WebKit often omits relatedTarget, so the panel stayed open.
    const onFocus = (e: FocusEvent) => {
      if (inTriggerOrWrap(e.target)) return;
      setPlatformOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocus);
    };
  }, [platformOpen]);

  // Link clicks close menus without stealing focus; only user dismissal restores it.
  const closeMenu = useCallback(() => {
    restoreFocusRef.current = false;
    setMenuOpen(false);
    setMenuProductOpen(false);
  }, []);

  const dismissMenu = useCallback(() => {
    restoreFocusRef.current = true;
    setMenuOpen(false);
    setMenuProductOpen(false);
  }, []);

  // Deterministic AnimatePresence lifecycle: mount on open, unmount on exit complete.
  // Rapid close → reopen cancels the exit without ever losing the sheet.
  useEffect(() => {
    if (menuOpen) setMenuMounted(true);
  }, [menuOpen]);

  const onSheetExitComplete = useCallback(() => {
    setMenuMounted(false);
    if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      requestAnimationFrame(() => menuBtnRef.current?.focus({ preventScroll: true }));
    }
  }, []);

  // Route changes always close both menus and never restore focus to the old trigger.
  useEffect(() => {
    restoreFocusRef.current = false;
    setPlatformOpen(false);
    setMenuOpen(false);
    setMenuProductOpen(false);
  }, [pathname]);

  // Scroll lock: overflow: clip + scrollbar-width padding prevents layout shift.
  // Keyed to menuMounted so the lock lasts exactly as long as the sheet is mounted.
  useEffect(() => {
    if (!menuMounted) return;
    const body = document.body;
    const prevOverflow = body.style.overflow;
    const prevPadRight = body.style.paddingRight;
    const gutter = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
    body.style.overflow = "clip";
    if (gutter > 0) {
      body.style.paddingRight = prevPadRight
        ? `calc(${prevPadRight} + ${gutter}px)`
        : `${gutter}px`;
    }
    return () => {
      body.style.overflow = prevOverflow;
      body.style.paddingRight = prevPadRight;
    };
  }, [menuMounted]);

  // Inert background while the sheet is open; cleanup always releases it.
  useEffect(() => {
    if (!menuOpen) return;
    const page = document.querySelector(".landing-page");
    const targets = page ? Array.from(page.children).filter((el) => el !== headerRef.current) : [];
    const hadInert = targets.map((el) => el.hasAttribute("inert"));
    targets.forEach((el) => el.setAttribute("inert", ""));
    return () => {
      targets.forEach((el, i) => {
        if (hadInert[i]) el.setAttribute("inert", "");
        else el.removeAttribute("inert");
      });
    };
  }, [menuOpen]);

  // Outside-click dismissal, Escape, focus trap, and initial focus on the X control.
  useEffect(() => {
    if (!menuOpen || !menuMounted) return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    const getFocusable = () =>
      [menuBtnRef.current, ...Array.from(sheet.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'))]
        .filter((el): el is HTMLElement => Boolean(el && el.getClientRects().length));
    const focusFrame = requestAnimationFrame(() => menuBtnRef.current?.focus({ preventScroll: true }));
    const onDown = (e: PointerEvent) => {
      const target = e.target instanceof Node ? e.target : null;
      if (target && menuBtnRef.current?.contains(target)) return; // the button handles its own toggle
      if (target === sheet || !sheet.contains(target)) dismissMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismissMenu();
        return;
      }
      if (event.key !== "Tab") return;
      const f = getFocusable();
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dismissMenu, menuOpen, menuMounted]);

  useEffect(() => {
    const mq = matchMedia("(min-width: 768px)");
    const on = (e: MediaQueryListEvent) => {
      if (e.matches) { restoreFocusRef.current = false; setMenuOpen(false); setMenuProductOpen(false); }
      else setPlatformOpen(false);
    };
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const closeAndFollowAnchor = useCallback((event: MouseEvent<HTMLAnchorElement>) => {
    const sectionId = event.currentTarget.hash.replace(/^#/, "");
    setMenuOpen(false);
    setMenuProductOpen(false);
    setPlatformOpen(false);
    window.setTimeout(() => {
      const target = sectionId ? document.getElementById(sectionId) : null;
      target?.focus({ preventScroll: true });
    }, 0);
  }, []);

  // Hover / press / focus tracking by delegation, attached once; handlers only touch refs and springs.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const itemOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-lh-item]") : null);
    const keyOf = (el: HTMLElement | null) => (el && el.dataset.lhItem && el.dataset.lhItem !== "cta" ? el.dataset.lhItem : null);
    const onOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const item = itemOf(e.target);
      if (item && itemOf(e.relatedTarget) === item) return;
      const key = keyOf(item);
      if (key) setActive(key);
    };
    const onOut = (e: PointerEvent) => {
      const item = itemOf(e.target);
      if (!item || itemOf(e.relatedTarget) === item) return;
      const to = e.relatedTarget;
      if (navRef.current && to instanceof Node && navRef.current.contains(to)) return;
      const a = document.activeElement;
      const k = activeKeyRef.current;
      if (k && a instanceof HTMLElement && a.dataset.lhItem === k) return;
      if (keyOf(item)) setActive(null);
    };
    const onDown = (e: PointerEvent) => {
      const key = keyOf(itemOf(e.target));
      if (!key) return;
      setActive(key);
      setPress(true);
    };
    const onUp = () => setPress(false);
    const onFocusIn = (e: globalThis.FocusEvent) => {
      const item = itemOf(e.target);
      const key = keyOf(item);
      if (key && item && item.matches(":focus-visible")) setActive(key);
    };
    const onFocusOut = (e: globalThis.FocusEvent) => {
      const key = keyOf(itemOf(e.target));
      if (key && activeKeyRef.current === key) setActive(null);
    };
    header.addEventListener("pointerover", onOver);
    header.addEventListener("pointerout", onOut);
    header.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    header.addEventListener("focusin", onFocusIn);
    header.addEventListener("focusout", onFocusOut);
    return () => {
      header.removeEventListener("pointerover", onOver);
      header.removeEventListener("pointerout", onOut);
      header.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      header.removeEventListener("focusin", onFocusIn);
      header.removeEventListener("focusout", onFocusOut);
    };
  }, [setActive, setPress]);

  // Magnetic CTA: blob and label reach toward a nearby fine pointer, max 8px.
  const onBarPointerMove = (e: ReactPointerEvent) => {
    if (flags.current.coarse || flags.current.flat || e.pointerType === "touch") return;
    const s = springs.current;
    const r = ctaBox.current;
    if (!r) return;
    const dx = e.clientX - r.cx;
    const dy = e.clientY - r.cy;
    const dist = Math.hypot(dx, dy);
    const range = Math.max(r.w, r.h) / 2 + 70;
    if (dist < range) {
      const pull = (1 - dist / range) * 8;
      const scale = pull / Math.max(dist, 1);
      s.ctaX.t = dx * scale;
      s.ctaY.t = dy * scale;
    } else {
      s.ctaX.t = 0;
      s.ctaY.t = 0;
    }
    kick();
  };
  const onBarPointerLeave = () => {
    setActive(null);
    setPress(false);
    springs.current.ctaX.t = 0;
    springs.current.ctaY.t = 0;
    kick();
  };

  const current = (path: string) => (pathname === path ? "page" : undefined);

  // Transform/opacity-only springs, asymmetric ease on opacity; zero ease-in-out.
  const panelEnter = reduced
    ? { duration: 0 }
    : { opacity: { duration: 0.18, ease: EASE_ENTER }, y: SPRING_SNAP, scale: SPRING_SNAP };
  const panelExit = reduced
    ? { duration: 0 }
    : { opacity: { duration: 0.12, ease: EASE_EXIT }, y: SPRING_EXIT, scale: SPRING_EXIT };

  const sheetVariants: Variants = {
    hidden: reduced ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.985 },
    visible: {
      opacity: 1,
      y: 0,
      scale: 1,
      transition: reduced
        ? { duration: 0 }
        : { y: SPRING_PANEL, scale: SPRING_PANEL, opacity: { duration: 0.2, ease: EASE_ENTER } },
    },
    exit: {
      opacity: 0,
      ...(reduced ? {} : { y: -8, scale: 0.985 }),
      transition: reduced
        ? { duration: 0 }
        : { y: SPRING_EXIT, scale: SPRING_EXIT, opacity: { duration: 0.14, ease: EASE_EXIT } },
    },
  };

  const lineVariants: Variants = {
    hidden: reduced ? { opacity: 0 } : { opacity: 0, y: 10 },
    visible: (i: number) => ({
      opacity: 1,
      y: 0,
      transition: reduced
        ? { duration: 0 }
        : { ...SPRING_SNAP, opacity: { duration: 0.22, ease: EASE_ENTER }, delay: 0.03 + i * 0.028 },
    }),
    exit: (i: number) => ({
      opacity: 0,
      ...(reduced ? {} : { y: 6 }),
      transition: reduced
        ? { duration: 0 }
        : { ...SPRING_EXIT, opacity: { duration: 0.12, ease: EASE_EXIT }, delay: (6 - i) * 0.01 },
    }),
  };

  return (
    <header
      ref={headerRef}
      className={"lp-header lh" + (className ? " " + className : "")}
      data-scrolled={scrolled}
      data-split={scrolled}
      data-hidden={hidden && !menuMounted && !platformOpen}
      onFocusCapture={() => setHidden(false)}
      data-flat={flat}
      data-platform={platformOpen}
      data-menu={menuOpen}
    >
      <svg className="lh-defs" aria-hidden="true" focusable="false" width="0" height="0">
        <defs>
          <filter id="goo" x="-12%" y="-70%" width="124%" height="240%" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="blur" />
            <feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7" />
          </filter>
        </defs>
      </svg>

      <div
        className="lh-bar lp-pill-wrap"
        ref={barRef}
        onPointerMove={onBarPointerMove}
        onPointerLeave={onBarPointerLeave}
      >
        <div className="goo" ref={gooRef} aria-hidden="true">
          {([
            ["lh-b-logo", "logo"], ["lh-neck lh-n-a", "na"], ["lh-neck lh-n-m", "nm"], ["lh-b-nav", ""],
            ["lh-b-hover", "hover"], ["lh-neck lh-n-b", "nb"],
            ["lh-fill", ""], ["lh-b-act", "act"], ["lh-b-cta", "cta"], ["lh-b-menu", "menu"],
          ] as const).map(([kind, name]) => (
            <span key={kind} className={"lh-blob " + kind} data-lh-blob={name || undefined} />
          ))}
        </div>

        <nav className="lh-content" aria-label="Primary">
          <Link href="/" className="lp-nav-brand lh-brand" data-lh="brand" aria-label="Career Copilot home" tabIndex={0}>
            <HeaderMark />
            <span>Career Copilot</span>
          </Link>

          <div className="lp-nav-links lh-links" ref={navRef}>
            <SectionLink
              href={sectionHref("practice")}
              className="lp-nav-link"
              data-lh-item="practice"
              tabIndex={0}
              onClick={closeAndFollowAnchor}
            >
              Practice
            </SectionLink>
            <SectionLink
              href={sectionHref("system")}
              className="lp-nav-link"
              data-lh-item="system"
              tabIndex={0}
              onClick={closeAndFollowAnchor}
            >
              How it works
            </SectionLink>

            <div className="lh-platform" ref={platformWrapRef}>
              <button
                ref={platformBtnRef}
                type="button"
                className="lp-nav-link lp-nav-platform" data-lh-item="platform"
                aria-expanded={platformOpen}
                aria-controls={platformId}
                onPointerDown={() => { triggerDownRef.current = true; }}
                onClick={(e) => {
                  // A single click toggles exactly once; ignore a click not started on the trigger.
                  if (e.detail !== 0 && !triggerDownRef.current) return;
                  triggerDownRef.current = false;
                  setPlatformOpen((v) => !v);
                }}
              >
                <span>Platform</span>
                <CopilotIcon name="expand" size={14} className={"lh-chev" + (platformOpen ? " is-open" : "")} />
              </button>
              <AnimatePresence>
                {platformOpen && (
                  <motion.div
                    key="lh-platform-panel"
                    className="lh-panel"
                    id={platformId}
                    role="group"
                    aria-label="Platform pages"
                    initial={reduced ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1, transition: panelEnter }}
                    exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -6, scale: 0.98, transition: panelExit }}
                    style={{ transformOrigin: "top center" }}
                  >
                    <ul className="lh-panel-list">
                      {PLATFORM_PAGES.map((p) => (
                        <li key={p.href}>
                          <Link href={p.href} className="lh-panel-link" tabIndex={0} onClick={() => setPlatformOpen(false)}>
                            <span className="lh-panel-title">{p.label}</span>
                            <span className="lh-panel-copy">{p.copy}</span>
                          </Link>
                        </li>
                      ))}
                      {tablet && TABLET_EXTRAS.map((p) => (
                        <li key={p.href}>
                          <Link href={p.href} className="lh-panel-link" tabIndex={0} onClick={() => setPlatformOpen(false)} aria-current={current(p.href)}>
                            <span className="lh-panel-title">{p.label}</span>
                            <span className="lh-panel-copy">{p.copy}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                    <div className="lh-panel-more">
                      <Link href="/resume-analysis" className="lh-panel-minor" tabIndex={0} onClick={() => setPlatformOpen(false)}>Past checks</Link>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <Link href="/community" className="lp-nav-link lh-wide-only" data-lh-item="community" tabIndex={0} aria-current={current("/community")}>
              Community
            </Link>
            <Link href="/teams" className="lp-nav-link lh-wide-only" data-lh-item="teams" tabIndex={0} aria-current={current("/teams")}>
              Team
            </Link>
          </div>

          <div className="lp-nav-actions lh-actions" ref={actionsRef}>
            <div className="lp-nav-account lh-account">
              <ThemeMorph />
              <Link
                href="/sign-in"
                className="lp-nav-link lp-nav-signin" data-lh-item="signin" tabIndex={0}
                onMouseEnter={() => prefetchRoute("/sign-in")}
                onFocus={() => prefetchRoute("/sign-in")}
              >
                Sign in
              </Link>
            </div>
            <span className="lp-nav-signup lh-cta-wrap" data-lh-cta-wrap="" onMouseEnter={() => prefetchRoute("/sign-up")} onFocus={() => prefetchRoute("/sign-up")}>
              <Link href="/sign-up" className="lp-button lp-primary lp-primary-nav lh-cta" data-lh-item="cta" tabIndex={0}>
                <span>Get started</span>
                <Arrow />
              </Link>
            </span>
            <div className="lp-nav-trigger lh-trigger">
              <button
                ref={menuBtnRef}
                type="button"
                className="lp-icon-button lh-menu-button"
                aria-label={menuOpen ? "Close navigation" : "Open navigation"}
                aria-expanded={menuOpen}
                aria-controls={menuId}
                onClick={() => {
                  if (menuOpen) { dismissMenu(); return; }
                  setMenuOpen(true);
                }}
              >
                <span className="lh-burger" aria-hidden="true"><i /><i /></span>
              </button>
            </div>
          </div>
        </nav>
      </div>

      <AnimatePresence onExitComplete={onSheetExitComplete}>
        {menuOpen && menuMounted && (
          <motion.div
            key="lh-sheet"
            ref={sheetRef}
            id={menuId}
            className="lh-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
            variants={sheetVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
          >
            <div className="lh-sheet-top">
              <Link href="/" className="lp-nav-brand lh-brand" aria-label="Career Copilot home" tabIndex={0} onClick={closeMenu}>
                <HeaderMark />
                <span>Career Copilot</span>
              </Link>
              <button type="button" className="lp-icon-button lh-sheet-close" aria-label="Close menu" onClick={dismissMenu}>
                <CopilotIcon name="close" size={20} />
              </button>
            </div>
            <div className="lp-sheet-links lh-sheet-links">
              {[
                <SectionLink key="p" href={sectionHref("practice")} tabIndex={0} onClick={closeAndFollowAnchor}>Practice</SectionLink>,
                <SectionLink key="s" href={sectionHref("system")} tabIndex={0} onClick={closeAndFollowAnchor}>How it works</SectionLink>,
                <div key="prod" className="lh-sheet-product">
                  <button type="button" aria-expanded={menuProductOpen} aria-controls={menuProductId} onClick={() => setMenuProductOpen((v) => !v)}>
                    <span>Product</span>
                    <CopilotIcon name="expand" size={22} className={"lh-chev" + (menuProductOpen ? " is-open" : "")} />
                  </button>
                  <AnimatePresence initial={false}>
                    {menuProductOpen && (
                      <motion.div
                        id={menuProductId}
                        className="lh-sheet-sub"
                        initial={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0, transition: reduced ? { duration: 0 } : panelEnter }}
                        exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -6, transition: panelExit }}
                      >
                        {MOBILE_PRODUCT.map(([label, href]) => (
                          <Link key={href} href={href} tabIndex={0} onClick={closeMenu}>{label}</Link>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>,
                <Link key="c" href="/community" tabIndex={0} onClick={closeMenu} aria-current={current("/community")}>Community</Link>,
                <Link key="t" href="/teams" tabIndex={0} onClick={closeMenu} aria-current={current("/teams")}>Team</Link>,
                <Link key="i" href="/sign-in" tabIndex={0} onClick={closeMenu}>Sign in</Link>,
              ].map((node, i) => (
                <motion.div className="lh-line" key={i} custom={i} variants={lineVariants}>
                  <div className="lh-line-inner">{node}</div>
                </motion.div>
              ))}
              <motion.div className="lh-line lh-line-theme" custom={6} variants={lineVariants}>
                <div className="lh-line-inner lh-sheet-theme"><span>Theme</span><ThemeMorph /></div>
              </motion.div>
            </div>
            <div className="lh-sheet-cta">
              <Link href="/sign-up" className="lp-button lp-primary lp-sheet-signup lh-cta" tabIndex={0} onClick={closeMenu}>
                <span>Get started</span>
                <Arrow />
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}

export default LiquidHeader;
