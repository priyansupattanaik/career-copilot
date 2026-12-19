import { buildLiveQuestions } from "@/features/interview/live-bank";
import type { Question } from "@/features/interview/interview.types";

export const LIVE_SESSION_PREFIX = "local-";
export const MAX_ANSWER_LENGTH = 20_000;
const STORAGE_KEY = "career-copilot-live-interview";

export type LiveSetup = {
  mode: "mixed" | "behavioural" | "technical" | "hr";
  target_role: string | null;
  question_count: number;
};

export type LiveResponse = {
  questionId: string;
  text: string;
};

export type LiveInterview = {
  id: string;
  ownerId: string;
  createdAt: string;
  setup: LiveSetup;
  questions: Question[];
  responses: LiveResponse[];
  answerDraft: string;
  planId?: string;
  difficulty?: string;
  followUp?: "pending" | "selected";
};

export function isLiveSessionId(id: string): boolean {
  return id.startsWith(LIVE_SESSION_PREFIX);
}

export function createLiveInterview(ownerId: string, setup: LiveSetup): LiveInterview {
  return {
    id: LIVE_SESSION_PREFIX + crypto.randomUUID(),
    ownerId,
    createdAt: new Date().toISOString(),
    setup,
    questions: buildLiveQuestions({
      mode: setup.mode,
      count: setup.question_count,
      targetRole: setup.target_role,
    }),
    responses: [],
    answerDraft: "",
  };
}

export function loadLiveInterview(ownerId: string): LiveInterview | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY + ":" + ownerId);
    if (!raw) return null;
    const draft = JSON.parse(raw) as LiveInterview;
    if (
      draft?.ownerId !== ownerId ||
      !/^local-[0-9a-f-]{36}$/i.test(draft.id) ||
      !Array.isArray(draft.questions) ||
      !Array.isArray(draft.responses) ||
      typeof draft.answerDraft !== "string"
    ) return null;
    return draft;
  } catch {
    return null;
  }
}

export function saveLiveInterview(live: LiveInterview): void {
  const key = STORAGE_KEY + ":" + live.ownerId;
  const previous = sessionStorage.getItem(key);
  if (previous) {
    const current = JSON.parse(previous) as LiveInterview;
    if (current.ownerId && current.id !== live.id) {
      throw new Error("An unfinished round already exists in this tab.");
    }
  }
  sessionStorage.setItem(key, JSON.stringify(live));
}

export function clearLiveInterview(ownerId: string, id: string): void {
  if (loadLiveInterview(ownerId)?.id === id) sessionStorage.removeItem(STORAGE_KEY + ":" + ownerId);
}

export function acceptLiveAnswer(live: LiveInterview, questionId: string, answer: string): LiveInterview {
  if (live.questions[live.responses.length]?.id !== questionId) {
    throw new Error("This question has already been answered or is no longer current.");
  }
  if (!answer.trim()) throw new Error("Enter an answer before continuing.");
  if (Array.from(answer).length > MAX_ANSWER_LENGTH) {
    throw new Error("Keep your answer to 20,000 characters or fewer.");
  }
  return {
    ...live,
    responses: [...live.responses, { questionId, text: answer }],
    answerDraft: "",
  };
}
