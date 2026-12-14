import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@/shared/ui/router-link";
import { apiRequest, isAbortError } from "@/shared/api/client";
import { Button, PageHeader } from "@/shared/ui/workbench";
import { deleteInterview } from "../api";
import { loadLiveInterview } from "../live-store";
import { useInterviewOwner } from "../use-interview-owner";
import type { Session } from "../types";
import {
  formatSessionDate,
  historyStatus,
  modeLabel,
  sessionTitle,
} from "../presentation";
import "@/features/interview/interview-phase-four.css";

function normalizeSessionList(payload: Session[] | { sessions?: Session[] }): Session[] {
  return Array.isArray(payload) ? payload : payload.sessions ?? [];
}

export function InterviewHome() {
  const { ownerId, auth } = useInterviewOwner();
  return <InterviewHistory key={auth} ownerId={ownerId} />;
}

function InterviewHistory({ ownerId }: { ownerId: string | null }) {
  const draft = ownerId ? loadLiveInterview(ownerId) : null;
  const [data, setData] = useState<Session[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loadGen = useRef(0);

  const loadSessions = useCallback(async (signal?: AbortSignal) => {
    const gen = ++loadGen.current;
    setLoading(true);
    setError("");
    try {
      const rows = normalizeSessionList(
        await apiRequest<Session[] | { sessions?: Session[] }>("/interviews", { signal }),
      );
      if (signal?.aborted || gen !== loadGen.current) return;
      setData(rows);
    } catch (e) {
      if (signal?.aborted || isAbortError(e) || gen !== loadGen.current) return;
      setError((e as Error).message || "Could not load interview sessions.");
    } finally {
      if (!signal?.aborted && gen === loadGen.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      void loadSessions(controller.signal);
    });
    function onVisible() {
      if (document.visibilityState === "visible") void loadSessions();
    }
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadSessions]);

  async function deleteSession(session: Session) {
    const label = session.target_role || session.mode || "this";
    const ok = window.confirm(
      `Delete the ${label} interview session permanently? Questions and answers will be removed from your account.`,
    );
    if (!ok) return;
    setDeletingId(session.id);
    setError("");
    setMessage("");
    try {
      await deleteInterview(session.id);
      setData((current) => current.filter((row) => row.id !== session.id));
      setMessage("Interview session deleted.");
    } catch (e) {
      if (!isAbortError(e)) setError((e as Error).message);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="mi-page mi-hub">
      <PageHeader
        overline="Mock interview"
        title="Practice *interview*"
        description="Run a fixed round against a practice bank or your confirmed documents, then review exactly what you said."
        actions={
          <Link className="wb-button wb-button-secondary" href="/mock-interview/preparation">
            Prepare from a resume
          </Link>
        }
      />

      <div className="mi-hub-grid">
        <div className="mi-hub-main">
          {draft ? (
            <section className="mi-card mi-draft-card" aria-labelledby="mi-draft-title">
              <div className="mi-card-head">
                <p className="mi-overline">Unfinished round</p>
                <h2 id="mi-draft-title">A draft is open in this browser tab</h2>
                <p>
                  {draft.setup.question_count} questions · {modeLabel(draft.setup.mode)}
                  {draft.setup.target_role ? " · " + draft.setup.target_role : ""}. Answers stay in this tab until you save the round.
                </p>
              </div>
              <div className="mi-card-actions">
                <Link className="wb-button wb-button-primary" href={"/mock-interview/session/" + draft.id}>
                  Resume local draft
                </Link>
                <Link className="wb-button wb-button-secondary" href="/mock-interview/setup">
                  Manage draft
                </Link>
              </div>
            </section>
          ) : null}

          <section className="mi-card mi-start-card" aria-labelledby="mi-generic-title">
            <div className="mi-card-head">
              <p className="mi-overline">Start here</p>
              <h2 id="mi-generic-title">Generic practice</h2>
              <p>
                Choose a focus and a fixed number of questions. The round runs entirely in this browser tab;
                nothing is sent to an AI provider until you explicitly allow it.
              </p>
            </div>
            <dl className="mi-facts">
              <div>
                <dt>Questions</dt>
                <dd>3, 5 or 8 in a fixed order</dd>
              </div>
              <div>
                <dt>Answers</dt>
                <dd>Typed, with optional browser speech input</dd>
              </div>
              <div>
                <dt>Report</dt>
                <dd>Evidence only · no performance score</dd>
              </div>
            </dl>
            <div className="mi-card-actions">
              {draft ? (
                <>
                  <Link className="wb-button wb-button-secondary" href="/mock-interview/setup">
                    Manage draft
                  </Link>
                  <Link className="mi-link" href="/mock-interview/setup">
                    Start a different round
                  </Link>
                </>
              ) : (
                <Link className="wb-button wb-button-primary" href="/mock-interview/setup">
                  Set up practice
                </Link>
              )}
              <Link className="mi-link" href="/mock-interview/preparation">
                Review resume and job preparation
              </Link>
            </div>
          </section>

          <section className="mi-card" aria-labelledby="mi-prep-title">
            <div className="mi-card-head">
              <p className="mi-overline">Preparation</p>
              <h2 id="mi-prep-title">Use your confirmed documents</h2>
              <p>
                Turn a confirmed resume and job description into preparation topics before you practise.
                Missing requirements are reported as not found, not as a judgement of your ability.
              </p>
            </div>
            <div className="mi-card-actions">
              <Link className="wb-button wb-button-secondary" href="/mock-interview/preparation">
                Open preparation
              </Link>
              <Link className="mi-link" href="/resume-analysis">
                Review resume analysis
              </Link>
            </div>
          </section>
        </div>

        <aside className="mi-hub-side">
          <section className="mi-card" aria-labelledby="mi-history-title">
            <div className="mi-history-head">
              <h2 id="mi-history-title">Recent sessions</h2>
              <Button variant="ghost" disabled={loading} onClick={() => void loadSessions()}>
                {loading ? "Refreshing…" : "Refresh"}
              </Button>
            </div>

            {error ? (
              <p className="mi-notice" data-tone="danger" role="alert">
                {error}
              </p>
            ) : null}

            {message ? (
              <p className="mi-notice" data-tone="success" role="status">
                {message}
              </p>
            ) : null}

            {loading && data.length === 0 && !error ? (
              <div className="mi-skeleton" aria-label="Loading sessions" role="status">
                <span style={{ width: "72%" }} />
                <span style={{ width: "54%" }} />
                <span style={{ width: "64%" }} />
              </div>
            ) : null}

            {data.length > 0 ? (
              <ol className="mi-history-list">
                {data.map((session) => {
                  const status = historyStatus(session);
                  const date = formatSessionDate(session.created_at);
                  return (
                    <li key={session.id}>
                      <article className="mi-history-row">
                        <div className="mi-history-row-top">
                          <span className="mi-history-title">{sessionTitle(session)}</span>
                          <span className="mi-chip" data-tone={status.tone}>
                            {status.tone === "success" ? <span className="mi-dot" aria-hidden="true" /> : null}
                            {status.label}
                          </span>
                        </div>
                        <div className="mi-history-meta">
                          <span>{modeLabel(session.mode)}</span>
                          {session.question_count != null ? <span>{session.question_count} questions</span> : null}
                          {date ? <span>{date}</span> : null}
                        </div>
                        <div className="mi-history-actions">
                          {session.status !== "completed" ? (
                            <Link className="mi-link" href={"/mock-interview/session/" + session.id}>
                              Open session
                            </Link>
                          ) : (
                            <Link className="mi-link" href={`/mock-interview/report/${session.id}`}>
                              Report
                            </Link>
                          )}
                          <button
                            type="button"
                            className="mi-delete"
                            aria-label={"Delete session for " + sessionTitle(session)}
                            disabled={deletingId === session.id}
                            onClick={() => void deleteSession(session)}
                          >
                            {deletingId === session.id ? "Deleting…" : "Delete"}
                          </button>
                        </div>
                      </article>
                    </li>
                  );
                })}
              </ol>
            ) : null}

            {!loading && !error && data.length === 0 ? (
              <div className="mi-history-empty">
                <p className="mi-muted">No saved sessions yet.</p>
                <p className="mi-fine">Your first completed round will appear here with a link to its report.</p>
              </div>
            ) : null}
          </section>

          <section className="mi-card" aria-labelledby="mi-honesty-title">
            <p className="mi-overline">What you get</p>
            <h2 id="mi-honesty-title" style={{ fontFamily: "var(--font-display)", fontSize: 22 }}>
              Evidence, not a verdict
            </h2>
            <ul className="mi-summary-list">
              <li>Your saved questions and typed answers, unchanged.</li>
              <li>Reviewed factual checks only where a reference exists.</li>
              <li>No overall score, readiness band, or confidence estimate.</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
