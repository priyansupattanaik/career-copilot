import { describe, expect, it } from "vitest";
import { careerIcons } from "@/shared/ui/icon-map";
import { resolveCopilotIconName } from "@/components/ui/copilot-icons";

describe("Career Copilot icon map", () => {
  it("maps every semantic name to a Phosphor component", () => {
    for (const [name, icon] of Object.entries(careerIcons)) {
      expect(icon, name).toBeTruthy();
      expect(typeof icon, name).not.toBe("undefined");
    }
  });

  it("keeps navigation and resume improvement names available", () => {
    for (const name of ["dashboard", "resume", "interview", "jobs", "learning", "community", "settings", "more", "improve", "privacy", "export"]) {
      expect(careerIcons[name as keyof typeof careerIcons], name).toBeTruthy();
    }
  });

  it("resolves legacy aliases to real mapped names", () => {
    expect(resolveCopilotIconName("arrowright")).toBe("go");
    expect(resolveCopilotIconName("shield-check")).toBe("privacy");
    expect(resolveCopilotIconName("briefcase")).toBe("jobs");
    expect(careerIcons[resolveCopilotIconName("check-circle")]).toBeTruthy();
  });
});
