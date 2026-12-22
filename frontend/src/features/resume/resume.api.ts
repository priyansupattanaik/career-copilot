import { apiRequest } from "@/shared/lib/client";

export function deleteResume(resumeId: string) {
  return apiRequest<void>(`/resumes/${resumeId}`, { method: "DELETE" });
}

export function deleteAtsAnalysis(analysisId: string) {
  return apiRequest<void>(`/ats-analyses/${analysisId}`, { method: "DELETE" });
}

export type ImprovementCapabilities = {
  improvement_available: boolean;
  ai_feature_enabled: boolean;
  export_formats: string[];
  manual_editing_available?: boolean;
  selected_model?: string | null;
  preferred_provider?: string;
};

export type ImprovementSuggestion = {
  id: string;
  run_id?: string;
  section_key: string;
  source_block_id: string;
  original_text: string;
  suggested_text: string;
  candidate_text?: string | null;
  reason: string;
  suggestion_type: string;
  evidence_references: string[];
  validation_status: string;
  validation_issues?: string[];
  decision: "pending" | "accepted" | "rejected" | "edited" | string;
};

export type ImprovementRun = {
  id: string;
  status: string;
  error_code?: string | null;
  validation_summary?: {
    received?: number;
    available?: number;
    blocked?: number;
    fallback_used?: boolean;
  } | null;
};

export type ImprovementCreateResponse = {
  run: ImprovementRun;
  suggestions: ImprovementSuggestion[];
  message?: string;
  crew?: unknown;
};

export type ResumeVersionRecord = {
  id: string;
  resume_id: string;
  version_number: number;
  original_filename?: string;
  created_at?: string;
  structured_content?: { sections?: Record<string, string[]> };
};

export type ResumeComparisonChange = {
  block_id: string;
  section_key: string;
  status: "unchanged" | "added" | "removed" | "modified" | string;
  before: string;
  after: string;
  similarity: number;
};

export type ResumeComparison = {
  source_version: ResumeVersionRecord;
  target_version: ResumeVersionRecord;
  changes: ResumeComparisonChange[];
};

export function getImprovementCapabilities() {
  return apiRequest<ImprovementCapabilities>("/resume-improvements/capabilities");
}

export function createResumeImprovement(body: {
  resume_version_id: string;
  job_description_id?: string | null;
  ats_analysis_id?: string | null;
  section_keys: string[];
}) {
  return apiRequest<ImprovementCreateResponse>("/resume-improvements", {
    // AI suggestion generation can exceed the default 30s API timeout (live runs hit ~20-21s).
    timeoutMs: 180_000,
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function decideResumeSuggestion(
  suggestionId: string,
  decision: "accepted" | "rejected" | "pending",
) {
  return apiRequest<ImprovementSuggestion>(`/resume-suggestions/${suggestionId}`, {
    method: "PATCH",
    body: JSON.stringify({ decision }),
  });
}

export function applyResumeImprovement(runId: string) {
  return apiRequest<{ resume_version: ResumeVersionRecord; applied_suggestion_ids: string[]; apply_mode: string }>(
    `/resume-improvements/${runId}/apply`,
    { method: "POST", body: JSON.stringify({ apply_mode: "new_version" }) },
  );
}

export function compareResumeVersions(sourceVersionId: string, targetVersionId: string) {
  const query = new URLSearchParams({
    source_version_id: sourceVersionId,
    target_version_id: targetVersionId,
  });
  return apiRequest<ResumeComparison>(`/resume-comparisons?${query.toString()}`);
}

export function createResumeExport(versionId: string, format: "pdf" | "docx") {
  return apiRequest<{ id: string }>(`/resume-versions/${versionId}/exports`, {
    method: "POST",
    body: JSON.stringify({ format }),
  });
}

export function getResumeExportDownload(exportId: string) {
  return apiRequest<{ download_url?: string }>(`/resume-exports/${exportId}/download`);
}

export function getResumeVersion(versionId: string) {
  return apiRequest<ResumeVersionRecord>(`/resume-versions/${versionId}`);
}
