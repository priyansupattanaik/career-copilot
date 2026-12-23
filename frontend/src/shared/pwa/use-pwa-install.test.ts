import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceInfo } from "./detect-device";
import {
  closePwaTutorial,
  dismissPwaBannerForever,
  getPwaInstallSnapshot,
  initPwaInstallStore,
  isPwaBannerVisible,
  openPwaTutorial,
  promptNativePwaInstall,
  PWA_BANNER_DELAY_MS,
  PWA_DISMISSED_KEY,
  PWA_OPEN_TUTORIAL_EVENT,
  PWA_SNOOZE_DURATION_MS,
  PWA_SNOOZE_KEY,
  resetPwaInstallStoreForTests,
  snoozePwaBanner,
  type BeforeInstallPromptEvent,
} from "./use-pwa-install";

class MockStorage implements Storage {
  private readonly store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

function createMockWindow(pathname = "/dashboard") {
  const listeners = new Map<string, Set<EventListener>>();

  return {
    innerWidth: 390,
    location: { pathname },
    matchMedia: () => ({ matches: false }),
    addEventListener(type: string, listener: EventListener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: EventListener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent(event: Event): boolean {
      const set = listeners.get(event.type);
      if (set) {
        for (const listener of set) {
          listener(event);
        }
      }
      return !event.defaultPrevented;
    },
  };
}

const MOBILE_IOS_DEVICE: DeviceInfo = {
  platform: "ios-safari",
  isStandalone: false,
  isTouchOrMobile: true,
  inAppName: null,
};

const MOBILE_ANDROID_DEVICE: DeviceInfo = {
  platform: "android-chromium",
  isStandalone: false,
  isTouchOrMobile: true,
  inAppName: null,
};

const DESKTOP_DEVICE: DeviceInfo = {
  platform: "desktop",
  isStandalone: false,
  isTouchOrMobile: false,
  inAppName: null,
};

const STANDALONE_DEVICE: DeviceInfo = {
  platform: "ios-safari",
  isStandalone: true,
  isTouchOrMobile: true,
  inAppName: null,
};

describe("use-pwa-install store", () => {
  let mockStorage: MockStorage;
  let mockWindow: ReturnType<typeof createMockWindow>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    mockStorage = new MockStorage();
    mockWindow = createMockWindow("/dashboard");
    vi.stubGlobal("localStorage", mockStorage);
    vi.stubGlobal("window", mockWindow);
    resetPwaInstallStoreForTests(MOBILE_IOS_DEVICE);
  });

  afterEach(() => {
    resetPwaInstallStoreForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("auto-shows banner after 2.5s on mobile/touch non-standalone", () => {
    initPwaInstallStore();

    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      false,
    );

    vi.advanceTimersByTime(PWA_BANNER_DELAY_MS - 1);
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      false,
    );

    vi.advanceTimersByTime(1);
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      true,
    );
  });

  it("persists 7-day snooze in localStorage and hides banner until expiry", () => {
    initPwaInstallStore();
    vi.advanceTimersByTime(PWA_BANNER_DELAY_MS);
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      true,
    );

    const now = Date.now();
    snoozePwaBanner();

    expect(mockStorage.getItem(PWA_SNOOZE_KEY)).toBe(
      String(now + PWA_SNOOZE_DURATION_MS),
    );
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      false,
    );

    // Reload store while still within 7 days
    resetPwaInstallStoreForTests(MOBILE_IOS_DEVICE);
    initPwaInstallStore();
    vi.advanceTimersByTime(PWA_BANNER_DELAY_MS);
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      false,
    );

    // Advance past 7 days
    vi.setSystemTime(now + PWA_SNOOZE_DURATION_MS + 1000);
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      true,
    );
  });

  it("persists permanent dismiss in localStorage", () => {
    initPwaInstallStore();
    vi.advanceTimersByTime(PWA_BANNER_DELAY_MS);
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      true,
    );

    dismissPwaBannerForever();

    expect(mockStorage.getItem(PWA_DISMISSED_KEY)).toBe("1");
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      false,
    );

    // Reload store and verify it remains suppressed
    resetPwaInstallStoreForTests(MOBILE_IOS_DEVICE);
    initPwaInstallStore();
    vi.advanceTimersByTime(PWA_BANNER_DELAY_MS);
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      false,
    );
  });

  it("suppresses banner in standalone mode", () => {
    resetPwaInstallStoreForTests(STANDALONE_DEVICE);
    initPwaInstallStore();
    vi.advanceTimersByTime(PWA_BANNER_DELAY_MS);

    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      false,
    );
  });

  it("suppresses banner on desktop", () => {
    resetPwaInstallStoreForTests(DESKTOP_DEVICE);
    initPwaInstallStore();
    vi.advanceTimersByTime(PWA_BANNER_DELAY_MS);

    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      false,
    );
  });

  it("suppresses banner on /mock-interview/live", () => {
    initPwaInstallStore();
    vi.advanceTimersByTime(PWA_BANNER_DELAY_MS);

    expect(
      isPwaBannerVisible(getPwaInstallSnapshot(), "/mock-interview/live"),
    ).toBe(false);
    expect(
      isPwaBannerVisible(getPwaInstallSnapshot(), "/mock-interview/live/123"),
    ).toBe(false);
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      true,
    );
  });

  it("handles openTutorial(), closeTutorial(), and custom open-tutorial event", () => {
    initPwaInstallStore();
    expect(getPwaInstallSnapshot().tutorialOpen).toBe(false);

    openPwaTutorial();
    expect(getPwaInstallSnapshot().tutorialOpen).toBe(true);

    closePwaTutorial();
    expect(getPwaInstallSnapshot().tutorialOpen).toBe(false);

    mockWindow.dispatchEvent(new Event(PWA_OPEN_TUTORIAL_EVENT));
    expect(getPwaInstallSnapshot().tutorialOpen).toBe(true);
  });

  it("captures beforeinstallprompt, prompts native install, and handles appinstalled", async () => {
    resetPwaInstallStoreForTests(MOBILE_ANDROID_DEVICE);
    initPwaInstallStore();
    vi.advanceTimersByTime(PWA_BANNER_DELAY_MS);

    const promptMock = vi.fn().mockResolvedValue(undefined);
    const beforeInstallEvent = new Event("beforeinstallprompt", {
      cancelable: true,
    }) as BeforeInstallPromptEvent;
    Object.assign(beforeInstallEvent, {
      platforms: ["web"],
      prompt: promptMock,
      userChoice: Promise.resolve({ outcome: "accepted", platform: "web" }),
    });

    mockWindow.dispatchEvent(beforeInstallEvent);
    expect(beforeInstallEvent.defaultPrevented).toBe(true);
    expect(getPwaInstallSnapshot().canNativeInstall).toBe(true);

    const accepted = await promptNativePwaInstall();
    expect(accepted).toBe(true);
    expect(promptMock).toHaveBeenCalledTimes(1);
    expect(getPwaInstallSnapshot().isStandalone).toBe(true);
    expect(getPwaInstallSnapshot().canNativeInstall).toBe(false);
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      false,
    );

    // Also verify appinstalled event directly closes tutorial and marks standalone
    resetPwaInstallStoreForTests(MOBILE_ANDROID_DEVICE);
    initPwaInstallStore();
    vi.advanceTimersByTime(PWA_BANNER_DELAY_MS);
    openPwaTutorial();
    expect(getPwaInstallSnapshot().tutorialOpen).toBe(true);

    mockWindow.dispatchEvent(new Event("appinstalled"));
    expect(getPwaInstallSnapshot().isStandalone).toBe(true);
    expect(getPwaInstallSnapshot().tutorialOpen).toBe(false);
    expect(isPwaBannerVisible(getPwaInstallSnapshot(), "/dashboard")).toBe(
      false,
    );
  });
});
