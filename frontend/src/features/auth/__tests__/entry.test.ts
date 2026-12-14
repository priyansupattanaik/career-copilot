import { describe, expect, it } from "vitest";
import { authMessage } from "../api/messages";
import { authCallbackUrl } from "../public-origin";
import { entryHref, returnDestination, safeRedirectPath } from "../safe-path";

describe("authentication return destinations", () => {
  it.each(["/resume-analysis?tab=upload", "/mock-interview/preparation", "/onboarding", "/reset-password"])(
    "preserves the exact destination across both entry routes and confirmation for %s", next => {
      const signup = new URL(entryHref("/sign-up", next), "https://internal.invalid");
      const signin = new URL(entryHref("/sign-in", signup.searchParams.get("next")), signup);
      const callback = new URL(authCallbackUrl("/sign-in", { returnTo: next, envOrigin: "https://internal.invalid" }));
      expect(signin.searchParams.get("next")).toBe(next);
      expect(callback.searchParams.get("next")).toBe("/sign-in");
      expect(callback.searchParams.get("returnTo")).toBe(next);
    },
  );

  it.each([null, "", "https://external.invalid", "//external.invalid", "/sign-in", "/auth/confirm", "/folder/../sign-up", "/invalid%ZZ", "javascript:void(0)"])(
    "ignores an unsupported destination %s", next => {
      expect(returnDestination(next)).toBeNull();
      expect(safeRedirectPath(next)).toBe("/dashboard");
      expect(entryHref("/sign-up", next)).toBe("/sign-up");
    },
  );

  it("keeps the query encoding and fragment when restoring context", () => {
    const target = "/jobs?q=business%20analyst&filter=a%26b#details";
    const url = new URL(entryHref("/sign-in", target, true), "https://internal.invalid");
    expect(url.searchParams.get("next")).toBe(target);
    expect(url.searchParams.get("verified")).toBe("1");
  });
});

describe("candidate-facing auth errors", () => {
  it("scopes rate limits by operation", () => {
    expect(authMessage("signin", { status: 429 })).toContain("sign-in attempts");
    expect(authMessage("resend", { status: 429 })).toContain("verification emails");
  });

  it("replaces internal diagnostics rather than reflecting backend text", () => {
    const message = "Authentication server is unavailable at /internal/api. Set FRONTEND_ORIGINS.";
    expect(authMessage("signin", { code: "network", message })).toBe("We couldn't connect. Check your internet connection and try again.");
    expect(authMessage("signin", { status: 503, message })).toBe("Sign-in is temporarily unavailable. Please try again shortly.");
    expect(authMessage("signup", { message: "Raw provider message" })).toBe("Something went wrong. Please try again.");
  });
});
