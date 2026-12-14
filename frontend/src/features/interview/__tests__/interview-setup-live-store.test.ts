import { beforeEach, describe, expect, it } from "vitest";
import { demoApiRequest } from "@/features/auth/demo-session";
import { acceptLiveAnswer, clearLiveInterview, createLiveInterview, loadLiveInterview, saveLiveInterview } from "../live-store";

describe("local interview rounds", () => {
  const storage = new Map<string, string>();
  const setup = { mode: "technical", target_role: "Staff Engineer", question_count: 3 } as const;
  beforeEach(() => {
    storage.clear();
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    });
  });

  it("retains a stable planned count, identity, and account-bound text", () => {
    const draft = createLiveInterview("a", setup);
    draft.answerDraft = "Draft";
    saveLiveInterview(draft);
    expect(draft.questions).toHaveLength(3);
    expect(new Set(draft.questions.map((question) => question.id)).size).toBe(3);
    expect(loadLiveInterview("b")).toBeNull();
    expect(loadLiveInterview("a")).toEqual(draft);
    expect(() => saveLiveInterview(createLiveInterview("a", setup))).toThrow(/unfinished/);
    clearLiveInterview("a", "unrelated");
    expect(loadLiveInterview("a")).not.toBeNull();
    clearLiveInterview("a", draft.id);
    expect(loadLiveInterview("a")).toBeNull();
  });

  it("rejects empty, too-long, and duplicate responses without losing draft text", () => {
    const live = createLiveInterview("a", setup);
    const id = live.questions[0].id;
    live.answerDraft = "你好";
    expect(() => acceptLiveAnswer(live, id, " \n ")).toThrow(/Enter an answer/);
    expect(() => acceptLiveAnswer(live, id, "🐈".repeat(20_001))).toThrow(/20,000/);
    expect(live.answerDraft).toBe("你好");
    const accepted = acceptLiveAnswer(live, id, " 你好 🐈 ");
    expect(accepted.responses).toEqual([{ questionId: id, text: " 你好 🐈 " }]);
    expect(accepted.questions).toBe(live.questions);
    expect(() => acceptLiveAnswer(accepted, id, "second submission")).toThrow(/already been answered/);
  });
});

it("preserves the question bank punctuation and Unicode role wording", () => {
  const live = createLiveInterview("a", { mode: "mixed", target_role: "Ingénieur 数据", question_count: 3 });
  expect(live.questions[0].question).toContain("To start —");
  expect(live.questions[0].question).toContain("Ingénieur 数据");
});

it("keeps a newly saved development demo round out of score history", async () => {
  const before = await demoApiRequest<{ interview_progress: { latest_overall: number } }>("/me/bootstrap");
  const request = {
    method: "POST",
    body: JSON.stringify({
      operation_id: crypto.randomUUID(),
      session: { mode: "technical" },
      questions: [{ position: 1, question_key: "one", question: "What did you compare?" }],
      responses: [{ question_key: "one", typed_response: "I compared two traces." }],
    }),
  };
  const first = await demoApiRequest<{
    session: { id: string };
    report: { overall_score: number | null; report_version: string };
  }>("/interviews/commit", request);
  const replay = await demoApiRequest<typeof first>("/interviews/commit", request);
  const after = await demoApiRequest<typeof before>("/me/bootstrap");
  expect(replay.session.id).toBe(first.session.id);
  expect(first.report.overall_score).toBeNull();
  expect(first.report.report_version).toBe("interview-evidence-v1");
  expect(after.interview_progress.latest_overall).toBe(before.interview_progress.latest_overall);
});
