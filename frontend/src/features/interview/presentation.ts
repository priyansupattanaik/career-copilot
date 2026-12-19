/**
 * Mock Interview presentation view models.
 *
 * These helpers turn raw feature/session payloads into the labels and tones the
 * Phase 4 interface shows. They are deliberately pure and free of React so the
 * copy, honesty states, and tone mapping can be tested directly.
 *
 * Important: this module never derives a score, confidence value, readiness
 * number, or any other assessment. It only labels data that already exists.
 */

import type { Session } from "@/features/interview/interview.types";

export type StatusTone = "neutral" | "accent" | "success" | "warning" | "danger";

const MODE_LABELS: Record<string, string> = {
  mixed: "Mixed",
  behavioural: "Behavioural",
  technical: "Technical",
  hr: "Background",
};

const SOURCE_LABELS: Record<string, string> = {
  generic: "Practice bank",
  role_topic: "Role and topic",
  resume: "Confirmed resume",
  resume_jd: "Resume and job description",
};

const DIFFICULTY_LABELS: Record<string, string> = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

const DIFFICULTY_NOTES: Record<string, string> = {
  beginner: "Foundations and clear single-step problems.",
  intermediate: "Practical trade-offs in everyday scenarios.",
  advanced: "Competing constraints and ambiguous briefs.",
};

const QUESTION_TYPE_LABELS: Record<string, string> = {
  behavioural: "Behavioural",
  technical: "Technical",
  hr: "Background",
  mixed: "Mixed",
};

function titleCase(value: string): string {
  return value.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function modeLabel(mode?: string | null): string {
  if (!mode) return "Mock interview";
  return MODE_LABELS[mode] || titleCase(mode.replaceAll("_", " "));
}

export function sourceLabel(source?: string | null): string {
  if (!source) return "Practice bank";
  return SOURCE_LABELS[source] || titleCase(source.replaceAll("_", " "));
}

export function difficultyLabel(value?: string | null): string {
  if (!value) return "Not specified";
  return DIFFICULTY_LABELS[value] || titleCase(value.replaceAll("_", " "));
}

export function difficultyNote(value?: string | null): string {
  if (!value) return "";
  return DIFFICULTY_NOTES[value] || "";
}

export function questionTypeLabel(value?: string | null): string {
  if (!value) return "Question";
  return QUESTION_TYPE_LABELS[value] || titleCase(value.replaceAll("_", " "));
}

/** Identity of a saved session, with no invented fallback title. */
export function sessionTitle(session: Pick<Session, "target_role" | "target_company" | "mode">): string {
  const role = [session.target_role, session.target_company].filter(Boolean).join(" · ");
  return role || modeLabel(session.mode);
}

export type HistoryStatus = { label: string; tone: StatusTone };

/**
 * Human status for a history row. Distinguishes an unassessed completed round
 * from an assessed one, and never turns a missing value into success.
 */
export function historyStatus(
  session: Pick<Session, "status" | "assessment_status">,
): HistoryStatus {
  switch (session.status) {
    case "completed":
      return session.assessment_status === "unavailable"
        ? { label: "Completed · evidence only", tone: "neutral" }
        : { label: "Completed", tone: "success" };
    case "in_progress":
      return { label: "In progress", tone: "accent" };
    case "failed":
      return { label: "Failed", tone: "danger" };
    case "draft":
    case "created":
      return { label: "Draft", tone: "warning" };
    default:
      return { label: "Status unavailable", tone: "neutral" };
  }
}

/** A locale date, or null when the timestamp is missing or invalid. */
export function formatSessionDate(value?: string | null): string | null {
  if (!value) return null;
  const stamp = Date.parse(value);
  if (!Number.isFinite(stamp)) return null;
  return new Date(stamp).toLocaleDateString();
}

export type ReportMethodKind =
  | "evidence"
  | "legacy-ai"
  | "legacy-signals"
  | "legacy-unknown";

export type ReportMethod = {
  kind: ReportMethodKind;
  title: string;
  tone: StatusTone;
  explanation: string;
  /** Present only for historical (legacy) reports. */
  historical: boolean;
};

/**
 * Classify a saved report without inventing an assessment. Evidence-only
 * reports are the current contract; every legacy generation status is kept
 * visibly historical and is never presented as current coaching.
 */
export function reportMethod(input: {
  evidenceOnly: boolean;
  generation?: string | null;
}): ReportMethod {
  if (input.evidenceOnly) {
    return {
      kind: "evidence",
      title: "Assessment unavailable",
      tone: "neutral",
      explanation:
        "Review the questions and your saved answers. Technical correctness and interview performance are unassessed.",
      historical: false,
    };
  }
  if (input.generation === "ai_generated") {
    return {
      kind: "legacy-ai",
      title: "Legacy assessment",
      tone: "warning",
      explanation:
        "This report contains historical model-generated guidance and estimates. Technical correctness was unverified.",
      historical: true,
    };
  }
  if (input.generation === "evidence_only" || input.generation === "evidence_only_ai_unavailable") {
    return {
      kind: "legacy-signals",
      title: "Legacy assessment",
      tone: "warning",
      explanation:
        "Historical estimates used signals such as answer length and word overlap. Technical correctness was unverified.",
      historical: true,
    };
  }
  return {
    kind: "legacy-unknown",
    title: "Legacy assessment",
    tone: "warning",
    explanation: "The assessment method was not recorded for this historical report.",
    historical: true,
  };
}

export type CriterionKind = "evidence" | "coaching" | "unavailable";

export function criterionKind(source?: string | null): CriterionKind {
  if (source === "reviewed_reference") return "evidence";
  if (source === "model_coaching") return "coaching";
  return "unavailable";
}

export function criterionKindLabel(kind: CriterionKind): string {
  switch (kind) {
    case "evidence":
      return "Reviewed factual check";
    case "coaching":
      return "AI coaching";
    default:
      return "Coaching unavailable";
  }
}

export function outcomeLabel(outcome?: string | null): string {
  if (!outcome) return "Unassessed";
  return titleCase(outcome.replaceAll("_", " "));
}

/** Word count for a saved answer, counting CJK characters as words. */
export function countWords(text?: string | null): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const latin = trimmed
    .replace(/[\u3400-\u9fff\uf900-\ufaff]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  return cjk + latin;
}

/** Answer caption used in the report accordion and completion state. */
export function answerCaption(review: {
  answer?: string | null;
  answer_status?: string;
  verdict?: string;
  word_count?: number | null;
}): string {
  const attempted = Boolean(review.answer?.trim()) && review.verdict !== "unattempted";
  if (!attempted) {
    return review.answer_status === "not_answered" || review.verdict === "unattempted"
      ? "Not answered"
      : "Saved answer unavailable";
  }
  const count = review.word_count ?? countWords(review.answer);
  return count === 1 ? "1 word" : count + " words";
}

/** Percentage for a progress bar, clamped and safe with a zero total. */
export function progressPercent(done: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}
