import { apiRequest } from "@/shared/lib/client";
import type {
  InterviewReportPayload,
  SavedInterviewSummary,
  Session,
  TranscriptTurn,
} from "./interview.types";

export type InterviewHistoryItem = SavedInterviewSummary;

export type SavedInterviewReportResponse = {
  session: Session;
  report: InterviewReportPayload;
  transcript: TranscriptTurn[];
  missing_question_count?: number;
  unlinked_answers?: Array<{ id: string; text: string }>;
  intelligence?: {
    source: string;
    difficulty: string;
    sources: Array<{ kind: string; availability: string }>;
    assessment: unknown;
  } | null;
};

export type LiveInterviewStage = "greeting" | "request_resume" | "interviewing" | "wrap_up";

export type LiveRecruiterMessage = {
  id?: string;
  role: "recruiter" | "candidate";
  text: string;
  created_at?: string;
  interrupted?: boolean;
};

export type LiveRecruiterResumeSummary = {
  filename: string;
  full_name?: string | null;
  current_role?: string | null;
  location?: string | null;
  skills: string[];
  experiences: string[];
  projects: string[];
  education: string[];
};

export type LiveRecruiterTurnRequest = {
  recruiter_name: string;
  recruiter_role: string;
  candidate_name?: string | null;
  target_role?: string | null;
  stage: LiveInterviewStage;
  resume_text?: string | null;
  resume_summary?: LiveRecruiterResumeSummary | null;
  history: LiveRecruiterMessage[];
  user_message?: string | null;
  interrupted?: boolean;
  resume_just_uploaded?: boolean;
  resume_skipped?: boolean;
  turn_count: number;
};

export type LiveRecruiterTurnResponse = {
  reply: string;
  next_stage: LiveInterviewStage;
  request_resume_ui: boolean;
  detected_role?: string | null;
  question_topic?: string | null;
  follow_up_intent?: string | null;
  should_wrap_up: boolean;
  provider: string;
  llm_turn_ms?: number | null;
};

export type LiveRecruiterResumeResponse = {
  filename: string;
  plain_text: string;
  summary: LiveRecruiterResumeSummary;
};

export function deleteInterview(sessionId: string) {
  return apiRequest<void>(`/interviews/${sessionId}`, { method: "DELETE" });
}

export function listInterviewReports(signal?: AbortSignal) {
  return apiRequest<SavedInterviewSummary[] | { sessions?: SavedInterviewSummary[] }>("/interviews", {
    signal,
  });
}

export function getInterviewReport(sessionId: string, signal?: AbortSignal) {
  return apiRequest<SavedInterviewReportResponse>(`/interviews/${sessionId}/report`, { signal });
}

export function requestLiveRecruiterTurn(payload: LiveRecruiterTurnRequest, signal?: AbortSignal) {
  return apiRequest<LiveRecruiterTurnResponse>("/interviews/live/turn", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
    timeoutMs: 10000,
  });
}

export function attachLiveRecruiterResume(params: { file?: File; resumeId?: string }) {
  const form = new FormData();
  if (params.file) {
    form.append("file", params.file);
  }
  if (params.resumeId) {
    form.append("resume_id", params.resumeId);
  }
  return apiRequest<LiveRecruiterResumeResponse>("/interviews/live/resume", {
    method: "POST",
    body: form,
    timeoutMs: 45000,
  });
}

export type LiveTranscriptCommitPayload = {
  session: {
    mode: "mixed" | "behavioral" | "behavioural" | "technical" | "hr";
    target_role?: string | null;
    topic?: string | null;
    interviewer_name?: string;
  };
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  transcript: TranscriptTurn[];
  resume_summary?: LiveRecruiterResumeSummary | null;
};

export function commitLiveInterviewTranscript(payload: LiveTranscriptCommitPayload) {
  return apiRequest<{
    session?: { id?: string };
    report?: { id?: string };
    id?: string;
    message?: string;
  }>("/interviews/commit", {
    method: "POST",
    body: JSON.stringify(payload),
    timeoutMs: 60000,
  });
}
