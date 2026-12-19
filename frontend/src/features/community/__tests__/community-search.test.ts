import { describe, expect, it } from "vitest";
import { normalizeSearchQuery, searchPath } from "@/features/community/community.api";

describe("Community Phase 2 search helpers", () => {
  it("normalizes leading @ and collapses whitespace", () => {
    expect(normalizeSearchQuery("  @alice_dev  ")).toBe("alice_dev");
    expect(normalizeSearchQuery("  AI   engineer ")).toBe("AI engineer");
  });

  it("builds search paths with optional cursor pagination", () => {
    expect(searchPath("@alice_dev")).toBe("/public/profiles/search?q=alice_dev&limit=20");
    expect(searchPath("backend", "cur123")).toBe("/public/profiles/search?q=backend&limit=20&cursor=cur123");
  });
});
