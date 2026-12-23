import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { X } from "lucide-react";
import { useLocation } from "react-router-dom";
import { SPRING_EXIT, SPRING_SNAP } from "@/components/ui/motion-system";
import { usePwaInstall } from "./use-pwa-install";
import { PwaInstallTutorial } from "./PwaInstallTutorial";
import "./pwa-install.css";

export interface PwaInstallPromptProps {
  pathname?: string;
}

export function PwaInstallPrompt({ pathname }: PwaInstallPromptProps) {
  const location = useLocation();
  const effectivePathname = pathname ?? location.pathname;
  const prefersReducedMotion = Boolean(useReducedMotion());

  const {
    platform,
    inAppName,
    canNativeInstall,
    bannerVisible,
    tutorialOpen,
    promptNativeInstall,
    openTutorial,
    closeTutorial,
    snoozeBanner,
    dismissBannerForever,
  } = usePwaInstall({ pathname: effectivePathname });

  const handlePrimaryAction = () => {
    if (canNativeInstall) {
      void promptNativeInstall();
      return;
    }
    openTutorial();
  };

  return (
    <>
      <AnimatePresence>
        {bannerVisible && (
          <motion.aside
            role="region"
            aria-label="Install Career Copilot"
            className="pwa-install-banner"
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 18, scale: 0.97 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 14, scale: 0.97, transition: SPRING_EXIT }
            }
            transition={prefersReducedMotion ? { duration: 0 } : SPRING_SNAP}
          >
            <div className="pwa-install-banner__icon" aria-hidden="true">
              <img src="/icons/icon-192.png" alt="" />
            </div>

            <div className="pwa-install-banner__copy">
              <p className="pwa-install-banner__title">Add Career Copilot</p>
              <p className="pwa-install-banner__subtitle">
                Fast, full-screen app experience
              </p>
            </div>

            <div className="pwa-install-banner__actions">
              <button
                type="button"
                className="pwa-install-banner__cta"
                onClick={handlePrimaryAction}
              >
                {canNativeInstall ? "Install" : "How to add"}
              </button>

              <button
                type="button"
                className="pwa-install-banner__close"
                aria-label="Dismiss install prompt"
                onClick={snoozeBanner}
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      <PwaInstallTutorial
        open={tutorialOpen}
        platform={platform}
        inAppName={inAppName}
        canNativeInstall={canNativeInstall}
        onClose={closeTutorial}
        onSnooze={snoozeBanner}
        onDismissForever={dismissBannerForever}
        onPromptNativeInstall={promptNativeInstall}
      />
    </>
  );
}
