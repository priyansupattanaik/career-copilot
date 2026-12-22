import { apiRequest } from "@/shared/lib/client";
import type { Job, Recommendation, SavedJobRow, SavedJobStatus } from "./model/jobs.types";
import type { DiscoveryPreferences } from "./model/discovery";
import { isDemoSession } from "@/features/auth/demo-session";

export type ResumeSummary = {
  id: string;
  is_active?: boolean;
  latest_version?: { id?: string; extraction_status?: string | null } | null;
};

export function listSavedJobs(signal?: AbortSignal) {
  return apiRequest<SavedJobRow[]>("/saved-jobs", { signal });
}
export function listResumeRows(signal?: AbortSignal) {
  return apiRequest<ResumeSummary[]>("/resumes", { signal });
}
export function generateJobRecommendations(body: Record<string, string | number>, signal?: AbortSignal) {
  return apiRequest<{ recommendations: Recommendation[]; resume_version_id?: string; total: number; catalog_total: number; shortlist_limit: number }>(
    "/job-recommendations/generate", { method: "POST", body: JSON.stringify(body), signal },
  );
}

export async function searchCatalog(filters: Record<string, string | number>, signal?: AbortSignal) {
  if (isDemoSession()) {
    const rows = await apiRequest<Job[]>("/jobs", { signal });
    const terms = String(filters.q || "").toLowerCase().split(/\s+/).filter(Boolean);
    const filtered = rows.filter(job => {
      const text = [job.title, job.company, job.location, ...(job.requirements ?? [])].filter(Boolean).join(" ").toLowerCase();
      return terms.every(term => text.includes(term))
        && (!filters.location || job.location?.toLowerCase().includes(String(filters.location).toLowerCase()))
        && (!filters.work_mode || job.work_mode === filters.work_mode)
        && (!filters.employment || job.employment_type === filters.employment)
        && (!filters.sponsorship || filters.sponsorship === "not_stated")
        && (!filters.experience || filters.experience === "unknown")
        && (!filters.availability || filters.availability === "unknown");
    });
    const offset = Number(filters.offset ?? 0);
    return { jobs: filtered.slice(offset, offset + Number(filters.limit ?? 20)), total: filtered.length };
  }
  const params = new URLSearchParams(Object.entries(filters).map(([key, value]) => [key, String(value)]));
  return apiRequest<{ jobs: Job[]; total: number }>(`/jobs/catalog?${params}`, { signal });
}
export function getDiscoveryPreferences(signal?: AbortSignal) {
  return apiRequest<DiscoveryPreferences>("/jobs/discovery-preferences", { signal });
}
export function setDiscoveryPreferences(preferences: DiscoveryPreferences) {
  return apiRequest<DiscoveryPreferences>("/jobs/discovery-preferences", { method: "PUT", body: JSON.stringify(preferences) });
}
export type SourceStatus = {
  status: "ok" | "empty" | "failed" | "skipped" | string;
  count?: number;
  reason?: string;
};
export type SyncResult = {
  synced_at?: string;
  sources?: Record<string, SourceStatus>;
  fetched?: number;
  created?: number;
  updated?: number;
  providers?: string[];
};
export type JobSearchProfile = {
  titles: string[];
  skills: string[];
  experience_level: "entry" | "mid" | "senior";
  country: string;
  city: string;
  remote_only: boolean;
  resume_used?: boolean;
  override_saved?: boolean;
};
export type JobSearchProfileUpdate = Pick<
  JobSearchProfile, "titles" | "skills" | "experience_level" | "country" | "city" | "remote_only"
>;
export function getJobSearchProfile(signal?: AbortSignal) {
  return apiRequest<JobSearchProfile>("/jobs/search-profile", { signal });
}
export function setJobSearchProfile(profile: JobSearchProfileUpdate) {
  return apiRequest<JobSearchProfile>("/jobs/search-profile", { method: "PUT", body: JSON.stringify(profile) });
}
export function syncExternalJobs(signal?: AbortSignal) {
  return apiRequest<SyncResult>("/jobs/external/sync", { method: "POST", signal });
}
export function unsaveJob(jobId: string) {
  return apiRequest<void>(`/saved-jobs/${encodeURIComponent(jobId)}`, { method: "DELETE" });
}
export function saveJob(jobId: string) {
  return apiRequest<SavedJobRow>(`/saved-jobs/${encodeURIComponent(jobId)}`, { method: "POST" });
}
export function updateSavedJobStatus(jobId: string, status: SavedJobStatus) {
  return apiRequest<SavedJobRow>(`/saved-jobs/${encodeURIComponent(jobId)}`, { method: "PATCH", body: JSON.stringify({ status }) });
}
export function getJob(jobId: string, signal?: AbortSignal) {
  return apiRequest<Job>(`/jobs/${encodeURIComponent(jobId)}`, { signal });
}
