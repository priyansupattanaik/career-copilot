import { useEffect, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { BrandMark } from "@/components/ui/brand-mark";
import { LiquidHeader } from "./liquid-header";
import { warmUpBackend } from "@/shared/route-prefetch";
import { Link } from "@/shared/ui/router-link";
import "../landing-interview.css";
import "../landing-rehaul.css";

function LandingFooter() {
  const { pathname } = useLocation();
  const SectionLink = pathname === "/" ? "a" : Link;
  const home = pathname === "/" ? "" : "/";
  return (
    <footer className="lp-footer">
      <div className="lr-frame">
        <div className="lp-footer-grid">
          <div className="lp-footer-brand">
            <Link href="/" className="lp-nav-brand" aria-label="Career Copilot home">
              <BrandMark compact currentThemeOnly /> <span>Career Copilot</span>
            </Link>
            <p className="lr-footer-tag">Evidence, not a verdict.</p>
          </div>
          <nav className="lp-footer-links" aria-label="Product">
            <p className="lp-footer-group">Product</p>
            <Link href="/resume-analysis?tab=upload">Resume check</Link>
            <Link href="/mock-interview/preparation">Practice interview</Link>
            <Link href="/learning">Study plan</Link>
            <Link href="/jobs">Jobs</Link>
          </nav>
          <nav className="lp-footer-links" aria-label="Explore">
            <p className="lp-footer-group">Explore</p>
            <SectionLink href={home + "#system"}>How it works</SectionLink>
            <SectionLink href={home + "#practice"}>Video practice</SectionLink>
            <Link href="/community">Community</Link>
            <Link href="/teams">Team</Link>
          </nav>
          <nav className="lp-footer-links" aria-label="Account and legal">
            <p className="lp-footer-group">Account &amp; Legal</p>
            <Link href="/sign-in">Sign in</Link>
            <Link href="/sign-up">Get started</Link>
            <Link href="/privacy">Privacy Policy</Link>
            <Link href="/terms">Terms of Service</Link>
          </nav>
        </div>
        <div className="lp-footer-meta">
          <span>© 2026 Career Copilot</span>
          <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "16px" }}>
            <Link href="/privacy" style={{ color: "inherit", textDecoration: "none", display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: "44px", minHeight: "44px" }}>Privacy</Link>
            <Link href="/terms" style={{ color: "inherit", textDecoration: "none", display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: "44px", minHeight: "44px" }}>Terms</Link>
            <span>Sample previews only. Not your data.</span>
          </span>
        </div>
      </div>
    </footer>
  );
}

export function MarketingLayout({ children, className = "" }: { children: ReactNode; className?: string }) {
  const { hash, pathname } = useLocation();
  useEffect(() => { warmUpBackend(); }, []);

  // Sync <meta name="theme-color"> to #000000 (dark) / #FFFFFF (light) on public pages
  useEffect(() => {
    const syncMeta = () => {
      const dark = document.documentElement.dataset.theme === "dark";
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", dark ? "#000000" : "#FFFFFF");
    };
    syncMeta();
    const obs = new MutationObserver(syncMeta);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const id = hash.replace(/^#/, "");
    if (!id) return;
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView({ block: "start" });
    target.focus({ preventScroll: true });
  }, [hash, pathname]);

  return (
    <div className={className ? "landing-page " + className : "landing-page"}>
      <a href="#main-content" className="skip-link" tabIndex={0}>Skip to main content</a>
      <LiquidHeader />
      <main id="main-content" tabIndex={-1}>{children}</main>
      <LandingFooter />
    </div>
  );
}
