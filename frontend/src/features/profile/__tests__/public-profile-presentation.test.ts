import { describe, expect, it } from "vitest";
import {
  linkPresentation,
  projectLinkName,
  safeAvatarUrl,
  safeHttpUrl,
} from "../model/public-profile-presentation";

describe("public profile link presentation", () => {
  it("names established labels and keeps unknown labels neutral", () => {
    expect(linkPresentation("github")).toEqual({ kind: "github", name: "GitHub" });
    expect(linkPresentation("LinkedIn")).toEqual({ kind: "linkedin", name: "LinkedIn" });
    expect(linkPresentation("website")).toEqual({ kind: "website", name: "Website" });
    expect(linkPresentation("portfolio")).toEqual({ kind: "portfolio", name: "Portfolio" });
    expect(linkPresentation("Personal site")).toEqual({ kind: "other", name: "Personal site" });
    expect(linkPresentation("")).toEqual({ kind: "other", name: "Link" });
  });

  it("accepts one safe project destination and rejects unsafe values", () => {
    expect(safeHttpUrl(" https://example.com/ledger ")).toBe("https://example.com/ledger");
    expect(projectLinkName("https://github.com/example/ledger")).toBe("GitHub");
    expect(projectLinkName("https://example.com/ledger")).toBe("Project link");
    for (const bad of [
      "javascript:alert(1)",
      "java%73cript:alert(1)",
      "data:text/html,hi",
      "file:///tmp/project",
      "https://user:pass@example.com/repo",
      "https://example.com/bad path",
      "https://example.com/bad\npath",
    ]) {
      expect(safeHttpUrl(bad)).toBeNull();
    }
  });

  it("keeps private or signed avatar destinations off the public page", () => {
    expect(safeAvatarUrl("https://cdn.example.com/amina.png")).toBe("https://cdn.example.com/amina.png");
    expect(safeAvatarUrl("https://example.supabase.co/storage/v1/object/sign/avatars/a.png?token=abc")).toBeNull();
    expect(safeAvatarUrl("https://example.com/object/sign/a.png")).toBeNull();
    expect(safeAvatarUrl("https://user:pass@cdn.example.com/a.png")).toBeNull();
  });
});
