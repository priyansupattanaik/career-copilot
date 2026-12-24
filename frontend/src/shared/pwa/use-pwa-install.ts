import { useEffect, useSyncExternalStore } from "react";
import {
  detectDevice,
  type DeviceInfo,
  type DevicePlatform,
} from "./detect-device";

export const PWA_SNOOZE_KEY = "career-copilot:pwa-snooze-until";
export const PWA_DISMISSED_KEY = "career-copilot:pwa-dismissed";
export const PWA_OPEN_TUTORIAL_EVENT = "career-copilot:open-pwa-tutorial";
export const PWA_BANNER_DELAY_MS = 1800;
export const PWA_SNOOZE_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const SUPPRESSED_PATHNAME = "/mock-interview/live";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export interface UsePwaInstallResult {
  platform: DevicePlatform;
  isStandalone: boolean;
  isTouchOrMobile: boolean;
  inAppName: string | null;
  canNativeInstall: boolean;
  bannerVisible: boolean;
  tutorialOpen: boolean;
  promptNativeInstall: () => Promise<boolean>;
  openTutorial: () => void;
  closeTutorial: () => void;
  snoozeBanner: () => void;
  dismissBannerForever: () => void;
}

export interface PwaInstallStoreSnapshot {
  platform: DevicePlatform;
  isStandalone: boolean;
  isTouchOrMobile: boolean;
  inAppName: string | null;
  canNativeInstall: boolean;
  bannerTimerElapsed: boolean;
  tutorialOpen: boolean;
  snoozedUntil: number | null;
  dismissedForever: boolean;
}

function readStorageItem(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") {
      return null;
    }
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorageItem(key: string, value: string): void {
  try {
    if (typeof localStorage === "undefined") {
      return;
    }
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors in restricted/private contexts.
  }
}

function readSnoozedUntil(): number | null {
  const raw = readStorageItem(PWA_SNOOZE_KEY);
  if (!raw) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function readDismissedForever(): boolean {
  return readStorageItem(PWA_DISMISSED_KEY) === "1";
}

function createSnapshot(device?: DeviceInfo): PwaInstallStoreSnapshot {
  const resolvedDevice = device ?? detectDevice();
  return {
    platform: resolvedDevice.platform,
    isStandalone: resolvedDevice.isStandalone,
    isTouchOrMobile: resolvedDevice.isTouchOrMobile,
    inAppName: resolvedDevice.inAppName,
    canNativeInstall: false,
    bannerTimerElapsed: false,
    tutorialOpen: false,
    snoozedUntil: readSnoozedUntil(),
    dismissedForever: readDismissedForever(),
  };
}

const SERVER_SNAPSHOT: PwaInstallStoreSnapshot = {
  platform: "desktop",
  isStandalone: false,
  isTouchOrMobile: false,
  inAppName: null,
  canNativeInstall: false,
  bannerTimerElapsed: false,
  tutorialOpen: false,
  snoozedUntil: null,
  dismissedForever: false,
};

let snapshot: PwaInstallStoreSnapshot = createSnapshot();
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let initialized = false;
let bannerTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function updateSnapshot(patch: Partial<PwaInstallStoreSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  notifyListeners();
}

function handleBeforeInstallPrompt(event: Event): void {
  event.preventDefault();
  deferredPrompt = event as BeforeInstallPromptEvent;
  updateSnapshot({ canNativeInstall: true });
}

function handleAppInstalled(): void {
  deferredPrompt = null;
  if (bannerTimer !== null) {
    clearTimeout(bannerTimer);
    bannerTimer = null;
  }
  updateSnapshot({
    isStandalone: true,
    canNativeInstall: false,
    bannerTimerElapsed: false,
    tutorialOpen: false,
  });
}

function handleOpenTutorialEvent(): void {
  openPwaTutorial();
}

export function initPwaInstallStore(): void {
  if (initialized || typeof window === "undefined") {
    return;
  }
  initialized = true;

  window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
  window.addEventListener("appinstalled", handleAppInstalled);
  window.addEventListener(PWA_OPEN_TUTORIAL_EVENT, handleOpenTutorialEvent);

  bannerTimer = setTimeout(() => {
    bannerTimer = null;
    updateSnapshot({ bannerTimerElapsed: true });
  }, PWA_BANNER_DELAY_MS);
}

export function subscribePwaInstall(listener: () => void): () => void {
  initPwaInstallStore();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPwaInstallSnapshot(): PwaInstallStoreSnapshot {
  return snapshot;
}

export function getPwaInstallServerSnapshot(): PwaInstallStoreSnapshot {
  return SERVER_SNAPSHOT;
}

export async function promptNativePwaInstall(): Promise<boolean> {
  if (!deferredPrompt) {
    return false;
  }

  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  updateSnapshot({ canNativeInstall: false });

  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === "accepted") {
      if (bannerTimer !== null) {
        clearTimeout(bannerTimer);
        bannerTimer = null;
      }
      updateSnapshot({
        isStandalone: true,
        bannerTimerElapsed: false,
        tutorialOpen: false,
      });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function openPwaTutorial(): void {
  if (snapshot.tutorialOpen) {
    return;
  }
  updateSnapshot({ tutorialOpen: true });
}

export function closePwaTutorial(): void {
  if (!snapshot.tutorialOpen) {
    return;
  }
  updateSnapshot({ tutorialOpen: false });
}

export function snoozePwaBanner(): void {
  const until = Date.now() + PWA_SNOOZE_DURATION_MS;
  writeStorageItem(PWA_SNOOZE_KEY, String(until));
  updateSnapshot({
    snoozedUntil: until,
    bannerTimerElapsed: false,
  });
}

export function dismissPwaBannerForever(): void {
  writeStorageItem(PWA_DISMISSED_KEY, "1");
  updateSnapshot({
    dismissedForever: true,
    bannerTimerElapsed: false,
  });
}

export function isPwaBannerVisible(
  current: Pick<
    PwaInstallStoreSnapshot,
    | "platform"
    | "isTouchOrMobile"
    | "isStandalone"
    | "bannerTimerElapsed"
    | "snoozedUntil"
    | "dismissedForever"
  >,
  pathname = "",
): boolean {
  if (!current.bannerTimerElapsed) {
    return false;
  }
  if (current.platform === "desktop") {
    return false;
  }
  if (!current.isTouchOrMobile) {
    return false;
  }
  if (current.isStandalone) {
    return false;
  }
  if (current.dismissedForever) {
    return false;
  }
  if (current.snoozedUntil !== null && current.snoozedUntil > Date.now()) {
    return false;
  }
  if (
    pathname === SUPPRESSED_PATHNAME ||
    pathname.startsWith(`${SUPPRESSED_PATHNAME}/`)
  ) {
    return false;
  }
  return true;
}

/**
 * Resets the module-level PWA install store for unit tests.
 */
export function resetPwaInstallStoreForTests(deviceOverride?: DeviceInfo): void {
  if (bannerTimer !== null) {
    clearTimeout(bannerTimer);
    bannerTimer = null;
  }
  if (initialized && typeof window !== "undefined") {
    window.removeEventListener(
      "beforeinstallprompt",
      handleBeforeInstallPrompt,
    );
    window.removeEventListener("appinstalled", handleAppInstalled);
    window.removeEventListener(
      PWA_OPEN_TUTORIAL_EVENT,
      handleOpenTutorialEvent,
    );
  }
  initialized = false;
  deferredPrompt = null;
  snapshot = createSnapshot(deviceOverride);
  notifyListeners();
}

export function usePwaInstall(options?: {
  pathname?: string;
}): UsePwaInstallResult {
  const storeSnapshot = useSyncExternalStore(
    subscribePwaInstall,
    getPwaInstallSnapshot,
    getPwaInstallServerSnapshot,
  );

  useEffect(() => {
    initPwaInstallStore();
  }, []);

  const resolvedPathname =
    options?.pathname ??
    (typeof window !== "undefined" ? window.location.pathname : "");

  return {
    platform: storeSnapshot.platform,
    isStandalone: storeSnapshot.isStandalone,
    isTouchOrMobile: storeSnapshot.isTouchOrMobile,
    inAppName: storeSnapshot.inAppName,
    canNativeInstall: storeSnapshot.canNativeInstall,
    bannerVisible: isPwaBannerVisible(storeSnapshot, resolvedPathname),
    tutorialOpen: storeSnapshot.tutorialOpen,
    promptNativeInstall: promptNativePwaInstall,
    openTutorial: openPwaTutorial,
    closeTutorial: closePwaTutorial,
    snoozeBanner: snoozePwaBanner,
    dismissBannerForever: dismissPwaBannerForever,
  };
}
