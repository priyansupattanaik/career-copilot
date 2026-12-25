import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { Link } from "@/shared/ui/router-link";
import { PageHeader } from "@/shared/ui/workbench";
import { ScoreMeter } from "@/shared/ui/score-meter";
import { getInterviewReport, type SavedInterviewReportResponse } from "../interview.api";
import type { InterviewReportBreakdown, TranscriptTurn } from "../interview.types";
import { useInterviewOwner } from "../use-interview-owner";
import {
  buildTranscriptText,
  formatDuration,
  formatSessionDateTime,
  formatTurnClock,
} from "../presentation";
import "@/features/interview/interview-phase-four.css";

const TRANSCRIPT_REPORT_VERSION = "interview-transcript-report-v1";

function asScore(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  const needle = query.trim();
  if (!needle) return <>{text}</>;
  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let hit = lowerText.indexOf(lowerNeedle);
  let key = 0;
  while (hit !== -1) {
    if (hit > cursor) parts.push(text.slice(cursor, hit));
    parts.push(<mark key={`hit-${key++}`}>{text.slice(hit, hit + needle.length)}</mark>);
    cursor = hit + needle.length;
    hit = lowerText.indexOf(lowerNeedle, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

function BreakdownBars({ breakdown }: { breakdown: InterviewReportBreakdown }) {
  const rows: Array<{ label: string; value: number | null }> = [
    { label: "Clarity", value: asScore(breakdown.clarity) },
    { label: "Role fit / Technical depth", value: asScore(breakdown.technical_depth) },
    { label: "Structure", value: asScore(breakdown.structure) },
    { label: "Ownership", value: asScore(breakdown.ownership) },
  ];
  const hasAny = rows.some((row) => row.value !== null);
  return (
    <div className="mi-breakdown">
      {!hasAny ? (
        <p className="mi-muted">
          Breakdown unavailable for this session. Scores are only shown when the transcript had enough
          evidence to evaluate.
        </p>
      ) : null}
      {rows.map((row) => (
        <div className="mi-breakdown-row" key={row.label}>
          <div className="mi-breakdown-head">
            <span>{row.label}</span>
            <span className="mi-breakdown-value">
              {row.value == null ? "Unavailable" : `${row.value}/100`}
            </span>
          </div>
          <div
            className="mi-breakdown-track"
            role="progressbar"
            aria-label={row.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={row.value ?? undefined}
            aria-valuetext={row.value == null ? "Unavailable" : `${row.value} out of 100`}
          >
            <span className="mi-breakdown-fill" style={{ width: `${row.value ?? 0}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function formatFocusLabel(mode?: string | null): string {
  const cleaned = mode?.trim();
  if (!cleaned) return "Mixed";
  return cleaned
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function resolveTurnSpeaker(turn: TranscriptTurn, interviewerName?: string) {
  const roleText = turn.speaker === "recruiter" ? "Interviewer" : "You";
  const rawName = turn.speaker_name?.trim() || "";
  const lowerRaw = rawName.toLowerCase();
  const displayName =
    turn.speaker === "recruiter"
      ? !rawName || lowerRaw === "interviewer" || lowerRaw === "recruiter"
        ? interviewerName?.trim() || "Elena Vance"
        : rawName
      : rawName || "You";
  return {
    displayName,
    roleText,
    showRolePill: displayName.toLowerCase() !== roleText.toLowerCase(),
  };
}

function TranscriptSection({
  turns,
  interviewerName,
}: {
  turns: TranscriptTurn[];
  interviewerName?: string;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!needle) return turns;
    return turns.filter((turn) => {
      const { displayName } = resolveTurnSpeaker(turn, interviewerName);
      return (
        turn.text.toLowerCase().includes(needle) ||
        displayName.toLowerCase().includes(needle) ||
        (turn.speaker === "recruiter" ? "interviewer recruiter" : "candidate you").includes(needle)
      );
    });
  }, [interviewerName, needle, turns]);

  return (
    <section className="mi-card" aria-labelledby="mi-transcript-title">
      <div className="mi-card-head">
        <p className="mi-overline">Conversation</p>
        <h2 id="mi-transcript-title">Full conversation transcript</h2>
        <p>
          Every recruiter question and candidate answer in chronological order, labeled with speaker
          name and exact local time. Text only — no video or audio is stored.
        </p>
      </div>

      {turns.length === 0 ? (
        <p className="mi-muted">No transcript was saved for this session.</p>
      ) : (
        <>
          <div className="mi-transcript-toolbar">
            <label className="mi-search-field">
              <span className="mi-visually-hidden">Search transcript</span>
              <input
                type="search"
                className="mi-input mi-search-input"
                placeholder="Search keywords, speaker, or phrase…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <span className="mi-transcript-count" role="status" aria-live="polite">
              {needle
                ? `${filtered.length} of ${turns.length} turns match`
                : `${turns.length} ${turns.length === 1 ? "turn" : "turns"}`}
            </span>
            {query ? (
              <button type="button" className="mi-inline-button" onClick={() => setQuery("")}>
                Clear
              </button>
            ) : null}
          </div>

          {filtered.length === 0 ? (
            <p className="mi-notice" role="status">
              No turns match “{query.trim()}”. Clear the search to see the full transcript.
            </p>
          ) : (
            <ol className="mi-transcript">
              {filtered.map((turn) => {
                const { displayName, roleText, showRolePill } = resolveTurnSpeaker(turn, interviewerName);
                return (
                  <li className="mi-turn" data-speaker={turn.speaker} key={turn.id}>
                    <div className="mi-turn-head">
                      <span className="mi-turn-name">{displayName}</span>
                      {showRolePill ? <span className="mi-turn-role">{roleText}</span> : null}
                      <time className="mi-turn-time" dateTime={turn.timestamp}>
                        {formatTurnClock(turn.timestamp)}
                      </time>
                    </div>
                    <p className="mi-turn-text">
                      <HighlightedText text={turn.text} query={query} />
                    </p>
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </section>
  );
}

function Report({ sessionId }: { sessionId: string }) {
  const [data, setData] = useState<SavedInterviewReportResponse>();
  const [error, setError] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"" | "copied" | "error">("");
  const [downloadError, setDownloadError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void getInterviewReport(sessionId, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setData(result);
      },
      () => {
        if (!controller.signal.aborted) setError(true);
      },
    );
    return () => controller.abort();
  }, [sessionId]);

  useEffect(() => {
    if (copyStatus !== "copied") return;
    const timer = window.setTimeout(() => setCopyStatus(""), 2400);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  if (!data) {
    return (
      <div className="mi-page mi-report">
        <PageHeader
          title={error ? "Report unavailable" : "Loading interview report"}
          description={error ? undefined : "Reading the saved transcript and feedback report."}
        />
        {error ? (
          <section className="mi-card">
            <p className="mi-notice" data-tone="danger" role="alert">
              This report could not be opened. It may have been deleted or belongs to another account.
            </p>
            <div className="mi-card-actions">
              <Link className="wb-button wb-button-secondary" href="/mock-interview/reports">
                Back to reports
              </Link>
            </div>
          </section>
        ) : (
          <div className="mi-skeleton" role="status" aria-label="Loading report">
            <span style={{ width: "46%" }} />
            <span style={{ width: "82%" }} />
            <span style={{ width: "64%" }} />
          </div>
        )}
      </div>
    );
  }

  const { session, report: reportRow } = data;
  const transcript = Array.isArray(data.transcript) ? data.transcript : [];
  const body = reportRow.report ?? {};
  const reportVersion = reportRow.report_version || body.report_version || "";
  const isTranscriptReport = reportVersion === TRANSCRIPT_REPORT_VERSION;
  const role = session.target_role?.trim() || session.topic?.trim() || "Mock interview";
  const interviewer = session.interviewer_name?.trim() || "Elena Vance";
  const dateValue = session.started_at || session.ended_at || session.completed_at || session.created_at;
  const dateTime = formatSessionDateTime(dateValue);
  const duration = formatDuration(session.duration_seconds);
  const candidateTurns = transcript.filter((turn) => turn.speaker === "candidate").length;

  const overall = asScore(reportRow.overall_score ?? body.overall_score);
  const breakdown: InterviewReportBreakdown = {
    clarity:
      body.breakdown?.clarity ?? reportRow.communication_score ?? body.communication_score ?? null,
    technical_depth:
      body.breakdown?.technical_depth ?? reportRow.content_score ?? body.content_score ?? null,
    structure: body.breakdown?.structure ?? reportRow.structure_score ?? body.structure_score ?? null,
    ownership: body.breakdown?.ownership ?? null,
  };
  const strengths = asStringList(body.strengths);
  const improvements = asStringList(body.improvements);
  const nextSteps = asStringList(body.next_steps?.length ? body.next_steps : body.practice_plan);
  const summary = (body.overall_summary || reportRow.summary || "").trim();
  const scoringUnavailableReason =
    body.too_short || body.scoring_available === false
      ? "This interview was too short to score honestly. The transcript is saved below."
      : !isTranscriptReport
        ? "This older session was saved as an evidence-only practice round without a performance score."
        : "A score could not be generated for this session.";

  function transcriptText() {
    return buildTranscriptText({
      role,
      interviewerName: interviewer,
      dateTime,
      duration,
      turns: transcript,
    });
  }

  async function copyTranscript() {
    if (transcript.length === 0) return;
    setCopyStatus("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(transcriptText());
      setCopyStatus("copied");
    } catch {
      setCopyStatus("error");
    }
  }

  function downloadTranscript() {
    if (transcript.length === 0) return;
    setDownloadError("");
    try {
      const blob = new Blob([transcriptText()], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const slug = role.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "interview";
      anchor.href = url;
      anchor.download = `interview-transcript-${slug}-${sessionId.slice(0, 8)}.txt`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setDownloadError("The transcript could not be downloaded in this browser.");
    }
  }

  return (
    <div className="mi-page mi-report">
      <PageHeader
        title={`${role} *report*`}
        description="Transcript-grounded coaching report. Video and audio are never stored."
        actions={
          <Link className="wb-button wb-button-secondary" href="/mock-interview/reports">
            All reports
          </Link>
        }
      />

      <section className="mi-card mi-report-header" aria-labelledby="mi-report-header-title">
        <div className="mi-report-header-top">
          <div>
            <p className="mi-overline">Interview report</p>
            <h2 id="mi-report-header-title">{role}</h2>
            <p className="mi-muted">Interviewed by {interviewer}</p>
          </div>
          <span className="mi-privacy-badge">Transcript only · No video saved</span>
        </div>

        <dl className="mi-facts">
          <div>
            <dt>Date &amp; time</dt>
            <dd>{dateTime || "Date unavailable"}</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{duration || "Not recorded"}</dd>
          </div>
          <div>
            <dt>Transcript</dt>
            <dd>
              {transcript.length} {transcript.length === 1 ? "turn" : "turns"}
              {candidateTurns > 0 ? ` · ${candidateTurns} ${candidateTurns === 1 ? "answer" : "answers"}` : ""}
            </dd>
          </div>
          <div>
            <dt>Focus</dt>
            <dd>{formatFocusLabel(session.mode)}</dd>
          </div>
        </dl>

        <div className="mi-card-actions mi-report-toolbar">
          <button
            type="button"
            className="wb-button wb-button-secondary"
            disabled={transcript.length === 0}
            onClick={() => void copyTranscript()}
          >
            {copyStatus === "copied" ? "Copied!" : "Copy Transcript"}
          </button>
          <button
            type="button"
            className="wb-button wb-button-secondary"
            disabled={transcript.length === 0}
            onClick={downloadTranscript}
          >
            Download Transcript (.txt)
          </button>
          {copyStatus === "error" ? (
            <span className="mi-notice" data-tone="danger" role="alert">
              Copy failed. Use Download Transcript instead.
            </span>
          ) : null}
          {downloadError ? (
            <span className="mi-notice" data-tone="danger" role="alert">
              {downloadError}
            </span>
          ) : null}
        </div>
      </section>

      <section className="mi-card" aria-labelledby="mi-performance-title">
        <div className="mi-card-head">
          <p className="mi-overline">Performance</p>
          <h2 id="mi-performance-title">Performance report</h2>
          <p>Only what your transcript shows is evaluated. Nothing is invented to fill gaps.</p>
        </div>

        <div className="mi-score-overview">
          {overall != null ? (
            <>
              <ScoreMeter
                score={overall}
                label="Overall interview score"
                description={`Overall interview score ${overall} out of 100`}
              />
              <div>
                <p className="mi-score-caption">Overall score</p>
                <p className="mi-muted">Coaching estimate grounded in this transcript only.</p>
              </div>
            </>
          ) : (
            <div className="mi-score-unavailable">
              <p className="mi-score-caption">
                {body.too_short || body.scoring_available === false ? "Too short to score" : "Unscored"}
              </p>
              <p className="mi-muted">{scoringUnavailableReason}</p>
            </div>
          )}
        </div>

        {summary ? <p className="mi-report-summary-block">{summary}</p> : null}
        {body.fallback_note ? <p className="mi-fine">{body.fallback_note}</p> : null}

        <BreakdownBars breakdown={breakdown} />

        <div className="mi-report-columns">
          <div className="mi-report-block">
            <h3>What went well</h3>
            {strengths.length > 0 ? (
              <ul className="mi-list-clean">
                {strengths.map((item, index) => (
                  <li key={`strength-${index}`}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="mi-muted">No grounded strengths were recorded for this session.</p>
            )}
          </div>

          <div className="mi-report-block">
            <h3>Where to improve</h3>
            {improvements.length > 0 ? (
              <ul className="mi-list-clean">
                {improvements.map((item, index) => (
                  <li key={`improvement-${index}`}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="mi-muted">No specific improvement notes were recorded.</p>
            )}
          </div>
        </div>

        <div className="mi-report-block">
          <h3>Recommended next steps</h3>
          {nextSteps.length > 0 ? (
            <ol className="mi-list-ordered">
              {nextSteps.map((item, index) => (
                <li key={`next-${index}`}>{item}</li>
              ))}
            </ol>
          ) : (
            <p className="mi-muted">
              Run another live interview to compare your answers and build on this transcript.
            </p>
          )}
          <div className="mi-next-links">
            <Link className="wb-button wb-button-secondary" href="/resume-analysis">
              Review resume analysis
            </Link>
            <Link className="wb-button wb-button-secondary" href="/learning">
              Open learning paths
            </Link>
          </div>
        </div>
      </section>

      <TranscriptSection turns={transcript} interviewerName={interviewer} />
    </div>
  );
}

export function InterviewReport() {
  const { sessionId = "" } = useParams();
  const { auth, ownerId, loading } = useInterviewOwner();
  if (!ownerId) {
    return (
      <div className="mi-page mi-report">
        <PageHeader
          title={loading ? "Checking your session…" : "Report unavailable"}
          description={
            loading ? undefined : "This report is only available to the account that saved the session."
          }
        />
        {!loading ? (
          <section className="mi-card">
            <p className="mi-muted">
              Sign in with the account that completed this interview, or return to your own reports.
            </p>
            <div className="mi-card-actions">
              <Link className="wb-button wb-button-secondary" href="/mock-interview/reports">
                Back to reports
              </Link>
            </div>
          </section>
        ) : null}
      </div>
    );
  }
  return <Report key={sessionId + auth} sessionId={sessionId} />;
}
