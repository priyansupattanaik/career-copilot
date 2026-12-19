import { useEffect, useState } from "react";

import onest from "@fontsource-variable/onest/files/onest-latin-wght-normal.woff2?url";
import { MarketingLayout } from "./marketing-layout";
import { HeroBoard, MobileCheckBar } from "./landing-hero";
import { LandingSections } from "./landing-sections";
import { ProofRail } from "./landing-kit";

export function LandingPage() {
  const [pastHero, setPastHero] = useState(false);

  useEffect(() => {
    const page = document.querySelector(".home-page");
    if (!page) return;
    // Pause off-screen loops: only elements in view keep their animation running.
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          entry.target.toggleAttribute("data-live", entry.isIntersecting);
          if (entry.isIntersecting) entry.target.setAttribute("data-entered", "");
        }
      },
      { threshold: 0.25 },
    );
    page.querySelectorAll(".lp-feature, .journey-scene, .lp-manifesto, .lp-close").forEach(el =>
      observer.observe(el),
    );
    const onVisibility = () => page.toggleAttribute("data-hidden", document.hidden);
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <MarketingLayout className="home-page">
      <link rel="preload" href={onest} as="font" type="font/woff2" crossOrigin="anonymous" />
      <ProofRail />
      <HeroBoard onPastChange={setPastHero} />
      <MobileCheckBar visible={pastHero} />
      <LandingSections />
    </MarketingLayout>
  );
}
