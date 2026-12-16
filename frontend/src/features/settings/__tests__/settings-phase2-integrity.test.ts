import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SETTINGS_DIR = path.resolve(__dirname, "..");

describe("Settings Phase 2 integrity", () => {
  it("removes fabricated Aug 2024 fallback date from BackgroundSection", () => {
    const src = fs.readFileSync(
      path.join(SETTINGS_DIR, "components/profile-overhaul/background-section.tsx"),
      "utf-8",
    );
    expect(src).not.toContain("Aug 2024");
  });

  it("uses h2 for IdentityStrip so ProfileSettings keeps a single H1", () => {
    const src = fs.readFileSync(
      path.join(SETTINGS_DIR, "components/profile-overhaul/identity-strip.tsx"),
      "utf-8",
    ).replace(/\r\n/g, "\n");
    expect(src).toContain('<h2\n              id="identity-strip-heading"');
    expect(src).not.toContain('<h1\n              id="identity-strip-heading"');
  });

  it("guards StoredSettings against saving empty defaults after failed load", () => {
    const src = fs.readFileSync(
      path.join(SETTINGS_DIR, "components/settings.tsx"),
      "utf-8",
    );
    expect(src).toContain("loadFailed");
    expect(src).toContain("Retry");
  });
});
