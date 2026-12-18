import { describe, expect, it } from "vitest";
import { availableImprovementSections, MAX_IMPROVEMENT_SECTIONS } from "../improvement-model";

describe("resume improvement section model", () => {
  it("returns supported sections in canonical order from a confirmed version", () => {
    const sections = availableImprovementSections(
      {
        structured_content: {
          sections: {
            projects: ["Built a search service."],
            summary: ["Backend engineer."],
            experience: ["Wrote APIs."],
            hobbies: ["Chess"],
            skills: [" "],
          },
        },
      },
      {},
    );
    expect(sections).toEqual(["summary", "experience", "projects"]);
  });

  it("falls back to the parsed report when the version has no structured sections", () => {
    const sections = availableImprovementSections(
      { structured_content: { sections: {} } },
      {
        parsed_inputs: {
          resume: {
            structured_content: {
              sections: { education: ["BSc"], languages: ["English"], unknown: ["x"] },
            },
          },
        },
      },
    );
    expect(sections).toEqual(["education", "languages"]);
  });

  it("caps selections at four sections", () => {
    expect(MAX_IMPROVEMENT_SECTIONS).toBe(4);
  });
});
