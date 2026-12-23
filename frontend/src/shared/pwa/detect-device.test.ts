import { afterEach, describe, expect, it, vi } from "vitest";
import { detectDevice } from "./detect-device";

describe("detectDevice", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("detects iOS Safari on iPhone", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
    const result = detectDevice(ua, {
      innerWidth: 390,
      maxTouchPoints: 5,
      coarsePointer: true,
    });

    expect(result).toEqual({
      platform: "ios-safari",
      isStandalone: false,
      isTouchOrMobile: true,
      inAppName: null,
    });
  });

  it("detects iOS Chrome (CriOS)", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1";
    const result = detectDevice(ua, { innerWidth: 390, maxTouchPoints: 5 });

    expect(result.platform).toBe("ios-chrome");
    expect(result.inAppName).toBeNull();
  });

  it("detects iOS Firefox and Edge (FxiOS / EdgiOS)", () => {
    const firefoxUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/125.0 Mobile/15E148 Safari/605.1.15";
    const edgeUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/124.0.2478.50 Version/17.0 Mobile/15E148 Safari/605.1.15";

    expect(
      detectDevice(firefoxUa, { innerWidth: 390, maxTouchPoints: 5 }).platform,
    ).toBe("ios-other");
    expect(
      detectDevice(edgeUa, { innerWidth: 390, maxTouchPoints: 5 }).platform,
    ).toBe("ios-other");
  });

  it("detects iPadOS desktop-mode Safari via Macintosh UA + maxTouchPoints > 1", () => {
    const ipadDesktopUa =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";

    const ipadResult = detectDevice(ipadDesktopUa, {
      innerWidth: 1024,
      maxTouchPoints: 5,
      coarsePointer: true,
    });
    expect(ipadResult.platform).toBe("ios-safari");
    expect(ipadResult.isTouchOrMobile).toBe(true);

    const macResult = detectDevice(ipadDesktopUa, {
      innerWidth: 1440,
      maxTouchPoints: 0,
      coarsePointer: false,
    });
    expect(macResult.platform).toBe("desktop");
    expect(macResult.isTouchOrMobile).toBe(false);
  });

  it("detects Android Chrome as android-chromium", () => {
    const ua =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
    const result = detectDevice(ua, {
      innerWidth: 412,
      maxTouchPoints: 5,
      coarsePointer: true,
    });

    expect(result).toEqual({
      platform: "android-chromium",
      isStandalone: false,
      isTouchOrMobile: true,
      inAppName: null,
    });
  });

  it("detects Android Firefox as android-firefox", () => {
    const ua =
      "Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0";
    const result = detectDevice(ua, {
      innerWidth: 412,
      maxTouchPoints: 5,
      coarsePointer: true,
    });

    expect(result.platform).toBe("android-firefox");
  });

  it("detects Samsung Internet as android-chromium", () => {
    const ua =
      "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36";
    const result = detectDevice(ua, {
      innerWidth: 412,
      maxTouchPoints: 5,
      coarsePointer: true,
    });

    expect(result.platform).toBe("android-chromium");
  });

  it("detects in-app WebViews before iOS/Android browsers and extracts inAppName", () => {
    const cases: Array<[string, string]> = [
      [
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 Instagram 329.0.0.21.111",
        "Instagram",
      ],
      [
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36 LinkedInApp",
        "LinkedIn",
      ],
      [
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) WhatsApp/24.8.83 Mobile/15E148",
        "WhatsApp",
      ],
      [
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/460.0.0.34.109]",
        "Facebook",
      ],
      [
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36 TwitterAndroid",
        "X / Twitter",
      ],
    ];

    for (const [ua, expectedName] of cases) {
      const result = detectDevice(ua, { innerWidth: 390, maxTouchPoints: 5 });
      expect(result.platform).toBe("in-app-webview");
      expect(result.inAppName).toBe(expectedName);
    }
  });

  it("detects Desktop Chrome", () => {
    const ua =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
    const result = detectDevice(ua, {
      innerWidth: 1440,
      maxTouchPoints: 0,
      coarsePointer: false,
    });

    expect(result).toEqual({
      platform: "desktop",
      isStandalone: false,
      isTouchOrMobile: false,
      inAppName: null,
    });
  });

  it("detects standalone mode via options, referrer, and matchMedia/navigator", () => {
    const iosUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";

    expect(
      detectDevice(iosUa, { isStandalone: true, innerWidth: 390 }).isStandalone,
    ).toBe(true);

    expect(
      detectDevice(iosUa, {
        referrer: "android-app://com.google.android.gm",
        innerWidth: 390,
      }).isStandalone,
    ).toBe(true);

    vi.stubGlobal("window", {
      innerWidth: 390,
      matchMedia: (query: string) => ({
        matches: query === "(display-mode: standalone)",
      }),
    });
    vi.stubGlobal("navigator", {
      userAgent: iosUa,
      maxTouchPoints: 5,
      standalone: false,
    });
    expect(detectDevice().isStandalone).toBe(true);
  });
});
