import { AtsV2Scorecard, type AtsV2Report } from "./ats-v2-scorecard";
import { ScoreMeter } from "@/shared/ui/score-meter";
import { Link } from "@/shared/ui/router-link";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { CopilotIcon } from "@/components/ui/copilot-icons";




import { motion, useReducedMotion } from "motion/react";
import { FLUID_SPRING_TRANSITION } from "@/components/ui/motion-system";
import "../resume.css";
import "../marked-report.css";

import { ApiError, apiRequest } from "@/shared/lib/client";
import { evidenceOrigin, evidenceStatus, formatReportDate as formatDate, reportMetrics, scoreValue, type EvidenceRow, type SourceIntegrity } from "../report-metrics";
import { deleteAtsAnalysis, deleteResume as deleteResumeRequest } from "../resume.api";
import { jdLabel, resumeLabel } from "@/features/resume/analysis-labels";
import { isValidCareerFile } from "@/shared/utils";
import { BookLoader } from "@/shared/ui/book-loader";
import { Button, Input, Textarea } from "@/shared/ui/primitives";
import { PageHeader, EmptyState, InlineNotice } from "@/shared/ui/workbench";

type StructuredContent = {
  schema_version?: string;
  sections: Record<string, string[]>;
  unclassified_blocks?: string[];
  warnings?: string[];
  corrections?: Record<string, unknown>;
  extraction_method?: string;
  extraction?: {
    backend?: string;
    policy?: string;
    reading_order?: boolean;
    blocks?: number;
    blocks_with_coordinates?: number;
    pages?: number;
    pages_with_text?: number;
    partially_scanned?: boolean;
    warnings?: string[];
    review?: {
      state?: string;
      warnings?: string[];
      unclassified_lines?: number;
      total_lines?: number;
    };
  };
};
type ConfirmationState = {
  scoring_policy?: string;
  review_input_hash?: string;
  confirmed_source_revision_id?: string | null;
};
type ResumeVersion = ConfirmationState & {
  id: string;
  resume_id: string;
  version_number: number;
  source_type: string;
  extraction_status: string;
  original_filename?: string;
  structured_content: StructuredContent;
  created_at: string;
};
type Resume = { id: string; title: string; is_active: boolean; created_at: string; versions?: ResumeVersion[] };
type JobDescription = ConfirmationState & {
  id: string;
  title: string;
  company?: string | null;
  role_title?: string | null;
  extraction_status: string;
  input_type?: string;
  original_filename?: string | null;
  structured_content?: StructuredContent;
  raw_text?: string;
  created_at?: string;
  confidence?: string | null;
};
function uniqueTerms(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.flatMap(value => typeof value === "string" && value.trim() ? [value.trim()] : []))];
}
type Analysis = {
  id: string;
  status: string;
  overall_score: number | null;
  source_integrity?: SourceIntegrity;
  score_breakdown?: {
    ats_v2?: AtsV2Report | null;
    algorithm_version?: string;
    matched_terms?: string[];
    partial_terms?: string[];
    missing_terms?: string[];
    total_terms?: number;
    method?: string;
    required_score?: number;
    preferred_score?: number;
    section_summary?: Record<string, string[]>;
    keyword_coverage_score?: number;
    structured_parameter_scores?: Record<string, number> | null;
    domain_gate?: { decision?: "ALLOW" | "REJECT" | "UNVERIFIED"; reason?: string } | null;
  };
  summary?: {
    ats_v2?: AtsV2Report | null;
    method?: string;
    disclaimer?: string;
    matched?: number;
    missing?: number;
    total?: number;
    missing_terms?: string[];
    partial_terms?: string[];
    critical_missing?: string[];
    preferred_missing?: string[];
    required_score?: number;
    preferred_score?: number;
    section_summary?: Record<string, string[]>;
    overall_inference?: string;
    focus_areas?: string[];
    priority_actions?: string[];
    section_guidance?: string[];
    do_not_claim?: string[];
    inference_provider?: string;
    structured_composite_score?: number | null;
    structured_parameter_scores?: Record<string, number> | null;
    domain_gate?: { decision?: "ALLOW" | "REJECT" | "UNVERIFIED"; reason?: string } | null;
    report_status?: "generated" | "unavailable" | "invalid_llm_output" | string;
    report_generation_id?: string | null;
  };
  created_at: string;
  resume_version_id?: string;
  job_description_id?: string;
  resume?: {
    id?: string;
    title?: string;
    original_filename?: string | null;
    version_number?: number;
    created_at?: string;
  } | null;
  job_description?: {
    id?: string;
    title?: string;
    company?: string | null;
    role_title?: string | null;
    input_type?: string;
    original_filename?: string | null;
    created_at?: string;
  } | null;
  parsed_inputs?: {
    resume?: ParsedInput | null;
    job_description?: ParsedInput | null;
  };
};
type ParsedInput = {
  filename?: string | null;
  extraction_status?: string | null;
  plain_text?: string;
  structured_content?: StructuredContent;
};

type HubTab = "ats" | "resumes" | "upload";

type ResumeListItem = {
  id: string;
  title: string;
  is_active: boolean;
  created_at: string;
  latest_version?: {
    id: string;
    version_number: number;
    original_filename?: string;
    mime_type?: string;
    extraction_status?: string;
    created_at?: string;
    size_bytes?: number;
  } | null;
};

type ResumePreview = {
  resume: { id: string; title: string; is_active: boolean; created_at: string };
  version: {
    id: string;
    version_number: number;
    original_filename?: string;
    mime_type?: string;
    extraction_status?: string;
    created_at?: string;
    size_bytes?: number;
    plain_text?: string;
    structured_content?: StructuredContent;
    content_edited?: boolean;
  };
  download_url?: string | null;
  expires_in?: number;
  prefer_rendered_pdf?: boolean;
};


function statusStamp(status: string): { tone: "done" | "wait" | "failed"; label: string } {
  if (status === "completed") return { tone: "done", label: "Completed" };
  if (status === "failed") return { tone: "failed", label: "Failed" };
  return { tone: "wait", label: status || "Pending" };
}

function ErrorBanner({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="ra-error">
      <CopilotIcon name="alert" size={17} />
      <span>{children}</span>
    </p>
  );
}

function StatusNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="ra-status">
      <CopilotIcon name="check" size={16} />
      <span>{children}</span>
    </p>
  );
}

function parsedSections(input?: ParsedInput | null) {
  return Object.entries(input?.structured_content?.sections || {}).filter(
    ([, values]) => values.some((value) => value.trim()),
  );
}

function ParsedInputPanel({ title, input }: { title: string; input?: ParsedInput | null }) {
  if (!input) {
    return (
      <article className="ra-docpanel ui-card">
        <div className="ra-docpanel-head">
          <div className="ra-docpanel-id">
            <span className="ra-intake-icon" aria-hidden="true">
              <CopilotIcon name="resume" size={18} />
            </span>
            <div>
              <h2>{title}</h2>
            </div>
          </div>
        </div>
        <p className="ra-block-empty">Parsed source is unavailable for this analysis.</p>
      </article>
    );
  }

  const sections = parsedSections(input);
  return (
    <article className="ra-docpanel ui-card">
      <div className="ra-docpanel-head">
        <div className="ra-docpanel-id">
          <span className="ra-intake-icon" aria-hidden="true">
            <CopilotIcon name="resume" size={18} />
          </span>
          <div>
            <p className="ra-docpanel-kicker">{title}</p>
            <h2>{input.filename || "Pasted text"}</h2>
          </div>
        </div>
        <span className="ra-stamp" data-tone="stored">
          {input.extraction_status || "parsed"}
        </span>
      </div>
      {sections.length > 0 ? (
        <div className="ra-blocks">
          {sections.map(([section, values]) => (
            <section key={section} className="ra-block">
              <div className="ra-block-head">
                <h3>{section.replace(/_/g, " ")}</h3>
                <span className="ra-block-count">{values.length}</span>
              </div>
              <div className="ra-entries">
                {values.map((value, index) => (
                  <p key={`${section}-${index}`} className="ra-entry">
                    {value}
                  </p>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <p className="ra-block-empty">No sections were classified for this document.</p>
      )}
      <details className="ra-guidance">
        <summary>Show complete parsed text</summary>
        <pre className="ra-entry ra-block-fallback" style={{ marginTop: 10 }}>
          {input.plain_text || "No parsed text was stored."}
        </pre>
      </details>
    </article>
  );
}

const hubTabs = [
  { key: "ats", label: "Runs" },
  { key: "resumes", label: "Library" },
  { key: "upload", label: "New upload" },
] as const;

export function AnalysisHistory() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab = tabParam === "upload" || tabParam === "resumes" ? tabParam : "ats";
  const tabId = useId();
  const tabRefs = useRef<Partial<Record<HubTab, HTMLButtonElement>>>({});
  const [focused, setFocused] = useState<{ selected: HubTab; key: HubTab } | null>(null);
  const tabStop = focused?.selected === tab ? focused.key : tab;

  function selectTab(next: HubTab) {
    if (next === tab) return;
    const params = new URLSearchParams(searchParams);
    if (next === "ats") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params);
  }

  function moveFocus(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    const last = hubTabs.length - 1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? last
      : event.key === "ArrowLeft" ? (index + last) % hubTabs.length
        : event.key === "ArrowRight" ? (index + 1) % hubTabs.length : null;
    if (next === null) return;
    event.preventDefault();
    tabRefs.current[hubTabs[next].key]?.focus();
  }

  return (
    <div className="ra-page">
      <header className="analysis-title">
        <div>
          <h1>Resume analysis</h1>
          <p>{tab === "ats" ? "Past checks and new runs."
            : tab === "resumes" ? "Saved resumes."
            : "Resume plus a job."}</p>
        </div>
      </header>
      <div role="tablist" className="wb-tabs ra-hub-tabs" aria-label="Resume analysis sections"
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
        }}>
        {hubTabs.map(({ key, label }, index) => (
          <button key={key} ref={node => { if (node) tabRefs.current[key] = node; else delete tabRefs.current[key]; }}
            id={`${tabId}-tab-${key}`} type="button" role="tab" aria-selected={tab === key}
            aria-controls={`${tabId}-panel-${key}`} tabIndex={tabStop === key ? 0 : -1}
            className={`wb-tab-item ${tab === key ? "is-active" : ""}`}
            onFocus={() => setFocused({ selected: tab, key })}
            onKeyDown={event => moveFocus(event, index)}
            onClick={() => selectTab(key)}>{label}</button>
        ))}
      </div>
      {hubTabs.map(({ key }) => (
        <div key={key} id={`${tabId}-panel-${key}`} role="tabpanel" aria-labelledby={`${tabId}-tab-${key}`}
          hidden={tab !== key} tabIndex={tab === key ? 0 : undefined}>
          {tab === key && (key === "ats" ? <AtsHistoryList /> : key === "resumes" ? <ResumeLibrary /> : <NewAnalysis embedded />)}
        </div>
      ))}
    </div>
  );
}

function isPdfMimeOrName(mime?: string | null, filename?: string | null) {
  const m = (mime || "").toLowerCase();
  const name = (filename || "").toLowerCase();
  return m.includes("pdf") || name.endsWith(".pdf");
}

function ResumeLibrary() {
  const [resumes, setResumes] = useState<ResumeListItem[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<ResumePreview | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const previewTrigger = useRef<HTMLButtonElement>(null);

  async function loadResumes() {
    const rows = await apiRequest<ResumeListItem[]>("/resumes");
    if (!Array.isArray(rows)) throw new Error("The resume library returned incomplete information.");
    setResumes(rows);
  }

  useEffect(() => {
    let active = true;
    loadResumes()
      .catch((reason: Error) => {
        if (active) {
          setError(reason.message || "Could not load resumes.");
          setResumes([]);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const dialog = previewDialog.current;
    if (!preview || !pdfUrl || !dialog) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    dialog.querySelector("button")?.focus();
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      previewTrigger.current?.focus();
    };
  }, [preview, pdfUrl]);

  async function resolvePdfPreviewUrl(data: ResumePreview): Promise<string> {
    // Prefer rendered PDF when structured content changed from the original upload.
    const useRendered =
      data.prefer_rendered_pdf ||
      data.version.content_edited ||
      !isPdfMimeOrName(data.version.mime_type, data.version.original_filename);

    if (!useRendered && data.download_url) {
      return data.download_url;
    }
    if (!data.version.id) {
      throw new Error("This resume has no version to preview as PDF.");
    }
    const created = await apiRequest<{ id: string }>(`/resume-versions/${data.version.id}/exports`, {
      method: "POST",
      body: JSON.stringify({ format: "pdf" }),
    });
    const download = await apiRequest<{ download_url?: string }>(`/resume-exports/${created.id}/download`);
    if (!download.download_url) {
      throw new Error("PDF preview link could not be created.");
    }
    return download.download_url;
  }

  async function openPreview(resumeId: string) {
    setPreviewLoading(true);
    setPreviewLoadingId(resumeId);
    setError("");
    setPdfUrl(null);
    try {
      const data = await apiRequest<ResumePreview>(`/resumes/${resumeId}/preview`);
      const url = await resolvePdfPreviewUrl(data);
      setPreview(data);
      setPdfUrl(url);
    } catch (reason) {
      setPreview(null);
      setPdfUrl(null);
      setError((reason as Error).message);
    } finally {
      setPreviewLoading(false);
      setPreviewLoadingId(null);
    }
  }

  function closePreview() {
    setPreview(null);
    setPdfUrl(null);
  }

  async function deleteResume(resumeId: string, title: string) {
    if (!window.confirm(`Delete resume “${title}”? This removes it from your library.`)) return;
    setDeletingId(resumeId);
    setError("");
    setMessage("");
    try {
      await deleteResumeRequest(resumeId);
      setResumes((current) => current.filter((row) => row.id !== resumeId));
      if (preview?.resume.id === resumeId) closePreview();
      setMessage("Resume deleted.");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setDeletingId(null);
    }
  }

  if (loading) {
    return (
      <div className="ra-loading">
        <p className="ra-summary-line">Opening your library…</p>
      </div>
    );
  }

  return (
    <section className="ra-section" aria-label="Stored resumes">
      {error ? <InlineNotice tone="error" message={error} /> : null}
      {message ? <StatusNote>{message}</StatusNote> : null}
      {!resumes.length && !error ? (
        <section className="library-start">
          <h2>No resumes yet</h2>
          <p>Upload a resume once and reuse it for every analysis. Saved files appear here.</p>
          <Link className="wb-button wb-button-primary" href="/resume-analysis?tab=upload">
            New upload
          </Link>
        </section>
      ) : null}
      {!resumes.length && error ? (
        <InlineNotice
          tone="error"
          message="Could not load resumes. Check that the backend is running and retry."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setLoading(true);
                setError("");
                void loadResumes()
                  .catch((reason: Error) => setError(reason.message))
                  .finally(() => setLoading(false));
              }}
            >
              Retry
            </Button>
          }
        />
      ) : null}
      {resumes.length ? (
        <>
          <div className="ra-section-head">
            <p className="ra-summary-line">
              <strong>{resumes.length}</strong> stored ·{" "}
              <strong>{resumes.filter((row) => row.is_active).length}</strong> active
            </p>
          </div>
          <div id="resume-library" className="ra-ledger">
            {resumes.map((resume) => (
              <article className="ra-doc" key={resume.id}>
                <span className="ra-doctile" aria-hidden="true">
                  <CopilotIcon name="resume" size={22} />
                </span>
                <div className="ra-doc-main">
                  <h3 className="ra-run-title">{resume.title || resume.latest_version?.original_filename || "Resume unavailable"}</h3>
                  <p className="ra-doc-meta">
                    {resume.latest_version?.original_filename || "Filename unavailable"}
                    {resume.latest_version?.version_number != null
                      ? ` / v${resume.latest_version.version_number}`
                      : ""}
                    {" / "}
                    {formatDate(resume.latest_version?.created_at || resume.created_at)}
                    {" / "}
                    {resume.latest_version?.extraction_status === "confirmed" ? "Confirmed"
                      : resume.latest_version?.extraction_status === "review_required" ? "Review required"
                        : resume.latest_version?.extraction_status?.replaceAll("_", " ") || "Source status unavailable"}
                  </p>
                </div>
                <div className="ra-doc-side">
                  <span className="ra-stamp" data-tone={resume.is_active ? "active" : "stored"}>
                    {resume.is_active ? "Active" : "Stored"}
                  </span>
                  <Button
                    variant="secondary"
                    disabled={previewLoading || !resume.latest_version?.id}
                    onClick={event => { previewTrigger.current = event.currentTarget; void openPreview(resume.id); }}
                  >
                    <CopilotIcon name="show" size={15} />
                    {previewLoading && previewLoadingId === resume.id ? "Loading…" : "Preview"}
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={deletingId === resume.id}
                    onClick={() => deleteResume(resume.id, resume.title)}
                  >
                    <CopilotIcon name="trash" size={15} />
                    {deletingId === resume.id ? "Deleting…" : "Delete"}
                  </Button>
                </div>
              </article>
            ))}
          </div>
        </>
      ) : null}

      {preview && pdfUrl ? (
        <dialog ref={previewDialog}
          className="modal-panel modal-panel-wide cc-dialog-panel ra-preview"
          aria-label={`PDF preview: ${preview.resume.title}`}
          onCancel={event => { event.preventDefault(); closePreview(); }}
          onClick={event => {
            if (event.target !== event.currentTarget) return;
            const box = event.currentTarget.getBoundingClientRect();
            if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) closePreview();
          }}>
            <div className="modal-header">
              <div>
                <p className="ra-docpanel-kicker">Resume PDF</p>
                <h2>{preview.resume.title}</h2>
                <p className="ra-doc-meta">
                  {preview.version.original_filename || "Stored file"}
                  {preview.version.version_number != null ? ` / v${preview.version.version_number}` : ""}
                </p>
              </div>
              <Button variant="secondary" onClick={closePreview}>
                <CopilotIcon name="close" size={15} />
                Close
              </Button>
            </div>
            <iframe
              className="pdf-frame"
              title={`Resume PDF — ${preview.resume.title}`}
              src={pdfUrl}
            />
        </dialog>
      ) : null}
    </section>
  );
}

function AtsHistoryList() {
  const [analyses, setAnalyses] = useState<Analysis[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<"all" | "completed" | "other">("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());

  async function loadAnalyses() {
    const rows = await apiRequest<Analysis[]>("/ats-analyses");
    if (!Array.isArray(rows)) throw new Error("The run history returned incomplete information.");
    setAnalyses(rows);
  }

  useEffect(() => {
    let active = true;
    loadAnalyses()
      .catch((reason: Error) => {
        if (active) {
          setError(reason.message || "Could not load resume checks.");
          setAnalyses([]);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function deleteAnalyses(ids: string[], askForConfirmation = true) {
    const uniqueIds = [...new Set(ids)].filter((id) => !deletingIds.has(id));
    if (!uniqueIds.length) return;
    const confirmation = uniqueIds.length === 1
      ? "Delete this resume check? This cannot be undone."
      : `Delete ${uniqueIds.length} resume checks? This cannot be undone.`;
    if (askForConfirmation && !window.confirm(confirmation)) return;
    const previousRows = analyses.filter((row) => uniqueIds.includes(row.id));
    setDeletingIds((current) => new Set([...current, ...uniqueIds]));
    setError("");
    setMessage("");
    setAnalyses((current) => current.filter((row) => !uniqueIds.includes(row.id)));
    setSelectedIds((current) => {
      const next = new Set(current);
      uniqueIds.forEach((id) => next.delete(id));
      return next;
    });
    setMessage(uniqueIds.length === 1 ? "Analysis removed. Syncing deletion…" : `${uniqueIds.length} analyses removed. Syncing deletions…`);
    try {
      const results = await Promise.allSettled(
        uniqueIds.map((analysisId) => deleteAtsAnalysis(analysisId)),
      );
      const failedRows = results.flatMap((result, index) =>
        result.status === "rejected" ? [previousRows.find((row) => row.id === uniqueIds[index])] : [],
      ).filter((row): row is Analysis => Boolean(row));
      if (failedRows.length) {
        setAnalyses((current) => {
          const byId = new Map(current.map((row) => [row.id, row]));
          failedRows.forEach((row) => byId.set(row.id, row));
          return analyses.filter((row) => byId.has(row.id)).map((row) => byId.get(row.id) as Analysis);
        });
        setError(`${failedRows.length} deletion${failedRows.length === 1 ? "" : "s"} failed. Affected analyses were restored.`);
      } else {
        setMessage(uniqueIds.length === 1 ? "Resume check deleted." : `${uniqueIds.length} resume checks deleted.`);
      }
    } catch (reason) {
      setAnalyses((current) => {
        const byId = new Map(current.map((row) => [row.id, row]));
        previousRows.forEach((row) => byId.set(row.id, row));
        return analyses.filter((row) => byId.has(row.id)).map((row) => byId.get(row.id) as Analysis);
      });
      setError((reason as Error).message || "Could not delete resume checks.");
    } finally {
      setDeletingIds((current) => {
        const next = new Set(current);
        uniqueIds.forEach((id) => next.delete(id));
        return next;
      });
    }
  }

  if (loading) {
    return (
      <div className="ra-loading">
        <p className="ra-summary-line">Loading past runs…</p>
      </div>
    );
  }

  const completedCount = analyses.filter((item) => item.status === "completed").length;
  const groups = [
    ["all", "All checks", analyses.length],
    ["completed", "Completed", completedCount],
    ["other", "Unfinished", analyses.length - completedCount],
  ] as const;
  const visible = analyses.filter((item) =>
    scope === "all" || (item.status === "completed") === (scope === "completed")
  );

  return (
    <section className="ra-section" aria-label="Past resume checks">
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      {message ? <StatusNote>{message}</StatusNote> : null}
      {analyses.length ? (
        <div className="ra-history-tools">
          <div className="ra-overview" role="group" aria-label="Filter resume checks">
            {groups.map(([key, label, count]) => (
              <button key={key} type="button" aria-pressed={scope === key}
                onClick={() => {
                  if (scope === key) return;
                  setSelectedIds(new Set());
                  setScope(key);
                }}>
                {label}<strong>{count}</strong>
              </button>
            ))}
          </div>
          {!visible.length && <p role="status">No checks match this filter. Choose All checks to see your history.</p>}
          <div className="ra-head-actions">
            <label className="ra-selectall">
              <span className="ra-check-hit">
                <input
                  type="checkbox"
                  disabled={!visible.length}
                  checked={visible.length > 0 && visible.every((analysis) => selectedIds.has(analysis.id))}
                  onChange={(event) => setSelectedIds(event.target.checked ? new Set(visible.map((analysis) => analysis.id)) : new Set())}
                  aria-label="Select all resume checks"
                />
              </span>
              Select all
            </label>
            {selectedIds.size > 0 && <Button
              variant="destructive"
              disabled={!selectedIds.size || [...selectedIds].some((id) => deletingIds.has(id))}
              onClick={() => void deleteAnalyses([...selectedIds])}
            >
              <CopilotIcon name="trash" size={15} />
              Delete selected ({selectedIds.size})
            </Button>}
          </div>
        </div>
      ) : null}
      {!analyses.length && !error ? (
        <div className="ra-result-panel ra-empty">
          <div className="ra-empty-wire" aria-hidden="true">
            <svg viewBox="0 0 148 72" width="148" height="72" focusable="false">
              <circle cx="28" cy="36" r="18" fill="none" stroke="currentColor" strokeWidth="5" opacity="0.35" />
              <circle cx="28" cy="36" r="18" fill="none" stroke="currentColor" strokeWidth="5" strokeDasharray="36 78" strokeLinecap="round" transform="rotate(-90 28 36)" />
              <rect x="62" y="18" width="74" height="7" rx="3.5" />
              <rect x="62" y="33" width="50" height="7" rx="3.5" />
              <rect x="62" y="48" width="62" height="7" rx="3.5" />
            </svg>
          </div>
          <h2>No checks yet</h2>
          <div className="ra-empty-actions">
            <Link className="wb-button wb-button-primary" href="/resume-analysis?tab=upload">Upload resume</Link>
            <Link className="wb-button wb-button-secondary" href="/resume-analysis?tab=resumes">Library</Link>
          </div>
        </div>
      ) : null}
      {!analyses.length && error ? (
        <InlineNotice
          tone="error"
          message="Could not load analyses. Check that the backend is running and retry."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setLoading(true);
                setError("");
                void loadAnalyses()
                  .catch((reason: Error) => setError(reason.message))
                  .finally(() => setLoading(false));
              }}
            >
              Retry
            </Button>
          }
        />
      ) : null}
      {analyses.length ? (
        <div className="ra-ledger">
          {visible.map((analysis) => {
            const score = scoreValue(analysis.overall_score);
            const stamp = statusStamp(analysis.status);
            return (
              <article className="ra-run ui-card" key={analysis.id}>
                <div className="ra-scoretile">
                  <strong>{score === null ? "Unavailable" : `${score} / 100`}</strong>
                  <small>Analysis score</small>
                  {score !== null && <progress aria-label="Analysis score" max={100} value={score} />}
                </div>
                <div className="ra-run-main">
                  <h3 className="ra-run-title">{analysis.status === "completed" ? <Link href={`/resume-analysis/report/${analysis.id}`}>{jdLabel(analysis)}</Link> : jdLabel(analysis)}</h3>
                  <p className="ra-run-time">{resumeLabel(analysis)} / {formatDate(analysis.created_at)}</p>
                </div>
                <div className="ra-run-side">
                  <span className="ra-stamp" data-tone={stamp.tone}>
                    {stamp.label}
                  </span>
                  {analysis.status === "completed" ? (
                    <Link className="button button-primary" href={`/resume-analysis/report/${analysis.id}`}>
                      Report
                    </Link>
                  ) : null}
                  <label className="ra-selectall">
                    <span className="ra-check-hit">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(analysis.id)}
                        onChange={(event) => setSelectedIds((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(analysis.id);
                          else next.delete(analysis.id);
                          return next;
                        })}
                        aria-label={`Select resume check from ${formatDate(analysis.created_at)}`}
                      />
                    </span>
                    Select
                  </label>
                  <Button
                    variant="quiet"
                    disabled={deletingIds.has(analysis.id)}
                    onClick={() => void deleteAnalyses([analysis.id])}
                  >
                    {deletingIds.has(analysis.id) ? "Syncing…" : "Delete"}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

type UploadStep = "upload" | "review";

function hasUsableFile(file: File | null): file is File {
  return file !== null && file.size > 0 && isValidCareerFile(file);
}

function SectionEntries({
  section,
  lines,
  editable = false,
  onEdit,
}: {
  section: string;
  lines: string[];
  editable?: boolean;
  onEdit?: (index: number, value: string) => void;
}) {
  if (!lines?.length) {
    return <p className="ra-block-empty">No content extracted for this section.</p>;
  }
  return (
    <div className="ra-entries">
      {lines.map((entry, index) => (
        <div key={index} className="ra-entry">
          {editable ? (
            <Textarea
              aria-label={`Edit ${section.replaceAll("_", " ")} entry ${index + 1}`}
              value={entry}
              onChange={event => onEdit?.(index, event.target.value)}
              rows={Math.min(6, Math.max(2, entry.split("\n").length))}
            />
          ) : (
            entry
          )}
        </div>
      ))}
    </div>
  );
}

function ExtractionPanel({
  title,
  status,
  note,
  sections,
  fallbackText,
  authoritativeText,
  editable = false,
  onEdit,
  onAdd,
}: {
  title: string;
  status: string;
  note?: string;
  sections: Record<string, string[]>;
  fallbackText?: string;
  authoritativeText?: string;
  editable?: boolean;
  onEdit?: (section: string, index: number, value: string) => void;
  onAdd?: (section: string) => void;
}) {
  const entries = Object.entries(sections || {});
  const contentCount = entries.reduce((total, [, lines]) => total + lines.length, 0);
  const isResume = title.toLowerCase().startsWith("resume");
  return (
    <article id={isResume ? "review-resume" : "review-job"} className="ra-docpanel ui-card">
      <div className="ra-docpanel-head">
        <div className="ra-docpanel-id">
          <span className="ra-intake-icon" aria-hidden="true">
            {isResume ? <CopilotIcon name="resume" size={18} /> : <CopilotIcon name="work" size={18} />}
          </span>
          <div>
            <p className="ra-docpanel-kicker">{isResume ? "Parsed resume" : "Parsed job description"}</p>
            <h2>{title.replace(/^(Resume|Job description) [·\\/] /, "")}</h2>
          </div>
        </div>
        <span className="ra-stamp" data-tone={status === "confirmed" ? "done" : "wait"}>
          {status === "confirmed" ? "Confirmed" : status === "review_required" ? "Review required" : status.replaceAll("_", " ") || "Status unavailable"}
        </span>
      </div>
      <p className="ra-docpanel-meta">
        <span>{entries.length ? `${entries.length} sections` : "Raw text"}</span>
        <span aria-hidden="true">·</span>
        <span>{contentCount ? `${contentCount} entries` : "Needs review"}</span>
        {editable ? (
          <>
            <span aria-hidden="true">·</span>
            <span>Editable</span>
          </>
        ) : <><span aria-hidden="true">·</span><span>Read-only</span></>}
      </p>
      {note && <p className="ra-docpanel-note">{note}</p>}
      {authoritativeText && (
        <section className="ra-block" aria-label="Job description used for scoring">
          <div className="ra-block-head"><h3>Job description used for scoring</h3></div>
          <pre tabIndex={0} className="ra-block-empty ra-block-fallback">{authoritativeText}</pre>
        </section>
      )}
      {entries.length ? (
        <div className="ra-blocks">
          {entries.map(([section, lines]) => (
            <section className="ra-block" key={section}>
              <div className="ra-block-head">
                <h3>{section.replaceAll("_", " ")}</h3>
                <span className="ra-block-count">{lines.length}</span>
              </div>
              <SectionEntries
                section={section}
                lines={lines}
                editable={editable}
                onEdit={(index, value) => onEdit?.(section, index, value)}
              />
              {onAdd && <div className="ra-entries"><Button variant="quiet" onClick={() => onAdd(section)}>Add {section.replaceAll("_", " ")} entry</Button></div>}
            </section>
          ))}
        </div>
      ) : fallbackText && !authoritativeText ? (
        <pre className="ra-block-empty ra-block-fallback">
          {fallbackText.slice(0, 2500)}
          {fallbackText.length > 2500 ? "…" : ""}
        </pre>
      ) : !authoritativeText ? (
        <p className="ra-block-empty">No extracted content available yet.</p>
      ) : null}
      {onAdd && !Object.hasOwn(sections, "skills") && <Button variant="quiet" onClick={() => onAdd("skills")}>Add a skills entry</Button>}
    </article>
  );
}

export function NewAnalysis({ embedded = false }: { embedded?: boolean }) {
  const shouldReduceMotion = useReducedMotion();
  const navigate = useNavigate();
  const [step, setStep] = useState<UploadStep>("upload");
  const [resumeSource, setResumeSource] = useState<"stored" | "upload">("upload");
  const [storedResumes, setStoredResumes] = useState<ResumeListItem[]>([]);
  const [selectedResumeId, setSelectedResumeId] = useState("");
  const [loadingResumes, setLoadingResumes] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [jdMode, setJdMode] = useState<"text" | "file">("text");
  const [jd, setJd] = useState("");
  const [jdFile, setJdFile] = useState<File | null>(null);
  const [resume, setResume] = useState<Resume | null>(null);
  const [resumeVersion, setResumeVersion] = useState<ResumeVersion | null>(null);
  const [editedResumeSections, setEditedResumeSections] = useState<Record<string, string[]>>({});
  const [job, setJob] = useState<JobDescription | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [libraryUnavailable, setLibraryUnavailable] = useState(false);
  const pending = useRef(false);
  const resumeCheckpoint = useRef<{ resume: Resume; version: ResumeVersion } | null>(null);
  const jobCheckpoint = useRef<JobDescription | null>(null);

  function changeSource(source: "resume" | "jd") {
    if (source === "resume") resumeCheckpoint.current = null;
    else jobCheckpoint.current = null;
    setReviewed(false);
    setError("");
    setMessage("");
  }
  useEffect(() => {
    let active = true;
    setLoadingResumes(true);
    apiRequest<ResumeListItem[]>("/resumes")
      .then((rows) => {
        if (!active) return;
        const list = rows || [];
        setStoredResumes(list);
        const preferred =
          list.find((row) => row.is_active && row.latest_version?.id) ||
          list.find((row) => row.latest_version?.id) ||
          null;
        if (preferred?.id) {
          setSelectedResumeId(preferred.id);
          setResumeSource("stored");
        }
      })
      .catch(() => {
        if (!active) return;
        setLibraryUnavailable(true);
        setStoredResumes([]);
      })
      .finally(() => {
        if (active) setLoadingResumes(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const jdReady =
    jdMode === "text" ? jd.trim().length >= 20 : hasUsableFile(jdFile);
  const resumeReady =
    resumeSource === "stored"
      ? Boolean(selectedResumeId)
      : hasUsableFile(file);
  const canProceed = resumeReady && jdReady;

  async function saveJobDescription(): Promise<JobDescription> {
    if (jdMode === "text") {
      return apiRequest<JobDescription>("/job-descriptions", {
        method: "POST",
        body: JSON.stringify({ raw_text: jd }),
      });
    }
    const jdBody = new FormData();
    jdBody.set("file", jdFile as File);
    return apiRequest<JobDescription>("/job-descriptions/upload", {
      method: "POST",
      body: jdBody,
    });
  }

  async function prepareResume(): Promise<{ resume: Resume; version: ResumeVersion }> {
    if (resumeSource === "stored") {
      const detail = await apiRequest<Resume>(`/resumes/${selectedResumeId}`);
      const version = detail.versions?.[0];
      if (!version?.id) throw new Error("This resume has no stored version. Choose another resume or upload a file.");
      return { resume: detail, version };
    }
    const payload = new FormData();
    payload.set("file", file as File);
    const result = await apiRequest<{ resume: Resume; version?: ResumeVersion }>("/resumes", {
      method: "POST", body: payload,
    });
    if (!result.resume?.id || !result.version?.id) throw new Error("The upload did not return a version to review.");
    return { resume: result.resume, version: result.version };
  }

  function documentError(reason: unknown) {
    if (reason instanceof ApiError && reason.code === "document_has_no_text") {
      return "We couldn't extract enough text. Try a text-based PDF or a DOCX. Text inside images cannot be read.";
    }
    return reason instanceof Error ? reason.message : "Try again.";
  }

  async function proceed() {
    if (pending.current || !canProceed || loadingResumes) return;
    pending.current = true;
    setBusy(true);
    setError("");
    let stage = "resume";
    try {
      if (!resumeCheckpoint.current) {
        setMessage(resumeSource === "stored" ? "Opening your saved resume…" : "Preparing your resume…");
        resumeCheckpoint.current = await prepareResume();
      }
      stage = "job description";
      setMessage("Preparing the job description…");
      if (!jobCheckpoint.current) {
        const prepared = await saveJobDescription();
        if (!prepared?.id) throw new Error("The saved job description did not return an identifier.");
        jobCheckpoint.current = prepared;
      }
      setResume(resumeCheckpoint.current.resume);
      setResumeVersion(resumeCheckpoint.current.version);
      setEditedResumeSections(resumeCheckpoint.current.version.structured_content?.sections ?? {});
      setJob(jobCheckpoint.current);
      setReviewed(false);
      setMessage("");
      setStep("review");
    } catch (reason) {
      const retained = stage === "job description" && resumeCheckpoint.current
        ? " Your resume is ready and will be reused when you retry." : "";
      setError(`Couldn't prepare the ${stage}. ${documentError(reason)}${retained}`);
      setMessage("");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function runAnalysis() {
    if (pending.current || !resume || !resumeVersion || !job || !reviewed) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("Saving reviewed sources…");
    let source: "resume" | "jd" | null = "resume";
    try {
      let confirmedVersion = resumeVersion;
      if (JSON.stringify(editedResumeSections) !== JSON.stringify(resumeVersion.structured_content?.sections || {})) {
        confirmedVersion = await apiRequest<ResumeVersion>(`/resume-versions/${resumeVersion.id}/extraction`, {
          method: "PATCH",
          body: JSON.stringify({
            structured_content: {
              ...resumeVersion.structured_content,
              sections: editedResumeSections,
              corrections: { ...resumeVersion.structured_content?.corrections, candidate_review: true },
            },
          }),
        });
        setResumeVersion(confirmedVersion);
        resumeCheckpoint.current = { resume, version: confirmedVersion };
      }
      if (confirmedVersion.extraction_status !== "confirmed" || (confirmedVersion.scoring_policy && !confirmedVersion.confirmed_source_revision_id)) {
        confirmedVersion = await apiRequest<ResumeVersion>(`/resume-versions/${confirmedVersion.id}/confirm`, {
          method: "POST",
          body: confirmedVersion.review_input_hash ? JSON.stringify({ review_input_hash: confirmedVersion.review_input_hash }) : undefined,
        });
        setResumeVersion(confirmedVersion);
        resumeCheckpoint.current = { resume, version: confirmedVersion };
        // Refresh job listings in the background with the newly confirmed resume.
        void import("@/features/jobs/jobs.api").then(module => module.syncExternalJobs()).catch(() => { /* best-effort */ });
      }
      if (!resume.is_active) {
        const activeResume = await apiRequest<Resume>(`/resumes/${resume.id}/activate`, { method: "POST" });
        setResume(activeResume);
        resumeCheckpoint.current = { resume: activeResume, version: confirmedVersion };
      }
      source = "jd";
      let confirmedJob = job;
      if (confirmedJob.extraction_status !== "confirmed" || (confirmedJob.scoring_policy && !confirmedJob.confirmed_source_revision_id)) {
        confirmedJob = await apiRequest<JobDescription>(`/job-descriptions/${confirmedJob.id}/confirm`, {
          method: "POST",
          body: confirmedJob.review_input_hash ? JSON.stringify({ review_input_hash: confirmedJob.review_input_hash }) : undefined,
        });
        setJob(confirmedJob);
        jobCheckpoint.current = confirmedJob;
      }
      source = null;
      setMessage("Comparing your resume with the job requirements…");
      const analysis = await apiRequest<Analysis>("/ats-analyses", {
        // Source validation and AI feedback can finish after the ordinary API deadline.
        timeoutMs: 180_000,
        method: "POST",
        body: JSON.stringify({
          resume_version_id: confirmedVersion.id,
          job_description_id: confirmedJob.id,
          ...(confirmedVersion.scoring_policy ? { resume_source_revision_id: confirmedVersion.confirmed_source_revision_id } : {}),
          ...(confirmedJob.scoring_policy ? { job_source_revision_id: confirmedJob.confirmed_source_revision_id } : {}),
        }),
      });
      navigate(`/resume-analysis/report/${analysis.id}`);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "ats_source_reconfirmation_required") {
        setReviewed(false);
        try {
          const [latestVersion, latestJob] = await Promise.all([
            apiRequest<ResumeVersion>(`/resume-versions/${resumeVersion.id}`),
            apiRequest<JobDescription>(`/job-descriptions/${job.id}`),
          ]);
          setResumeVersion(latestVersion);
          setEditedResumeSections(latestVersion.structured_content?.sections ?? {});
          resumeCheckpoint.current = { resume, version: latestVersion };
          setJob(latestJob);
          jobCheckpoint.current = latestJob;
          setError("A source changed. The latest sources are shown below. Review them before comparing again.");
        } catch {
          setError("A source changed and could not be reopened. Use Change sources to choose the documents again.");
        }
      } else if (source && reason instanceof ApiError && reason.status === 404) {
        changeSource(source);
        if (source === "resume" && resumeSource === "stored") {
          setStoredResumes(rows => rows.filter(row => row.id !== selectedResumeId));
          setSelectedResumeId("");
          setResumeSource("upload");
        }
        setStep("upload");
        setError(`The ${source === "resume" ? "resume" : "job description"} is no longer available. Choose a source and review it again.`);
      } else {
        setError(documentError(reason));
      }
      setMessage("");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const resumeSections = editedResumeSections;
  const jobSections = job?.structured_content?.sections || {};

  const steps = [
    { index: 1, label: "Documents" },
    { index: 2, label: "Review" },
    { index: 3, label: "Report" },
  ];
  const currentStepIndex = step === "upload" ? 1 : 2;
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (step === "review" && !busy) reviewTitle.current?.focus();
  }, [step, busy]);

  return (
    <div className="ra-page">
      {!embedded && (
        <header className="ra-masthead">
          <div>
            <h1 className="ra-title">New analysis</h1>
          </div>
          <nav className="ra-segnav" aria-label="Back to overview">
            <Link className="ra-segnav-item" href="/resume-analysis">
              <CopilotIcon name="history" size={16} />
              <span className="ra-seg-label">Overview</span>
            </Link>
          </nav>
        </header>
      )}

      <nav className="ra-steps" aria-label="Analysis progress">
        {steps.map((item, index) => (
          <span
            key={item.index}
            className={`ra-step ${item.index < currentStepIndex ? "is-done" : ""} ${item.index === currentStepIndex ? "is-current" : ""}`}
            aria-current={item.index === currentStepIndex ? "step" : undefined}
          >
            {index > 0 ? <span className="ra-step-line" aria-hidden="true" /> : null}
            <motion.span
              className="ra-step-dot"
              aria-hidden="true"
              animate={item.index === currentStepIndex ? { scale: [1, 1.1, 1] } : { scale: 1 }}
              transition={shouldReduceMotion ? { duration: 0 } : FLUID_SPRING_TRANSITION}
            >
              {item.index < currentStepIndex ? <CopilotIcon name="check" size={14} /> : item.index}
            </motion.span>
            <span className="ra-step-label">{item.label}</span>
          </span>
        ))}
      </nav>

      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      {busy ? (
        <div className="ra-loading">
          {step === "upload" ? (
            <div role="status" className="ra-scanning">
              <span aria-hidden="true" />
              {message || "Preparing your documents…"}
            </div>
          ) : <BookLoader title={message || "Comparing your documents…"} />}
        </div>
      ) : message ? (
        <StatusNote>{message}</StatusNote>
      ) : null}

      {step === "upload" && !busy && (
        <section className="ra-section" aria-label="Choose source files">

          <div className="ra-intake">
            <article className="ra-intake-card ui-card ui-enter">
              <div className="ra-intake-head">
                <span className="ra-intake-icon" aria-hidden="true">
                  <CopilotIcon name="resume" size={19} />
                </span>
                <div>
                  <h2>Resume</h2>
                  <p>Text-based PDF or DOCX · Up to 10 MiB</p>
                </div>
              </div>
              {loadingResumes ? (
                <p className="ra-hint">Loading saved resumes…</p>
              ) : (
                <>
                  {libraryUnavailable && <p className="ra-hint" role="status">Saved resumes could not be loaded. You can still upload a file.</p>}
                  <div className="ra-mode" role="group" aria-label="Resume source">
                    <button
                      type="button"
                      className="ra-mode-btn"
                      style={{ position: "relative" }}
                      aria-pressed={resumeSource === "stored"}
                      disabled={!storedResumes.some((row) => row.latest_version?.id)}
                      onClick={() => {
                        if (resumeSource === "stored") return;
                        changeSource("resume");
                        setResumeSource("stored");
                      }}
                    >
                      {resumeSource === "stored" && (
                        <motion.span
                          layoutId="resume-source-pill"
                          transition={shouldReduceMotion ? { duration: 0 } : FLUID_SPRING_TRANSITION}
                          style={{
                            position: "absolute",
                            inset: 0,
                            borderRadius: "inherit",
                            background: "var(--surface)",
                            border: "1px solid var(--border-strong)",
                            boxShadow: "var(--shadow-sm)",
                            pointerEvents: "none",
                            zIndex: 0,
                          }}
                        />
                      )}
                      <span style={{ position: "relative", zIndex: 1 }}>Saved resume</span>
                    </button>
                    <button
                      type="button"
                      className="ra-mode-btn"
                      style={{ position: "relative" }}
                      aria-pressed={resumeSource === "upload"}
                      onClick={() => {
                        if (resumeSource === "upload") return;
                        changeSource("resume");
                        setResumeSource("upload");
                      }}
                    >
                      {resumeSource === "upload" && (
                        <motion.span
                          layoutId="resume-source-pill"
                          transition={shouldReduceMotion ? { duration: 0 } : FLUID_SPRING_TRANSITION}
                          style={{
                            position: "absolute",
                            inset: 0,
                            borderRadius: "inherit",
                            background: "var(--surface)",
                            border: "1px solid var(--border-strong)",
                            boxShadow: "var(--shadow-sm)",
                            pointerEvents: "none",
                            zIndex: 0,
                          }}
                        />
                      )}
                      <span style={{ position: "relative", zIndex: 1 }}>Upload new</span>
                    </button>
                  </div>
                  <div className="ra-intake-body">
                    {resumeSource === "stored" ? (
                      storedResumes.some((row) => row.latest_version?.id) ? (
                        <label className="field-label">
                          Choose saved resume
                          <span className="ra-saved-control">
                            <select className="field"
                            value={selectedResumeId}
                            onChange={event => { changeSource("resume"); setSelectedResumeId(event.target.value); }}
                          >
                            <option value="" disabled>Choose a resume</option>
                            {storedResumes
                              .filter((row) => row.latest_version?.id)
                              .map((row) => (
                                <option key={row.id} value={row.id}>
                                  {row.title}
                                  {row.is_active ? " (active)" : ""}
                                  {row.latest_version?.original_filename
                                    ? ` / ${row.latest_version.original_filename}`
                                    : ""}
                                  {row.latest_version?.extraction_status
                                    ? ` / ${row.latest_version.extraction_status}`
                                    : ""}
                                </option>
                              ))}
                            </select>
                          </span>
                        </label>
                      ) : (
                        <p className="ra-hint">
                          No saved resumes yet. Switch to “Upload new” to add your first file.
                        </p>
                      )
                    ) : (
                      <>
                        <span className="ra-filepick">
                          <span className="ra-filepick-btn" aria-hidden="true">
                            {file ? "Replace file" : "Choose file"}
                          </span>
                          <span className="ra-filepick-name" aria-hidden="true">
                            {file ? file.name : "or drop a PDF or DOCX here"}
                          </span>
                          <Input
                            type="file"
                            aria-label="Choose resume file"
                            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                            onChange={event => { changeSource("resume"); setFile(event.target.files?.[0] ?? null); }}
                          />
                        </span>
                        {file && <p className="ra-hint">File size · {Math.ceil(file.size / 1024)} KB</p>}
                        {file && !hasUsableFile(file) && <ErrorBanner>Choose a nonempty PDF or DOCX no larger than 10 MiB.</ErrorBanner>}
                      </>
                    )}
                  </div>
                </>
              )}
            </article>

            <article className="ra-intake-card ui-card ui-enter">
              <div className="ra-intake-head">
                <span className="ra-intake-icon" aria-hidden="true">
                  <CopilotIcon name="work" size={19} />
                </span>
                <div>
                  <h2>Job description</h2>
                  <p>Include the role, responsibilities and qualifications.</p>
                </div>
              </div>
              <div className="ra-mode" role="group" aria-label="Job description format">
                <button
                  type="button"
                  className="ra-mode-btn"
                  style={{ position: "relative" }}
                  aria-pressed={jdMode === "text"}
                  onClick={() => { if (jdMode !== "text") { changeSource("jd"); setJdMode("text"); } }}
                >
                  {jdMode === "text" && (
                    <motion.span
                      layoutId="jd-mode-pill"
                      transition={shouldReduceMotion ? { duration: 0 } : FLUID_SPRING_TRANSITION}
                      style={{
                        position: "absolute",
                        inset: 0,
                        borderRadius: "inherit",
                        background: "var(--surface)",
                        border: "1px solid var(--border-strong)",
                        boxShadow: "var(--shadow-sm)",
                        pointerEvents: "none",
                        zIndex: 0,
                      }}
                    />
                  )}
                  <span style={{ position: "relative", zIndex: 1 }}>Paste text</span>
                </button>
                <button
                  type="button"
                  className="ra-mode-btn"
                  style={{ position: "relative" }}
                  aria-pressed={jdMode === "file"}
                  onClick={() => { if (jdMode !== "file") { changeSource("jd"); setJdMode("file"); } }}
                >
                  {jdMode === "file" && (
                    <motion.span
                      layoutId="jd-mode-pill"
                      transition={shouldReduceMotion ? { duration: 0 } : FLUID_SPRING_TRANSITION}
                      style={{
                        position: "absolute",
                        inset: 0,
                        borderRadius: "inherit",
                        background: "var(--surface)",
                        border: "1px solid var(--border-strong)",
                        boxShadow: "var(--shadow-sm)",
                        pointerEvents: "none",
                        zIndex: 0,
                      }}
                    />
                  )}
                  <span style={{ position: "relative", zIndex: 1 }}>Upload file</span>
                </button>
              </div>
              <div className="ra-intake-body">
                {jdMode === "text" ? (
                  <label className="field-label">
                    Job description text
                    <Textarea
                      value={jd}
                      onChange={event => { changeSource("jd"); setJd(event.target.value); }}
                      placeholder="Paste the complete job posting here…"
                    />
                    <span className="analysis-count" aria-hidden="true">
                      {jdReady ? `${jd.trim().split(/\s+/).length} words` : `${jd.trim().length} / 20 characters minimum`}
                    </span>
                  </label>
                ) : (
                  <>
                    <span className="ra-filepick">
                      <span className="ra-filepick-btn" aria-hidden="true">
                        {jdFile ? "Replace file" : "Choose file"}
                      </span>
                      <span className="ra-filepick-name" aria-hidden="true">
                        {jdFile ? jdFile.name : "or drop a PDF or DOCX here"}
                      </span>
                      <Input
                        type="file"
                        aria-label="Choose job description file"
                        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        onChange={event => { changeSource("jd"); setJdFile(event.target.files?.[0] ?? null); }}
                      />
                    </span>
                    {jdFile && <p className="ra-hint">File size · {Math.ceil(jdFile.size / 1024)} KB</p>}
                    {jdFile && !hasUsableFile(jdFile) && <ErrorBanner>Choose a nonempty PDF or DOCX no larger than 10 MiB.</ErrorBanner>}
                  </>
                )}
              </div>
            </article>
          </div>

          <div className="ra-ready">
            <ul className="ra-ready-list">
              <li className={`ra-ready-item ${resumeReady ? "is-ok" : "is-wait"}`}>
                <CopilotIcon name="check" size={14} />
                Resume {resumeReady ? "ready" : "needed"}
              </li>
              <li className={`ra-ready-item ${jdReady ? "is-ok" : "is-wait"}`}>
                <CopilotIcon name="check" size={14} />
                Job description {jdReady ? "ready" : "needed"}
              </li>
            </ul>
            <p className="ra-ready-copy">
              {canProceed
                ? resumeSource === "stored"
                  ? "We’ll save the job description and open both documents for review."
                  : "We’ll save both documents. You can check the extracted text before scoring."
                : "Add both documents to unlock review."}
            </p>
            <Button disabled={!canProceed || busy || loadingResumes} onClick={proceed}>
              Proceed to review
            </Button>
          </div>
        </section>
      )}

      {step === "review" && resumeVersion && job && !busy && (
        <section
          className="ra-review"
          aria-label="Review extracted content"
          data-scoring-mode={resumeVersion.scoring_policy ? "confirmed" : "legacy"}
          data-extraction-state={resumeVersion.structured_content?.extraction?.review?.state ?? "unspecified"}
        >
          <div className="ra-section-head">
            <div>
              <h2 ref={reviewTitle} tabIndex={-1} className="ra-section-title">Check the extracted content</h2>
              <p className="ra-sub" style={{ marginTop: 6 }}>
                {resumeVersion.scoring_policy
                  ? "Only the confirmed entries are used for scoring. Add or correct information from your experience, or clear an entry to omit it."
                  : "Original extraction and reviewed sections may both contribute. Text removed from the review can still count if it remains in the original extraction."}
              </p>
              {((resumeVersion.structured_content?.extraction?.review?.state &&
                resumeVersion.structured_content.extraction.review.state !== "reviewed_structure_available") ||
                resumeVersion.structured_content?.extraction?.partially_scanned ||
                (resumeVersion.structured_content?.warnings?.length ?? 0) > 0 ||
                (resumeVersion.structured_content?.extraction?.warnings?.length ?? 0) > 0) && (
                  <p className="ra-docpanel-note" role="status">
                    {resumeVersion.structured_content?.extraction?.warnings?.[0] ??
                      resumeVersion.structured_content?.warnings?.[0] ??
                      resumeVersion.structured_content?.extraction?.review?.warnings?.[0] ??
                      "Section ownership is not established for this document. Check the groups before confirming."}
                    {resumeVersion.structured_content?.extraction?.backend
                      ? ` Extracted with ${resumeVersion.structured_content.extraction.backend}.`
                      : ""}
                  </p>
                )}
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                setStep("upload");
                setReviewed(false);
              }}
            >
              <CopilotIcon name="refresh" size={15} />
              Change sources
            </Button>
          </div>

          <nav className="analysis-jumps" aria-label="Jump to document">
            <a href="#review-resume">Resume · {Object.values(editedResumeSections).flat().filter(line => line.trim()).length} entries</a>
            <a href="#review-job">Job description</a>
            <a href="#review-confirm">Confirmation</a>
          </nav>
          <div className="ra-docs">
            <ExtractionPanel
              title={`Resume / ${resume?.title || "Uploaded resume"}`}
              status={resumeVersion.extraction_status}
              sections={resumeSections}
              editable
              onAdd={resumeVersion.scoring_policy ? section => {
                setReviewed(false);
                setEditedResumeSections(current => ({ ...current, [section]: [...(current[section] ?? []), ""] }));
              } : undefined}
              onEdit={(section, index, value) => {
                setReviewed(false);
                setEditedResumeSections((current) => ({
                  ...current,
                  [section]: (current[section] || []).map((entry, entryIndex) =>
                    entryIndex === index ? value : entry,
                  ),
                }));
              }}
            />
            <ExtractionPanel
              note="Requirements come from the job-description text shown below. Use Change sources to replace the file or correct pasted text."
              title={`Job description / ${job.role_title || job.title}${job.company ? ` / ${job.company}` : ""}`}
              status={job.extraction_status}
              sections={jobSections}
              fallbackText={job.raw_text}
              authoritativeText={job.raw_text}
            />
          </div>

          <div className="ra-confirm" id="review-confirm">
            <label className="ra-confirm-check">
              <span className="ra-check-hit">
                <input
                  type="checkbox"
                  checked={reviewed}
                  onChange={event => setReviewed(event.target.checked)}
                />
              </span>
              <span>
                <strong>I reviewed both documents</strong>
                <small>I’m ready to compare these sources.</small>
              </span>
            </label>
            <Button disabled={busy || !reviewed} onClick={runAnalysis}>
              {busy ? "Comparing…" : "Confirm and compare"}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

export function ExtractionReview() {
  return (
    <div className="ra-page">
      <PageHeader
        title="Review extracted *content*"
        description="Upload a resume and job description, then confirm the extraction before scoring."
      />
      <EmptyState
        headline="Use new upload"
        description="Extraction review happens inside the upload flow once your files are stored."
        cta={
          <Link className="wb-button wb-button-primary" href="/resume-analysis?tab=upload">
            Go to new upload
          </Link>
        }
      />
    </div>
  );
}

export function AtsReport() {
  const { reportId } = useParams<{ reportId: string }>();
  return <ReportReader key={reportId} reportId={reportId ?? ""} />;
}

type ReportState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; analysis: Analysis; evidence: EvidenceRow[] | null };

// Keep the displayed text identical to the source. Only exact returned quotes receive ink.
function MarkedLine({ line, matches }: { line: string; matches: EvidenceRow[] }) {
  const ranges = matches.flatMap(row => {
    const quote = row.resume_evidence_text;
    if (!quote) return [];
    const start = line.indexOf(quote);
    return start === -1 ? [] : [{ start, end: start + quote.length }];
  }).sort((a, b) => a.start - b.start);
  const parts = [];
  let cursor = 0;
  for (const { start, end } of ranges) {
    if (end <= cursor) continue;
    if (start > cursor) parts.push(line.slice(cursor, start));
    parts.push(<mark key={cursor}>{line.slice(Math.max(start, cursor), end)}</mark>);
    cursor = end;
  }
  return <p className="paper-line">{parts}{line.slice(cursor)}</p>;
}

function ResumePage({ analysis, evidence }: { analysis: Analysis; evidence: EvidenceRow[] }) {
  const input = analysis.source_integrity?.resume_available === false ? null : analysis.parsed_inputs?.resume;
  const sections = parsedSections(input);
  const quotes = analysis.source_integrity?.resume_available === false ? [] : evidence.filter(row =>
    (row.match_status === "strong_match" || row.match_status === "partial_match") && row.resume_evidence_text?.trim()
  );
  const content: [string, string[]][] = input?.plain_text?.trim()
    ? [["", input.plain_text.split(/\r?\n/)]]
    : sections;
  if (!content.length && quotes.length) {
    content.push(["Available excerpts", uniqueTerms(quotes.map(row => row.resume_evidence_text))]);
  }
  return (
    <article className="resume-paper" aria-labelledby="resume-paper-heading">
      <h2 id="resume-paper-heading">{content.length ? resumeLabel(analysis) : "Resume text not saved"}</h2>
      {content.length ? content.map(([name, lines]) => (
        <section key={name}>
          {name && <h3>{name.replaceAll("_", " ")}</h3>}
          {lines.map((line, index) => {
            const matches = quotes.filter(row => row.resume_evidence_text && line.includes(row.resume_evidence_text));
            if (!matches.length) return <p className="paper-line" key={index}>{line}</p>;
            const labels = uniqueTerms(matches.map(row => row.requirement_text));
            return (
              <div key={index} className="annotated-line">
                <MarkedLine line={line} matches={matches} />
                <details>
                  <summary><span>Show evidence</span><span>Hide evidence</span> for {labels.join(", ")}</summary>
                  {matches.map(row => (
                    <p key={row.id}>{evidenceStatus(row.match_status)}: {evidenceOrigin(row, analysis.source_integrity)}</p>
                  ))}
                </details>
              </div>
            );
          })}
        </section>
      )) : <p className="paper-empty">This older analysis kept the result without the original lines. Start a new analysis with your resume and job post to see highlighted matches.</p>}
      {content.length > 0 && !analysis.source_integrity && <p className="paper-caution">Source details may have changed since the analysis.</p>}
    </article>
  );
}

function ReportReader({ reportId }: { reportId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReportState>({ kind: "loading" });
  const retry = () => {
    setState({ kind: "loading" });
    setAttempt(value => value + 1);
  };

  useEffect(() => {
    const request = new AbortController();
    const url = `/ats-analyses/${encodeURIComponent(reportId)}`;
    const options = { signal: request.signal };
    void Promise.allSettled([
      apiRequest<Analysis>(url, options),
      apiRequest<EvidenceRow[]>(`${url}/evidence`, options),
    ]).then(([detail, rows]) => {
      if (request.signal.aborted) return;
      if (detail.status === "rejected") {
        const missing = detail.reason instanceof ApiError && detail.reason.status === 404;
        setState({ kind: "error", message: missing ? "We couldn't find this analysis report." : "We couldn't load this analysis report. Try again." });
        return;
      }
      if (detail.value?.id !== reportId) {
        setState({ kind: "error", message: "This report returned incomplete or mismatched information." });
        return;
      }
      const evidence = rows.status === "fulfilled" && Array.isArray(rows.value) &&
        rows.value.every(row => typeof row?.id === "string" &&
          typeof row.requirement_text === "string" && (!row.analysis_id || row.analysis_id === reportId))
        ? rows.value : null;
      setState({ kind: "ready", analysis: detail.value, evidence });
    });
    return () => request.abort();
  }, [reportId, attempt]);

  if (state.kind === "loading") {
    return (
      <div className="marked-report" aria-busy="true" data-workspace-loading>
        <Link className="analysis-back" href="/resume-analysis">← All analyses</Link>
          <h1>Analysis report</h1>
        <p className="ra-sub" role="status">Opening your report…</p>
        <div className="ra-report-skeleton" aria-hidden="true"><span /><span /></div>
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="marked-report">
        <h1>Report unavailable</h1>
        <Link href="/resume-analysis">Overview</Link>
        <ErrorBanner>{state.message}</ErrorBanner>
        <div><Button onClick={retry}>Try again</Button></div>
      </div>
    );
  }

  const { analysis } = state;
  const evidence = state.evidence ?? [];
  const metrics = reportMetrics(analysis, evidence, state.evidence !== null);
  const atsV2 = analysis.score_breakdown?.ats_v2 ?? analysis.summary?.ats_v2 ?? null;
  const ringValue = atsV2?.composite_score ?? metrics.stored ?? metrics.coverage;
  const domain = analysis.score_breakdown?.domain_gate ?? analysis.summary?.domain_gate;
  const decision = domain?.decision;
  const overallInference = typeof analysis.summary?.overall_inference === "string" ? analysis.summary.overall_inference : "";
  const focusAreas = uniqueTerms(analysis.summary?.focus_areas || []);
  const priorityActions = uniqueTerms(analysis.summary?.priority_actions || []);
  const sectionGuidance = uniqueTerms(analysis.summary?.section_guidance || []);
  const doNotClaim = uniqueTerms(analysis.summary?.do_not_claim || []);
  const overallReportStatus = analysis.summary?.report_status ??
    (overallInference && analysis.summary?.inference_provider !== "deterministic" ? "generated" : "unavailable");
  const roleTitle = typeof analysis.job_description?.role_title === "string" ? analysis.job_description.role_title.trim() : "";
  const gapGroups = [
    { label: "Required terms not found", terms: analysis.summary?.critical_missing, type: "required", status: "not_found" },
    { label: "Preferred terms not found", terms: analysis.summary?.preferred_missing, type: "preferred", status: "not_found" },
    { label: "Partial matches", terms: analysis.summary?.partial_terms, type: null, status: "partial_match" },
  ].map(group => ({
    label: group.label,
    terms: uniqueTerms(metrics.complete
      ? evidence.filter(row => row.match_status === group.status && (!group.type || row.requirement_type === group.type)).map(row => row.requirement_text)
      : group.terms ?? evidence.filter(row => row.match_status === group.status && (!group.type || row.requirement_type === group.type)).map(row => row.requirement_text)),
  }));
  const recordedMissing = uniqueTerms([
    ...uniqueTerms(analysis.summary?.missing_terms ?? []),
    ...uniqueTerms(analysis.score_breakdown?.missing_terms ?? []),
    ...evidence.filter(row => row.match_status === "not_found").map(row => row.requirement_text),
  ]).filter(term => !gapGroups.some(group => group.terms.includes(term)) &&
    !evidence.some(row => row.match_status !== "not_found" && row.requirement_text.toLowerCase() === term.toLowerCase()));
  if (recordedMissing.length && !metrics.complete) {
    gapGroups.push({ label: "Other terms not found", terms: recordedMissing });
  }
  const hasGaps = gapGroups.some(group => group.terms.length > 0);

  return (
    <div className="marked-report" data-report-id={analysis.id}>
      <div className="report-intro ui-grid">
      <header className="report-heading ui-card ui-hero ui-enter">
        <div>
          <Link className="analysis-back" href="/resume-analysis">← All analyses</Link>
          <h1>Analysis report</h1>
          <p>{[roleTitle, formatDate(analysis.created_at)].filter(Boolean).join(" / ")}</p>
        </div>

      <div className="report-verdict">
        {evidence.length > 0 ? <>
          {metrics.counts.strong ? <mark>{metrics.counts.strong} matched</mark> : <span>0 matched</span>}
          {metrics.counts.partial > 0 && <span>{metrics.counts.partial} partial</span>}
          {metrics.counts.missing ? <a href="#report-gaps"><strong>{metrics.counts.missing} missing</strong></a> : <span>0 missing</span>}
        </> : !analysis.parsed_inputs?.resume && state.evidence !== null ? (
          <p>This saved report has no resume lines to compare. Start a new analysis with your resume and the job post to see the evidence.</p>
        ) : null}
      </div>

        <div className="report-heading-actions">
          {analysis.resume_version_id && analysis.status === "completed" && (
            <Link className="ui-button" href={`/resume-analysis/report/${encodeURIComponent(analysis.id)}/improve`}>
              <CopilotIcon name="improve" size={16} /> Improve resume
            </Link>
          )}
          {analysis.status === "completed" && hasGaps && (
            <Link className="ui-button" href={`/learning?source_analysis_id=${encodeURIComponent(analysis.id)}`}>Learn missing skills</Link>
          )}
          <Link className="ui-button" href="/resume-analysis?tab=upload">New analysis</Link>
        </div>
      </header>
      <aside className="report-meter ui-card ui-enter">
        <h2>{metrics.stored !== null ? "Resume match" : "Requirement coverage"}</h2>
        {ringValue !== null ?
          <ScoreMeter key={ringValue} score={ringValue} unit="%"
            label={metrics.stored !== null ? "Resume match" : "Requirement coverage"} /> : <p>No analysis score was saved with this report. Evidence counts are separate from a score.</p>}
        <small>This comparison is not a hiring prediction.</small>
      </aside>
      </div>
      {atsV2 && <>
        <nav className="analysis-jumps" aria-label="Report sections">
          <a href="#screening">Score breakdown</a>
          <a href="#report-gaps">Gaps</a>
          <a href="#report-sources">Sources</a>
          <a href="#requirement-evidence">Evidence</a>
        </nav>
        <AtsV2Scorecard report={atsV2} />
      </>}
      <div className="report-spread">
        {(analysis.parsed_inputs?.resume || evidence.length > 0) && <ResumePage analysis={analysis} evidence={evidence} />}
        <aside className="report-margin" aria-label="Review notes">
      <section className="ra-result-panel" aria-labelledby="report-gaps">
        <h2 id="report-gaps">Gaps to review</h2>
        {hasGaps ? (
          <>
          <dl className="ra-gap-summary">{gapGroups.filter(group => group.terms.length > 0).map(group =>
            <div key={group.label}><dt>{group.label}</dt><dd>{group.terms.map(term => <span className="gap-term" key={term}>{term}</span>)}</dd></div>)}</dl>
          <a href="#requirement-evidence">Review requirement evidence</a></>
        ) : <p>{metrics.complete ? "No gaps were recorded in the scored requirements." : "No gap list was saved."}</p>}
      </section>
        <section className="ra-result-panel" aria-label="Score summary">
          {metrics.coverage !== null && (
            <div className="ra-coverage">
              <div className="report-percent" aria-hidden="true">
                <span>{metrics.coverage}%</span>
              </div>
              <div><h2>Requirement coverage<span className="ra-sr"> {metrics.coverage}%</span></h2>
                <p>Weighted credit for the job requirements in this analysis.</p></div>
            </div>
          )}
          {metrics.stored === null && metrics.coverage !== null && <p>No analysis score was saved with this report. Evidence counts are separate from a score.</p>}
          {metrics.stored !== null && <p className="ra-final-score"><span>Stored analysis score</span><strong>{metrics.stored} / 100</strong></p>}
          <p className="ra-sub">This comparison is not a hiring prediction.</p>
        </section>
        </aside>
      </div>
      <div className="report-record">
        <section className="ra-result-panel" aria-labelledby="report-sources">
          <h2 id="report-sources">Referenced sources</h2>
          {!analysis.source_integrity && <p className="ra-sub">This report has no confirmed-source record.</p>}
          <dl className="ra-source-list">
            <div><dt>Resume</dt><dd>{resumeLabel(analysis)}</dd></div>
            <div><dt>Job description</dt><dd>{jdLabel(analysis)}</dd></div>
          </dl>
          {analysis.source_integrity ? (
            <dl className="ra-source-list">
              <SourceFact label="Confirmed resume" id={analysis.source_integrity.resume_revision_id} available={analysis.source_integrity.resume_available !== false} />
              <SourceFact label="Confirmed job description" id={analysis.source_integrity.job_description_revision_id} available={analysis.source_integrity.job_description_available !== false} />
              <div><dt>Scoring</dt><dd>{scoringName(analysis.source_integrity.algorithm)}<span className="ra-source-ref">{analysis.source_integrity.algorithm}</span></dd></div>
            </dl>
          ) : null}
        </section>
      </div>
      {decision && ["REJECT", "ALLOW", "UNVERIFIED"].includes(decision) && (
        <section className="ra-result-panel ra-domain" data-decision={decision}>
          <h2>Domain assessment</h2>
          <p>
            {decision === "REJECT" ? "The domain check rejected the match and the current policy stored a final score of zero."
              : decision === "UNVERIFIED" ? "Domain alignment was not verified."
                : "The domain check allowed the comparison to proceed."}
          </p>
          {typeof domain?.reason === "string" && domain.reason && <p className="ra-sub">{domain.reason}</p>}
        </section>
      )}
      {(metrics.required !== null || metrics.preferred !== null) && <section className="ra-result-panel" aria-labelledby="report-breakdown">
        <h2 id="report-breakdown">Coverage by requirement type</h2>
        <div className="ra-breakdown">
          <CoverageBucket label="Required" value={metrics.required} count={metrics.requiredCount} />
          <CoverageBucket label="Preferred" value={metrics.preferred} count={metrics.preferredCount} />
        </div>
        {metrics.knownAlgorithm && <p className="ra-sub">Required terms weigh twice as much as preferred terms. Strong matches earn full credit and partial matches earn half.</p>}
      </section>}
      <section className="ra-report-evidence" id="requirement-evidence" aria-labelledby="report-evidence-title">
        <h2 id="report-evidence-title">Requirement evidence</h2>
        <p className="ra-sub">{analysis.source_integrity
          ? "Quotes are linked to entries in the confirmed source. Provenance is shown where it is available."
          : "Matched text may come from the extraction or reviewed resume sections. This legacy report does not retain evidence origin."}</p>
        {state.evidence === null ? (
          <div className="ra-evidence-unavailable"><ErrorBanner>We couldn't load the evidence for this report.</ErrorBanner><Button variant="secondary" onClick={retry}>Retry evidence</Button></div>
        ) : evidence.length ? (
          <>
            <p className="ra-count-caption">{metrics.complete ? "Requirement counts" : "Available evidence counts"}</p>
            <ul className="ra-evidence-counts">
              <li><strong>{metrics.counts.strong}</strong> Strong</li>
              <li><strong>{metrics.counts.partial}</strong> Partial</li>
              <li><strong>{metrics.counts.missing}</strong> Not found</li>
              {metrics.counts.other > 0 && <li><strong>{metrics.counts.other}</strong> Other</li>}
            </ul>
            <ul className="ra-evidence-rows">
              {evidence.map((row, index) => {
                const contribution = metrics.contributions[index];
                const alias = row.resume_source_reference?.matched_alias;
                return (
                  <li className="ra-evidence-row" key={row.id}>
                    <div>
                      <h3>{row.requirement_text}</h3>
                      <p className="ra-evidence-type">{row.requirement_type === "required" ? "Required" : row.requirement_type === "preferred" ? "Preferred" : "Type unavailable"}</p>
                    </div>
                    <div className="ra-evidence-quote">
                      {row.resume_evidence_text && (row.match_status === "strong_match" || row.match_status === "partial_match")
                        ? <><p className="ra-evidence-type">{evidenceOrigin(row, analysis.source_integrity)}</p><p className="ra-evidence-text">“{row.resume_evidence_text}”</p></>
                        : <p>{row.match_status === "not_found" ? "No matching evidence was identified." : row.match_status === "unavailable" ? "Original source was deleted; evidence text is no longer available." : "No matched text is available."}</p>}
                      {(row.resume_section || alias) && <p className="ra-evidence-type">{[row.resume_section?.replaceAll("_", " "), alias && `Alias: ${alias}`].filter(Boolean).join(", ")}</p>}
                    </div>
                    <div className="ra-evidence-outcome">
                      <span className="ra-match-status" data-status={row.match_status}>{evidenceStatus(row.match_status)}</span>
                      {contribution !== null && <span className="ra-evidence-contribution">{contribution} percentage points</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : <p>{metrics.complete ? "No scored requirements were recorded." : "No evidence rows are available for this report."}</p>}
      </section>
      {!atsV2 && <section className="ra-section" aria-label="Generated guidance">
        <div className="ra-section-head">
          <h2 className="ra-section-title">Generated guidance</h2>
          <span className="ra-stamp" data-tone={overallReportStatus === "generated" ? "done" : "stored"}>
            {overallReportStatus === "generated"
              ? `Generated${analysis.summary?.inference_provider ? ` by ${analysis.summary.inference_provider}` : ""}`
              : null}
          </span>
        </div>
        {overallReportStatus === "generated" && <p className="ra-sub">Optional model-generated guidance. Check suggested edits against your experience and the evidence above.</p>}
        {overallReportStatus === "generated" && overallInference ? (
          <div className="ra-letter">{overallInference}</div>
        ) : (
          <p className="ra-gap-none">
            Generated guidance is unavailable for this analysis.
          </p>
        )}
        {overallReportStatus === "generated" && (focusAreas.length > 0 || priorityActions.length > 0 || sectionGuidance.length > 0 || doNotClaim.length > 0) ? (
          <details className="ra-guidance">
            <summary>Open supporting guidance</summary>
            <div className="ra-guidance-grid">
              {focusAreas.length > 0 ? (
                <div className="ra-guidance-col">
                  <h3>Focus areas (from missing keywords)</h3>
                  <ul>
                    {focusAreas.map((area) => (
                      <li key={area}>{area}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {priorityActions.length > 0 ? (
                <div className="ra-guidance-col">
                  <h3>Priority actions</h3>
                  <ul>
                    {priorityActions.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {sectionGuidance.length > 0 ? (
                <div className="ra-guidance-col">
                  <h3>Section guidance</h3>
                  <ul>
                    {sectionGuidance.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {doNotClaim.length > 0 ? (
                <div className="ra-guidance-col">
                  <h3>Do not claim</h3>
                  <ul>
                    {doNotClaim.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </details>
        ) : null}
      </section>}
      {analysis.parsed_inputs && (
        <details className="ra-result-panel ra-source-details">
          <summary>Referenced source details</summary>
          <p className="ra-sub">{analysis.source_integrity
            ? "These details show the available confirmed content bound to this analysis."
            : "These details reflect the referenced records as available now. They may differ from the content scored at analysis time."}</p>
          <div className="ra-docs">
            <ParsedInputPanel title="Parsed resume" input={analysis.parsed_inputs.resume} />
            <ParsedInputPanel title="Parsed job description" input={analysis.parsed_inputs.job_description} />
          </div>
        </details>
      )}
      <div><Link className="wb-button wb-button-secondary" href="/resume-analysis">Back to runs</Link></div>
    </div>
  );
}

function scoringName(algorithm: string | undefined) {
  if (algorithm === "evidence-keyword-coverage-v8-contextual"
    || algorithm === "evidence-keyword-coverage-v7-confirmed") return "Confirmed evidence coverage";
  if (algorithm === "evidence-keyword-coverage-v6-nemotron") return "Legacy evidence coverage";
  return "Recorded scoring version";
}

function SourceFact({ label, id, available }: { label: string; id?: string; available: boolean }) {
  const short = id && id.length > 12 ? `${id.slice(0, 8)}…` : id;
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {available ? "Saved with this report" : "Unavailable"}
        {available && short && <span className="ra-source-ref" title={id}>{short}</span>}
        {id && <span className="ra-sr">{id}</span>}
      </dd>
    </div>
  );
}

function CoverageBucket({ label, value, count }: { label: string; value: number | null; count: number | null }) {
  const display = count === 0 ? `No ${label.toLowerCase()} terms` : value === null ? "Not scored" : `${value}%`;
  return (
    <div className="ra-coverage-bucket">
      <p><strong>{label}</strong><span>{display}</span></p>
      {count !== 0 && value !== null && <div aria-hidden="true" className="ra-coverage-track"><span style={{ width: `${value}%` }} /></div>}
    </div>
  );
}
