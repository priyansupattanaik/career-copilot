import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useLocation } from "react-router-dom";
import { Link } from "@/shared/ui/router-link";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { useTheme } from "@/shared/theme";
import { prefetchRoute } from "@/shared/route-prefetch";
import { snap, spring, stepSpring } from "../liquid-spring";
import "../liquid-header.css";

type Rect = { x: number; y: number; w: number; h: number };

const PLATFORM_PAGES = [
  { href: "/resume-analysis?tab=upload", label: "Compare resume", copy: "See how your experience aligns with the requirements of a specific job." },
  { href: "/mock-interview/preparation", label: "Practice interview", copy: "Practice questions on camera. Questions can use your resume and a job description." },
  { href: "/learning", label: "Study plan", copy: "Follow a learning path for the skills you want to strengthen." },
  { href: "/jobs", label: "Jobs", copy: "Save relevant opportunities and track the roles you are considering." },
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

// The header blobs are dark in both themes, so the mark always uses the dark-surface artwork.
function HeaderMark() {
  return (
    <span className="brand-mark brand-mark-compact" aria-hidden="true">
      <picture style={{ display: "contents" }}>
        <source media="(prefers-reduced-motion: reduce)" srcSet="/brand/career-copilot-dark.svg#still" />
        <img className="brand-mark-image" src="/brand/career-copilot-dark.svg" alt="" />
      </picture>
    </span>
  );
}

function ThemeMorph() {
  const { theme, resolvedTheme, cycleTheme } = useTheme();
  const label = theme === "light" ? "Theme: light. Switch to dark mode." : "Theme: dark. Switch to light mode.";
  return (
    <button type="button" className="lh-theme" data-mode={resolvedTheme} onClick={cycleTheme} aria-label={label} title={label}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
        <mask id="lh-moon-mask">
          <rect width="24" height="24" fill="#fff" />
          <circle className="lh-theme-cut" cx="24" cy="4" r="7" fill="#000" />
        </mask>
        <circle className="lh-theme-core" cx="12" cy="12" r="5" fill="currentColor" mask="url(#lh-moon-mask)" />
        <g className="lh-theme-rays" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
        </g>
      </svg>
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
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);

  const headerRef = useRef<HTMLElement>(null);
  const kickRef = useRef<() => void>(() => {});
  const barRef = useRef<HTMLDivElement>(null);
  const gooRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const platformBtnRef = useRef<HTMLButtonElement>(null);
  const platformWrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const platformId = useId();
  const menuId = useId();
  const menuProductId = useId();

  // Geometry measured from the real DOM, relative to the bar.
  const geo = useRef<{ logo: Rect; nav: Rect; actions: Rect; menu: Rect; items: Map<string, Rect>; bar: Rect } | null>(null);
  const panelBox = useRef<Rect | null>(null);
  const panelObserved = useRef(false);
  const panelObserver = useRef<ResizeObserver | null>(null);
  const blobRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const ctaWrapRef = useRef<HTMLSpanElement>(null);
  const ctaBox = useRef<{ cx: number; cy: number; w: number; h: number } | null>(null);
  const written = useRef(new Map<string, string>());

  const springs = useRef({
    hx: spring(), hw: spring(), ho: spring(0), sq: spring(1),
    sep: spring(0), ctaX: spring(0), ctaY: spring(0),
  });
  const raf = useRef(0);
  const lastT = useRef(0);
  const flags = useRef({ flat, coarse, compact });
  useEffect(() => { flags.current = { flat, coarse, compact }; }, [flat, coarse, compact]);

  // Static geometry is written once per measure; animation frames only touch
  // transform/opacity/width on the individual moving blobs, never custom
  // properties on the filtered .goo container (which would restyle its subtree).
  const setStatic = (name: string, value: string) => {
    const goo = gooRef.current;
    if (!goo) return;
    const key = "v:" + name;
    if (written.current.get(key) === value) return;
    written.current.set(key, value);
    goo.style.setProperty("--" + name, value);
  };
  const setBlob = (name: string, prop: "transform" | "opacity" | "width", value: string) => {
    const el = blobRefs.current[name];
    if (!el) return;
    const key = name + ":" + prop;
    if (written.current.get(key) === value) return;
    written.current.set(key, value);
    el.style[prop] = value;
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
    const wrap = ctaWrapRef.current;
    if (wrap) {
      const tr = "translate(" + px(s.ctaX.x) + ", " + px(s.ctaY.x) + ")";
      if (written.current.get("cta") !== tr) { written.current.set("cta", tr); wrap.style.transform = tr; }
    }
  }, []);

  const tickRef = useRef<(now: number) => void>(() => {});
  const tick = useCallback((now: number) => {
    raf.current = 0;
    if (document.hidden) return;
    const dt = Math.min(0.032, lastT.current ? (now - lastT.current) / 1000 : 1 / 60);
    lastT.current = now;
    const s = springs.current;
    let moving = false;
    moving = stepSpring(s.hx, dt, 320, 24) || moving;
    moving = stepSpring(s.hw, dt, 320, 26) || moving;
    moving = stepSpring(s.ho, dt, 260, 30) || moving;
    moving = stepSpring(s.sq, dt, 520, 22) || moving;
    moving = stepSpring(s.sep, dt, 170, 17) || moving;
    moving = stepSpring(s.ctaX, dt, 220, 20) || moving;
    moving = stepSpring(s.ctaY, dt, 220, 20) || moving;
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
      setStatic("cta-start", (cr.x - 6 - actions.x).toFixed(2) + "px");
    } else {
      ctaBox.current = null;
      setStatic("cta-start", "100%");
    }
    const panel = panelRef.current;
    if (panel && !panelObserved.current) { panelObserved.current = true; panelObserver.current?.observe(panel); }
    if (panel && goo) {
      // Layout size, not the animated (scaled) rect, so the blob matches the settled panel.
      // Position from the rect (the entry animation scales from the top, so left/top are stable),
      // size from layout so the blob matches the settled panel.
      const pr = panel.getBoundingClientRect();
      panelBox.current = { x: pr.left - b.left, y: pr.top - b.top, w: panel.offsetWidth, h: panel.offsetHeight };
      setStatic("pan-x", panelBox.current.x.toFixed(2) + "px");
      setStatic("pan-y", panelBox.current.y.toFixed(2) + "px");
      setStatic("pan-w", panelBox.current.w.toFixed(2) + "px");
      setStatic("pan-h", panelBox.current.h.toFixed(2) + "px");
      const pb = platformBtnRef.current;
      if (pb) {
        const r = rel(pb);
        setStatic("drop-x", (r.x + r.w / 2 - 14).toFixed(2) + "px");
      }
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

  useLayoutEffect(() => { measure(); }, [measure, compact, tablet, platformOpen, scrolled]);

  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const ro = new ResizeObserver(() => measure());
    panelObserver.current = ro;
    ro.observe(bar);
    [navRef.current, actionsRef.current].forEach((el) => el && ro.observe(el));
    bar.querySelectorAll<HTMLElement>("[data-lh-item], [data-lh]").forEach((el) => ro.observe(el));
    const remeasure = () => measure();
    document.fonts?.ready.then(remeasure);
    document.fonts?.addEventListener?.("loadingdone", remeasure);
    window.addEventListener("resize", remeasure);
    window.addEventListener("orientationchange", remeasure);
    const mo = new MutationObserver(remeasure);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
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
      const dy = y - last;
      last = y;
      const split = y > 80;
      setScrolled(split);
      springs.current.sep.t = split ? 1 : 0;
      // Hide only on a fast downward flick. A steady scroll keeps the split droplets visible.
      if (y < 40) setHidden(false);
      else if (dy > 72) setHidden(true);
      else if (dy < -8) setHidden(false);
      kick();
    };
    const onScroll = () => { if (!frame && !document.hidden) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); if (frame) cancelAnimationFrame(frame); };
  }, [kick]);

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

  // Platform panel: close on outside click, Escape, focus leaving.
  useEffect(() => {
    if (!platformOpen) return;
    const onDown = (e: PointerEvent) => {
      if (platformWrapRef.current && !platformWrapRef.current.contains(e.target as Node)) setPlatformOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setPlatformOpen(false); platformBtnRef.current?.focus(); }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [platformOpen]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setMenuProductOpen(false);
    window.setTimeout(() => menuBtnRef.current?.focus(), 0);
  }, []);

  // Mobile sheet lifecycle: mount, lock scroll, inert background, trap focus.
  useEffect(() => {
    if (menuOpen) setMenuMounted(true);
    else panelObserved.current = false;
  }, [menuOpen]);
  useEffect(() => {
    if (!menuMounted || menuOpen) return;
    const t = window.setTimeout(() => setMenuMounted(false), flags.current.flat ? 0 : 420);
    return () => window.clearTimeout(t);
  }, [menuMounted, menuOpen]);

  useEffect(() => {
    if (!menuMounted) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const page = document.querySelector(".landing-page");
    const targets = page ? Array.from(page.children).filter((el) => el !== headerRef.current) : [];
    targets.forEach((el) => el.setAttribute("inert", ""));
    return () => {
      document.body.style.overflow = previous;
      targets.forEach((el) => el.removeAttribute("inert"));
    };
  }, [menuMounted]);

  useEffect(() => {
    if (!menuOpen || !menuMounted) return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    const getFocusable = () =>
      Array.from(sheet.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter((el) => el.getClientRects().length > 0);
    const initial = window.setTimeout(() => getFocusable()[0]?.focus(), 10);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { closeMenu(); return; }
      if (event.key !== "Tab") return;
      const f = getFocusable();
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => { window.clearTimeout(initial); window.removeEventListener("keydown", onKeyDown); };
  }, [closeMenu, menuOpen, menuMounted]);

  useEffect(() => {
    const mq = matchMedia("(min-width: 768px)");
    const on = (e: MediaQueryListEvent) => { if (e.matches) { setMenuOpen(false); setMenuProductOpen(false); } else setPlatformOpen(false); };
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
      const k = (1 - dist / range) * 8 / Math.max(dist, 1);
      s.ctaX.t = Math.max(-8, Math.min(8, dx * k * Math.min(dist, 1) + dx * k));
      s.ctaY.t = Math.max(-8, Math.min(8, dy * k * Math.min(dist, 1) + dy * k));
      const m = Math.hypot(s.ctaX.t, s.ctaY.t);
      if (m > 8) { s.ctaX.t *= 8 / m; s.ctaY.t *= 8 / m; }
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
    >
      <svg className="lh-defs" aria-hidden="true" focusable="false" width="0" height="0">
        <defs>
          <filter id="goo" x="-12%" y="-70%" width="124%" height="360%" colorInterpolationFilters="sRGB">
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
          <span className="lh-blob lh-b-logo" data-lh-blob="logo" />
          <span className="lh-blob lh-neck lh-n-a" data-lh-blob="na" />
          <span className="lh-blob lh-neck lh-n-m" data-lh-blob="nm" />
          <span className="lh-blob lh-b-nav" />
          <span className="lh-blob lh-b-hover" data-lh-blob="hover" />
          <span className="lh-blob lh-drop" />
          <span className="lh-blob lh-b-panel" />
          <span className="lh-blob lh-neck lh-n-b" data-lh-blob="nb" />
          <span className="lh-blob lh-fill" />
          <span className="lh-blob lh-b-act" data-lh-blob="act" />
          <span className="lh-blob lh-b-menu" data-lh-blob="menu" />
        </div>

        <nav className="lh-content" aria-label="Primary" inert={menuOpen}>
          <Link href="/" className="lp-nav-brand lh-brand" data-lh="brand" aria-label="Career Copilot home">
            <HeaderMark />
            <span>Career Copilot</span>
          </Link>

          <div className="lp-nav-links lh-links" ref={navRef}>
            <SectionLink
              href={sectionHref("practice")}
              className="lp-nav-link"
              data-lh-item="practice"
              onClick={closeAndFollowAnchor}
            >
              Practice
            </SectionLink>
            <SectionLink
              href={sectionHref("system")}
              className="lp-nav-link"
              data-lh-item="system"
              onClick={closeAndFollowAnchor}
            >
              How it works
            </SectionLink>

            <div
              className="lh-platform"
              ref={platformWrapRef}
              onBlur={(e) => {
                if (platformOpen && !e.currentTarget.contains(e.relatedTarget as Node | null)) setPlatformOpen(false);
              }}
            >
              <button
                ref={platformBtnRef}
                type="button"
                className="lp-nav-link lp-nav-platform" data-lh-item="platform"
                aria-expanded={platformOpen}
                aria-controls={platformId}
                onClick={() => setPlatformOpen((v) => !v)}
              >
                <span>Platform</span>
                <CopilotIcon name="expand" size={14} className={"lh-chev" + (platformOpen ? " is-open" : "")} />
              </button>
              {platformOpen && (
                <div className="lh-panel" id={platformId} ref={panelRef} role="group" aria-label="Platform pages">
                  <ul className="lh-panel-list">
                    {PLATFORM_PAGES.map((p) => (
                      <li key={p.href}>
                        <Link href={p.href} className="lh-panel-link" onClick={() => setPlatformOpen(false)}>
                          <span className="lh-panel-title">{p.label}</span>
                          <span className="lh-panel-copy">{p.copy}</span>
                        </Link>
                      </li>
                    ))}
                    {tablet && TABLET_EXTRAS.map((p) => (
                      <li key={p.href}>
                        <Link href={p.href} className="lh-panel-link" onClick={() => setPlatformOpen(false)} aria-current={current(p.href)}>
                          <span className="lh-panel-title">{p.label}</span>
                          <span className="lh-panel-copy">{p.copy}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <div className="lh-panel-more">
                    <Link href="/resume-analysis" className="lh-panel-minor" onClick={() => setPlatformOpen(false)}>Past checks</Link>
                  </div>
                </div>
              )}
            </div>

            <Link href="/community" className="lp-nav-link lh-wide-only" data-lh-item="community" aria-current={current("/community")}>
              Community
            </Link>
            <Link href="/teams" className="lp-nav-link lh-wide-only" data-lh-item="teams" aria-current={current("/teams")}>
              Team
            </Link>
          </div>

          <div className="lp-nav-actions lh-actions" ref={actionsRef}>
            <div className="lp-nav-account lh-account">
              <ThemeMorph />
              <Link
                href="/sign-in"
                className="lp-nav-link lp-nav-signin" data-lh-item="signin"
                onMouseEnter={() => prefetchRoute("/sign-in")}
                onFocus={() => prefetchRoute("/sign-in")}
              >
                Sign in
              </Link>
            </div>
            <span className="lp-nav-signup lh-cta-wrap" data-lh-cta-wrap="" onMouseEnter={() => prefetchRoute("/sign-up")} onFocus={() => prefetchRoute("/sign-up")}>
              <Link href="/sign-up" className="lp-button lp-primary lp-primary-nav lh-cta" data-lh-item="cta">
                <span>Get started</span>
                <Arrow />
              </Link>
            </span>
            <div className="lp-nav-trigger lh-trigger">
              <button
                ref={menuBtnRef}
                type="button"
                className="lp-icon-button lh-menu-button"
                aria-label="Open navigation"
                aria-expanded={menuOpen}
                aria-controls={menuId}
                onClick={() => {
                  if (menuOpen) { closeMenu(); return; }
                  const r = menuBtnRef.current?.getBoundingClientRect();
                  if (r) setOrigin({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
                  setMenuOpen(true);
                }}
              >
                <span className="lh-burger" aria-hidden="true"><i /><i /></span>
              </button>
            </div>
          </div>
        </nav>
      </div>

      {menuMounted && (
        <div
          ref={sheetRef}
          id={menuId}
          className="lh-sheet"
          data-open={menuOpen}
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
          style={origin ? ({ "--ox": origin.x + "px", "--oy": origin.y + "px" } as CSSProperties) : undefined}
        >
          <div className="lh-sheet-top">
            <Link href="/" className="lp-nav-brand lh-brand" aria-label="Career Copilot home" onClick={closeMenu}>
              <HeaderMark />
              <span>Career Copilot</span>
            </Link>
            <button type="button" className="lp-icon-button lh-sheet-close" aria-label="Close menu" onClick={closeMenu}>
              <CopilotIcon name="close" size={20} />
            </button>
          </div>
          <div className="lp-sheet-links lh-sheet-links">
            {[
              <SectionLink key="p" href={sectionHref("practice")} onClick={closeAndFollowAnchor}>Practice</SectionLink>,
              <SectionLink key="s" href={sectionHref("system")} onClick={closeAndFollowAnchor}>How it works</SectionLink>,
              <div key="prod" className="lh-sheet-product">
                <button type="button" aria-expanded={menuProductOpen} aria-controls={menuProductId} onClick={() => setMenuProductOpen((v) => !v)}>
                  <span>Product</span>
                  <CopilotIcon name="expand" size={22} className={"lh-chev" + (menuProductOpen ? " is-open" : "")} />
                </button>
                {menuProductOpen && (
                  <div id={menuProductId} className="lh-sheet-sub">
                    {MOBILE_PRODUCT.map(([label, href]) => (
                      <Link key={href} href={href} onClick={closeMenu}>{label}</Link>
                    ))}
                  </div>
                )}
              </div>,
              <Link key="c" href="/community" onClick={closeMenu} aria-current={current("/community")}>Community</Link>,
              <Link key="t" href="/teams" onClick={closeMenu} aria-current={current("/teams")}>Team</Link>,
              <Link key="i" href="/sign-in" onClick={closeMenu}>Sign in</Link>,
            ].map((node, i) => (
              <div className="lh-line" key={i} style={{ "--i": i } as CSSProperties}><div className="lh-line-inner">{node}</div></div>
            ))}
            <div className="lh-line lh-line-theme" style={{ "--i": 6 } as CSSProperties}>
              <div className="lh-line-inner lh-sheet-theme"><span>Theme</span><ThemeMorph /></div>
            </div>
          </div>
          <div className="lh-sheet-cta">
            <Link href="/sign-up" className="lp-button lp-primary lp-sheet-signup lh-cta" onClick={closeMenu}>
              <span>Get started</span>
              <Arrow />
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}

export default LiquidHeader;
