import { Link } from "@/shared/ui/router-link";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { CopilotIcon, type CopilotIconName } from "@/components/ui/copilot-icons";
import { InfoTip } from "@/shared/ui/info-tip";
import { CrossfadeLabel, SPRING_SNAP } from "@/components/ui/motion-system";
import { apiRequest, isAbortError } from "@/shared/lib/client";
import {
  commitLearningPlan,
  deleteLearningPath,
  generateLearningPath,
  getLearningCatalog,
  getLearningPath,
  listLearningPaths,
  previewLearningPlan,
} from "../learning.api";
import LoadingState from "@/components/ui/loading-state";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetClose,
  PageHeader,
  Surface,

  Skeleton,
  Button,
} from "@/shared/ui/workbench";
import { Badge, Progress } from "@/shared/ui/primitives";

import type {
  AtsAnalysis,
  GapSource,
  LearningCatalog,
  LearningItem,
  LearningPlanProposal,
  Path,
  Resource,
  ResourceProgressResponse,
} from "@/features/learning/learning.types";
import {
  applyHeartbeat,
  extractYoutubeVideoId,
  formatClock,
  isArticleResource,
  isExactVideo,
  isVideoResource,
  itemWatchPercent,
  resourceWatchPercent,
} from "@/features/learning/watch-progress";
import { YoutubeLessonPlayer, type LessonHeartbeat } from "@/features/learning/youtube-player";
import "@/features/learning/learning.css";

function ActiveTabMark({ id, active, sharedLayout = true }: { id: string; active: boolean; sharedLayout?: boolean }) {
  const reduced = useReducedMotion();
  if (!active) return null;
  if (!sharedLayout) {
    return (
      <motion.span
        className="lp-tab-indicator"
        aria-hidden="true"
        initial={reduced ? false : { opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={reduced ? { duration: 0 } : { duration: 0.16, ease: [0.2, 0, 0, 1] }}
      />
    );
  }
  return (
    <motion.span
      layoutId={id}
      className="lp-tab-indicator"
      aria-hidden="true"
      transition={reduced ? { duration: 0 } : { duration: 0.18, ease: [0.2, 0, 0, 1] }}
    />
  );
}

function pathStepCount(path: Path): number {
  if (typeof path.item_count === "number" && Number.isFinite(path.item_count)) {
    return path.item_count;
  }
  return (path.items || []).length;
}

function resourceBadgeLabel(resource: Resource) {
  if (!resource.url) return "Unavailable resource";
  const cls = (resource.resource_classification || "").toLowerCase();
  if (cls === "curated_reference") return "Curated reference";
  if (cls === "provider_video") return "Provider video";
  if (cls === "suggested_search") return "Suggested search";
  if (isExactVideo(resource)) return "Provider video";
  if (isVideoResource(resource)) return "Suggested search";
  if ((resource.resource_type || "").toLowerCase() === "docs_search") return "Curated reference";
  if (isArticleResource(resource)) return "Suggested search";
  if (!resource.resource_type) return "Unknown legacy provenance";
  return "Resource";
}

function resourceActionLabel(resource: Resource) {
  if (isExactVideo(resource)) return "Watch in path";
  if (isVideoResource(resource)) return "Browse video lessons";
  if ((resource.resource_type || "").toLowerCase() === "docs_search") return "Open documentation";
  if (isArticleResource(resource)) return "Browse articles";
  return "Open resource";
}

function isV3Path(path: Path): boolean {
  if (path.source_snapshot?.curriculum_version?.startsWith("lp-v3")) return true;
  return (path.items || []).some(
    (item) => Boolean(item.practice_task || item.self_check || (item.prerequisite_keys && item.prerequisite_keys.length)),
  );
}

function pathCreationLabel(path: Path): string {
  const mode = (path.creation_mode || "").toLowerCase();
  if (mode === "learn_skill") return "Skill goal";
  if (mode === "prepare_role") return "Role preparation";
  if (mode === "job_handoff") return "Job-context learning";
  if (mode === "ats_report") return "From resume check";
  if (path.source_snapshot?.role_title) return `From resume check / ${path.source_snapshot.role_title}`;
  return "Study plan";
}

function pathProgressSummary(path: Path): { isV3: boolean; percent: number; label: string; isComplete: boolean } {
  const v3 = isV3Path(path);
  const items = path.items || [];
  if (v3 && items.length > 0) {
    const done = items.filter((item) => item.status === "completed").length;
    const percent = Math.round((done / items.length) * 100);
    return {
      isV3: true,
      percent,
      label: `${done} of ${items.length} required topics complete`,
      isComplete: done === items.length,
    };
  }
  if (v3) {
    const percent = Math.round(path.progress_percentage || 0);
    return {
      isV3: true,
      percent,
      label: `${percent}% curriculum progress`,
      isComplete: path.status === "completed" || percent === 100,
    };
  }
  const watched = Math.round(path.watch_summary?.watched_percent ?? path.progress_percentage ?? 0);
  return {
    isV3: false,
    percent: watched,
    label: `Recorded activity progress: ${watched}%`,
    isComplete: path.status === "completed" || watched === 100,
  };
}

const GOAL_MODES: ReadonlyArray<{
  key: "ats_report" | "learn_skill" | "prepare_role" | "job_handoff";
  title: string;
  badge: string;
  icon: CopilotIconName;
}> = [
  { key: "ats_report", title: "Resume check", badge: "From gaps", icon: "scan" },
  { key: "learn_skill", title: "Learn a skill", badge: "Single skill", icon: "skills" },
  { key: "prepare_role", title: "Prepare a role", badge: "Target role", icon: "work" },
  { key: "job_handoff", title: "Job handoff", badge: "This job", icon: "jobs" },
];

function familiarPlaceholder(target: string): string {
  const tokens = new Set(
    target
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );
  const examples = ["Python", "SQL", "React"].filter((skill) => !tokens.has(skill.toLowerCase()));
  if (!examples.length) return "Skills you already know";
  return `e.g. ${examples.slice(0, 2).join(", ")}`;
}

function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function GapLabel({ source }: { source?: GapSource | null }) {
  if (!source?.gap_status) return null;
  if (source.gap_status === "foundation") return <span className="lp-reason">Foundation</span>;
  const priority = source.gap_priority === "required" ? "Required" : source.gap_priority === "preferred" ? "Preferred" : "";
  return <span className="lp-reason">{[priority, source.gap_status === "partial_match" ? "Partial evidence" : "Missing evidence", source.source_term].filter(Boolean).join(" · ")}</span>;
}

function ResumeGaps({ analysis }: { analysis: AtsAnalysis }) {
  const summary = analysis.summary;
  const partial = new Set(summary?.partial_terms ?? analysis.score_breakdown?.partial_terms ?? []);
  const required = new Set(summary?.critical_missing ?? []);
  const preferred = new Set(summary?.preferred_missing ?? []);
  const all = new Set([...(summary?.missing_terms ?? analysis.score_breakdown?.missing_terms ?? []), ...required, ...preferred]);
  const missing = [...all].filter(term => !partial.has(term));
  const groups = [
    { title: "Required", terms: missing.filter(term => required.has(term)) },
    { title: "Preferred", terms: missing.filter(term => preferred.has(term) && !required.has(term)) },
    { title: "Other missing terms", terms: missing.filter(term => !required.has(term) && !preferred.has(term)) },
    { title: "Partial evidence", terms: [...partial] },
  ];
  return <section className="lp-gap-map" aria-label="Resume evidence">
    <div className="lp-gap-heading">
      <h3>{analysisLabel(analysis)}</h3>
      <span className="lp-gap-actions">
        <InfoTip
          label="About resume gaps"
          content={missing.length || partial.size
            ? "These are gaps in resume evidence. Preview the topics and keep only what you want to practice."
            : "No gap terms are listed in this summary. Preview the saved evidence to check for topics."}
        />
        <Link href={`/resume-analysis/report/${encodeURIComponent(analysis.id)}`}>View report</Link>
      </span>
    </div>
    <p>{analysis.resume?.title || "Resume"} · {formatDate(analysis.completed_at || analysis.created_at)}</p>
    {groups.map(group => group.terms.length > 0 && <div className="lp-gap-group" key={group.title}>
      <strong>{group.title} ({group.terms.length})</strong>
      <ul>{group.terms.map(term => <li key={term}>{term}</li>)}</ul>
    </div>)}
    {missing.length || partial.size ? null : <p role="status">No gap terms listed.</p>}
  </section>;
}

function analysisLabel(analysis: AtsAnalysis): string {
  const role =
    analysis.job_description?.role_title ||
    analysis.job_description?.title ||
    "Job description";
  const company = analysis.job_description?.company;
  return company ? `${role} / ${company}` : role;
}

function pathForAnalysis(paths: Path[], analysisId: string): Path | undefined {
  return paths.find(
    (path) => path.source_type === "ats_analysis" && String(path.source_id || "") === String(analysisId),
  );
}

function pickResumePoint(path: Path): { itemId: string; resourceId: string } {
  const items = path.items || [];
  const lastItem = String(path.watch_summary?.last_item_id || "");
  const lastResource = String(path.watch_summary?.last_resource_id || "");
  if (lastItem && items.some((item) => item.id === lastItem)) {
    return { itemId: lastItem, resourceId: lastResource };
  }
  const curriculum = isV3Path(path);
  const incomplete = items.find(item => item.status !== "completed" && (curriculum || itemWatchPercent(item) < 90)) || items[0];
  if (!incomplete) return { itemId: "", resourceId: "" };
  const resources = incomplete.learning_resources || [];
  const resource =
    resources.find((row) => isExactVideo(row) && resourceWatchPercent(row) < 90) ||
    resources.find(isExactVideo) ||
    resources[0];
  return { itemId: incomplete.id, resourceId: resource?.id || "" };
}

function applyResourceToPath(
  path: Path,
  resourceId: string,
  patch: Partial<Resource>,
  extras?: { progress_percentage?: number; item_status?: LearningItem["status"]; item_watch_percent?: number; watch_summary?: Path["watch_summary"] },
): Path {
  const items = (path.items || []).map((item) => {
    const owns = (item.learning_resources || []).some((resource) => resource.id === resourceId);
    const resources = (item.learning_resources || []).map((resource) =>
      resource.id === resourceId ? { ...resource, ...patch } : resource,
    );
    const nextItem = { ...item, learning_resources: resources };
    const watch =
      owns && extras?.item_watch_percent != null ? extras.item_watch_percent : itemWatchPercent(nextItem);
    return {
      ...nextItem,
      watch_percent: watch,
      status:
        owns && extras?.item_status
          ? extras.item_status
          : watch >= 90
            ? "completed"
            : watch > 0
              ? "in_progress"
              : item.status,
    };
  });
  const progress =
    extras?.progress_percentage ??
    (items.length ? Math.round(items.reduce((sum, item) => sum + itemWatchPercent(item), 0) / items.length) : 0);
  return {
    ...path,
    items,
    progress_percentage: progress,
    watch_summary: extras?.watch_summary || path.watch_summary,
    status: progress === 100 && items.length ? "completed" : "active",
  };
}

function DeletePathDialog({ title, busy, onDelete, compact = false }: {
  title: string;
  busy: boolean;
  onDelete: () => Promise<void>;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={(value) => { if (!busy) setOpen(value); }}>
      <SheetTrigger asChild>
        <Button variant="destructive" disabled={busy} aria-label={compact ? "Delete learning path " + title : "Delete path"}>
          <CopilotIcon name="trash" size={17} />
          {compact ? "Delete" : "Delete path"}
        </Button>
      </SheetTrigger>
      <SheetContent className="lp-confirm" title="Delete this path?" aria-describedby={undefined} showHandle={false}>
        <p>Deleting “{title}” permanently removes its steps, lessons and progress history.</p>
        <div className="lp-chip-row">
          <SheetClose asChild><Button disabled={busy}>Keep path</Button></SheetClose>
          <Button variant="destructive" disabled={busy} onClick={async () => {
            await onDelete();
            setOpen(false);
          }}>
            <CrossfadeLabel value={busy ? "Deleting…" : "Delete permanently"} labels={["Delete permanently", "Deleting…"]} />
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function LearningHome() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const handoffAnalysisId = searchParams.get("source_analysis_id") || "";
  const handoffJobId = searchParams.get("job_id") || "";

  const [paths, setPaths] = useState<Path[]>([]);
  const [analyses, setAnalyses] = useState<AtsAnalysis[]>([]);
  const [catalog, setCatalog] = useState<LearningCatalog | null>(null);
  const [creationMode, setCreationMode] = useState<"learn_skill" | "prepare_role" | "ats_report" | "job_handoff">(
    handoffJobId ? "job_handoff" : handoffAnalysisId ? "ats_report" : "learn_skill",
  );
  const [skillQuery, setSkillQuery] = useState("fastapi");
  const [roleId, setRoleId] = useState("backend-engineer");
  const [startingLevel, setStartingLevel] = useState<"beginner" | "intermediate" | "experienced">("beginner");
  const [knownSkillsInput, setKnownSkillsInput] = useState("");
  const [proposal, setProposal] = useState<LearningPlanProposal | null>(null);
  const [selectedTopics, setSelectedTopics] = useState<string[]>([]);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [libraryView, setLibraryView] = useState<"all" | "active" | "completed">("all");
  const previewVersion = useRef(0);

  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      listLearningPaths<Path>(),
      apiRequest<AtsAnalysis[]>("/ats-analyses"),
      getLearningCatalog<LearningCatalog>().catch(() => null),
    ])
      .then(([pathRows, analysisRows, cat]) => {
        if (!active) return;
        const nextPaths = Array.isArray(pathRows) ? pathRows : [];
        const nextAnalyses = (Array.isArray(analysisRows) ? analysisRows : []).filter(
          (row) => (row.status || "").toLowerCase() === "completed",
        );
        setError("");
        setPaths(nextPaths);
        setAnalyses(nextAnalyses);
        if (!handoffJobId && nextAnalyses.length) setCreationMode("ats_report");
        if (cat && Array.isArray(cat.skills)) {
          setCatalog(cat);
          if (cat.skills.length) setSkillQuery(cat.skills[0].skill_id);
          if (cat.role_templates?.length) setRoleId(cat.role_templates[0].template_id);
        }
        setSelectedId((current) => {
          if (handoffAnalysisId && nextAnalyses.some((row) => row.id === handoffAnalysisId)) return handoffAnalysisId;
          if (current && nextAnalyses.some((row) => row.id === current)) return current;
          return handoffAnalysisId ? "" : nextAnalyses[0]?.id || "";
        });
      })
      .catch((reason: Error) => {
        if (active) setError(reason.message || "Could not load learning paths.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [handoffAnalysisId, handoffJobId]);

  const selected = analyses.find((row) => row.id === selectedId) || null;
  const existingForSelected = selected ? pathForAnalysis(paths, selected.id) : undefined;

  // Never offer to save a preview for inputs that have since changed.
  useEffect(() => {
    previewVersion.current++;
    setProposal(null);
    setPreviewBusy(false);
  }, [creationMode, skillQuery, roleId, startingLevel, knownSkillsInput, selectedId, handoffJobId]);

  const currentReportAvailable = !handoffAnalysisId || analyses.some(row => row.id === handoffAnalysisId);
  const customized = proposal?.topics.some(topic => !selectedTopics.includes(topic.topic_key));
  async function runPreview(selection?: string[]) {
    const version = ++previewVersion.current;
    setProposal(null);
    setPreviewBusy(true);
    setError("");
    try {
      const known = knownSkillsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const result = await previewLearningPlan<LearningPlanProposal>({
        selected_topics: selection,
        mode: creationMode,
        starting_level: startingLevel,
        skill_query: creationMode === "learn_skill" ? skillQuery : undefined,
        role_id: creationMode === "prepare_role" ? roleId : undefined,
        source_analysis_id: creationMode === "ats_report" && selectedId ? selectedId : undefined,
        job_id: creationMode === "job_handoff" && handoffJobId ? handoffJobId : undefined,
        known_skills: known,
      });
      if (version !== previewVersion.current) return;
      setProposal(result);
      setSelectedTopics((result.topics || []).map((t) => t.topic_key));
    } catch (reason) {
      if (version !== previewVersion.current) return;
      setError((reason as Error).message || "Could not preview curriculum plan.");
    } finally {
      if (version === previewVersion.current) setPreviewBusy(false);
    }
  }

  async function confirmProposal() {
    if (!proposal || !proposal.supported) return;
    setBusy(true);
    setError("");
    try {
      const known = knownSkillsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await commitLearningPlan<Path>({
        mode: creationMode,
        starting_level: startingLevel,
        skill_query: creationMode === "learn_skill" ? skillQuery : undefined,
        role_id: creationMode === "prepare_role" ? roleId : undefined,
        source_analysis_id: creationMode === "ats_report" && selectedId ? selectedId : undefined,
        job_id: creationMode === "job_handoff" && handoffJobId ? handoffJobId : undefined,
        known_skills: known,
        selected_topics: selectedTopics.length ? selectedTopics : undefined,
        expected_proposal_fingerprint: proposal.proposal_fingerprint,
      });
      setProposal(null);
      setPaths((current) => [created, ...current.filter((row) => row.id !== created.id)]);
      navigate(`/learning/${created.id}`);
    } catch (reason) {
      setError((reason as Error).message || "Could not save curriculum plan.");
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    if (!selectedId) {
      setError("Choose a finished resume check first. Lessons use only the missing words from that check.");
      return;
    }
    if (existingForSelected) {
      navigate(`/learning/${existingForSelected.id}`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const created = await generateLearningPath<Path>(selectedId);
      setPaths((current) => [created, ...current.filter((row) => row.id !== created.id)]);
      navigate(`/learning/${created.id}`);
    } catch (reason) {
      setError((reason as Error).message || "Could not build a study plan from that resume check.");
    } finally {
      setBusy(false);
    }
  }

  async function deletePath(path: Path) {
    setDeletingId(path.id);
    setError("");
    try {
      await deleteLearningPath(path.id);
      setPaths((current) => current.filter((row) => row.id !== path.id));
    } catch (reason) {
      setError((reason as Error).message || "The learning path could not be deleted.");
    } finally {
      setDeletingId(null);
    }
  }

  const continuePath =
    paths.find((p) => !pathProgressSummary(p).isComplete) || paths[0] || null;
  const continueSummary = continuePath ? pathProgressSummary(continuePath) : null;
  const continueNextItem = continuePath
    ? (continuePath.items || []).find((it) => it.status !== "completed") || (continuePath.items || [])[0]
    : undefined;
  const activePaths = paths.filter((p) => !pathProgressSummary(p).isComplete);
  const completedPaths = paths.filter((p) => pathProgressSummary(p).isComplete);

  const visiblePaths = libraryView === "active" ? activePaths
    : libraryView === "completed" ? completedPaths : [...activePaths, ...completedPaths];

  return (
    <div className="lp-page lp-home">
      <PageHeader
        title="Learning"
        description="Turn missing resume evidence into a focused practice plan."
        actions={!loading && paths.length > 0 ? (
          <div className="lp-home-actions">
            <a href="#lp-paths-heading">My paths</a>
            <Button onClick={() => document.getElementById("lp-goal-heading")?.focus()}>New learning goal</Button>
          </div>
        ) : undefined}
      />

      {error ? (
        <div className="wb-notice wb-notice-error" role="alert">
          <p style={{ margin: 0 }}>{error}</p>
        </div>
      ) : null}

      {busy ? <LoadingState label="Building your learning path" variant="Drive" /> : null}

      {loading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Skeleton height={88} />
          <Skeleton height={160} />
        </div>
      ) : (
        <>
          <section aria-labelledby="lp-goal-heading">
            <div className="lp-section-header">
              <div>
                <h2 tabIndex={-1} id="lp-goal-heading" className="lp-section-title">
                  Plan your next lessons
                </h2>
              </div>
            </div>

            <Surface className="lp-builder">
              <div className="lp-chip-row lp-modes" role="group" aria-label="Learning goal mode">
                {GOAL_MODES.filter((mode) => mode.key !== "job_handoff" || handoffJobId).map((mode) => (
                  <Button
                    key={mode.key}
                    className="lp-mode-card"
                    aria-pressed={creationMode === mode.key}
                    variant={creationMode === mode.key ? "primary" : "secondary"}
                    onClick={() => {
                      setCreationMode(mode.key);
                      setProposal(null);
                    }}
                  >
                    <ActiveTabMark id="lp-goal-mode" active={creationMode === mode.key} sharedLayout={false} />
                    <span className="lp-mode-face">
                      <span className="lp-mode-title">
                        <CopilotIcon name={mode.icon} size={18} />
                        {mode.title}
                      </span>
                      <span className="lp-mode-badge">{mode.badge}</span>
                    </span>
                  </Button>
                ))}
              </div>

              {creationMode === "ats_report" && !currentReportAvailable && !selectedId && (
                <p role="status">That report is unavailable. Select a completed resume check to continue.</p>
              )}
              {creationMode === "ats_report" && selected && <ResumeGaps analysis={selected} />}
              <div className="lp-planner-grid">
                {creationMode === "learn_skill" ? (
                  <label className="lp-field">
                    <span>Target skill</span>
                    <select
                      className="lp-select"
                      aria-label="Target skill"
                      value={skillQuery}
                      onChange={(e) => setSkillQuery(e.target.value)}
                    >
                      {(catalog?.skills?.length
                        ? catalog.skills
                        : [
                            { skill_id: "fastapi", canonical_name: "FastAPI" },
                            { skill_id: "postgresql", canonical_name: "PostgreSQL" },
                            { skill_id: "python-core", canonical_name: "Python" },
                            { skill_id: "react", canonical_name: "React" },
                            { skill_id: "rag-pipelines", canonical_name: "RAG Pipelines" },
                          ]
                      ).map((sk) => (
                        <option key={sk.skill_id} value={sk.skill_id}>
                          {sk.canonical_name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {creationMode === "prepare_role" ? (
                  <label className="lp-field">
                    <span>Role template</span>
                    <select
                      className="lp-select"
                      aria-label="Role template"
                      value={roleId}
                      onChange={(e) => setRoleId(e.target.value)}
                    >
                      {(catalog?.role_templates?.length
                        ? catalog.role_templates
                        : [
                            { template_id: "backend-engineer", title: "Backend Engineer Foundations" },
                            { template_id: "python-developer", title: "Python Application & Testing" },
                            { template_id: "genai-engineer", title: "Generative AI Engineering" },
                            { template_id: "ml-engineer", title: "Machine Learning Engineering" },
                            { template_id: "frontend-engineer", title: "Frontend UI & Accessibility" },
                            { template_id: "data-engineer", title: "Data & SQL Engineering" },
                          ]
                      ).map((tpl) => (
                        <option key={tpl.template_id} value={tpl.template_id}>
                          {tpl.title}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {creationMode === "ats_report" && (analyses.length ? (
                  <label className="lp-field">
                    <span>Resume check</span>
                    <select className="lp-select" value={selectedId} onChange={event => setSelectedId(event.target.value)}>
                      {!selectedId && <option value="">Choose an available report</option>}
                      {analyses.map(row => <option key={row.id} value={row.id}>{analysisLabel(row)} · {formatDate(row.completed_at || row.created_at)}</option>)}
                    </select>
                  </label>
                ) : (
                  <div className="lp-field lp-resume-empty">
                    <span>Resume check</span>
                    <p style={{ margin: 0, fontSize: 13.5, color: "var(--ink-2)" }}>
                      No completed resume checks yet. Run a check first to build a plan from your missing skills.
                    </p>
                    <div>
                      <Link className="wb-button wb-button-primary" href="/resume-analysis?tab=upload" style={{ minHeight: 44 }}>
                        Run a resume check
                      </Link>
                    </div>
                  </div>
                ))}
                <label className="lp-field">
                  <span>Starting level</span>
                  <select
                    className="lp-select"
                    aria-label="Starting level"
                    value={startingLevel}
                    onChange={(e) => setStartingLevel(e.target.value as "beginner" | "intermediate" | "experienced")}
                  >
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="experienced">Experienced</option>
                  </select>
                </label>
                <label className="lp-field">
                  <span>Familiar foundations (optional)</span>
                  <input
                    className="lp-input"
                    type="text"
                    aria-label="Familiar foundations"
                    placeholder={familiarPlaceholder(
                      `${skillQuery} ${
                        (catalog?.skills || []).find((skill) => skill.skill_id === skillQuery)?.canonical_name || ""
                      }`,
                    )}
                    value={knownSkillsInput}
                    onChange={(e) => setKnownSkillsInput(e.target.value)}
                  />
                </label>
              </div>

              <div className="lp-chip-row">
                <Button variant="primary" disabled={previewBusy || busy || (creationMode === "ats_report" && !selectedId)} onClick={() => void runPreview()}>
                  <CrossfadeLabel
                    value={previewBusy ? "Preparing preview…" : "Preview curriculum"}
                    labels={["Preview curriculum", "Preparing preview…"]}
                  />
                </Button>
                {creationMode === "ats_report" && selectedId && (
                  <Button variant="ghost" disabled={busy || previewBusy || Boolean(deletingId)} onClick={() => void generate()}>
                    {existingForSelected ? "Open linked plan" : "Build directly"}
                  </Button>
                )}
              </div>

              {proposal ? (
                <div className="lp-preview-panel">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <strong style={{ fontSize: 16, color: "var(--ink)" }}>{proposal.title}</strong>
                      <p style={{ margin: "4px 0 0 0", fontSize: 13.5, color: "var(--ink-2)" }}>{proposal.goal_summary}</p>
                    </div>
                    <Badge variant="secondary">{proposal.topics.length} {proposal.topics.length === 1 ? "topic" : "topics"}</Badge>
                  </div>
                  {!proposal.supported || proposal.no_suggestions ? (
                    <p style={{ margin: 0, fontSize: 13.5, color: "var(--ink-2)" }}>
                      {proposal.message || "No learning suggestions needed for this selection."}
                    </p>
                  ) : (
                    <>
                      <p className="lp-plan-total" role="status">{selectedTopics.length} selected · {proposal.topics.reduce((total, topic) =>
                        total + (selectedTopics.includes(topic.topic_key) ? topic.estimated_minutes : 0), 0)} min estimated</p>
                      {customized && (
                        <div className="lp-review-note">
                          <span>Review before saving.</span>
                          <InfoTip
                            label="About required foundations"
                            content="Review your changes before saving. Required foundations may be added back."
                          />
                        </div>
                      )}
                      <ol className="lp-preview-list">
                        {proposal.topics.map((topic) => (
                          <li key={topic.topic_key} className="lp-preview-item">
                            <input
                              id={`lesson-${topic.position}`}
                              type="checkbox"
                              aria-label={topic.title}
                              checked={selectedTopics.includes(topic.topic_key)}
                              onChange={(e) =>
                                setSelectedTopics((cur) =>
                                  e.target.checked
                                    ? [...cur, topic.topic_key]
                                    : cur.filter((k) => k !== topic.topic_key),
                                )
                              }
                            />
                            <label htmlFor={`lesson-${topic.position}`}>
                              <GapLabel source={topic.metadata} />
                              {topic.domain === "unmapped" && <span className="lp-reason">Suggested search</span>}
                              <span className="lp-preview-title">
                                {topic.title}{" "}
                                <span style={{ fontWeight: 400, color: "var(--ink-3)", fontSize: 12.5 }}>
                                  (~{topic.estimated_minutes} min estimate)
                                </span>
                              </span>
                              <span className="lp-preview-meta">
                                {topic.objective}
                                {topic.prerequisite_keys.length
                                  ? ` / Suggested foundation: ${topic.prerequisite_keys.join(", ")}`
                                  : ""}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ol>
                      {(proposal.omitted_foundations || []).length > 0 ? (
                        <p className="lp-preview-note">
                          Omitted familiar foundations (not marked complete):{" "}
                          {(proposal.omitted_foundations || []).map((f) => f.skill_id).join(", ")}
                        </p>
                      ) : null}
                      {(proposal.excluded_constraints || []).length > 0 ? (
                        <p className="lp-preview-note">
                          Excluded non-learning constraints: {(proposal.excluded_constraints || []).join(", ")}
                        </p>
                      ) : null}
                      {(proposal.source_limitations || []).length > 0 ? (
                        <p className="lp-preview-note">
                          {(proposal.source_limitations || []).join(" ")}
                        </p>
                      ) : null}
                      <div className="lp-chip-row">
                        <Button variant="primary" disabled={busy || selectedTopics.length === 0}
                          onClick={() => customized ? void runPreview(selectedTopics) : void confirmProposal()}>
                          <CrossfadeLabel
                            value={busy ? "Saving plan…" : customized && selectedTopics.length ? "Review updated plan" : "Confirm & save plan"}
                            labels={["Saving plan…", "Review updated plan", "Confirm & save plan"]}
                          />
                        </Button>
                        <Button variant="ghost" onClick={() => setProposal(null)}>
                          Edit goal
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              ) : null}
            </Surface>
          </section>

          {continuePath && continueSummary ? (
            <section aria-labelledby="lp-continue-heading">
              <div className="lp-continue-card">
                <div style={{ minWidth: 0 }}>
                  <p id="lp-continue-heading" className="lp-continue-eyebrow">
                    {continueSummary.isComplete ? "Completed path" : "Continue learning"} / {pathCreationLabel(continuePath)}
                  </p>
                  <h2 className="lp-continue-title">{continuePath.title}</h2>
                  <p className="lp-continue-meta">
                    {continueSummary.label}
                    {!continueSummary.isComplete && continueNextItem ? ` · Next topic: ${continueNextItem.title}` : ""}
                  </p>
                </div>
                <svg viewBox="0 0 112 112" className="lp-dial" aria-label={`${continueSummary.percent}% progress`} role="img">
                  <circle cx="56" cy="56" r="48" stroke="var(--wb-divider)" fill="none" strokeWidth="8" />
                  <circle cx="56" cy="56" r="48" stroke="var(--wb-action)" fill="none" strokeWidth="8"
                    pathLength="100" strokeDasharray={`${continueSummary.percent} 100`} transform="rotate(-90 56 56)" />
                  <text className="lp-percent" x="56" y="64" textAnchor="middle" fill="var(--wb-text)">{continueSummary.percent}%</text>
                </svg>
                <div className="lp-continue-actions">
                  <Link className="ui-button" href={`/learning/${continuePath.id}`}>
                    <CrossfadeLabel
                      value={continueSummary.isComplete ? "Review path" : "Continue learning"}
                      labels={["Review path", "Continue learning"]}
                    />
                  </Link>
                </div>
              </div>
            </section>
          ) : null}


          <section aria-labelledby="lp-paths-heading">
            <div className="lp-section-header">
              <h2 id="lp-paths-heading" className="lp-section-title">
                {paths.length > 0 ? "Your saved learning paths" : "My paths"}
              </h2>
              {paths.length > 0 ? (
                <div className="lp-chip-row lp-library-tabs" role="group" aria-label="Filter learning paths">
                  {(["all", "active", "completed"] as const).map(view => (
                    <Button variant="ghost" key={view} aria-pressed={libraryView === view} onClick={() => setLibraryView(view)}>
                      <ActiveTabMark id="lp-library-filter" active={libraryView === view} />
                      <span className="lp-tab-label">
                        {view === "all" ? <>All (<span className="lp-count">{paths.length}</span>)</>
                          : view === "active" ? <>Active (<span className="lp-count">{activePaths.length}</span>)</>
                          : <>Completed (<span className="lp-count">{completedPaths.length}</span>)</>}
                      </span>
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>

            {paths.length === 0 ? (
              <div className="lp-empty" role="status">
                <p style={{ margin: 0 }}>
                  No learning paths saved yet. Choose a mode above and preview a curriculum to save your first path.
                </p>
              </div>
            ) : !visiblePaths.length ? <p role="status">No {libraryView} paths yet.</p> : (
              <div className="lp-path-list">
                {visiblePaths.map((path) => {
                  const steps = pathStepCount(path);
                  const summary = pathProgressSummary(path);
                  return (
                    <Surface key={path.id} className="lp-path-card">
                      <div className="lp-path-head">
                        <div style={{ flex: "1 1 280px", minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
                            <h3 className="lp-path-title">{path.title}</h3>
                            <CrossfadeLabel
                              className={`lp-path-progress-pill ${summary.isComplete ? "lp-path-progress-pill--done" : ""}`}
                              value={summary.isComplete ? "done" : "pct"}
                              items={[
                                { id: "pct", label: <span className="lp-percent">{summary.percent}%</span> },
                                { id: "done", label: "Completed / 100%" },
                              ]}
                            />
                          </div>
                          <p style={{ fontSize: 13.5, color: "var(--ink-2)", margin: "0 0 8px 0" }}>
                            {pathCreationLabel(path)}
                            {path.source_snapshot?.role_title && path.creation_mode === "ats_report"
                              ? ` / ${path.source_snapshot.role_title}`
                              : ""}
                          </p>
                          <div className="lp-path-meta">
                            <span>{steps} {steps === 1 ? "topic" : "topics"}</span>
                            <span>{summary.label}</span>
                            {path.watch_summary?.last_resource_title ? (
                              <span>Last opened: {path.watch_summary.last_resource_title}</span>
                            ) : null}
                          </div>
                        </div>

                        <div className="lp-path-actions">
                          <Link className="wb-button wb-button-secondary" href={`/learning/${path.id}`}>
                            <CrossfadeLabel
                              value={summary.isComplete ? "Review path" : summary.percent > 0 ? "Continue" : "Open path"}
                              labels={["Review path", "Continue", "Open path"]}
                            />
                          </Link>
                          <DeletePathDialog compact title={path.title} busy={deletingId === path.id} onDelete={() => deletePath(path)} />
                        </div>
                      </div>
                    </Surface>
                  );
                })}
              </div>
            )}
          </section>

        </>
      )}
    </div>
  );
}

export function LearningPath({ pathId }: { pathId: string }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [path, setPath] = useState<Path | null>(null);
  const [error, setError] = useState("");
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [playerError, setPlayerError] = useState("");
  const [loadedVideo, setLoadedVideo] = useState<string | null>(null);
  const [mobileRoadmapOpen, setMobileRoadmapOpen] = useState(false);
  const lessonRef = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const persistTimer = useRef<number | null>(null);
  const pendingRef = useRef<{
    resourceId: string;
    position_seconds: number;
    duration_seconds: number | null;
    watched_ranges: number[][];
    progressGeneration: number;
  } | null>(null);
  const pathRef = useRef<Path | null>(null);

  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  const load = useCallback(() => {
    if (!pathId) {
      setPath(null);
      setError("Learning path not found.");
      return;
    }
    let cancelled = false;
    setPath(null);
    setError("");
    getLearningPath<Path>(pathId)
      .then((data) => {
        if (cancelled) return;
        setError("");
        setPath(data);
      })
      .catch((e: Error) => {
        if (cancelled || isAbortError(e)) return;
        setPath(null);
        setError(e.message || "The learning path could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [pathId]);

  useEffect(() => load(), [load]);

  const items = useMemo(() => path?.items || [], [path]);
  const resumePoint = useMemo(() => (path ? pickResumePoint(path) : { itemId: "", resourceId: "" }), [path]);
  const selectedItemId = searchParams.get("item") || resumePoint.itemId;
  const selectedResourceId = searchParams.get("resource") || resumePoint.resourceId;

  const selectedItem = useMemo(() => {
    if (!items.length) return null;
    return items.find((item) => item.id === selectedItemId) || items[0];
  }, [items, selectedItemId]);

  const selectedResource = useMemo(() => {
    const resources = selectedItem?.learning_resources || [];
    if (!resources.length) return null;
    return resources.find((row) => row.id === selectedResourceId) || resources.find(isExactVideo) || resources[0];
  }, [selectedItem, selectedResourceId]);

  useEffect(() => {
    if (!path) return;
    const nextItem = selectedItem?.id;
    const nextResource = selectedResource?.id;
    if (!nextItem) return;
    if (nextItem === searchParams.get("item") && (nextResource ?? null) === searchParams.get("resource")) return;
    const next = new URLSearchParams(searchParams);
    next.set("item", nextItem);
    if (nextResource) next.set("resource", nextResource);
    else next.delete("resource");
    setSearchParams(next, { replace: true });
  }, [path, selectedItem, selectedResource, searchParams, setSearchParams]);

  const flushWatch = useCallback(async () => {
    const pending = pendingRef.current;
    if (!pending) return;
    const hasProgress =
      pending.watched_ranges.length > 0 ||
      pending.position_seconds > 0 ||
      Boolean(pending.duration_seconds);
    if (!hasProgress) return;
    if (persistTimer.current != null) {
      window.clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    const ranges = pending.watched_ranges;
    if (pendingRef.current?.resourceId === pending.resourceId) {
      pendingRef.current = { ...pendingRef.current, watched_ranges: [] };
    }
    try {
      const result = await apiRequest<ResourceProgressResponse>(
        `/learning-paths/${pathId}/resources/${pending.resourceId}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            position_seconds: pending.position_seconds,
            duration_seconds: pending.duration_seconds,
            watched_ranges: ranges,
            progress_generation: pending.progressGeneration,
          }),
        },
      );
      setPath((current) =>
        current
          ? applyResourceToPath(current, pending.resourceId, result, {
              progress_percentage: result.progress_percentage,
              item_status: result.item_status,
              item_watch_percent: result.item_watch_percent,
              watch_summary: result.watch_summary,
            })
          : current,
      );
    } catch (reason) {
      const code = reason && typeof reason === "object" && "code" in reason ? String((reason as { code?: string }).code || "") : "";
      if (code === "stale_progress_update" || code === "progress_generation_mismatch") {
        if (pendingRef.current?.resourceId === pending.resourceId) pendingRef.current = null;
        setError("This watch update was older than the latest reset, so it was discarded.");
        return;
      }
      const latest = pendingRef.current;
      if (!latest || latest.resourceId === pending.resourceId) {
        pendingRef.current = {
          resourceId: pending.resourceId,
          position_seconds: latest?.position_seconds ?? pending.position_seconds,
          duration_seconds: latest?.duration_seconds ?? pending.duration_seconds,
          watched_ranges: [...ranges, ...(latest?.watched_ranges || [])],
          progressGeneration: latest?.progressGeneration ?? pending.progressGeneration,
        };
      }
      setError((reason as Error).message || "Watch progress could not be saved.");
    }
  }, [pathId]);

  const flushWatchRef = useRef(flushWatch);
  useEffect(() => {
    flushWatchRef.current = flushWatch;
  }, [flushWatch]);

  useEffect(() => {
    return () => {
      void flushWatchRef.current();
    };
  }, [pathId, selectedResource?.id]);

  function handleHeartbeat(resourceId: string, payload: LessonHeartbeat) {
    const live = (pathRef.current?.items || [])
      .flatMap((item) => item.learning_resources || [])
      .find((row) => row.id === resourceId);
    if (!live) return;
    const next = applyHeartbeat(
      live.watched_ranges,
      payload.range,
      payload.currentTime,
      payload.duration || live.duration_seconds || null,
    );
    setPath((current) =>
      current
        ? applyResourceToPath(current, resourceId, {
            ...next,
            last_watched_at: new Date().toISOString(),
          })
        : current,
    );
    const previous = pendingRef.current?.resourceId === resourceId ? pendingRef.current : null;
    pendingRef.current = {
      resourceId,
      position_seconds: next.position_seconds,
      duration_seconds: next.duration_seconds,
      watched_ranges: [...(previous?.watched_ranges || []), ...(payload.range ? [payload.range] : [])],
      progressGeneration: previous?.progressGeneration ?? Number(live.metadata?.progress_generation || 0),
    };
    if (persistTimer.current != null) window.clearTimeout(persistTimer.current);
    persistTimer.current = window.setTimeout(() => {
      persistTimer.current = null;
      void flushWatch();
    }, 2500);
    if (payload.ended) void flushWatch();
  }

  async function patchResource(resource: Resource, body: Record<string, unknown>) {
    setUpdatingId(resource.id);
    setError("");
    try {
      const result = await apiRequest<ResourceProgressResponse>(
        `/learning-paths/${pathId}/resources/${resource.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            ...body,
            progress_generation: Number(resource.metadata?.progress_generation || 0),
          }),
        },
      );
      setPath((current) =>
        current
          ? applyResourceToPath(current, resource.id, result, {
              progress_percentage: result.progress_percentage,
              item_status: result.item_status,
              item_watch_percent: result.item_watch_percent,
              watch_summary: result.watch_summary,
            })
          : current,
      );
    } catch (reason) {
      setError((reason as Error).message || "Progress could not be updated.");
    } finally {
      setUpdatingId(null);
    }
  }

  async function toggleItemField(
    item: LearningItem,
    patch: { practice_completed?: boolean; self_check_completed?: boolean; is_skipped?: boolean },
  ) {
    setUpdatingId(item.id);
    setError("");
    try {
      await apiRequest(`/learning-paths/${pathId}/items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setPath((current) =>
        current
          ? {
              ...current,
              items: (current.items || []).map((row) => (row.id === item.id ? { ...row, ...patch } : row)),
            }
          : current,
      );
      load();
    } catch (e) {
      setError((e as Error).message || "Topic activity could not be updated.");
    } finally {
      setUpdatingId(null);
    }
  }

  async function update(item: LearningItem, status: LearningItem["status"]) {
    setUpdatingId(item.id);
    setError("");
    try {
      const result = await apiRequest<{ progress_percentage?: number; status?: string }>(
        `/learning-paths/${pathId}/items/${item.id}`,
        { method: "PATCH", body: JSON.stringify({ status }) },
      );
      const nextStatus = (result.status as LearningItem["status"]) || status;
      const nextProgress =
        typeof result.progress_percentage === "number" ? result.progress_percentage : undefined;
      setPath((current) => {
        if (!current) return current;
        const nextItems = (current.items || []).map((row) =>
          row.id === item.id
            ? {
                ...row,
                status: nextStatus,
                learning_resources: (row.learning_resources || []).map((resource) =>
                  nextStatus === "completed"
                    ? { ...resource, watch_status: "completed" as const, watch_percent: 100 }
                    : resource,
                ),
              }
            : row,
        );
        const computed =
          nextProgress ??
          (nextItems.length
            ? Math.round(nextItems.reduce((sum, row) => sum + itemWatchPercent(row), 0) / nextItems.length)
            : 0);
        return {
          ...current,
          items: nextItems,
          progress_percentage: computed,
          item_count: nextItems.length,
          status: computed === 100 && nextItems.length ? "completed" : "active",
        };
      });
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUpdatingId(null);
    }
  }

  async function deletePath() {
    setDeleting(true);
    setError("");
    try {
      await deleteLearningPath(pathId);
      navigate("/learning");
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
    }
  }

  function selectLesson(item: LearningItem, resource?: Resource) {
    const next = new URLSearchParams(searchParams);
    next.set("item", item.id);
    if (resource?.id) next.set("resource", resource.id);
    else next.delete("resource");
    setSearchParams(next, { replace: true });
    setPlayerError("");
    setLoadedVideo(null);
    setMobileRoadmapOpen(false);
    if (!resource) requestAnimationFrame(() => lessonRef.current?.scrollIntoView({ block: "start" }));
  }

  const videoId = selectedResource
    ? extractYoutubeVideoId(selectedResource.url, selectedResource.metadata?.video_id)
    : null;
  const completed = items.filter((item) => itemWatchPercent(item) >= 90 || item.status === "completed").length;
  const pathSummary = path ? pathProgressSummary(path) : null;
  const lessonIndex = selectedItem ? items.indexOf(selectedItem) : -1;
  const overall = pathSummary?.percent ?? path?.progress_percentage ?? 0;
  const watchPercent = selectedResource ? resourceWatchPercent(selectedResource) : 0;

  function renderRoadmapContent() {
    if (!path) return null;
    return (
      <>
        <div className="lp-progress-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <p className="lp-summary-line">
              {pathSummary?.isV3 ? "Required topics" : "Recorded activity progress"}
            </p>
            <Badge variant={overall === 100 ? "default" : "secondary"}><span className="lp-percent">{overall}%</span></Badge>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink-2)" }}>
            {pathSummary?.label || `${completed}/${items.length || 0} steps complete`}
          </p>
          <Progress value={overall} label="Overall path progress" />
        </div>
        {path.source_snapshot ? (
          <div className="lp-source-card">
            <p className="lp-summary-line">{pathCreationLabel(path)}</p>
            <strong>{path.source_snapshot.role_title || path.source_snapshot.job_title || path.title}</strong>
            <p style={{ margin: "4px 0 0 0", fontSize: 13, color: "var(--ink-2)" }}>
              {path.source_snapshot.overall_score != null ? <>Score <span className="lp-percent">{path.source_snapshot.overall_score}%</span></> : "Deterministic plan"}
              {path.source_snapshot.missing_count ? ` / ${path.source_snapshot.missing_count} missing` : ""}
              {path.source_snapshot.resume_title ? ` / ${path.source_snapshot.resume_title}` : ""}
            </p>
          </div>
        ) : null}
        {items.length === 0 ? (
          <div className="lp-empty">
            <h2>No topics in this path</h2>
            <p>
              This path does not list any study topics yet. Return to Learning Path to create or preview another goal.
            </p>
          </div>
        ) : (
          <ol className="lp-step-list">
            {items.map((item, index) => {
              const percent = item.status === "completed" ? 100 : itemWatchPercent(item);
              const finished = item.status === "completed" || (!pathSummary?.isV3 && percent >= 90);
              const isSelected = item.id === selectedItem?.id;
              return (
                <li key={item.id} data-current={isSelected} data-finished={item.status === "completed"}>
                  <motion.button
                    type="button"
                    className={`lp-step${isSelected ? " is-active" : ""}${finished ? " is-done" : percent > 0 || item.status === "in_progress" ? " is-current" : ""}`}
                    aria-current={isSelected ? "step" : undefined}
                    onClick={() => selectLesson(item)}
                    style={{ position: "relative" }}
                    whileTap={reduced ? undefined : { scale: 0.98 }}
                    transition={SPRING_SNAP}
                  >
                    <span className="lp-step-top" style={{ position: "relative", zIndex: 1 }}>
                      <span className="lp-chip-row">
                        {finished ? (
                          <CopilotIcon name="check" size={17} />
                        ) : percent > 0 || item.status === "in_progress" ? (
                          <CopilotIcon name="play" size={17} />
                        ) : (
                          <CopilotIcon name="idle" size={17} />
                        )}
                        <span className="lp-step-title">{index + 1}. {item.title}</span>
                      </span>
                      <span className="lp-step-watch lp-percent">{percent}%</span>
                    </span>
                    {isSelected && item.prerequisite_keys?.length ? <span>Builds on {item.prerequisite_keys.join(", ")}</span> : null}
                    <span className="lp-mini-bar" style={{ position: "relative", zIndex: 1 }} aria-hidden>
                      <span style={{ transform: `scaleX(${percent / 100})` }} />
                    </span>
                  </motion.button>
                </li>
              );
            })}
          </ol>
        )}
      </>
    );
  }

  return (
    <div className="lp-page lp-reader">
      <header className="lp-masthead">
        <div>
          {path ? (
            <div className="lp-chip-row" style={{ marginBottom: 8 }}>
              <Badge variant="secondary">{pathCreationLabel(path)}</Badge>
              {pathSummary?.isComplete ? <Badge variant="default">Review path</Badge> : null}
            </div>
          ) : null}
          <h1 className="lp-title">{path?.title || "Path details"}</h1>
          <p className="lp-sub">
            {path?.description ||
              "Structured curriculum topics, curated official references, and self-guided practice."}
          </p>
        </div>
        <div className="lp-masthead-actions">
          <Link className="wb-button wb-button-secondary" href="/learning">
            All paths
          </Link>
          {path ? (
            <DeletePathDialog title={path.title} busy={deleting || Boolean(updatingId)} onDelete={deletePath} />
          ) : null}
        </div>
      </header>

      {error && (
        <div className="lp-alert" role="alert">
          <p>{error}</p>
          <div className="lp-chip-row" style={{ marginTop: 12 }}>
            <Link className="wb-button wb-button-secondary" href="/learning">
              Back to learning paths
            </Link>
          </div>
        </div>
      )}

      {!path && !error ? (
        <div className="lp-loading" aria-label="Loading learning path">
          <div className="lp-skeleton" />
          <div className="lp-skeleton" />
          <div className="lp-skeleton" />
        </div>
      ) : null}

      {path ? (
        <div className="lp-studio">
          <Sheet open={mobileRoadmapOpen} onOpenChange={setMobileRoadmapOpen}>
            <div className="lp-mobile-roadmap-bar">
              <SheetTrigger asChild><Button variant="secondary">Roadmap ({items.length})</Button></SheetTrigger>
              <span>{pathSummary?.label}</span>
            </div>
            <SheetContent title="Curriculum roadmap" className="lp-roadmap-sheet" aria-describedby={undefined}>
              <SheetClose asChild><Button variant="ghost">Close</Button></SheetClose>
              {renderRoadmapContent()}
            </SheetContent>
          </Sheet>

          <aside className="lp-curriculum">
            {renderRoadmapContent()}
          </aside>

          {selectedItem ? (
            <section className="lp-lesson" ref={lessonRef}>
              <nav className="lp-topic-nav" aria-label="Lesson navigation">
                <Button disabled={lessonIndex <= 0} onClick={() => selectLesson(items[lessonIndex - 1])}>Previous</Button>
                <span>{lessonIndex + 1} / {items.length}</span>
                <Button disabled={lessonIndex >= items.length - 1} onClick={() => selectLesson(items[lessonIndex + 1])}>Next</Button>
              </nav>
              {videoId && selectedResource ? (
                <div className="lp-player-shell">
                  <div className="lp-player-frame">
                    {loadedVideo !== videoId ? (
                      <div className="lp-video-intro">
                        <span>{selectedResource.title}</span>
                        <Button variant="primary" onClick={() => setLoadedVideo(videoId)}>
                          <CopilotIcon name="play" size={16} /> Load YouTube player
                        </Button>
                      </div>
                    ) : playerError ? (
                      <div className="lp-player-fallback">
                        <p>{playerError}</p>
                        {selectedResource.url ? (
                          <a className="wb-button wb-button-primary" href={selectedResource.url} target="_blank" rel="noreferrer">
                            Open on YouTube
                          </a>
                        ) : null}
                      </div>
                    ) : (
                      <YoutubeLessonPlayer
                        videoId={videoId}
                        startSeconds={Number(selectedResource.position_seconds || 0)}
                        title={selectedResource.title}
                        onHeartbeat={(payload) => handleHeartbeat(selectedResource.id, payload)}
                        onUnavailable={setPlayerError}
                      />
                    )}
                  </div>
                  <div className="lp-watch-bar">
                    <div className="lp-watch-row">
                      <span>Watched time (unique)</span>
                      <strong>
                        {formatClock(selectedResource?.watched_seconds)}
                        {selectedResource?.duration_seconds
                          ? ` / ${formatClock(selectedResource.duration_seconds)}`
                          : ""}
                      </strong>
                    </div>
                    <div
                      className="lp-track"
                      role="progressbar"
                      aria-label="Watched unique time"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={watchPercent}
                    >
                      <span style={{ transform: `scaleX(${watchPercent / 100})` }} />
                    </div>
                    <p className="muted" style={{ margin: 0, fontSize: "var(--text-sm)" }}>
                      Progress counts only the parts you actually play. Skipping ahead does not fill the bar.
                    </p>
                  </div>
                </div>
              ) : null}

              <div className="lp-lesson-copy">
                <div className="lp-chip-row">
                  <Badge
                    variant={
                      selectedItem.status === "completed"
                        ? "default"
                        : selectedItem.status === "in_progress"
                          ? "outline"
                          : "secondary"
                    }
                  >
                    <CrossfadeLabel
                      value={selectedItem.status}
                      items={[
                        { id: "not_started", label: "not started" },
                        { id: "in_progress", label: "in progress" },
                        { id: "completed", label: "completed" },
                      ]}
                    />
                  </Badge>
                  <span className="muted">~{selectedItem.estimated_minutes || 0} min estimate</span>
                  {selectedItem.difficulty ? <Badge variant="secondary">{selectedItem.difficulty}</Badge> : null}
                  {selectedItem.metadata?.requirement ? (
                    <Badge variant="secondary">{selectedItem.metadata.requirement}</Badge>
                  ) : null}
                </div>
                <GapLabel source={selectedItem.metadata} />
                <h2 className="lp-topic-title">{selectedItem.title}</h2>
                <p>{selectedItem.objective}</p>
                {(selectedItem.prerequisite_keys || []).length > 0 ? (
                  <p className="muted" style={{ marginTop: 6, fontSize: "var(--text-sm)" }}>
                    Advisory prerequisites: {(selectedItem.prerequisite_keys || []).join(", ")}
                  </p>
                ) : null}
              </div>

              {selectedItem.practice_task ? (
                <Surface className="lp-card-box">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                    <strong>Practice task: {selectedItem.practice_task.title}</strong>
                    <Badge variant={selectedItem.practice_completed ? "default" : "secondary"}>
                      {selectedItem.practice_completed ? "Practice recorded" : "Self-guided"}
                    </Badge>
                  </div>
                  <p style={{ margin: 0, fontSize: "var(--text-sm)" }}>{selectedItem.practice_task.instructions}</p>
                  <p className="muted" style={{ margin: 0, fontSize: "var(--text-xs)" }}>
                    Criteria: {selectedItem.practice_task.completion_criteria}
                  </p>
                  <div className="lp-chip-row">
                    <Button
                      variant="secondary"
                      disabled={updatingId === selectedItem.id}
                      onClick={() =>
                        void toggleItemField(selectedItem, { practice_completed: !selectedItem.practice_completed })
                      }
                    >
                      {selectedItem.practice_completed ? "Undo practice" : "Mark practice done"}
                    </Button>
                  </div>
                </Surface>
              ) : null}

              {selectedItem.self_check ? (
                <Surface className="lp-card-box">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                    <strong>Self-check prompt</strong>
                    <Badge variant={selectedItem.self_check_completed ? "default" : "secondary"}>
                      {selectedItem.self_check_completed ? "Reviewed" : "Ungraded check"}
                    </Badge>
                  </div>
                  <p style={{ margin: 0, fontSize: "var(--text-sm)" }}>{selectedItem.self_check.prompt}</p>
                  <details>
                    <summary style={{ cursor: "pointer", fontSize: "var(--text-sm)", fontWeight: 500, minHeight: 44, display: "flex", alignItems: "center" }}>
                      Show reference answer
                    </summary>
                    <p style={{ margin: "8px 0 4px 0", fontSize: "var(--text-sm)" }}>
                      {selectedItem.self_check.reference_answer}
                    </p>
                    {selectedItem.self_check.explanation ? (
                      <p className="muted" style={{ margin: 0, fontSize: "var(--text-xs)" }}>
                        {selectedItem.self_check.explanation}
                      </p>
                    ) : null}
                  </details>
                  <div className="lp-chip-row">
                    <Button
                      variant="ghost"
                      disabled={updatingId === selectedItem.id}
                      onClick={() =>
                        void toggleItemField(selectedItem, { self_check_completed: !selectedItem.self_check_completed })
                      }
                    >
                      {selectedItem.self_check_completed ? "Reset self-check" : "Mark self-check reviewed"}
                    </Button>
                  </div>
                </Surface>
              ) : null}

              {(selectedItem.learning_resources || []).length > 0 && (
                <div className="lp-resources">
                  <strong style={{ fontSize: "var(--text-sm)" }}>
                    Curated references & suggested searches
                  </strong>
                  {selectedItem.learning_resources?.map((resource) => {
                    let safeHref = "";
                    try {
                      const parsed = new URL(resource.url || "");
                      if ((parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password) {
                        safeHref = resource.url || "";
                      }
                    } catch {
                      safeHref = "";
                    }
                    return safeHref ? (
                      <div
                        key={resource.id}
                        className={`lp-resource${resource.id === selectedResource?.id ? " is-active" : ""}`}
                      >
                        {resource.metadata?.thumbnail_url ? (
                          <img
                            src={resource.metadata.thumbnail_url}
                            alt=""
                            width={120}
                            height={68}
                            className="lp-thumb"
                          />
                        ) : null}
                        <div className="lp-resource-copy">
                          <div className="lp-chip-row">
                            <Badge variant={isExactVideo(resource) || isArticleResource(resource) ? "default" : "secondary"}>
                              {resourceBadgeLabel(resource)}
                            </Badge>
                            <span className="muted">
                              {resource.duration_seconds && resource.duration_seconds > 0
                                ? `${Math.round(resource.watch_coverage ?? resourceWatchPercent(resource))}% watched coverage`
                                : resource.watch_status === "completed" || resource.is_completed
                                  ? "Completed"
                                  : resource.watch_status === "in_progress"
                                    ? "In progress"
                                    : "Not started"}
                            </span>
                            {resource.provider ? (
                              <span className="muted" style={{ fontSize: "var(--text-xs)" }}>
                                {resource.provider}
                              </span>
                            ) : null}
                          </div>
                          <p style={{ fontWeight: 600 }}>{resource.title}</p>
                          {resource.reason_recommended ? (
                            <p className="muted">{resource.reason_recommended}</p>
                          ) : null}
                        </div>
                        <div className="lp-resource-actions">
                          {isExactVideo(resource) ? (
                            <Button
                              variant="secondary"
                              onClick={() => selectLesson(selectedItem, resource)}
                            >
                              <CopilotIcon name="lesson" size={17} />
                              {resourceActionLabel(resource)}
                            </Button>
                          ) : (
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="button button-primary"
                              onClick={() => void patchResource(resource, { opened: true })}
                            >
                              {isVideoResource(resource) ? (
                                <CopilotIcon name="lesson" size={17} />
                              ) : (
                                <CopilotIcon name="lesson-check" size={17} />
                              )}
                              {resourceActionLabel(resource)}
                              <CopilotIcon name="external" size={14} />
                            </a>
                          )}
                          {resource.watch_status === "completed" ? (
                            <Button
                              variant="ghost"
                              disabled={updatingId === resource.id}
                              onClick={() => void patchResource(resource, { status: "not_started" })}
                            >
                              Reset watch
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              disabled={updatingId === resource.id}
                              onClick={() => void patchResource(resource, { status: "completed" })}
                            >
                              {isExactVideo(resource) ? "Mark watched" : "Mark as read"}
                            </Button>
                          )}
                        </div>
                      </div>
                    ) : null;
                  })}
                </div>
              )}

              <div className="lp-chip-row">
                <Button
                  variant="secondary"
                  disabled={updatingId === selectedItem.id}
                  onClick={() =>
                    update(selectedItem, selectedItem.status === "completed" ? "pending" : "completed")
                  }
                >
                  {selectedItem.status === "completed" ? "Mark pending" : "Mark complete"}
                </Button>
                {selectedItem.status === "pending" && (
                  <Button
                    variant="ghost"
                    disabled={updatingId === selectedItem.id}
                    onClick={() => update(selectedItem, "in_progress")}
                  >
                    Start
                  </Button>
                )}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function TopicPage({ topicId }: { topicId: string }) {
  const safeId = String(topicId || "").slice(0, 80);
  return (
    <div className="lp-page lp-reader">
      <header className="lp-masthead">
        <div>
          <h1 className="lp-title">Topic not available</h1>
          <p className="lp-sub">Topics open from their parent learning path. Use the path list to continue studying.</p>
        </div>
      </header>
      <div className="lp-empty">
        <h2>Open the full learning path instead</h2>
        <p>
          {safeId
            ? `No standalone topic page is stored for “${safeId}”. Return to Learning paths and open a path to track steps and lessons.`
            : "Return to Learning paths and open a path to track steps and lessons."}
        </p>
      </div>
      <div className="lp-chip-row">
        <Link className="button button-primary" href="/learning">
          Back to learning paths
        </Link>
      </div>
    </div>
  );
}
