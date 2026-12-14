import { describe, expect, it } from "vitest";
import {
  answerCaption,
  countWords,
  criterionKind,
  criterionKindLabel,
  difficultyLabel,
  difficultyNote,
  formatSessionDate,
  historyStatus,
  modeLabel,
  outcomeLabel,
  progressPercent,
  questionTypeLabel,
  reportMethod,
  sessionTitle,
  sourceLabel,
} from "../presentation";

describe("interview presentation labels", () => {
  it("maps known modes and falls back to readable text", () => {
    expect(modeLabel("mixed")).toBe("Mixed");
    expect(modeLabel("behavioural")).toBe("Behavioural");
    expect(modeLabel("technical")).toBe("Technical");
    expect(modeLabel("hr")).toBe("Background");
    expect(modeLabel("panel_review")).toBe("Panel Review");
    expect(modeLabel(null)).toBe("Mock interview");
  });

  it("maps sources and difficulties", () => {
    expect(sourceLabel("generic")).toBe("Practice bank");
    expect(sourceLabel("resume_jd")).toBe("Resume and job description");
    expect(sourceLabel(undefined)).toBe("Practice bank");
    expect(sourceLabel("custom_source")).toBe("Custom Source");
    expect(difficultyLabel("advanced")).toBe("Advanced");
    expect(difficultyNote("advanced")).toContain("Competing constraints");
    expect(difficultyLabel(null)).toBe("Not specified");
  });

  it("labels question types and outcomes", () => {
    expect(questionTypeLabel("hr")).toBe("Background");
    expect(questionTypeLabel("behavioural")).toBe("Behavioural");
    expect(questionTypeLabel(undefined)).toBe("Question");
    expect(outcomeLabel("not_satisfied")).toBe("Not Satisfied");
    expect(outcomeLabel(null)).toBe("Unassessed");
  });

  it("uses role and company before the mode fallback", () => {
    expect(sessionTitle({ target_role: "Engineer", target_company: "Acme", mode: "technical" })).toBe("Engineer · Acme");
    expect(sessionTitle({ target_role: null, target_company: null, mode: "mixed" })).toBe("Mixed");
  });
});

describe("history status truthfulness", () => {
  it("distinguishes an unassessed completed round", () => {
    expect(historyStatus({ status: "completed", assessment_status: "unavailable" })).toEqual({
      label: "Completed · evidence only",
      tone: "neutral",
    });
    expect(historyStatus({ status: "completed", assessment_status: null })).toEqual({
      label: "Completed",
      tone: "success",
    });
  });

  it("never turns unknown or failed states into success", () => {
    expect(historyStatus({ status: "failed" }).tone).toBe("danger");
    expect(historyStatus({ status: "in_progress" }).tone).toBe("accent");
    expect(historyStatus({ status: "draft" }).tone).toBe("warning");
    expect(historyStatus({ status: "something-new" })).toEqual({
      label: "Status unavailable",
      tone: "neutral",
    });
  });

  it("does not invent a date for an invalid timestamp", () => {
    expect(formatSessionDate(undefined)).toBeNull();
    expect(formatSessionDate("not-a-date")).toBeNull();
    expect(formatSessionDate("2026-10-01T10:00:00Z")).toEqual(expect.any(String));
  });
});

describe("report method", () => {
  it("keeps evidence-only reports unassessed", () => {
    const method = reportMethod({ evidenceOnly: true, generation: "ai_generated" });
    expect(method.kind).toBe("evidence");
    expect(method.title).toBe("Assessment unavailable");
    expect(method.historical).toBe(false);
    expect(method.explanation).not.toMatch(/score/i);
  });

  it("labels model-generated legacy reports as historical", () => {
    const method = reportMethod({ evidenceOnly: false, generation: "ai_generated" });
    expect(method.kind).toBe("legacy-ai");
    expect(method.historical).toBe(true);
    expect(method.explanation).toContain("historical model-generated guidance");
  });

  it("labels signal-based legacy reports as historical", () => {
    expect(reportMethod({ evidenceOnly: false, generation: "evidence_only" }).kind).toBe("legacy-signals");
    expect(reportMethod({ evidenceOnly: false, generation: "evidence_only_ai_unavailable" }).kind).toBe("legacy-signals");
  });

  it("does not guess a method that was not recorded", () => {
    const method = reportMethod({ evidenceOnly: false, generation: null });
    expect(method.kind).toBe("legacy-unknown");
    expect(method.explanation).toContain("not recorded");
  });
});

describe("criterion attribution", () => {
  it("separates reviewed evidence from model coaching", () => {
    expect(criterionKind("reviewed_reference")).toBe("evidence");
    expect(criterionKind("model_coaching")).toBe("coaching");
    expect(criterionKind("local")).toBe("unavailable");
    expect(criterionKind(null)).toBe("unavailable");
    expect(criterionKindLabel("evidence")).toBe("Reviewed factual check");
    expect(criterionKindLabel("coaching")).toBe("AI coaching");
    expect(criterionKindLabel("unavailable")).toBe("Coaching unavailable");
  });
});

describe("answer captions and counts", () => {
  it("counts latin words and CJK characters honestly", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("   ")).toBe(0);
    expect(countWords("one two three")).toBe(3);
    expect(countWords("你好 世界")).toBe(4);
    expect(countWords("I said 你好 twice twice")).toBe(6);
  });

  it("describes attempted, missing and zero-length answers", () => {
    expect(answerCaption({ answer: "hello world", word_count: 2 })).toBe("2 words");
    expect(answerCaption({ answer: "hello", word_count: 1 })).toBe("1 word");
    expect(answerCaption({ answer: "hello", word_count: null })).toBe("1 word");
    expect(answerCaption({ answer: "", answer_status: "not_answered" })).toBe("Not answered");
    expect(answerCaption({ answer: "text", verdict: "unattempted" })).toBe("Not answered");
    expect(answerCaption({ answer: null, answer_status: "answered" })).toBe("Saved answer unavailable");
  });

  it("clamps progress and survives a zero total", () => {
    expect(progressPercent(0, 0)).toBe(0);
    expect(progressPercent(1, 3)).toBe(33);
    expect(progressPercent(3, 3)).toBe(100);
    expect(progressPercent(9, 3)).toBe(100);
    expect(progressPercent(-1, 3)).toBe(0);
  });
});
