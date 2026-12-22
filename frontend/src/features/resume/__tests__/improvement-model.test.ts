import { describe, expect, it } from "vitest";
import {
  DEFAULT_EMPTY_IMPROVEMENT_MESSAGE,
  MAX_IMPROVEMENT_SECTIONS,
  availableImprovementSections,
  resolveImprovementOutcome,
} from "../improvement-model";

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

describe("resolveImprovementOutcome", () => {
  it("returns empty state when API returns 201 with null run and empty suggestions", () => {
    expect(
      resolveImprovementOutcome({ run: null, suggestions: [], message: "Nothing to revise." }),
    ).toEqual({
      kind: "empty",
      run: null,
      message: "Nothing to revise.",
    });
  });

  it("uses default message when run and message are missing with empty suggestions", () => {
    expect(resolveImprovementOutcome({ suggestions: undefined })).toEqual({
      kind: "empty",
      run: null,
      message: DEFAULT_EMPTY_IMPROVEMENT_MESSAGE,
    });
  });

  it("returns error when suggestions are present without a run", () => {
    const outcome = resolveImprovementOutcome({
      run: null,
      suggestions: [{ id: "s1" }],
    });
    expect(outcome.kind).toBe("error");
  });

  it("returns suggestions when both run and suggestions are present", () => {
    const outcome = resolveImprovementOutcome({
      run: { id: "r1" },
      suggestions: [{ id: "s1" }],
    });
    expect(outcome).toEqual({
      kind: "suggestions",
      run: { id: "r1" },
      suggestions: [{ id: "s1" }],
    });
  });
});
