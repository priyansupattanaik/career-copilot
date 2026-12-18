import { useEffect, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { BrandMark } from "@/components/ui/brand-mark";
import { LiquidHeader } from "./liquid-header";
import { warmUpBackend } from "@/shared/route-prefetch";
import { Link } from "@/shared/ui/router-link";
import "../landing.css";

function LandingFooter() {
  const { pathname } = useLocation();
  const SectionLink = pathname === "/" ? "a" : Link;
  const home = pathname === "/" ? "" : "/";
  return (
    <footer className="lp-footer">
      <div className="lp-frame">
        <div className="lp-footer-grid">
          <div>
            <Link href="/" className="lp-nav-brand" aria-label="Career Copilot home">
              <BrandMark compact currentThemeOnly /> <span>Career Copilot</span>
            </Link>
            <p>A clearer way to prepare for your next career move.</p>
          </div>
          <nav className="lp-footer-links" aria-label="Product">
            <p className="lp-footer-group" aria-hidden="true">Product</p>
            <SectionLink href={home + "#practice"}>Video practice</SectionLink>
            <SectionLink href={home + "#system"}>How it works</SectionLink>
            <Link href="/teams">Team</Link>
          </nav>
          <nav className="lp-footer-links" aria-label="Account">
            <p className="lp-footer-group" aria-hidden="true">Account</p>
            <Link href="/sign-in">Sign in</Link>
            <Link href="/sign-up">Get started</Link>
          </nav>
        </div>
        <div className="lp-footer-meta">
          <span>© 2026 Career Copilot</span>
          <span>Built for candidates</span>
        </div>
      </div>
    </footer>
  );
}

export function MarketingLayout({ children, className = "" }: { children: ReactNode; className?: string }) {
  const { hash, pathname } = useLocation();
  useEffect(() => { warmUpBackend(); }, []);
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
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <LiquidHeader />
      <main id="main-content" tabIndex={-1}>{children}</main>
      <LandingFooter />
    </div>
  );
}
