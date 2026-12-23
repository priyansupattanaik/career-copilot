import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { motion, useReducedMotion } from "motion/react";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { CrossfadeLabel, SPRING_SNAP } from "@/components/ui/motion-system";
import { Link } from "@/shared/ui/router-link";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger, EmptyState, PageHeader } from "@/shared/ui/workbench";
import { Card } from "@/shared/ui/primitives";
import { useWorkspaceBootstrapOptional } from "@/features/workspace/bootstrap-context";
import { generateJobRecommendations, searchCatalog, getJob, listResumeRows, listSavedJobs, saveJob, syncExternalJobs, unsaveJob, updateSavedJobStatus } from "../jobs.api";
import type { SourceStatus } from "../jobs.api";
import type { Job, Recommendation, SavedJobRow, SavedJobStatus } from "../model/jobs.types";
import { isPipelineStatus } from "../model/jobs.types";
import { currentJobsSession, useJobsSession } from "../use-jobs-session";
import { JobCard } from "./job-card";
import { CompanyLogo } from "./company-logo";
import { JobCardSkeleton } from "./job-card-skeleton";
import { JobFacts, JobModal, type JobAction } from "./job-modal";
import { DiscoveryControls, PreferencesForm, SearchProfileForm } from "./discovery-controls";
import { DISCOVERY_ALGORITHM, discoveryState, PAGE_SIZE } from "../model/discovery";
import "./jobs.css";

export type { Job, Recommendation } from "../model/jobs.types";

const pipeline = [["saved", "Saved"], ["applied", "Applied"], ["rejected", "Rejected"]] as const;
const pendingWrites = new Set<string>();
const SOURCE_NAMES: Record<string, string> = {
  freehire: "FreeHire", greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby",
  remotive: "Remotive", remoteok: "RemoteOK", jobicy: "Jobicy", himalayas: "Himalayas", jobspy: "JobSpy",
};

function relativeUpdated(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
type Feed = { key: string; jobs: Job[]; recommendations: Recommendation[]; total: number; catalogTotal?: number; shortlistLimit?: number; error?: string };
type Selection = { id: string; key: string; trigger: HTMLButtonElement };

function JobsTab({ pressed, layoutId, onClick, children }: {
  pressed: boolean;
  layoutId: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <Button variant="ghost" aria-pressed={pressed} onClick={onClick} className="jobs-tab">
      {pressed ? (
        <motion.span
          className="jobs-tab-indicator"
          layoutId={layoutId}
          transition={reduced ? { duration: 0 } : SPRING_SNAP}
          aria-hidden="true"
        />
      ) : null}
      <span className="jobs-tab-label">{children}</span>
    </Button>
  );
}

function statusFor(rows: SavedJobRow[], jobId: string) {
  const row = rows.find(item => (item.job_id ?? item.jobs?.id) === jobId);
  return row ? (row.status || "saved") as SavedJobStatus : undefined;
}

function group(status?: string | null) {
  if (status === "applied" || status === "interviewing" || status === "offer") return "applied";
  if (status === "rejected" || status === "withdrawn") return "rejected";
  return status === "dismissed" ? null : "saved";
}

function useSavedMutation(session: string, onRows: (rows: SavedJobRow[]) => void) {
  const refreshBootstrap = useWorkspaceBootstrapOptional()?.refresh;
  const active = useRef(false);
  const [pending, setPending] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function run(jobId: string, action: JobAction, status?: SavedJobStatus) {
    const key = `${session}:${jobId}`;
    if (pendingWrites.has(key) || currentJobsSession() !== session) return;
    pendingWrites.add(key);
    setPending(ids => [...ids, jobId]);
    setError("");
    const current = () => active.current && currentJobsSession() === session;
    try {
      try {
        if (action === "toggle-save") {
          if (status === "saved") await unsaveJob(jobId);
          else await saveJob(jobId);
        } else {
          await updateSavedJobStatus(jobId, action);
        }
      } catch {
        if (current()) setError("The update could not be confirmed. Checking saved jobs…");
        if (currentJobsSession() !== session) return;
        const rows = await listSavedJobs();
        if (current()) {
          onRows(rows);
          setError("Saved jobs were refreshed. Check the current status before retrying.");
        }
        return;
      }
      if (currentJobsSession() !== session) return;
      const rows = await listSavedJobs();
      if (current()) onRows(rows);
    } catch {
      if (current()) setError("Saved jobs could not be refreshed. Reload to check the latest status.");
    } finally {
      pendingWrites.delete(key);
      if (current()) {
        setPending(ids => ids.filter(id => id !== jobId));
        refreshBootstrap?.();
      }
    }
  }
  return { pending, error, run };
}

export function JobsHome({ savedOnly = false }: { savedOnly?: boolean }) {
  const { owner, session, loading } = useJobsSession();
  if (!owner) return <PageHeader title={savedOnly ? "Saved jobs" : "Explore jobs"} description={loading ? "Checking your session…" : "Sign in again to open jobs."} />;
  return <JobsFeed key={`${owner}:${session}:${savedOnly}`} savedOnly={savedOnly} session={session} />;
}

function JobsFeed({ savedOnly, session }: { savedOnly: boolean; session: string }) {
  const [searchVersion, setSearchVersion] = useState(0);
  const [feed, setFeed] = useState<Feed>();
  const [saved, setSaved] = useState<SavedJobRow[]>([]);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [lastUpdated, setLastUpdated] = useState("");
  const [sourceStatus, setSourceStatus] = useState<Record<string, SourceStatus>>({});
  const autoSyncStarted = useRef(false);
  const [params, setParams] = useSearchParams();
  const refreshController = useRef<AbortController | null>(null);
  const request = useRef<AbortController | null>(null);
  const savedRevision = useRef(0);
  const query = useMemo(() => discoveryState(params), [params]);
  const personalized = query.mode === "recommended" && session !== "demo";
  const filterKey = JSON.stringify([query, searchVersion]);
  const current = feed?.key === filterKey ? feed : undefined;
  const tab = params.get("status") || "all";

  const replaceSaved = useCallback((rows: SavedJobRow[]) => {
    savedRevision.current++;
    setSaved(rows);
  }, []);
  const mutations = useSavedMutation(session, replaceSaved);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const valid = () => !signal.aborted && currentJobsSession() === session;
    const savedAtStart = savedRevision.current;
    const filters = {
      ...query.values, q: query.q, location: query.location,
      posted_days: query.values.posted_days || "7",
      limit: PAGE_SIZE, offset: (query.page - 1) * PAGE_SIZE,
    };
    const empty = { key: filterKey, jobs: [], recommendations: [], total: 0 };
    setSelected(null);
    try {
      if (!valid()) return;
      const fetchFeed = async (): Promise<Feed> => {
        if (savedOnly) return empty;
        if (!personalized) {
          const result = await searchCatalog(filters, signal);
          return { ...empty, jobs: result.jobs, total: result.total };
        }
        const resumes = await listResumeRows(signal);
        if (!valid()) return empty;
        const version = resumes.find(row => row.is_active)?.latest_version;
        if (!version?.id || version.extraction_status !== "confirmed") {
          throw new Error("Confirm your active resume in Resume Analysis to see recommendations. Explore jobs is available now.");
        }
        const result = await generateJobRecommendations({
          ...filters,
          ...(query.values.posted_days ? { posted_days: Number(query.values.posted_days) } : {}),
          algorithm_version: DISCOVERY_ALGORITHM, resume_version_id: version.id,
        }, signal);
        if (!valid()) return empty;
        if (result.resume_version_id !== version.id) throw new Error("The recommendation source changed. Reload recommendations.");
        const latest = await listResumeRows(signal);
        if (!valid()) return empty;
        const confirmed = latest.find(row => row.is_active)?.latest_version;
        if (confirmed?.id !== version.id || confirmed.extraction_status !== "confirmed") {
          throw new Error("Your active resume changed. Reload recommendations to use the current source.");
        }
        return {
          ...empty, jobs: result.recommendations.map(item => item.job), recommendations: result.recommendations,
          total: result.total, catalogTotal: result.catalog_total, shortlistLimit: result.shortlist_limit,
        };
      };
      const [rows, result] = await Promise.all([listSavedJobs(signal), fetchFeed()]);
      if (!valid()) return;
      if (savedAtStart === savedRevision.current) setSaved(rows);
      setFeed(result);
    } catch (error) {
      if (valid()) setFeed({ ...empty, error: (error as Error).message });
    }
  }, [session, filterKey, query, savedOnly, personalized]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void load(); });
    return () => {
      active = false;
      request.current?.abort();
    };
  }, [load]);

  // Every Jobs page open: stored results load first, then refresh sources in the background.
  useEffect(() => {
    if (savedOnly || session === "demo" || autoSyncStarted.current) return;
    autoSyncStarted.current = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const result = await syncExternalJobs(controller.signal);
        if (controller.signal.aborted || currentJobsSession() !== session) return;
        setLastUpdated(result.synced_at || new Date().toISOString());
        setSourceStatus(result.sources || {});
        setSearchVersion(value => value + 1);
      } catch {
        // Keep stored results when the background refresh is rate-limited or a source fails.
      }
    })();
    return () => controller.abort();
  }, [session, savedOnly]);

  useEffect(() => {
    function revalidate() {
      if (document.visibilityState !== "visible") return;
      setSelected(null);
      setSearchVersion(value => value + 1);
    }
    window.addEventListener("pageshow", revalidate);
    window.addEventListener("focus", revalidate);
    return () => {
      window.removeEventListener("pageshow", revalidate);
      window.removeEventListener("focus", revalidate);
      refreshController.current?.abort();
    };
  }, [refreshController]);

  async function refresh() {
    if (refreshController.current || currentJobsSession() !== session) return;
    const controller = new AbortController();
    refreshController.current = controller;
    setSearching(true);
    setSearchError("");
    try {
      const result = await syncExternalJobs(controller.signal);
      if (!controller.signal.aborted && currentJobsSession() === session) {
        setLastUpdated(result.synced_at || new Date().toISOString());
        setSourceStatus(result.sources || {});
        setSearchVersion(version => version + 1);
      }
    } catch (error) {
      if (!controller.signal.aborted && currentJobsSession() === session) {
        setSearchError(`${(error as Error).message} Results already shown have not been refreshed.`);
      }
    } finally {
      refreshController.current = null;
      if (!controller.signal.aborted && currentJobsSession() === session) setSearching(false);
    }
  }

  const recommendations = current?.recommendations ?? [];
  const visibleSaved = current ? saved.filter(row => isPipelineStatus(row.status) && (tab === "all" || group(row.status) === tab)) : [];
  const list = savedOnly
    ? visibleSaved.flatMap(row => row.jobs ? [row.jobs] : [])
    : (current?.jobs ?? []).filter(job => statusFor(saved, job.id) !== "dismissed");
  const [compact, setCompact] = useState(() => matchMedia("(max-width:860px)").matches);
  useEffect(() => {
    const media = matchMedia("(max-width:860px)");
    const update = () => setCompact(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const activeJob = selected?.key === filterKey ? list.find(job => job.id === selected.id) : undefined;

  const preview = compact ? undefined : activeJob ?? list[0];
  const lastUpdatedValue = lastUpdated || (current?.jobs ?? []).reduce((latest, job) => {
    const value = job.last_observed_at || "";
    return value > latest ? value : latest;
  }, "");

  function changeSearch(values: Record<string, string>) {
    const next = new URLSearchParams(Object.entries(values).filter(([, value]) => value.trim()));
    if (personalized) next.set("mode", "recommended");
    const parsed = discoveryState(next);
    setParams({
      ...(personalized ? { mode: "recommended" } : {}), ...parsed.values,
      ...(parsed.q ? { q: parsed.q } : {}), ...(parsed.location ? { location: parsed.location } : {}),
    });
  }

  function changeMode(mode: "explore" | "recommended") {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (mode === "recommended") next.set("mode", mode);
    else next.delete("mode");
    setParams(next);
  }

  function changePage(page: number) {
    const next = new URLSearchParams(params);
    if (page === 1) next.delete("page");
    else next.set("page", String(page));
    setParams(next);
  }

  return (
    <div className="feature-page jobs-radar-page">
      {savedOnly && <PageHeader title="Saved jobs" description="Jobs you saved or tracked in your pipeline."
        actions={<Link className="wb-button wb-button-ghost" href="/jobs">Back to jobs</Link>} />}
      {savedOnly ? (
        <nav className="jobs-tabs jobs-pipeline" aria-label="Job pipeline">
          <JobsTab pressed={tab === "all"} layoutId="jobs-pipeline-tab" onClick={() => setParams({})}>All tracked</JobsTab>
          {pipeline.map(([value, label]) => (
            <JobsTab key={value} pressed={tab === value} layoutId="jobs-pipeline-tab" onClick={() => setParams({ status: value })}>
              <span className="jobs-count-label">{label} (<span className="jobs-stable-num">{saved.filter(row => group(row.status) === value).length}</span>)</span>
            </JobsTab>
          ))}
        </nav>
      ) : (
        <div className="jobs-tools">
          <PageHeader
            title={personalized ? "Recommended jobs" : "Explore jobs"}
            description={personalized ? "Ranked by matches with your confirmed resume." : "Find openings and track your applications."}
            actions={
              <div className="jobs-actions">
                <Button variant="secondary" disabled={searching} onClick={() => void refresh()} data-testid="freehire-sync">
                  <CopilotIcon name="refresh" size={16} />
                  <CrossfadeLabel
                    value={searching ? "Refreshing…" : "Refresh listings"}
                    labels={["Refresh listings", "Refreshing…"]}
                  />
                </Button>
                <Link className="wb-button wb-button-secondary" href="/jobs/saved">
                  <CopilotIcon name="save" size={16} /><span className="jobs-count-label">Saved (<span className="jobs-stable-num">{saved.filter(row => isPipelineStatus(row.status)).length}</span>)</span>
                </Link>
              </div>
            }
          />
          <section className="jobs-toolbar ui-card" aria-label="Job discovery controls">
            {session !== "demo" && <nav className="jobs-tabs" aria-label="Job discovery mode">
              <JobsTab pressed={!personalized} layoutId="jobs-mode-tab" onClick={() => changeMode("explore")}>Explore</JobsTab>
              <JobsTab pressed={personalized} layoutId="jobs-mode-tab" onClick={() => changeMode("recommended")}>Recommendations</JobsTab>
            </nav>}
            <DiscoveryControls state={query} onChange={changeSearch} />
            <div className="jobs-actions">
              {lastUpdatedValue ? <span role="status" className="jobs-result-count jobs-tabular">Last updated {relativeUpdated(lastUpdatedValue)}</span> : null}
              {Object.keys(sourceStatus).length ? (
                <ul className="jobs-card-chips" aria-label="Job sources">
                  {Object.entries(sourceStatus).map(([name, state]) => (
                    <li key={name} className="jobs-chip jobs-chip-neutral jobs-source-chip" data-status={state.status}
                      title={state.reason ? `${state.status}: ${state.reason}` : undefined}>
                      {SOURCE_NAMES[name] ?? name}: {state.status}{state.status === "ok" && state.count ? ` (${state.count})` : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            {session !== "demo" ? (
              <SearchProfileForm session={session} onSaved={() => { if (query.page !== 1) changePage(1); else setSearchVersion(value => value + 1); }} />
            ) : null}
            {personalized && session !== "demo" ? (
              <div className="jobs-rec-controls">
                <PreferencesForm session={session} onSaved={() => { if (query.page !== 1) changePage(1); else setSearchVersion(value => value + 1); }} />
                <Collapsible className="jobs-disclosure">
                  <CollapsibleTrigger type="button">How recommendations work</CollapsibleTrigger>
                  <CollapsibleContent>
                    Role terms and supported mentions in your confirmed resume influence relevance. Explicit conflicts and unknown eligibility are shown separately. Recommendations assess at most 400 filtered listings.
                  </CollapsibleContent>
                </Collapsible>
              </div>
            ) : null}
          </section>
        </div>
      )}

      {searching ? <p role="status">Refreshing the listing source…</p> : null}
      {searchError ? <p role="alert" className="jobs-feedback-error">{searchError}</p> : null}
      {mutations.error && !activeJob ? <p role="alert" className="jobs-feedback-error">{mutations.error}</p> : null}

      {!current ? (
        <div className="jobs-grid" aria-busy="true" aria-label="Loading jobs">
          <p role="status">{savedOnly ? "Loading saved jobs…" : personalized ? "Checking your confirmed resume and loading recommendations…" : "Searching stored listings…"}</p>
          <JobCardSkeleton /><JobCardSkeleton />
        </div>
      ) : current.error ? (
        <div className="feature-alert">
          <p role="alert">{current.error}</p>
          <div className="jobs-actions">
            <Button variant="secondary" onClick={() => setSearchVersion(version => version + 1)}>Reload results</Button>
            {personalized ? <Button variant="ghost" onClick={() => changeMode("explore")}>Explore jobs</Button> : null}
          </div>
        </div>
      ) : list.length === 0 ? (
        <EmptyState
          cta={savedOnly ? <Link className="wb-button wb-button-primary" href="/jobs">Browse jobs</Link>
            : query.q || query.location || Object.keys(query.values).length
              ? <Button onClick={() => changeSearch({})}>Reset search</Button>
              : <Button disabled={searching} onClick={() => void refresh()}>Refresh listings</Button>}
          headline={savedOnly ? "No jobs in this view" : "No matching listings"}
          description={savedOnly ? "Save or track a job to see it here." : "Change the filters or refresh the listing source."}
        />
      ) : (
        <div className="jobs-results">
          <p role="status" className="jobs-result-count jobs-tabular">
            {savedOnly ? list.length : current.total} {savedOnly ? "tracked jobs" : personalized ? "recommendations in this shortlist" : "stored listings found"}
            {current.catalogTotal && current.shortlistLimit && current.catalogTotal > current.shortlistLimit
              ? ` / ${current.catalogTotal} catalog matches before shortlisting`
              : ""}
          </p>
          <div className="jobs-split">
          <div className="jobs-grid" role="list" aria-label={savedOnly ? "Saved jobs" : "Job matches"}>
            {list.map(job => (
              <div key={job.id} role="listitem" data-selected={job.id === preview?.id}>
                <JobCard
                  job={job}
                  recommendation={recommendations.find(row => row.job.id === job.id)}
                  status={statusFor(saved, job.id)}
                  busy={mutations.pending.includes(job.id)}
                  onOpen={trigger => setSelected({ id: job.id, key: filterKey, trigger })}
                  onToggleSave={() => void mutations.run(job.id, "toggle-save", statusFor(saved, job.id))}
                />
              </div>
            ))}
          </div>
          {preview && <aside className="jobs-preview ui-card" aria-label="Job details">
            <div className="jobs-preview-identity">
              <CompanyLogo company={preview.company} logoUrl={preview.company_logo_url} domain={preview.company_domain} />
              <p className="jobs-preview-company" dir="auto">{preview.company}</p>
            </div>
            <h2 dir="auto">{preview.title}</h2>
            <JobFacts preview={!activeJob} key={preview.id} job={preview}
              recommendation={recommendations.find(row => row.job.id === preview.id)}
              status={statusFor(saved, preview.id)}
              busy={mutations.pending.includes(preview.id)}
              error={activeJob ? mutations.error : undefined}
              onAction={action => void mutations.run(preview.id, action, statusFor(saved, preview.id))} />
          </aside>}
          </div>
        </div>
      )}

      {!savedOnly && current && !current.error && (query.page > 1 || current.total > PAGE_SIZE) ? (
        <nav className="jobs-actions jobs-pagination" aria-label="Job results pages">
          <Button variant="secondary" disabled={query.page <= 1} onClick={() => changePage(query.page - 1)}>Previous page</Button>
          <span className="jobs-tabular jobs-page-label">Page {query.page}</span>
          <Button variant="secondary" disabled={query.page * PAGE_SIZE >= current.total} onClick={() => changePage(query.page + 1)}>Next page</Button>
        </nav>
      ) : null}

      <JobModal
        open={Boolean(compact && activeJob)}
        job={activeJob ?? null}
        recommendation={activeJob ? recommendations.find(row => row.job.id === activeJob.id) : undefined}
        status={activeJob ? statusFor(saved, activeJob.id) : undefined}
        busy={activeJob ? mutations.pending.includes(activeJob.id) : false}
        error={mutations.error}
        onAction={action => { if (activeJob) void mutations.run(activeJob.id, action, statusFor(saved, activeJob.id)); }}
        onClose={() => setSelected(null)}
        trigger={selected?.trigger ?? null}
      />
    </div>
  );
}

export function JobDetail({ jobId }: { jobId: string }) {
  const { owner, session, loading } = useJobsSession();
  if (!owner) return <PageHeader title="Job details" description={loading ? "Checking your session…" : "Sign in again to open this listing."} />;
  return <OwnedJobDetail key={`${owner}:${session}:${jobId}`} session={session} jobId={jobId} />;
}

function OwnedJobDetail({ session, jobId }: { session: string; jobId: string }) {
  const [job, setJob] = useState<Job>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<SavedJobRow[]>([]);
  const [attempt, setAttempt] = useState(0);
  const mutations = useSavedMutation(session, setSaved);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const valid = () => !signal.aborted && currentJobsSession() === session;
    void Promise.all([getJob(jobId, signal), listSavedJobs(signal)]).then(([listing, rows]) => {
      if (valid() && listing.id === jobId) {
        setJob(listing);
        setSaved(rows);
      }
    }).catch((err: Error) => { if (valid()) setError(err.message); });
    return () => controller.abort();
  }, [jobId, session, attempt]);

  const status = statusFor(saved, jobId);
  return (
    <div className="feature-page jobs-radar-page">
      <PageHeader
        title={job?.title || "Job details"}
        description={job ? job.company : "Loading job details"}
        actions={<Link className="wb-button wb-button-ghost" href="/jobs">Back to jobs</Link>}
      />
      {error ? (
        <Card>
          <p role="alert" className="jobs-feedback-error">{error}</p>
          <Button variant="secondary" onClick={() => { setError(""); setAttempt(value => value + 1); }}>Retry</Button>
        </Card>
      ) : job ? (
        <section className="stack jobs-direct">
          <JobFacts
            job={job}
            status={status}
            busy={mutations.pending.includes(jobId)}
            error={mutations.error}
            onAction={action => void mutations.run(jobId, action, status)}
          />
        </section>
      ) : <div role="status">Loading job details…</div>}
    </div>
  );
}
