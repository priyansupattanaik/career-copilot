import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  interviewAssetBase,
  interviewDemoCopy,
  interviewMarkLabels,
  interviewScenes,
} from "../landing-interview-scenes";

const assetDir = fileURLToPath(new URL("../../../../public/landing/interview/", import.meta.url));

describe("landing interview scenes", () => {
  it("defines six unique illustrative candidates in a stable order", () => {
    expect(interviewScenes.map(scene => scene.id)).toEqual(["priya", "arjun", "amara", "mateo", "mei", "omar"]);
    expect(new Set(interviewScenes.map(scene => scene.name)).size).toBe(6);
    expect(new Set(interviewScenes.map(scene => scene.role)).size).toBe(6);
    for (const scene of interviewScenes) {
      expect(scene.name.length).toBeGreaterThan(2);
      expect(scene.role.length).toBeGreaterThan(5);
    }
  });

  it("gives every scene a question, three marked answer beats and one gap note", () => {
    expect(interviewMarkLabels).toEqual([
      { mark: "situation", label: "Situation" },
      { mark: "action", label: "Action" },
      { mark: "result", label: "Result" },
    ]);
    for (const scene of interviewScenes) {
      expect(scene.question.trim()).toMatch(/[.?]$/);
      expect(scene.question.trim()).toMatch(/^(Tell me|Describe)/);
      expect(scene.question.trim().length).toBeGreaterThan(20);
      const marked = scene.answer.filter(segment => segment.mark);
      expect(marked.map(segment => segment.mark)).toEqual(["situation", "action", "result"]);
      expect(scene.answer.filter(segment => !segment.mark && segment.gapNote)).toHaveLength(1);
      for (const segment of scene.answer) {
        expect(segment.text.trim().split(/\s+/).length).toBeGreaterThan(3);
      }
      const sceneCopy = [scene.name, scene.role, scene.question, ...scene.answer.flatMap(segment => [segment.text, segment.gapNote ?? ""])].join(" ");
      expect(sceneCopy).not.toMatch(/[%#]|\d/);
      expect(sceneCopy).not.toMatch(/\b(score|rating|percent|guarantee|google|meta|amazon|microsoft|apple)\b/i);
    }
  });

  it("provides listen and answer clips plus a still for every candidate", () => {
    for (const scene of interviewScenes) {
      for (const kind of ["listen", "answer"]) {
        expect(existsSync(`${assetDir}${scene.id}-${kind}.mp4`), `${scene.id} ${kind} mp4`).toBe(true);
        expect(existsSync(`${assetDir}${scene.id}-${kind}.webm`), `${scene.id} ${kind} webm`).toBe(true);
      }
      expect(existsSync(`${assetDir}${scene.id}-still.webp`), `${scene.id} still`).toBe(true);
    }
    expect(interviewAssetBase).toBe("/landing/interview");
  });

  it("keeps labels and fallback placeholders in the single copy data file", () => {
    expect(interviewDemoCopy.title).toBe("Interview practice");
    expect(interviewDemoCopy.interviewerLabel).toBe("Interviewer");
    expect(interviewDemoCopy.youLabel).toBe("You");
    expect(interviewDemoCopy.exampleAnswerLabel).toBe("Example answer");
    expect(interviewDemoCopy.placeholderUnavailable("listen")).toBe("Placeholder · listen video unavailable");
    expect(interviewDemoCopy.placeholderUnavailable("answer")).toBe("Placeholder · answer video unavailable");
    expect("disclosure" in interviewDemoCopy).toBe(false);
    expect("pauseLabel" in interviewDemoCopy).toBe(false);
    expect("playLabel" in interviewDemoCopy).toBe(false);
    const allCopy = Object.values(interviewDemoCopy).join(" ");
    expect(allCopy).not.toMatch(/AI-generated|Example session|[%#]|\d|\bscore\b|\brating\b/i);
  });
});
