import { describe, expect, it } from "vitest";
import { selectAccessibleName } from "../ui/select-name";
import { passwordRevealName } from "../../features/auth/password-reveal";

describe("control accessible names", () => {
  it("keeps same-valued selects distinct by purpose", () => {
    expect(selectAccessibleName("Camera", "Ask each session")).toBe(
      "Camera, Ask each session",
    );
    expect(selectAccessibleName("Microphone", "Ask each session")).toBe(
      "Microphone, Ask each session",
    );
    expect(selectAccessibleName("Recording retention", "30 days")).toBe(
      "Recording retention, 30 days",
    );
    expect(selectAccessibleName("  ", "Ask each session")).toBeUndefined();
    expect(selectAccessibleName("Camera", "  ")).toBe("Camera");
  });

  it("names each password reveal after its own field", () => {
    expect(passwordRevealName(false, "Password")).toBe("Show Password");
    expect(passwordRevealName(true, "Password")).toBe("Hide Password");
    expect(passwordRevealName(false, "Confirm password")).toBe(
      "Show Confirm password",
    );
    expect(passwordRevealName(false, "Current password")).not.toBe(
      passwordRevealName(false, "New password"),
    );
  });
});
