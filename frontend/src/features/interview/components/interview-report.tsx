import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Link } from "@/shared/ui/router-link";
import { apiRequest } from "@/shared/api/client";
import { Button, PageHeader } from "@/shared/ui/workbench";
import type { InterviewAssessment, InterviewCapabilities, InterviewReportPayload, Session } from "@/features/interview/types";
import { useInterviewOwner } from "@/features/interview/use-interview-owner";
import {
  answerCaption,
  criterionKind,
  criterionKindLabel,
  difficultyLabel,
  formatSessionDate,
  modeLabel,
  outcomeLabel,
  reportMethod,
  sourceLabel,
} from "../presentation";
import "@/features/interview/interview-phase-four.css";

type SavedReport = {
  session: Session;
  report: InterviewReportPayload;
  missing_question_count?: number;
  unlinked_answers?: Array<{ id: string; text: string }>;
  intelligence?: {
    source: string;
    difficulty: string;
    sources: Array<{ kind: string; availability: string }>;
    assessment: InterviewAssessment | null;
  } | null;
};

function Report({ sessionId }: { sessionId: string }) {
  const [data, setData] = useState<SavedReport>();
  const [error, setError] = useState(false);
  const [canAssess, setCanAssess] = useState(false);
  const [assessment, setAssessment] = useState<InterviewAssessment | null>(null);
  const [busy, setBusy] = useState(false);
  const [assessmentMessage, setAssessmentMessage] = useState("");
  const [consent, setConsent] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<SavedReport>("/interviews/" + sessionId + "/report", { signal: controller.signal }).then(
      (result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setAssessment(result.intelligence?.assessment ?? null);
        if (result.intelligence) void apiRequest<InterviewCapabilities>("/interviews/capabilities", { signal: controller.signal })
          .then((value) => { if (!controller.signal.aborted) setCanAssess(value.assessment); }, () => undefined);
      },
      () => { if (!controller.signal.aborted) setError(true); },
    );
    return () => controller.abort();
  }, [sessionId]);

  async function requestAssessment() {
    if (!canAssess || !consent || busy) return;
    setBusy(true);
    setAssessmentMessage("");
    try {
      const result = await apiRequest<InterviewAssessment>("/interviews/" + sessionId + "/assessment", {
        method: "POST", body: JSON.stringify({ consent }),
      });
      setAssessment(result);
    } catch {
      setAssessmentMessage("Assessment could not be saved. Your answers are still available. You can retry.");
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <div className="mi-page mi-report">
        <PageHeader
          overline="Mock interview report"
          title={error ? "Report unavailable" : "Loading practice report"}
          description={error ? undefined : "Reading the saved questions and answers for this session."}
        />
        {error ? (
          <section className="mi-card">
            <p className="mi-notice" data-tone="danger" role="alert">A saved report could not be opened.</p>
            <div className="mi-card-actions"><Link className="wb-button wb-button-secondary" href="/mock-interview">Back to practice</Link></div>
          </section>
        ) : (
          <div className="mi-skeleton" role="status" aria-label="Loading report">
            <span style={{ width: "46%" }} /><span style={{ width: "82%" }} /><span style={{ width: "64%" }} />
          </div>
        )}
      </div>
    );
  }

  const { report, session } = data;
  const body = report.report;
  const version = report.report_version || body?.report_version;
  const evidenceOnly = version === "interview-evidence-v1";
  const overall = report.overall_score ?? body?.overall_score;
  const generation = body?.generation_status || report.generation_status;
  const reviews = body?.question_reviews ?? [];
  const planned = evidenceOnly ? body?.planned_count : session.question_count;
  const answered = evidenceOnly ? body?.answered_count : undefined;
  const date = formatSessionDate(session.created_at);
  const method = reportMethod({ evidenceOnly, generation });
  const title = data.intelligence ? "Practice assessment" : method.title;
  const sourceUnavailable = Boolean(data.intelligence?.sources.some((item) => item.availability === "unavailable"));
  const assessmentReady = assessment?.status === "available" || assessment?.status === "partial";
  const historicalDimensions = [
    ["Communication estimate", report.communication_score ?? body?.communication_score],
    ["Structure estimate", report.structure_score ?? body?.structure_score],
    ["Content estimate", report.content_score ?? body?.content_score],
  ].filter(([name, value]) => value != null && (generation === "ai_generated" || name === "Communication estimate" || value !== overall));

  return (
    <div className="mi-page mi-report">
      <PageHeader
        overline="Mock interview report"
        title={session.target_role ? session.target_role + " practice report" : "Practice *report*"}
        description="The questions you were asked, the answers you saved, and only the evidence that actually exists."
        actions={<Link className="wb-button wb-button-secondary" href="/mock-interview">All sessions</Link>}
      />

      <div className="mi-report-grid">
        <div className="mi-report-main">
          <section className="mi-card mi-report-hero" aria-labelledby="mi-outcome-title">
            <div className="mi-report-hero-head">
              <div>
                <p className="mi-overline">Outcome</p>
                <h2 id="mi-outcome-title">{title}</h2>
              </div>
              <span className="mi-chip" data-tone={data.intelligence ? (assessmentReady ? "success" : "accent") : method.tone}>
                {data.intelligence ? (assessment ? "Assessment " + assessment.status : "Assessment not requested") : evidenceOnly ? "Evidence only" : "Historical report"}
              </span>
            </div>
            <p className="mi-muted">{method.explanation}</p>
            <dl className="mi-facts">
              {date ? <div><dt>Date</dt><dd>{date}</dd></div> : null}
              <div><dt>Focus</dt><dd>{modeLabel(session.mode)}</dd></div>
              <div><dt>Status</dt><dd>{session.status === "completed" ? "Completed" : "Saved report"}</dd></div>
              {planned != null ? <div><dt>Questions</dt><dd>{planned} planned{answered != null ? " · " + answered + " answered · " + Math.max(0, planned - answered) + " unanswered" : ""}</dd></div> : null}
              {data.intelligence ? <div><dt>Source</dt><dd>{sourceLabel(data.intelligence.source)}</dd></div> : null}
              {data.intelligence ? <div><dt>Difficulty</dt><dd>{difficultyLabel(data.intelligence.difficulty)}</dd></div> : null}
            </dl>
            {sourceUnavailable ? (
              <p className="mi-notice" data-tone="warning" role="status">A source is no longer available. The saved questions are still shown below.</p>
            ) : null}
            {data.missing_question_count ? (
              <p className="mi-notice" role="status">Some saved questions have no detail in this report ({data.missing_question_count} missing).</p>
            ) : null}
          </section>

          {!evidenceOnly ? (
            <section className="mi-card" aria-labelledby="mi-history-scores-title">
              <div className="mi-card-head">
                <p className="mi-overline">Historical estimates</p>
                <h2 id="mi-history-scores-title">Kept exactly as they were saved</h2>
                <p>These numbers are historical. They are not recalculated, and they are not part of the current evidence-only contract.</p>
              </div>
              {overall == null ? <p className="mi-muted">Overall score unavailable.</p> : <p className="mi-muted">Historical overall score {overall}/100</p>}
              {historicalDimensions.length > 0 ? (
                <dl className="mi-score-table">
                  {historicalDimensions.map(([label, value]) => (
                    <div className="mi-score-row" key={label}><dt>{label}</dt><dd>{value}/100</dd></div>
                  ))}
                </dl>
              ) : null}
              {body?.practice_readiness?.composite_score != null ? (
                <p className="mi-fine">Historical readiness estimate {body.practice_readiness.composite_score}/100</p>
              ) : null}
              {body?.gaze_summary?.average_eye_contact_score != null ? (
                <p className="mi-fine">The legacy assessment included a camera-derived gaze estimate. No camera data is used now.</p>
              ) : null}
              <p className="mi-historical-note">Historical record · not regenerated</p>
            </section>
          ) : null}

          {!evidenceOnly && (body?.overall_summary || report.summary || body?.practice_plan?.length) ? (
            <section className="mi-card" aria-labelledby="mi-guidance-title">
              <div className="mi-card-head">
                <p className="mi-overline">Historical guidance</p>
                <h2 id="mi-guidance-title">What the old report said</h2>
              </div>
              {(body?.overall_summary || report.summary) ? <p className="mi-muted">{body?.overall_summary || report.summary}</p> : null}
              {body?.practice_plan?.length ? (
                <ul className="mi-summary-list">{body.practice_plan.map((item, index) => <li key={index}>{item}</li>)}</ul>
              ) : null}
            </section>
          ) : null}

          <section className="mi-card" aria-labelledby="mi-questions-title">
            <div className="mi-card-head">
              <p className="mi-overline">Transcript</p>
              <h2 id="mi-questions-title">Questions and answers</h2>
              <p>Answers are shown exactly as saved. Open a question to read the evidence and any coaching that exists for it.</p>
            </div>
            {reviews.length === 0 ? <p className="mi-muted">Question and answer details are unavailable in this report.</p> : null}
            <div className="mi-review-list">
              {reviews.map((review, index) => {
                const attempted = Boolean(review.answer?.trim()) && review.verdict !== "unattempted";
                const criteria = assessment?.items?.find((item) => item.question_id === review.question_id)?.criteria ?? [];
                return (
                  <details className="mi-review" key={review.question_id || index} open>
                    <summary>
                      <span className="mi-review-index">{String(review.position ?? index + 1).padStart(2, "0")}</span>
                      <span className="mi-review-question">{review.question || "Question unavailable"}</span>
                      <span className="mi-review-state">{answerCaption(review)}</span>
                    </summary>
                    <div className="mi-review-body">
                      <p className="mi-answer-block" data-empty={!attempted}>
                        {attempted ? review.answer : "Saved answer unavailable."}
                      </p>
                      {criteria.length ? (
                        <div className="mi-criteria">
                          {criteria.map((criterion) => {
                            const kind = criterionKind(criterion.source);
                            return (
                              <article className="mi-criterion" data-kind={kind} key={criterion.criterion_id}>
                                <div className="mi-criterion-head">
                                  <strong>{criterion.description}</strong>
                                  <span className="mi-criterion-source">{criterionKindLabel(kind)} · {outcomeLabel(criterion.outcome)}</span>
                                </div>
                                {criterion.quote ? <blockquote className="mi-quote">{criterion.quote}</blockquote> : null}
                                <p>{criterion.explanation}</p>
                                {criterion.improvement ? <p className="mi-improvement"><strong>Try this</strong> · {criterion.improvement}</p> : null}
                              </article>
                            );
                          })}
                        </div>
                      ) : null}
                      {!evidenceOnly && attempted && review.score != null ? (
                        <p className="mi-fine">Historical answer score {review.score}/100</p>
                      ) : null}
                      {!evidenceOnly && attempted && review.interviewer_feedback ? (
                        <p className="mi-fine">Historical feedback · {review.interviewer_feedback}</p>
                      ) : null}
                      {evidenceOnly && review.word_count == null && attempted ? (
                        <p className="mi-fine">This saved answer has no recorded length.</p>
                      ) : null}
                    </div>
                  </details>
                );
              })}
            </div>
            {data.unlinked_answers?.length ? (
              <div className="mi-stack-tight" style={{ paddingTop: 16, borderTop: "1px solid var(--hairline)" }}>
                <h3>Answers with no matching question</h3>
                {data.unlinked_answers.map((answer) => <p key={answer.id} className="mi-answer-block">{answer.text}</p>)}
              </div>
            ) : null}
          </section>
        </div>

        <aside className="mi-report-side">
          {data.intelligence ? (
            <section className="mi-card" aria-labelledby="mi-assessment-title">
              <p className="mi-overline">Assessment</p>
              <h2 id="mi-assessment-title" style={{ fontFamily: "var(--font-display)", fontSize: 22 }}>Checks and coaching</h2>
              <p className="mi-fine">
                Reviewed factual checks and AI coaching appear beside the relevant answers. Overall performance is unassessed.
              </p>
              <p className="mi-chip" data-tone={assessmentReady ? "success" : assessment ? "accent" : "neutral"}>
                {busy ? "Preparing assessment…" : assessment ? "Assessment " + assessment.status : "No assessment requested."}
              </p>
              {canAssess && !assessmentReady ? (
                <>
                  <label className="mi-check">
                    <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                    <span>Allow AI processing of eligible saved answers for coaching.</span>
                  </label>
                  <Button variant="primary" disabled={!consent || busy} onClick={() => void requestAssessment()}>
                    {assessment ? "Retry or check assessment" : "Request assessment"}
                  </Button>
                </>
              ) : null}
              {!canAssess && !assessment ? (
                <p className="mi-fine">Assessment is not available in this environment. The saved answers remain available.</p>
              ) : null}
              {assessmentMessage ? <p className="mi-notice" data-tone="danger" role="alert">{assessmentMessage}</p> : null}
            </section>
          ) : null}

          <section className="mi-card mi-legend" aria-labelledby="mi-legend-title">
            <p className="mi-overline">Reading this report</p>
            <h2 id="mi-legend-title" style={{ fontFamily: "var(--font-display)", fontSize: 22 }}>Evidence is not coaching</h2>
            <ul className="mi-legend-list">
              <li data-kind="evidence">
                <span className="mi-legend-swatch" aria-hidden="true" />
                <span><strong>Reviewed factual check</strong> compares an answer with a reviewed reference. It can be satisfied, not satisfied, or insufficient.</span>
              </li>
              <li data-kind="coaching">
                <span className="mi-legend-swatch" aria-hidden="true" />
                <span><strong>AI coaching</strong> comments on structure and clarity. It does not establish technical truth or hiring suitability.</span>
              </li>
              <li>
                <span className="mi-legend-swatch" aria-hidden="true" />
                <span><strong>Unavailable</strong> means no evidence was returned. Nothing is filled in to make the report look complete.</span>
              </li>
            </ul>
            <p className="mi-fine">
              {evidenceOnly
                ? "This report contains no overall score, readiness estimate, or confidence value."
                : "Scores on this page are historical. Current rounds produce evidence-only reports."}
            </p>
          </section>
        </aside>
      </div>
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
          overline="Mock interview report"
          title={loading ? "Checking your account" : "Report unavailable"}
          description={loading ? undefined : "This report is only available to the account that saved the session."}
        />
        {!loading ? (
          <section className="mi-card">
            <p className="mi-muted">Sign in with the account that completed this round, or return to your own practice sessions.</p>
            <div className="mi-card-actions"><Link className="wb-button wb-button-secondary" href="/mock-interview">Back to practice</Link></div>
          </section>
        ) : null}
      </div>
    );
  }
  return <Report key={sessionId + auth} sessionId={sessionId} />;
}
