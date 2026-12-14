import { describe, expect, it } from "vitest";
import { publicAppOrigin, publicProfileUrl } from "../public-origin";

describe("public profile origin", () => {
  it("builds a validated public profile URL and a same-origin loopback route", () => {
    expect(publicProfileUrl("priyansu", { currentOrigin: "" })).toBe(
      "https://careercopilotai.vercel.app/priyansu",
    );
    expect(
      publicProfileUrl("@Priyansu", { currentOrigin: "https://careercopilotai.vercel.app" }),
    ).toBe("https://careercopilotai.vercel.app/priyansu");
    expect(publicProfileUrl("priyansu", { currentOrigin: "http://127.0.0.1:4173" })).toBe(
      "http://127.0.0.1:4173/priyansu",
    );
    expect(
      publicProfileUrl("priyansu", { currentOrigin: "https://career-copilot-neon.vercel.app" }),
    ).toBe("https://careercopilotai.vercel.app/priyansu");
  });

  it("ignores the retired Neon host from env and from the current page", () => {
    expect(
      publicAppOrigin({
        envOrigin: "https://career-copilot-neon.vercel.app",
        currentOrigin: "https://careercopilotai.vercel.app",
      }),
    ).toBe("https://careercopilotai.vercel.app");
    expect(
      publicAppOrigin({
        envOrigin: "https://career-copilot-neon.vercel.app/",
        currentOrigin: "https://career-copilot-neon.vercel.app",
      }),
    ).toBe("https://careercopilotai.vercel.app");
  });
});
