import { apiRequest } from "@/shared/lib/client";

export interface InterviewHistoryItem {
  id: string;
  target_role?: string | null;
  topic?: string | null;
  created_at?: string | null;
  status?: string | null;
  overall_score?: number | null;
}

export type LiveInterviewStage = "greeting" | "request_resume" | "interviewing" | "wrap_up";

export type LiveRecruiterMessage = {
  role: "recruiter" | "candidate";
  text: string;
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
  should_wrap_up: boolean;
  provider: string;
};

export type LiveRecruiterResumeResponse = {
  filename: string;
  plain_text: string;
  summary: LiveRecruiterResumeSummary;
};

export function deleteInterview(sessionId: string) {
  return apiRequest<void>(`/interviews/${sessionId}`, { method: "DELETE" });
}

export function listInterviewSessions() {
  return apiRequest<InterviewHistoryItem[]>("/interviews");
}

export function requestLiveRecruiterTurn(payload: LiveRecruiterTurnRequest, signal?: AbortSignal) {
  return apiRequest<LiveRecruiterTurnResponse>("/interviews/live/turn", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
    timeoutMs: 30000,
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

export function commitLiveRecruiterSession(payload: {
  session: {
    mode: "behavioral" | "technical" | "mixed";
    target_role?: string | null;
    topic?: string | null;
  };
  questions: Array<{ position: number; question: string; question_type?: string | null }>;
  responses: Array<{
    position: number;
    transcript?: string | null;
    typed_response?: string | null;
    duration_seconds?: number | null;
  }>;
}) {
  return apiRequest<{ session?: { id?: string }; id?: string }>("/interviews/commit", {
    method: "POST",
    body: JSON.stringify(payload),
    timeoutMs: 45000,
  });
}
