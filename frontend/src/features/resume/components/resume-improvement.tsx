import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { Button } from "@/shared/ui/primitives";
import { Link } from "@/shared/ui/router-link";
import { ApiError, apiRequest } from "@/shared/lib/client";
import {
  applyResumeImprovement,
  compareResumeVersions,
  createResumeExport,
  createResumeImprovement,
  decideResumeSuggestion,
  getImprovementCapabilities,
  getResumeExportDownload,
  getResumeVersion,
  type ImprovementCapabilities,
  type ImprovementRun,
  type ImprovementSuggestion,
  type ResumeComparison,
  type ResumeVersionRecord,
} from "../resume.api";
import {
  DEFAULT_EMPTY_IMPROVEMENT_MESSAGE,
  MAX_IMPROVEMENT_SECTIONS as MAX_SECTIONS,
  availableImprovementSections,
  resolveImprovementOutcome,
} from "../improvement-model";
import "../resume-improvement.css";

type ReportAnalysis = {
  id: string;
  status: string;
  resume_version_id?: string | null;
  job_description_id?: string | null;
  resume?: { title?: string; original_filename?: string | null; version_number?: number } | null;
  parsed_inputs?: {
    resume?: {
      filename?: string | null;
      structured_content?: { sections?: Record<string, unknown> };
    } | null;
  } | null;
};

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "unavailable"; title: string; message: string }
  | {
      kind: "ready";
      analysis: ReportAnalysis;
      capabilities: ImprovementCapabilities;
      version: ResumeVersionRecord | null;
      sections: string[];
    };

type ExportState = {
  state: "idle" | "working" | "done" | "error";
  url?: string;
  message?: string;
};

function sectionLabel(key: string) {
  return key === "education" ? "Education" : key.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
}

function suggestionTypeLabel(key: string) {
  return key.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
}

function readableError(reason: unknown, fallback: string) {
  if (reason instanceof ApiError && reason.message) return reason.message;
  if (reason instanceof Error && reason.message) return reason.message;
  return fallback;
}

export function ResumeImprovement() {
  const { reportId } = useParams<{ reportId: string }>();
  const id = reportId ?? "";
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [selected, setSelected] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState("");
  const [run, setRun] = useState<ImprovementRun | null>(null);
  const [suggestions, setSuggestions] = useState<ImprovementSuggestion[]>([]);
  const [emptyMessage, setEmptyMessage] = useState("");
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState("");
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState("");
  const [appliedVersion, setAppliedVersion] = useState<ResumeVersionRecord | null>(null);
  const [comparison, setComparison] = useState<ResumeComparison | null>(null);
  const [compareError, setCompareError] = useState("");
  const [exports, setExports] = useState<Record<"pdf" | "docx", ExportState>>({
    pdf: { state: "idle" },
    docx: { state: "idle" },
  });
  const compareRef = useRef<HTMLDivElement>(null);

  const retry = useCallback(() => {
    setLoad({ kind: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setRun(null);
    setSuggestions([]);
    setEmptyMessage("");
    setGenerateError("");
    setApplyError("");
    setDecisionError("");
    setAppliedVersion(null);
    setComparison(null);
    setCompareError("");
    setExports({ pdf: { state: "idle" }, docx: { state: "idle" } });

    async function loadReport() {
      const url = `/ats-analyses/${encodeURIComponent(id)}`;
      const [analysisResult, capabilityResult] = await Promise.allSettled([
        apiRequest<ReportAnalysis>(url, { signal: controller.signal }),
        getImprovementCapabilities(),
      ]);
      if (controller.signal.aborted) return;

      if (analysisResult.status === "rejected") {
        const status = analysisResult.reason instanceof ApiError ? analysisResult.reason.status : undefined;
        setLoad({
          kind: "error",
          message: status === 404
            ? "We couldn't find this analysis report."
            : "We couldn't load this analysis report. Try again.",
        });
        return;
      }
      const analysis = analysisResult.value;
      if (!analysis?.id || analysis.id !== id) {
        setLoad({ kind: "error", message: "This report returned incomplete or mismatched information." });
        return;
      }
      if (capabilityResult.status === "rejected") {
        setLoad({
          kind: "error",
          message: "We couldn't check whether resume improvement is available. Try again.",
        });
        return;
      }
      const capabilities = capabilityResult.value;
      if (analysis.status !== "completed") {
        setLoad({
          kind: "unavailable",
          title: "This analysis is not ready yet",
          message: "Finish the analysis before starting resume improvement. Your report will show the saved score once it completes.",
        });
        return;
      }
      if (!analysis.resume_version_id) {
        setLoad({
          kind: "unavailable",
          title: "No confirmed resume version is linked",
          message: "This report does not keep a confirmed resume version to improve. Start a new analysis with a confirmed resume.",
        });
        return;
      }
      if (!capabilities.improvement_available) {
        setLoad({
          kind: "unavailable",
          title: "Resume improvement is turned off",
          message: capabilities.ai_feature_enabled
            ? "The improvement provider is not available right now. Your report and resume history are unchanged."
            : "AI resume improvement is disabled for this environment. Your report and resume history are unchanged.",
        });
        return;
      }

      let version: ResumeVersionRecord | null = null;
      try {
        version = await getResumeVersion(analysis.resume_version_id);
      } catch {
        version = null;
      }
      if (controller.signal.aborted) return;
      const sections = availableImprovementSections(version, analysis);
      if (!sections.length) {
        setLoad({
          kind: "unavailable",
          title: "No supported resume sections were found",
          message: "This resume has no confirmed summary, skills, experience, projects, education, certifications or languages lines to review.",
        });
        return;
      }
      setSelected(sections.slice(0, MAX_SECTIONS));
      setLoad({ kind: "ready", analysis, capabilities, version, sections });
    }

    void loadReport();
    return () => controller.abort();
  }, [attempt, id]);

  const accepted = useMemo(
    () => suggestions.filter((item) => item.decision === "accepted" || item.decision === "edited"),
    [suggestions],
  );
  const rejectedCount = suggestions.filter((item) => item.decision === "rejected").length;
  const pendingCount = suggestions.length - accepted.length - rejectedCount;

  function toggleSection(key: string) {
    setSelected((current) => {
      if (current.includes(key)) return current.filter((item) => item !== key);
      if (current.length >= MAX_SECTIONS) return current;
      return [...current, key];
    });
  }

  async function startImprovement() {
    if (load.kind !== "ready" || generating) return;
    if (selected.length === 0) {
      setGenerateError("Choose at least one section to improve.");
      return;
    }
    if (selected.length > MAX_SECTIONS) {
      setGenerateError(`Choose no more than ${MAX_SECTIONS} sections at a time.`);
      return;
    }
    setGenerating(true);
    setGenerateError("");
    setEmptyMessage("");
    setRun(null);
    setSuggestions([]);
    setAppliedVersion(null);
    setComparison(null);
    setApplyError("");
    setDecisionError("");
    try {
      const result = await createResumeImprovement({
        resume_version_id: load.analysis.resume_version_id as string,
        job_description_id: load.analysis.job_description_id ?? null,
        ats_analysis_id: load.analysis.id,
        section_keys: selected,
      });
      const outcome = resolveImprovementOutcome(result);
      if (outcome.kind === "error") {
        setGenerateError(outcome.message);
        return;
      }
      if (outcome.kind === "empty") {
        setRun(outcome.run);
        setSuggestions([]);
        setEmptyMessage(outcome.message);
        return;
      }
      setRun(outcome.run);
      setSuggestions(outcome.suggestions);
    } catch (reason) {
      setGenerateError(readableError(reason, "We couldn't generate suggestions for this resume. Try again."));
    } finally {
      setGenerating(false);
    }
  }

  async function decide(item: ImprovementSuggestion, decision: "accepted" | "rejected" | "pending") {
    if (decidingId) return;
    setDecidingId(item.id);
    setDecisionError("");
    try {
      const updated = await decideResumeSuggestion(item.id, decision);
      setSuggestions((current) =>
        current.map((row) =>
          row.id === item.id ? { ...row, ...updated, decision: updated?.decision ?? decision } : row,
        ),
      );
      setApplyError("");
    } catch (reason) {
      setDecisionError(readableError(reason, "We couldn't save that decision. Try again."));
    } finally {
      setDecidingId(null);
    }
  }

  async function applyAccepted() {
    if (!run || !accepted.length || applying || appliedVersion || load.kind !== "ready") return;
    setApplying(true);
    setApplyError("");
    setCompareError("");
    try {
      const result = await applyResumeImprovement(run.id);
      setAppliedVersion(result.resume_version);
      const originalVersionId = load.analysis.resume_version_id as string;
      try {
        const diff = await compareResumeVersions(originalVersionId, result.resume_version.id);
        setComparison(diff);
      } catch (reason) {
        setCompareError(readableError(reason, "The new version was created, but the comparison could not be loaded."));
      }
      requestAnimationFrame(() => compareRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    } catch (reason) {
      setApplyError(readableError(reason, "We couldn't apply the accepted changes. Try again."));
    } finally {
      setApplying(false);
    }
  }

  async function downloadExport(format: "pdf" | "docx") {
    if (!appliedVersion || exports[format].state === "working") return;
    setExports((current) => ({ ...current, [format]: { state: "working" } }));
    try {
      const created = await createResumeExport(appliedVersion.id, format);
      const download = await getResumeExportDownload(created.id);
      if (!download.download_url) throw new Error("The download link could not be created.");
      setExports((current) => ({ ...current, [format]: { state: "done", url: download.download_url } }));
      const anchor = document.createElement("a");
      anchor.href = download.download_url;
      anchor.download = `resume-v${appliedVersion.version_number}.${format}`;
      anchor.target = "_blank";
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (reason) {
      setExports((current) => ({
        ...current,
        [format]: {
          state: "error",
          message: readableError(reason, `The ${format.toUpperCase()} export could not be created.`),
        },
      }));
    }
  }

  const backToReport = `/resume-analysis/report/${encodeURIComponent(id)}`;

  if (load.kind === "loading") {
    return (
      <div className="ri-page" aria-busy="true" data-workspace-loading>
        <div className="ri-topbar">
          <Link href={backToReport} className="ri-back"><CopilotIcon name="back" size={16} /> Back to report</Link>
        </div>
        <h1>Resume improvement</h1>
        <p className="ri-muted" role="status">Opening resume improvement…</p>
        <div className="ri-skeleton" aria-hidden="true"><span /><span /></div>
      </div>
    );
  }

  if (load.kind === "error") {
    return (
      <div className="ri-page">
        <div className="ri-topbar">
          <Link href={backToReport} className="ri-back"><CopilotIcon name="back" size={16} /> Back to report</Link>
        </div>
        <h1>Resume improvement unavailable</h1>
        <p role="alert" className="ri-alert"><CopilotIcon name="alert" size={18} /> {load.message}</p>
        <div className="ri-actions"><Button onClick={retry}>Try again</Button></div>
      </div>
    );
  }

  if (load.kind === "unavailable") {
    return (
      <div className="ri-page">
        <div className="ri-topbar">
          <Link href={backToReport} className="ri-back"><CopilotIcon name="back" size={16} /> Back to report</Link>
          <Link href="/resume-analysis" className="ri-back">Resume history</Link>
        </div>
        <header className="ri-header">
          <h1>{load.title}</h1>
          <p className="ri-muted">{load.message}</p>
        </header>
        <div className="ri-card">
          <h2>Your original resume is unchanged</h2>
          <p className="ri-muted">Improvement only ever creates a new version after you accept suggestions. Nothing on this screen changes saved scores or resume history.</p>
          <div className="ri-actions">
            <Link className="wb-button wb-button-secondary" href={backToReport}>Return to report</Link>
            <Link className="wb-button wb-button-secondary" href="/resume-analysis">Resume history</Link>
          </div>
        </div>
      </div>
    );
  }

  const { analysis, version, sections } = load;
  const sourceName = version?.original_filename || analysis.parsed_inputs?.resume?.filename || analysis.resume?.original_filename || "Confirmed resume";
  const versionNumber = version?.version_number ?? analysis.resume?.version_number;
  const changedRows = comparison?.changes.filter((row) => row.status !== "unchanged") ?? [];
  const showEmptyState = suggestions.length === 0 && (Boolean(run) || Boolean(emptyMessage));

  return (
    <div className="ri-page">
      <div className="ri-topbar">
        <Link href={backToReport} className="ri-back"><CopilotIcon name="back" size={16} /> Back to report</Link>
        <Link href="/resume-analysis" className="ri-back">Resume history</Link>
      </div>

      <header className="ri-header">
        <p className="ri-kicker"><CopilotIcon name="improve" size={16} /> Resume improvement</p>
        <h1>Strengthen your resume, line by line.</h1>
        <p className="ri-muted">Review evidence-grounded wording changes for confirmed resume lines. Accept only the changes you agree with. Your original resume stays intact.</p>
      </header>

      <section className="ri-card" aria-labelledby="ri-source-title">
        <div className="ri-card-head">
          <h2 id="ri-source-title">Confirmed source</h2>
          <span className="ri-chip"><CopilotIcon name="evidence" size={16} /> Analysis report</span>
        </div>
        <dl className="ri-source-grid">
          <div><dt>Resume</dt><dd>{sourceName}{versionNumber != null ? ` / version ${versionNumber}` : ""}</dd></div>
          <div><dt>Report</dt><dd><Link href={backToReport}>Open the analysis report</Link></dd></div>
        </dl>
        <p className="ri-note"><CopilotIcon name="privacy" size={16} /> Only confirmed lines from this resume version are used. Live ATS scores are never changed by this workflow.</p>
      </section>

      {!run && !showEmptyState && (
        <section className="ri-card" aria-labelledby="ri-sections-title">
          <h2 id="ri-sections-title">1. Choose sections to review</h2>
          <p className="ri-muted">Pick up to {MAX_SECTIONS} sections. Small selections give clearer, faster suggestions.</p>
          <fieldset className="ri-sections">
            <legend className="ri-sr">Resume sections</legend>
            {sections.map((key) => {
              const checked = selected.includes(key);
              const disable = !checked && selected.length >= MAX_SECTIONS;
              return (
                <label key={key} className={`ri-check${checked ? " is-checked" : ""}${disable ? " is-disabled" : ""}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disable || generating}
                    onChange={() => toggleSection(key)}
                  />
                  <span>{sectionLabel(key)}</span>
                </label>
              );
            })}
          </fieldset>
          {generateError && (
            <p role="alert" className="ri-alert"><CopilotIcon name="alert" size={18} /> {generateError}</p>
          )}
          <div className="ri-actions">
            <Button onClick={() => void startImprovement()} disabled={generating || selected.length === 0}>
              {generating ? "Preparing suggestions…" : "Start resume improvement"}
            </Button>
            <span className="ri-muted ri-small">{selected.length} of {MAX_SECTIONS} sections selected</span>
          </div>
          {generating && (
            <p className="ri-muted" role="status">Checking the confirmed lines against the report evidence…</p>
          )}
        </section>
      )}

      {showEmptyState && (
        <section className="ri-card" aria-labelledby="ri-empty-title">
          <h2 id="ri-empty-title">No suggestions to review</h2>
          <p className="ri-muted" role="status">{emptyMessage || DEFAULT_EMPTY_IMPROVEMENT_MESSAGE}</p>
          <div className="ri-actions">
            <Button variant="secondary" onClick={() => { setRun(null); setSuggestions([]); setEmptyMessage(""); }}>
              Try different sections
            </Button>
            <Link className="ri-back" href={backToReport}>Back to report</Link>
          </div>
        </section>
      )}

      {run && suggestions.length > 0 && (
        <>
          <section className="ri-summary" aria-label="Suggestion summary">
            <div>
              <p className="ri-kicker">2. Review suggestions</p>
              <p className="ri-muted ri-small">
                {suggestions.length} suggestions / {accepted.length} accepted / {rejectedCount} rejected / {pendingCount} pending
              </p>
            </div>
            <div className="ri-actions">
              <Button
                onClick={() => void applyAccepted()}
                disabled={!accepted.length || applying || Boolean(appliedVersion)}
              >
                {applying ? "Applying changes…" : appliedVersion ? "Changes applied" : `Apply ${accepted.length || ""} accepted to a new version`.replace("  ", " ")}
              </Button>
            </div>
          </section>

          {decisionError && (
            <p role="alert" className="ri-alert"><CopilotIcon name="alert" size={18} /> {decisionError}</p>
          )}
          {applyError && (
            <p role="alert" className="ri-alert"><CopilotIcon name="alert" size={18} /> {applyError}</p>
          )}

          {accepted.length > 0 && !appliedVersion && (
            <section className="ri-card ri-accepted" aria-labelledby="ri-accepted-title">
              <h2 id="ri-accepted-title">Accepted modifications ({accepted.length})</h2>
              <ul className="ri-accepted-list">
                {accepted.map((item) => (
                  <li key={item.id}>
                    <strong>{sectionLabel(item.section_key)}</strong>
                    <span>{item.original_text}</span>
                    <CopilotIcon name="go" size={16} />
                    <span>{item.candidate_text || item.suggested_text}</span>
                  </li>
                ))}
              </ul>
              <p className="ri-note"><CopilotIcon name="save" size={16} /> Applying creates a new resume version. The original version stays saved and unchanged.</p>
            </section>
          )}

          <ol className="ri-list">
            {suggestions.map((item, index) => {
              const decision = item.decision || "pending";
              const busy = decidingId === item.id;
              const locked = Boolean(appliedVersion);
              return (
                <li key={item.id} className="ri-card ri-suggestion" data-decision={decision}>
                  <div className="ri-card-head">
                    <div>
                      <p className="ri-kicker">Suggestion {String(index + 1).padStart(2, "0")} / {sectionLabel(item.section_key)}</p>
                      <h2>{suggestionTypeLabel(item.suggestion_type || "rewrite")}</h2>
                    </div>
                    <span className="ri-chip" data-tone={item.validation_status === "passed" ? "ok" : "warn"}>
                      {item.validation_status === "passed" ? "Evidence checked" : "Review carefully"}
                    </span>
                  </div>

                  <div className="ri-compare">
                    <div>
                      <h3>Original</h3>
                      <p>{item.original_text}</p>
                    </div>
                    <div>
                      <h3>Proposed</h3>
                      <p>{item.candidate_text || item.suggested_text}</p>
                    </div>
                  </div>

                  <div className="ri-reason">
                    <h3>Why this change</h3>
                    <p>{item.reason}</p>
                  </div>

                  <div className="ri-evidence">
                    <h3><CopilotIcon name="evidence" size={16} /> Supporting evidence</h3>
                    {Array.isArray(item.evidence_references) && item.evidence_references.length ? (
                      <ul>
                        {item.evidence_references.map((ref) => <li key={ref}>{ref}</li>)}
                      </ul>
                    ) : <p className="ri-muted">No source references were recorded.</p>}
                    {Array.isArray(item.validation_issues) && item.validation_issues.length > 0 && (
                      <p className="ri-small ri-muted">Checks: {item.validation_issues.join(", ")}</p>
                    )}
                  </div>

                  <div className="ri-decision-row">
                    <span className="ri-decision" data-decision={decision}>
                      {decision === "accepted" ? "Accepted" : decision === "rejected" ? "Rejected" : decision === "edited" ? "Edited" : "Pending"}
                    </span>
                    <div className="ri-actions">
                      {decision === "pending" ? (
                        <>
                          <Button
                            variant="secondary"
                            disabled={busy || locked}
                            aria-label={`Accept suggestion ${index + 1}`}
                            onClick={() => void decide(item, "accepted")}
                          >
                            <CopilotIcon name="check" size={16} /> Accept
                          </Button>
                          <Button
                            variant="secondary"
                            disabled={busy || locked}
                            aria-label={`Reject suggestion ${index + 1}`}
                            onClick={() => void decide(item, "rejected")}
                          >
                            <CopilotIcon name="reject" size={16} /> Reject
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="secondary"
                          disabled={busy || locked}
                          aria-label={`Undo decision for suggestion ${index + 1}`}
                          onClick={() => void decide(item, "pending")}
                        >
                          Undo decision
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}

      {appliedVersion && (
        <section ref={compareRef} className="ri-card ri-result" aria-labelledby="ri-result-title">
          <p role="status" className="ri-success">
            <CopilotIcon name="check" size={18} /> New version {appliedVersion.version_number} created. Your original resume is unchanged.
          </p>
          <h2 id="ri-result-title">3. Compare and download</h2>
          {compareError && (
            <p role="alert" className="ri-alert"><CopilotIcon name="alert" size={18} /> {compareError}</p>
          )}
          {comparison && (
            <>
              <p className="ri-muted ri-small">
                Original version {comparison.source_version.version_number} / revised version {comparison.target_version.version_number} / {changedRows.length} changed line{changedRows.length === 1 ? "" : "s"}
              </p>
              {changedRows.length ? (
                <div className="ri-diff">
                  {changedRows.map((row) => (
                    <article key={row.block_id} className="ri-diff-row" data-status={row.status}>
                      <header>
                        <strong>{sectionLabel(row.section_key)}</strong>
                        <span className="ri-chip">{row.status}</span>
                      </header>
                      {row.status !== "added" && <div><h3>Before</h3><p>{row.before}</p></div>}
                      {row.status !== "removed" && <div><h3>After</h3><p>{row.after}</p></div>}
                    </article>
                  ))}
                </div>
              ) : (
                <p className="ri-muted">No text differences were found between the two versions.</p>
              )}
            </>
          )}

          <div className="ri-export">
            <h3><CopilotIcon name="export" size={16} /> Download the revised resume</h3>
            <div className="ri-actions">
              {(["pdf", "docx"] as const).map((format) => {
                const item = exports[format];
                return (
                  <div key={format} className="ri-export-item">
                    <Button
                      variant="secondary"
                      disabled={item.state === "working"}
                      onClick={() => void downloadExport(format)}
                    >
                      <CopilotIcon name="export" size={16} /> {item.state === "working" ? `Creating ${format.toUpperCase()}…` : `Download ${format.toUpperCase()}`}
                    </Button>
                    {item.state === "done" && item.url && (
                      <a href={item.url} target="_blank" rel="noopener noreferrer" className="ri-back">
                        Open saved {format.toUpperCase()}
                      </a>
                    )}
                    {item.state === "error" && (
                      <span role="alert" className="ri-export-error">{item.message || `${format.toUpperCase()} export failed.`}</span>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="ri-note"><CopilotIcon name="check" size={16} /> Exports use the new resume version only. The stored analysis score for the original report is not changed.</p>
          </div>

          <div className="ri-actions ri-end-actions">
            <Link className="wb-button wb-button-secondary" href={backToReport}>Return to report</Link>
            <Link className="wb-button wb-button-secondary" href="/resume-analysis">Back to resume history</Link>
          </div>
        </section>
      )}
    </div>
  );
}
