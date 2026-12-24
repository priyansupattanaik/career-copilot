import { useEffect, useId, useState } from "react";
import {
  AnimatePresence,
  motion,
  useAnimationControls,
  useReducedMotion,
  type PanInfo,
} from "motion/react";
import {
  Check,
  Compass,
  Download,
  ExternalLink,
  MoreHorizontal,
  MoreVertical,
  PlusSquare,
  Share,
  X,
} from "lucide-react";
import {
  SPRING_EXIT,
  SPRING_PANEL,
  SPRING_SNAP,
  SPRING_TRACK,
} from "@/components/ui/motion-system";
import type { DevicePlatform } from "./detect-device";

export interface PwaInstallTutorialProps {
  open: boolean;
  platform: DevicePlatform;
  inAppName: string | null;
  canNativeInstall: boolean;
  onClose: () => void;
  onSnooze: () => void;
  onDismissForever: () => void;
  onPromptNativeInstall: () => Promise<boolean> | boolean;
}

interface TutorialStep {
  id: string;
  pillLabel: string;
  caption: string;
}

interface TutorialConfig {
  title: string;
  subtitle: string;
  steps: TutorialStep[];
}

interface TapPoint {
  x: number;
  y: number;
}

function getTutorialConfig(
  platform: DevicePlatform,
  inAppName: string | null,
  canNativeInstall: boolean
): TutorialConfig {
  switch (platform) {
    case "ios-safari":
      return {
        title: "Add to Home Screen",
        subtitle: "Install Career Copilot on your iPhone in 3 quick taps.",
        steps: [
          {
            id: "share",
            pillLabel: "1. Tap Share",
            caption: "Tap the Share icon at the bottom of Safari.",
          },
          {
            id: "add-home",
            pillLabel: "2. Add to Home",
            caption: "Scroll down the sheet and tap Add to Home Screen.",
          },
          {
            id: "confirm",
            pillLabel: "3. Tap Add",
            caption: "Tap Add in the top-right corner to place the app icon.",
          },
        ],
      };

    case "ios-chrome":
      return {
        title: "Add to Home Screen",
        subtitle: "Install Career Copilot from Chrome on iOS.",
        steps: [
          {
            id: "share",
            pillLabel: "1. Tap Share",
            caption: "Tap the Share icon in the top-right address bar.",
          },
          {
            id: "add-home",
            pillLabel: "2. Add to Home",
            caption: "Scroll down and choose Add to Home Screen.",
          },
          {
            id: "confirm",
            pillLabel: "3. Tap Add",
            caption: "Tap Add to launch Career Copilot full-screen.",
          },
        ],
      };

    case "ios-other":
      return {
        title: "Add to Home Screen",
        subtitle: "Use Share → Add to Home Screen, or open in Safari.",
        steps: [
          {
            id: "share",
            pillLabel: "1. Tap Share",
            caption: "Tap the browser Share button (or open this page in Safari).",
          },
          {
            id: "add-home",
            pillLabel: "2. Add to Home",
            caption: "Select Add to Home Screen from the action sheet.",
          },
          {
            id: "confirm",
            pillLabel: "3. Tap Add",
            caption: "Tap Add to save Career Copilot to your Home Screen.",
          },
        ],
      };

    case "android-chromium":
      if (canNativeInstall) {
        return {
          title: "Install Career Copilot",
          subtitle: "Get instant full-screen access right from your Home Screen.",
          steps: [
            {
              id: "ready",
              pillLabel: "1. Ready",
              caption: "Tap Install now below to open the system install prompt.",
            },
            {
              id: "confirm",
              pillLabel: "2. Confirm",
              caption: "Tap Install in the confirmation dialog.",
            },
            {
              id: "launch",
              pillLabel: "3. Launch",
              caption: "Career Copilot appears on your Home Screen and app drawer.",
            },
          ],
        };
      }
      return {
        title: "Install Career Copilot",
        subtitle: "Add the app from Chrome's menu in seconds.",
        steps: [
          {
            id: "menu",
            pillLabel: "1. Tap ⋮ menu",
            caption: "Tap the 3-dot menu (⋮) in the top-right of Chrome.",
          },
          {
            id: "install",
            pillLabel: "2. Install app",
            caption: "Tap Install app or Add to Home screen.",
          },
          {
            id: "confirm",
            pillLabel: "3. Tap Install",
            caption: "Confirm Install to add Career Copilot to your Home Screen.",
          },
        ],
      };

    case "android-firefox":
      return {
        title: "Install Career Copilot",
        subtitle: "Add the app from Firefox's browser menu.",
        steps: [
          {
            id: "menu",
            pillLabel: "1. Tap ⋮ menu",
            caption: "Tap the 3-dot menu (⋮) in Firefox.",
          },
          {
            id: "install",
            pillLabel: "2. Tap Install",
            caption: "Choose Install (or Add to Home screen) from the menu.",
          },
          {
            id: "confirm",
            pillLabel: "3. Tap Add",
            caption: "Tap Add to place Career Copilot on your Home Screen.",
          },
        ],
      };

    case "in-app-webview":
      return {
        title: "Open in Safari or Chrome",
        subtitle: inAppName
          ? `In ${inAppName}? Open in Safari or Chrome first to install.`
          : "In an in-app browser? Open in Safari or Chrome first to install.",
        steps: [
          {
            id: "menu",
            pillLabel: "1. Tap ⋯ menu",
            caption: "Tap the ⋯ or Share button in the top-right corner.",
          },
          {
            id: "open-browser",
            pillLabel: "2. Open Browser",
            caption: "Choose Open in Safari or Open in Chrome.",
          },
          {
            id: "install",
            pillLabel: "3. Add to Home",
            caption: "Then tap Share → Add to Home Screen or Install app.",
          },
        ],
      };

    case "desktop":
    default:
      return {
        title: "Install Career Copilot",
        subtitle: "Add Career Copilot as a standalone app.",
        steps: [
          {
            id: "menu",
            pillLabel: "1. Install icon",
            caption: "Click the install icon in your browser's address bar.",
          },
          {
            id: "confirm",
            pillLabel: "2. Confirm",
            caption: "Click Install in the browser prompt.",
          },
          {
            id: "launch",
            pillLabel: "3. Launch",
            caption: "Open Career Copilot anytime from your dock or apps.",
          },
        ],
      };
  }
}

/** Deterministic coordinates inside the fixed 192×218 phone screen. */
function getTapTarget(
  step: number,
  platform: DevicePlatform,
  canNativeInstall: boolean,
): TapPoint {
  const isIosBottomShare = platform === "ios-safari" || platform === "ios-other";
  const isNativeAndroid = platform === "android-chromium" && canNativeInstall;
  const isAndroidMenu =
    (platform === "android-chromium" && !canNativeInstall) ||
    platform === "android-firefox";
  const isInApp = platform === "in-app-webview";

  if (isNativeAndroid) {
    return [
      { x: 96, y: 82 },
      { x: 96, y: 164 },
      { x: 96, y: 146 },
    ][step] ?? { x: 96, y: 146 };
  }
  if (isIosBottomShare) {
    return [
      { x: 96, y: 196 },
      { x: 96, y: 188 },
      { x: 96, y: 146 },
    ][step] ?? { x: 96, y: 146 };
  }
  if (isInApp) {
    return [
      { x: 172, y: 30 },
      { x: 96, y: 188 },
      { x: 96, y: 188 },
    ][step] ?? { x: 96, y: 188 };
  }
  return [
    { x: 172, y: 30 },
    isAndroidMenu ? { x: 115, y: 91 } : { x: 96, y: 188 },
    { x: 96, y: 146 },
  ][step] ?? { x: 96, y: 146 };
}

function TapChoreography({
  step,
  platform,
  canNativeInstall,
  reducedMotion,
}: {
  step: number;
  platform: DevicePlatform;
  canNativeInstall: boolean;
  reducedMotion: boolean;
}) {
  const target = getTapTarget(step, platform, canNativeInstall);
  const pressControls = useAnimationControls();

  useEffect(() => {
    if (reducedMotion) {
      pressControls.set({ scale: 1, opacity: 0.85 });
      return;
    }
    void pressControls.start({
      scale: [1, 0.72, 1],
      opacity: [0.85, 1, 0.85],
      transition: {
        duration: 0.34,
        times: [0, 0.3, 1],
        ease: [0.16, 1, 0.3, 1],
      },
    });
  }, [step, reducedMotion, pressControls]);

  return (
    <motion.div
      className="pwa-tap-indicator"
      aria-hidden="true"
      initial={false}
      animate={{ x: target.x, y: target.y }}
      transition={reducedMotion ? { duration: 0 } : SPRING_TRACK}
    >
      {[0, 1].map((ring) => (
        <motion.span
          key={`${step}-${ring}`}
          className={
            ring === 0
              ? "pwa-tap-ripple"
              : "pwa-tap-ripple pwa-tap-ripple--outer"
          }
          initial={reducedMotion ? { scale: 1, opacity: 0.7 } : { scale: 0.55, opacity: 0.9 }}
          animate={
            reducedMotion
              ? { scale: 1, opacity: 0.7 }
              : { scale: ring === 0 ? 1.5 : 1.9, opacity: 0 }
          }
          transition={
            reducedMotion
              ? { duration: 0 }
              : {
                  duration: 0.56 + ring * 0.14,
                  delay: ring * 0.06,
                  ease: [0.16, 1, 0.3, 1],
                }
          }
        />
      ))}
      <motion.span
        className="pwa-tap-indicator__dot"
        initial={false}
        animate={pressControls}
      />
    </motion.div>
  );
}

function PhoneStage({
  platform,
  canNativeInstall,
  activeStep,
  reducedMotion,
}: {
  platform: DevicePlatform;
  canNativeInstall: boolean;
  activeStep: number;
  reducedMotion: boolean;
}) {
  const isIosBottomShare = platform === "ios-safari" || platform === "ios-other";
  const isIosTopShare = platform === "ios-chrome";
  const isNativeAndroid = platform === "android-chromium" && canNativeInstall;
  const isAndroidMenu =
    (platform === "android-chromium" && !canNativeInstall) ||
    platform === "android-firefox";
  const isInApp = platform === "in-app-webview";
  const showHome = activeStep === 2 && !isInApp;

  const stepTransition = reducedMotion ? { duration: 0 } : SPRING_SNAP;

  return (
    <div className="pwa-stage-phone" aria-hidden="true">
      <div className="pwa-phone-screen">
        {/* Status bar */}
        <div className="pwa-phone-statusbar">
          <span>9:41</span>
          <span className="pwa-phone-dynamic-island" />
          <span>5G</span>
        </div>

        {/* Native Android Install Preview (persistent across steps) */}
        {isNativeAndroid ? (
          <motion.div
            className="pwa-native-install-preview"
            initial={false}
            animate={{
              opacity: activeStep === 2 ? 0.92 : 1,
              scale: activeStep === 2 ? 0.97 : 1,
            }}
            transition={stepTransition}
          >
            <motion.div
              className="pwa-native-install-preview__icon"
              initial={false}
              animate={{ scale: activeStep === 2 ? 1.06 : 1 }}
              transition={stepTransition}
            >
              <img src="/icons/icon-192.png" alt="" />
            </motion.div>
            <div className="pwa-native-install-preview__label">Career Copilot</div>
            <div className="pwa-native-install-preview__pill">
              {activeStep === 0 && "Ready to install"}
              {activeStep === 1 && "Confirming…"}
              {activeStep === 2 && "Added to Home Screen"}
            </div>
          </motion.div>
        ) : (
          <>
            {/* Top URL bar (iOS Chrome, Android, In-App) */}
            {!isIosBottomShare && (
              <div className="pwa-phone-urlbar">
                <span className="pwa-phone-url">careercopilotai.vercel.app</span>
                <span
                  className={
                    activeStep === 0
                      ? "pwa-target-icon pwa-target-icon--active"
                      : "pwa-target-icon"
                  }
                >
                  {isIosTopShare && <Share size={13} strokeWidth={2.2} />}
                  {isAndroidMenu && <MoreVertical size={13} strokeWidth={2.2} />}
                  {(isInApp || platform === "desktop") && (
                    <MoreHorizontal size={13} strokeWidth={2.2} />
                  )}
                </span>
              </div>
            )}

            {/* Persistent crossfading page skeleton ↔ home grid (transform/opacity only) */}
            <div className="pwa-phone-body">
              <motion.div
                className="pwa-phone-page-skeleton"
                initial={false}
                animate={{ opacity: showHome ? 0 : 1, scale: showHome ? 0.98 : 1 }}
                transition={stepTransition}
              >
                <div className="pwa-skel-hero">
                  <span className="pwa-skel-dot" />
                  <span className="pwa-skel-line" style={{ width: "62%" }} />
                </div>
                <span className="pwa-skel-line" style={{ width: "86%" }} />
                <span className="pwa-skel-line" style={{ width: "70%" }} />
                <span className="pwa-skel-line" style={{ width: "48%" }} />
              </motion.div>

              <motion.div
                className="pwa-home-grid"
                initial={false}
                animate={{ opacity: showHome ? 1 : 0, scale: showHome ? 1 : 0.96 }}
                transition={stepTransition}
              >
                <div className="pwa-home-slot" />
                <div className="pwa-home-slot" />
                <div className="pwa-home-slot" />
                <div className="pwa-home-slot" />
                <motion.div
                  className="pwa-home-app"
                  initial={false}
                  animate={{
                    scale: showHome ? 1 : 0.45,
                    opacity: showHome ? 1 : 0,
                  }}
                  transition={stepTransition}
                >
                  <img src="/icons/icon-192.png" alt="" />
                </motion.div>
                <div className="pwa-home-slot" />
              </motion.div>
            </div>

            {/* Bottom Safari bar (iOS Safari / iOS Other) */}
            {isIosBottomShare && (
              <div className="pwa-phone-bottombar">
                <span className="pwa-target-icon">
                  <Compass size={13} strokeWidth={1.8} />
                </span>
                <span
                  className={
                    activeStep === 0
                      ? "pwa-target-icon pwa-target-icon--active"
                      : "pwa-target-icon"
                  }
                >
                  <Share size={14} strokeWidth={2.2} />
                </span>
                <span className="pwa-target-icon">
                  <PlusSquare size={13} strokeWidth={1.8} />
                </span>
              </div>
            )}

            {/* Step 1: iOS Action Sheet or In-App Sheet */}
            <AnimatePresence initial={false}>
              {activeStep === 1 && (isIosBottomShare || isIosTopShare || isInApp) && (
                <motion.div
                  className="pwa-mini-sheet"
                  initial={reducedMotion ? false : { y: 48, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { y: 36, opacity: 0 }}
                  transition={reducedMotion ? { duration: 0 } : SPRING_PANEL}
                >
                  <div className="pwa-mini-sheet__row">
                    <span>Copy Link</span>
                  </div>
                  <div className="pwa-mini-sheet__row pwa-mini-sheet__row--highlight">
                    <span>
                      {isInApp ? "Open in Safari / Chrome" : "Add to Home Screen"}
                    </span>
                    {isInApp ? (
                      <ExternalLink size={13} strokeWidth={2.4} />
                    ) : (
                      <PlusSquare size={13} strokeWidth={2.4} />
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Step 1: Android Dropdown Menu */}
            <AnimatePresence initial={false}>
              {activeStep === 1 && isAndroidMenu && (
                <motion.div
                  className="pwa-mini-dropdown"
                  initial={reducedMotion ? false : { y: -12, scale: 0.94, opacity: 0 }}
                  animate={{ y: 0, scale: 1, opacity: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { y: -8, opacity: 0 }}
                  transition={stepTransition}
                >
                  <div className="pwa-mini-sheet__row">
                    <span>New tab</span>
                  </div>
                  <div className="pwa-mini-sheet__row pwa-mini-sheet__row--highlight">
                    <span>
                      {platform === "android-firefox" ? "Install" : "Install app"}
                    </span>
                    <Download size={12} strokeWidth={2.4} />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Step 2 for In-App Webview: Handoff confirmation */}
            <AnimatePresence initial={false}>
              {activeStep === 2 && isInApp && (
                <motion.div
                  className="pwa-mini-sheet pwa-mini-sheet--single"
                  initial={reducedMotion ? false : { y: 40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { y: 30, opacity: 0 }}
                  transition={stepTransition}
                >
                  <div className="pwa-mini-sheet__row pwa-mini-sheet__row--highlight">
                    <span>Now tap Add to Home Screen</span>
                    <Check size={13} strokeWidth={2.5} />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}

        {/* Persistent tap cursor + concentric ripple choreography */}
        <TapChoreography
          step={activeStep}
          platform={platform}
          canNativeInstall={canNativeInstall}
          reducedMotion={reducedMotion}
        />
      </div>
    </div>
  );
}

export function PwaInstallTutorial({
  open,
  platform,
  inAppName,
  canNativeInstall,
  onClose,
  onSnooze,
  onDismissForever,
  onPromptNativeInstall,
}: PwaInstallTutorialProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const titleId = useId();
  const [activeStep, setActiveStep] = useState(0);
  const [userPaused, setUserPaused] = useState(false);

  const config = getTutorialConfig(platform, inAppName, canNativeInstall);
  const stepCount = config.steps.length;

  // Reset step & pause state whenever sheet opens
  useEffect(() => {
    if (open) {
      setActiveStep(0);
      setUserPaused(false);
    }
  }, [open, platform]);

  // Auto-advance steps smoothly unless reduced motion or user tapped a pill
  useEffect(() => {
    if (!open || prefersReducedMotion || userPaused || stepCount <= 1) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveStep((prev) => (prev + 1) % stepCount);
    }, 2600);
    return () => window.clearInterval(timer);
  }, [open, prefersReducedMotion, userPaused, stepCount]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const handleDragEnd = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.y > 90 || info.velocity.y > 420) {
      onClose();
    }
  };

  const handleStepSelect = (index: number) => {
    setUserPaused(true);
    setActiveStep(index);
  };

  const handleNotNow = () => {
    onSnooze();
    onClose();
  };

  const handleDismissForever = () => {
    onDismissForever();
    onClose();
  };

  const handleNativeInstallClick = async () => {
    const accepted = await onPromptNativeInstall();
    if (accepted) {
      onClose();
    }
  };

  const currentStep = config.steps[activeStep] ?? config.steps[0];
  const progressTransition =
    userPaused || prefersReducedMotion ? { duration: 0 } : SPRING_SNAP;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="pwa-tutorial-backdrop"
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.18 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="pwa-tutorial-sheet"
            initial={prefersReducedMotion ? false : { y: "100%" }}
            animate={{ y: 0 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { y: "100%", transition: SPRING_EXIT }
            }
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : SPRING_PANEL
            }
            drag={prefersReducedMotion ? false : "y"}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.45 }}
            onDragEnd={handleDragEnd}
          >
            <div className="pwa-tutorial-handle-wrap" aria-hidden="true">
              <div className="pwa-tutorial-handle" />
            </div>

            <div className="pwa-tutorial-header">
              <div className="pwa-tutorial-title-group">
                <div className="pwa-tutorial-app-badge">
                  <img src="/icons/icon-192.png" alt="" />
                </div>
                <div>
                  <h2 id={titleId} className="pwa-tutorial-title">
                    {config.title}
                  </h2>
                  <p className="pwa-tutorial-subtitle">{config.subtitle}</p>
                </div>
              </div>

              <button
                type="button"
                className="pwa-tutorial-close"
                aria-label="Close install guide"
                onClick={onClose}
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>

            <div className="pwa-stage-card">
              <PhoneStage
                platform={platform}
                canNativeInstall={canNativeInstall}
                activeStep={activeStep}
                reducedMotion={prefersReducedMotion}
              />

              <div className="pwa-step-progress" aria-hidden="true">
                <motion.div
                  className="pwa-step-progress__fill"
                  initial={false}
                  animate={{ scaleX: (activeStep + 1) / stepCount }}
                  transition={progressTransition}
                />
              </div>

              <div className="pwa-step-pills" role="group" aria-label="Install steps">
                {config.steps.map((step, idx) => (
                  <button
                    key={step.id}
                    type="button"
                    className={
                      idx === activeStep
                        ? "pwa-step-pill pwa-step-pill--active"
                        : "pwa-step-pill"
                    }
                    aria-pressed={idx === activeStep}
                    onClick={() => handleStepSelect(idx)}
                  >
                    {step.pillLabel}
                  </button>
                ))}
              </div>

              <p className="pwa-step-caption" aria-live="polite">
                {currentStep.caption}
              </p>
            </div>

            <div className="pwa-tutorial-footer">
              {platform === "android-chromium" && canNativeInstall && (
                <button
                  type="button"
                  className="pwa-btn-primary"
                  onClick={handleNativeInstallClick}
                >
                  Install now
                </button>
              )}

              <div className="pwa-tutorial-secondary-row">
                <button
                  type="button"
                  className="pwa-btn-ghost"
                  onClick={handleNotNow}
                >
                  Not now
                </button>
                <button
                  type="button"
                  className="pwa-btn-muted"
                  onClick={handleDismissForever}
                >
                  Don&apos;t show again
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
