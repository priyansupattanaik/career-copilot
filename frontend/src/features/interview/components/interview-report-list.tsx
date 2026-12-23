import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@/shared/ui/router-link";
import { isAbortError } from "@/shared/lib/client";
import { deleteInterview, listInterviewReports } from "../interview.api";
import type { SavedInterviewSummary } from "../interview.types";
import { formatDuration, formatSessionDateTime } from "../presentation";
import "@/features/interview/interview-phase-four.css";

function normalizeReports(
  payload: SavedInterviewSummary[] | { sessions?: SavedInterviewSummary[] },
): SavedInterviewSummary[] {
  return Array.isArray(payload) ? payload : payload.sessions ?? [];
}

function roleLabel(item: SavedInterviewSummary): string {
  return item.target_role?.trim() || item.topic?.trim() || "Mock interview";
}

function reportDate(item: SavedInterviewSummary): string {
  const stamp = item.started_at || item.ended_at || item.completed_at || item.created_at;
  return formatSessionDateTime(stamp) || "Date unavailable";
}

function scoreState(item: SavedInterviewSummary): { label: string; tone: "accent" | "neutral" } {
  if (item.overall_score != null && Number.isFinite(item.overall_score)) {
    return { label: `${Math.round(item.overall_score)}/100`, tone: "accent" };
  }
  if (item.scoring_available === false) {
    return { label: "Too short to score", tone: "neutral" };
  }
  return { label: "Score unavailable", tone: "neutral" };
}

export function InterviewReportList({
  limit,
  showViewAll = false,
}: {
  limit?: number;
  showViewAll?: boolean;
}) {
  const [items, setItems] = useState<SavedInterviewSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState<SavedInterviewSummary | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const loadGen = useRef(0);
  const dialogTitleId = "mi-delete-report-title";

  const load = useCallback(async (signal?: AbortSignal) => {
    const gen = ++loadGen.current;
    setLoading(true);
    setError("");
    try {
      const rows = normalizeReports(await listInterviewReports(signal));
      if (signal?.aborted || gen !== loadGen.current) return;
      setItems(rows);
    } catch (e) {
      if (signal?.aborted || isAbortError(e) || gen !== loadGen.current) return;
      setError((e as Error).message || "Could not load interview reports.");
    } finally {
      if (!signal?.aborted && gen === loadGen.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      void load(controller.signal);
    });
    function onVisible() {
      if (document.visibilityState === "visible") void load();
    }
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  useEffect(() => {
    if (!confirming) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deletingId) setConfirming(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming, deletingId]);

  async function confirmDelete() {
    if (!confirming || deletingId) return;
    const target = confirming;
    setDeletingId(target.id);
    setError("");
    setMessage("");
    try {
      await deleteInterview(target.id);
      setItems((current) => current.filter((row) => row.id !== target.id));
      setMessage("Interview transcript and report deleted.");
      setConfirming(null);
    } catch (e) {
      if (!isAbortError(e)) setError((e as Error).message || "Could not delete this interview.");
      setConfirming(null);
    } finally {
      setDeletingId(null);
    }
  }

  const visible = limit != null ? items.slice(0, limit) : items;
  const hasMore = limit != null && items.length > limit;

  return (
    <div className="mi-report-list-wrap">
      {error ? (
        <p className="mi-notice" data-tone="danger" role="alert">
          {error}{" "}
          <button type="button" className="mi-inline-button" onClick={() => void load()}>
            Retry
          </button>
        </p>
      ) : null}

      {message ? (
        <p className="mi-notice" data-tone="success" role="status">
          {message}
        </p>
      ) : null}

      {loading && items.length === 0 && !error ? (
        <div className="mi-skeleton" aria-label="Loading interview reports" role="status">
          <span style={{ width: "68%" }} />
          <span style={{ width: "44%" }} />
          <span style={{ width: "56%" }} />
        </div>
      ) : null}

      {visible.length > 0 ? (
        <ul className="mi-report-list">
          {visible.map((item) => {
            const score = scoreState(item);
            const duration = formatDuration(item.duration_seconds);
            const turns = item.turn_count ?? 0;
            const candidates = item.candidate_turn_count ?? 0;
            return (
              <li key={item.id}>
                <article className="mi-report-row">
                  <div className="mi-report-row-head">
                    <div className="mi-report-row-title">
                      <h3>{roleLabel(item)}</h3>
                      <p className="mi-report-interviewer">
                        with {item.interviewer_name?.trim() || "Elena Vance"}
                      </p>
                    </div>
                    <span className="mi-score-badge" data-tone={score.tone}>
                      {score.tone === "accent" ? "Score " : ""}
                      {score.label}
                    </span>
                  </div>

                  <dl className="mi-report-meta">
                    <div>
                      <dt>Date &amp; time</dt>
                      <dd>{reportDate(item)}</dd>
                    </div>
                    {duration ? (
                      <div>
                        <dt>Duration</dt>
                        <dd>{duration}</dd>
                      </div>
                    ) : null}
                    <div>
                      <dt>Transcript</dt>
                      <dd>
                        {turns} {turns === 1 ? "turn" : "turns"}
                        {candidates > 0 ? ` · ${candidates} ${candidates === 1 ? "answer" : "answers"}` : ""}
                      </dd>
                    </div>
                  </dl>

                  {item.summary ? <p className="mi-report-summary">{item.summary}</p> : null}

                  <div className="mi-report-actions">
                    <Link className="wb-button wb-button-primary" href={`/mock-interview/report/${item.id}`}>
                      View Report
                    </Link>
                    <button
                      type="button"
                      className="mi-button-danger"
                      onClick={() => setConfirming(item)}
                      aria-label={`Delete interview report for ${roleLabel(item)}`}
                    >
                      Delete
                    </button>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <div className="mi-report-empty">
          <h3>No completed interviews yet</h3>
          <p className="mi-muted">
            Finish a live interview with Elena Vance. Your text transcript, exact date and time, and
            feedback report will appear here. Video is never recorded or saved.
          </p>
          <Link className="wb-button wb-button-primary" href="/mock-interview/live">
            Start Live Interview
          </Link>
        </div>
      ) : null}

      {showViewAll && (items.length > 0 || hasMore) ? (
        <div className="mi-report-list-footer">
          <Link className="mi-link" href="/mock-interview/reports">
            {hasMore ? `View all ${items.length} reports` : "View all reports"}
          </Link>
        </div>
      ) : null}

      {confirming ? (
        <div
          className="mi-modal-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget && !deletingId) setConfirming(null);
          }}
        >
          <div className="mi-modal" role="dialog" aria-modal="true" aria-labelledby={dialogTitleId}>
            <h2 id={dialogTitleId}>Delete this interview report?</h2>
            <p>
              The transcript and report for <strong>{roleLabel(confirming)}</strong> (
              {reportDate(confirming)}) will be permanently deleted. This cannot be undone.
            </p>
            <div className="mi-modal-actions">
              <button
                type="button"
                className="wb-button wb-button-secondary"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirming(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="wb-button mi-button-danger-solid"
                disabled={Boolean(deletingId)}
                onClick={() => void confirmDelete()}
              >
                {deletingId ? "Deleting…" : "Delete permanently"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function InterviewReportListPreview() {
  return <InterviewReportList limit={3} showViewAll />;
}
