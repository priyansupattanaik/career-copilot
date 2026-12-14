import { describe, expect, it } from "vitest";

import { originIsDirty, planOriginSave, type OriginDraft } from "../model/draft";

const stored: OriginDraft = {
  full_name: "Alice Origin",
  headline: "Existing headline",
  phone: "+919876543210",
  location: "Pune",
  current_role: "Backend Engineer",
  bio: "Candidate-edited biography.",
};

describe("onboarding save plan", () => {
  it("sends only a changed non-empty field", () => {
    const draft = { ...stored, headline: "Staff engineer" };
    expect(planOriginSave(stored, draft, stored)).toEqual({
      patch: { headline: "Staff engineer" },
      conflicts: [],
    });
  });

  it("does not clear a blank optional field", () => {
    const draft = { ...stored, headline: "  ", bio: "" };
    expect(planOriginSave(stored, draft, stored)).toEqual({ patch: {}, conflicts: [] });
  });

  it("does not overwrite a newer stored value", () => {
    const draft = { ...stored, headline: "From onboarding" };
    const latest = { ...stored, headline: "From settings", target_role: "ignored" } as OriginDraft;
    expect(planOriginSave(stored, draft, latest)).toEqual({
      patch: {},
      conflicts: ["headline"],
    });
  });

  it("leaves target role and untouched fields out of the patch", () => {
    const draft = { ...stored, current_role: "Platform engineer" };
    const plan = planOriginSave(stored, draft, stored);
    expect(plan.patch).toEqual({ current_role: "Platform engineer" });
    expect(plan.patch).not.toHaveProperty("target_role");
    expect(originIsDirty(stored, draft)).toBe(true);
    expect(originIsDirty(stored, stored)).toBe(false);
  });
});
