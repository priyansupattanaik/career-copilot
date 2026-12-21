export type WatchStatus = "not_started" | "in_progress" | "completed";

export type Resource = {
  id: string;
  title: string;
  resource_type?: string | null;
  resource_classification?: string | null;
  provider?: string | null;
  url?: string | null;
  reason_recommended?: string | null;
  watch_status?: WatchStatus | null;
  is_completed?: boolean | null;
  position_seconds?: number | null;
  duration_seconds?: number | null;
  watched_seconds?: number | null;
  watch_percent?: number | null;
  watch_coverage?: number | null;
  watched_ranges?: number[][] | null;
  opened_at?: string | null;
  completed_at?: string | null;
  last_watched_at?: string | null;
  metadata?: {
    video_id?: string;
    channel_title?: string;
    thumbnail_url?: string;
    search_query?: string;
    video_id_policy?: string;
    source?: string;
    requirement?: string;
    progress_generation?: number;
  } | null;
};

export type PracticeTask = {
  task_id: string;
  title: string;
  instructions: string;
  completion_criteria: string;
  reference_hint?: string;
};

export type SelfCheck = {
  question_id: string;
  prompt: string;
  reference_answer: string;
  explanation?: string;
};

export type GapSource = {
  gap_status?: "foundation" | "not_found" | "partial_match";
  gap_priority?: "required" | "preferred" | "unspecified";
  source_term?: string;
};

export type LearningItem = {
  id: string;
  title: string;
  objective?: string | null;
  status: "pending" | "in_progress" | "completed";
  estimated_minutes?: number | null;
  difficulty?: string | null;
  watch_percent?: number | null;
  position?: number | null;
  topic_key?: string | null;
  prerequisite_keys?: string[] | null;
  is_required?: boolean | null;
  is_skipped?: boolean | null;
  familiarity_reported?: boolean | null;
  practice_task?: PracticeTask | null;
  practice_completed?: boolean | null;
  self_check?: SelfCheck | null;
  self_check_completed?: boolean | null;
  metadata?: GapSource & {
    requirement?: string;
    source?: string;
  } | null;
  learning_resources?: Resource[];
};

export type LearningCatalog = {
  taxonomy_version: string;
  curriculum_version: string;
  resource_catalog_version: string;
  skills: Array<{
    skill_id: string;
    canonical_name: string;
    domain: string;
    description: string;
    foundations: string[];
  }>;
  role_templates: Array<{
    template_id: string;
    title: string;
    domain: string;
    target_outcome: string;
    supported_levels: string[];
    skill_ids: string[];
  }>;
};

export type ProposedTopic = {
  metadata?: GapSource;
  position: number;
  topic_key: string;
  title: string;
  canonical_name: string;
  domain: string;
  objective: string;
  difficulty: string;
  estimated_minutes: number;
  prerequisite_keys: string[];
  practice_task?: PracticeTask | null;
  self_check?: SelfCheck | null;
  resources: Array<{
    title: string;
    resource_type: string;
    resource_classification?: string;
    provider?: string;
    url: string;
  }>;
};

export type LearningPlanProposal = {
  supported: boolean;
  mode: string;
  no_suggestions?: boolean;
  message?: string;
  title: string;
  goal_summary: string;
  starting_level: string;
  curriculum_version: string;
  proposal_fingerprint?: string;
  omitted_foundations?: Array<{ skill_id: string; reason: string }>;
  excluded_constraints?: string[];
  unsupported_terms?: string[];
  source_limitations?: string[];
  topics: ProposedTopic[];
};

export type WatchSummary = {
  resource_count?: number;
  completed_resources?: number;
  watched_percent?: number;
  last_watched_at?: string | null;
  last_resource_id?: string | null;
  last_resource_title?: string | null;
  last_item_id?: string | null;
};

export type SourceSnapshot = {
  analysis_id?: string;
  overall_score?: number | null;
  status?: string | null;
  resume_title?: string | null;
  job_title?: string | null;
  company?: string | null;
  role_title?: string | null;
  missing_count?: number | null;
  partial_count?: number | null;
  completed_at?: string | null;
  curriculum_version?: string | null;
};

export type Path = {
  id: string;
  title: string;
  description?: string | null;
  progress_percentage: number;
  status: string;
  item_count?: number;
  items?: LearningItem[];
  algorithm_version?: string;
  creation_mode?: string | null;
  source_type?: string | null;
  source_id?: string | null;
  source_snapshot?: SourceSnapshot | null;
  watch_summary?: WatchSummary | null;
  grounding?: { policy?: string; source?: string; analysis_id?: string };
};

export type AtsAnalysis = {
  id: string;
  status: string;
  overall_score: number | null;
  created_at?: string;
  completed_at?: string;
  summary?: {
    critical_missing?: string[];
    preferred_missing?: string[];
    missing?: number;
    matched?: number;
    total?: number;
    missing_terms?: string[];
    partial_terms?: string[];
  };
  score_breakdown?: {
    missing_terms?: string[];
    partial_terms?: string[];
    matched_terms?: string[];
  };
  resume?: { title?: string | null } | null;
  job_description?: {
    title?: string | null;
    company?: string | null;
    role_title?: string | null;
  } | null;
};

export type ResourceProgressResponse = Resource & {
  item_status?: LearningItem["status"];
  item_watch_percent?: number;
  progress_percentage?: number;
  watch_summary?: WatchSummary;
};
