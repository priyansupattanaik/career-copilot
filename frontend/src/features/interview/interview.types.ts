export type TranscriptSpeaker = "recruiter" | "candidate";

export type TranscriptTurn = {
  id: string;
  speaker: TranscriptSpeaker;
  speaker_name: string;
  text: string;
  timestamp: string;
};

export type InterviewReportBreakdown = {
  clarity?: number | null;
  technical_depth?: number | null;
  structure?: number | null;
  ownership?: number | null;
};

export type SavedInterviewSummary = {
  id: string;
  title?: string;
  mode?: string | null;
  status?: string | null;
  topic?: string | null;
  target_role?: string | null;
  target_company?: string | null;
  interviewer_name?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  completed_at?: string | null;
  created_at?: string | null;
  duration_seconds?: number | null;
  overall_score?: number | null;
  scoring_available?: boolean | null;
  turn_count?: number | null;
  candidate_turn_count?: number | null;
  summary?: string | null;
  report_version?: string | null;
  report_status?: string | null;
};

export type Session = {
  id: string;
  title?: string;
  mode: string;
  status: string;
  created_at?: string;
  started_at?: string | null;
  ended_at?: string | null;
  completed_at?: string | null;
  duration_seconds?: number | null;
  question_count?: number;
  assessment_status?: string | null;
  target_role?: string | null;
  target_company?: string | null;
  interviewer_name?: string | null;
  topic?: string | null;
  camera_enabled?: boolean;
  microphone_enabled?: boolean;
};

export type Question = {
  id: string;
  position: number;
  question: string;
  question_type?: string | null;
  source_context?: { provider?: string; model?: string | null; kind?: string | null } | null;
};

export type InterviewCapabilities = {
  personalization: boolean;
  assessment: boolean;
  numerical_scores: boolean;
};

export type PreparedQuestion = Omit<Question, "id"> & { question_key: string };

export type InterviewAssessment = {
  version: string;
  status: "pending" | "available" | "partial" | "unavailable";
  items?: Array<{
    question_id: string;
    answer_id: string;
    rubric_version: string;
    criteria: Array<{
      criterion_id: string;
      description: string;
      outcome: string;
      source: string;
      quote: string | null;
      explanation: string;
      improvement: string | null;
    }>;
  }>;
};

export type FillerAnalysis = {
  total_count?: number;
  unique?: string[];
  counts?: Record<string, number>;
  word_count?: number;
  filler_rate?: number;
  notes?: string;
};

export type SpeakingDelivery = {
  word_count?: number;
  duration_seconds?: number | null;
  words_per_minute?: number | null;
  pace_band?: string;
  pace_notes?: string;
  filler_count?: number;
  filler_rate?: number;
  filler_notes?: string;
};

export type GazeMetricsPayload = {
  sample_count?: number;
  looking_samples?: number;
  away_samples?: number;
  no_face_samples?: number;
  looking_ratio?: number | null;
  looking_seconds?: number;
  away_seconds?: number;
  eye_contact_score?: number | null;
  band?: string;
  notes?: string;
  detector?: string;
};

export type AnswerEvaluation = {
  verdict?: string;
  score?: number;
  interviewer_feedback?: string;
  spoken_reply?: string;
  should_follow_up?: boolean;
  follow_up_question?: string | null;
  strengths?: string[];
  improvements?: string[];
  better_approach?: string;
  filler_notes?: string;
  filler_analysis?: FillerAnalysis;
  speaking_delivery?: SpeakingDelivery;
  gaze_metrics?: GazeMetricsPayload | null;
  provider?: string;
};

export type PracticeReadiness = {
  band?: string;
  label?: string;
  composite_score?: number;
  next_step?: string;
  disclaimer?: string;
};

export type InterviewReportPayload = {
  id?: string;
  report_version?: string | null;
  overall_score?: number | null;
  communication_score?: number | null;
  structure_score?: number | null;
  content_score?: number | null;
  summary?: string | null;
  report?: {
    assessment_status?: string;
    planned_count?: number;
    answered_count?: number;
    overall_summary?: string;
    overall_score?: number | null;
    communication_score?: number | null;
    structure_score?: number | null;
    content_score?: number | null;
    breakdown?: InterviewReportBreakdown | null;
    scoring_available?: boolean;
    too_short?: boolean;
    next_steps?: string[];
    fallback_note?: string | null;
    strengths?: string[];
    improvements?: string[];
    practice_plan?: string[];
    filler_summary?: string;
    speaking_summary?: {
      average_words_per_minute?: number | null;
      total_fillers?: number;
      total_words?: number;
      filler_rate?: number;
    };
    gaze_summary?: {
      average_eye_contact_score?: number | null;
      looking_samples?: number;
      away_samples?: number;
      answers_with_gaze?: number;
      notes?: string;
    };
    practice_readiness?: PracticeReadiness;
    score_series?: Array<{ position?: number; score?: number; label?: string }>;
    question_reviews?: Array<{
      question_id?: string;
      position?: number;
      word_count?: number | null;
      answer_status?: string;
      question?: string;
      answer?: string | null;
      score?: number;
      verdict?: string;
      interviewer_feedback?: string;
      strengths?: string[];
      improvements?: string[];
      better_approach?: string;
      filler_analysis?: FillerAnalysis;
      speaking_delivery?: SpeakingDelivery;
      gaze_metrics?: GazeMetricsPayload | null;
    }>;
    provider?: string;
    generation_status?: "ai_generated" | "evidence_only" | "evidence_only_ai_unavailable" | string;
    report_version?: string;
  } | null;
  provider?: string | null;
  generation_status?: string | null;
};
