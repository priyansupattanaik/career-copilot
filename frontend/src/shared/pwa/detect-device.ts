export type DevicePlatform =
  | "android-chromium"
  | "ios-safari"
  | "ios-chrome"
  | "ios-other"
  | "android-firefox"
  | "in-app-webview"
  | "desktop";

export interface DeviceInfo {
  platform: DevicePlatform;
  isStandalone: boolean;
  isTouchOrMobile: boolean;
  inAppName: string | null;
}

export interface DetectDeviceOptions {
  isStandalone?: boolean;
  isTouchOrMobile?: boolean;
  innerWidth?: number;
  maxTouchPoints?: number;
  coarsePointer?: boolean;
  referrer?: string;
}

const IN_APP_WEBVIEW_REGEX =
  /FBAN|FBAV|Instagram|LinkedInApp|WhatsApp|Twitter/i;

const IN_APP_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/Instagram/i, "Instagram"],
  [/LinkedInApp/i, "LinkedIn"],
  [/WhatsApp/i, "WhatsApp"],
  [/Twitter/i, "X / Twitter"],
  [/FBAN|FBAV/i, "Facebook"],
];

function extractInAppName(ua: string): string | null {
  for (const [pattern, name] of IN_APP_NAMES) {
    if (pattern.test(ua)) {
      return name;
    }
  }
  return null;
}

/**
 * Detects device platform, standalone PWA state, touch/mobile capability, and
 * in-app WebView host from user-agent and browser environment signals.
 */
export function detectDevice(
  ua?: string,
  options?: DetectDeviceOptions,
): DeviceInfo {
  const userAgent =
    ua ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  const referrer =
    options?.referrer ??
    (typeof document !== "undefined" ? document.referrer : "");
  const maxTouchPoints =
    options?.maxTouchPoints ??
    (typeof navigator !== "undefined" ? (navigator.maxTouchPoints ?? 0) : 0);
  const innerWidth =
    options?.innerWidth ??
    (typeof window !== "undefined" ? window.innerWidth : 1280);
  const coarsePointer =
    options?.coarsePointer ??
    (typeof window !== "undefined"
      ? Boolean(window.matchMedia?.("(pointer: coarse)").matches)
      : false);

  const isStandalone =
    options?.isStandalone ??
    ((typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(display-mode: standalone)").matches)) ||
      (typeof navigator !== "undefined" &&
        (navigator as Navigator & { standalone?: boolean }).standalone ===
          true) ||
      referrer.startsWith("android-app://"));

  const isTouchOrMobile =
    options?.isTouchOrMobile ??
    (coarsePointer || maxTouchPoints > 0 || innerWidth <= 1024);

  if (IN_APP_WEBVIEW_REGEX.test(userAgent)) {
    return {
      platform: "in-app-webview",
      isStandalone,
      isTouchOrMobile,
      inAppName: extractInAppName(userAgent),
    };
  }

  const isIosDevice =
    /iPhone|iPad|iPod/i.test(userAgent) ||
    (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);

  if (isIosDevice) {
    let platform: DevicePlatform = "ios-safari";
    if (/CriOS/i.test(userAgent)) {
      platform = "ios-chrome";
    } else if (/FxiOS|EdgiOS|OPiOS/i.test(userAgent)) {
      platform = "ios-other";
    }

    return {
      platform,
      isStandalone,
      isTouchOrMobile,
      inAppName: null,
    };
  }

  if (/Android/i.test(userAgent)) {
    const platform: DevicePlatform = /Firefox|FxiOS/i.test(userAgent)
      ? "android-firefox"
      : "android-chromium";

    return {
      platform,
      isStandalone,
      isTouchOrMobile,
      inAppName: null,
    };
  }

  return {
    platform: "desktop",
    isStandalone,
    isTouchOrMobile,
    inAppName: null,
  };
}
