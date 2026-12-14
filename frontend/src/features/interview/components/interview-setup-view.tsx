import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Link } from "@/shared/ui/router-link";
import { apiRequest } from "@/shared/api/client";
import { Button, PageHeader } from "@/shared/ui/workbench";
import {
  clearLiveInterview, createLiveInterview, loadLiveInterview, saveLiveInterview, type LiveSetup,
} from "@/features/interview/live-store";
import { interviewAuthentication, useInterviewOwner } from "@/features/interview/use-interview-owner";
import { InterviewDeviceCheck } from "./interview-device-check";
import type { InterviewCapabilities, PreparedQuestion } from "../types";
import { difficultyLabel, difficultyNote, modeLabel, sourceLabel } from "../presentation";
import "@/features/interview/interview-phase-four.css";

type Source = "generic" | "role_topic" | "resume" | "resume_jd";
type Resume = { title: string; latest_version?: { id: string; extraction_status: string } };
type Job = { id: string; title: string; extraction_status: string };

export function InterviewSetupView() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { ownerId, auth, loading } = useInterviewOwner();
  const [mode, setMode] = useState<LiveSetup["mode"]>("mixed");
  const [targetRole, setTargetRole] = useState((searchParams.get("target_role") || "").slice(0, 200));
  const [questionCount, setQuestionCount] = useState(5);
  const [error, setError] = useState("");
  const [capabilities, setCapabilities] = useState<InterviewCapabilities>();
  const [source, setSource] = useState<Source>(searchParams.has("resume_version_id") ? "resume_jd" : "generic");
  const [topic, setTopic] = useState("");
  const [difficulty, setDifficulty] = useState("beginner");
  const [consent, setConsent] = useState(false);
  const [resumeId, setResumeId] = useState(searchParams.get("resume_version_id") || "");
  const [jobId, setJobId] = useState(searchParams.get("job_description_id") || "");
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const existing = ownerId && loadLiveInterview(ownerId);
  const selectedSource = capabilities?.personalization ? source : "generic";
  const needsResume = selectedSource === "resume" || selectedSource === "resume_jd";
  const personalized = selectedSource !== "generic";
  const checkingPreparedSource = source !== "generic" && capabilities === undefined;

  useEffect(() => {
    if (!ownerId) return;
    const controller = new AbortController();
    void apiRequest<InterviewCapabilities>("/interviews/capabilities", { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setCapabilities(value);
      }, () => {
        if (!controller.signal.aborted) setCapabilities({ personalization: false, assessment: false, numerical_scores: false });
      });
    return () => controller.abort();
  }, [ownerId]);
  useEffect(() => {
    if (!needsResume || !ownerId) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    void Promise.all([
      apiRequest<Resume[]>("/resumes", options),
      selectedSource === "resume_jd" ? apiRequest<Job[]>("/job-descriptions", options) : Promise.resolve([]),
    ]).then(([resumeRows, jobRows]) => {
      if (controller.signal.aborted) return;
      setResumes(resumeRows.filter((row) => row.latest_version?.extraction_status === "confirmed"));
      setJobs(jobRows.filter((row) => row.extraction_status === "confirmed"));
    }, () => { if (!controller.signal.aborted) setError("Confirmed sources could not be loaded."); });
    return () => controller.abort();
  }, [needsResume, selectedSource, ownerId]);
  useEffect(() => () => operation.current?.abort(), []);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ownerId || checkingPreparedSource || operation.current || auth !== interviewAuthentication()) return;
    if (loadLiveInterview(ownerId)) {
      setError("Resume or discard your existing round before starting another.");
      return;
    }
    const controller = new AbortController();
    operation.current = controller;
    setError("");
    setBusy(true);
    try {
      const live = createLiveInterview(ownerId, { mode, target_role: targetRole.trim() || null, question_count: questionCount });
      if (selectedSource !== "generic") {
        const plan = await apiRequest<{ id: string; questions: PreparedQuestion[] }>("/interviews/plans", {
          method: "POST", signal: controller.signal, body: JSON.stringify({
            source: selectedSource, mode, difficulty, question_count: questionCount, target_role: targetRole.trim(),
            topic: topic.trim() || null, consent,
            resume_version_id: needsResume ? resumeId : null,
            job_description_id: selectedSource === "resume_jd" ? jobId : null,
          }),
        });
        if (controller.signal.aborted || auth !== interviewAuthentication()) return;
        live.id = "local-" + plan.id;
        live.planId = plan.id;
        live.difficulty = difficulty;
        live.questions = plan.questions.map(({ question_key, ...question }) => ({ ...question, id: question_key }));
      }
      saveLiveInterview(live);
      navigate("/mock-interview/session/" + live.id);
    } catch {
      if (!controller.signal.aborted) setError(selectedSource === "generic"
        ? "A local round could not be created in this tab."
        : "The plan could not be prepared. Check your inputs, retry, or choose generic practice.");
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="mi-page mi-setup">
      <PageHeader
        overline="Mock interview · setup"
        title="Set up *practice*"
        description="Choose what the round covers. The plan is fixed before you start, and your answers stay in this tab until you save."
        actions={<Link className="wb-button wb-button-secondary" href="/mock-interview">Back to practice</Link>}
      />

      {existing ? (
        <section className="mi-card mi-draft-card" aria-labelledby="mi-unfinished-title">
          <div className="mi-card-head">
            <p className="mi-overline">Unfinished round</p>
            <h2 id="mi-unfinished-title">Your draft is still open</h2>
            <p>
              {existing.setup.question_count} questions · {modeLabel(existing.setup.mode)}
              {existing.setup.target_role ? " · " + existing.setup.target_role : ""}. Resume it in this tab, or discard it before starting another round.
            </p>
          </div>
          <div className="mi-card-actions">
            <Link className="wb-button wb-button-primary" href={"/mock-interview/session/" + existing.id}>Resume round</Link>
            <Button variant="secondary" onClick={async () => {
              if (auth !== interviewAuthentication()) return;
              if (window.confirm("Discard this unfinished round and its answers?")) {
                try {
                  if (existing.planId) await apiRequest("/interviews/plans/" + existing.planId, { method: "DELETE" });
                } catch {
                  setError("The round could not be discarded. Try again.");
                  return;
                }
                clearLiveInterview(existing.ownerId, existing.id);
                setError("Draft discarded. Reload the page to set up a new round.");
              }
            }}>Discard draft</Button>
          </div>
          {error ? <p className="mi-notice" data-tone="danger" role="status">{error}</p> : null}
        </section>
      ) : (
        <form className="mi-setup-grid" onSubmit={start} aria-label="Practice setup">
          <div className="mi-setup-main">
            <section className="mi-card" aria-labelledby="mi-round-title">
              <div className="mi-card-head">
                <p className="mi-overline">Round</p>
                <h2 id="mi-round-title">What you will practise</h2>
                <p>A fixed set of questions in a fixed order. Your target role can appear in question wording.</p>
              </div>

              {capabilities?.personalization ? (
                <label className="mi-field">
                  <span className="mi-field-label">Interview source</span>
                  <select className="mi-select" value={selectedSource} disabled={busy}
                    onChange={(event) => { setSource(event.target.value as Source); setConsent(false); setError(""); }}>
                    <option value="generic">Generic practice</option>
                    <option value="role_topic">Role and topic</option>
                    <option value="resume">Confirmed resume</option>
                    <option value="resume_jd">Confirmed resume and job description</option>
                  </select>
                  <span className="mi-field-hint">
                    {selectedSource === "generic"
                      ? "Local practice bank. No document is sent anywhere."
                      : "Question planning uses the labels you select here. Explicit consent is required."}
                  </span>
                </label>
              ) : null}

              <div className="mi-field-row">
                <label className="mi-field">
                  <span className="mi-field-label">Focus</span>
                  <select className="mi-select" value={mode} disabled={busy}
                    onChange={(event) => setMode(event.target.value as LiveSetup["mode"])}>
                    <option value="mixed">Mixed</option>
                    <option value="behavioural">Behavioural</option>
                    <option value="technical">Technical</option>
                    <option value="hr">Background</option>
                  </select>
                </label>
                <label className="mi-field">
                  <span className="mi-field-label">Questions</span>
                  <select className="mi-select" value={questionCount} disabled={busy}
                    onChange={(event) => setQuestionCount(Number(event.target.value))}>
                    <option value={3}>3 questions</option>
                    <option value={5}>5 questions</option>
                    <option value={8}>8 questions</option>
                  </select>
                </label>
              </div>

              <label className="mi-field">
                <span className="mi-field-label">Target role</span>
                <input className="mi-input" value={targetRole} required={personalized}
                  maxLength={personalized ? 120 : 200} disabled={busy}
                  onChange={(event) => setTargetRole(event.target.value)} />
                <span className="mi-field-hint">
                  {personalized ? "Required for a prepared plan." : "Optional. Leave blank for a general round."}
                </span>
              </label>
            </section>

            {personalized ? (
              <section className="mi-card" aria-labelledby="mi-sources-title">
                <div className="mi-card-head">
                  <p className="mi-overline">Sources</p>
                  <h2 id="mi-sources-title">Plan from confirmed material</h2>
                  <p>Only confirmed documents are offered. Nothing is generated until you start and consent.</p>
                </div>
                {selectedSource === "role_topic" ? (
                  <label className="mi-field">
                    <span className="mi-field-label">Topic</span>
                    <input className="mi-input" required value={topic} maxLength={120} disabled={busy}
                      onChange={(event) => setTopic(event.target.value)} />
                  </label>
                ) : null}
                {needsResume ? (
                  <label className="mi-field">
                    <span className="mi-field-label">Confirmed resume</span>
                    <select className="mi-select" required value={resumeId} disabled={busy}
                      onChange={(event) => setResumeId(event.target.value)}>
                      <option value="">Choose a resume</option>
                      {resumes.map((row) => <option key={row.latest_version?.id} value={row.latest_version?.id}>{row.title}</option>)}
                    </select>
                  </label>
                ) : null}
                {selectedSource === "resume_jd" ? (
                  <label className="mi-field">
                    <span className="mi-field-label">Confirmed job description</span>
                    <select className="mi-select" required value={jobId} disabled={busy}
                      onChange={(event) => setJobId(event.target.value)}>
                      <option value="">Choose a job description</option>
                      {jobs.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}
                    </select>
                  </label>
                ) : null}
                <label className="mi-field">
                  <span className="mi-field-label">Difficulty</span>
                  <select className="mi-select" value={difficulty} disabled={busy}
                    onChange={(event) => setDifficulty(event.target.value)}>
                    <option value="beginner">Beginner · Foundations</option>
                    <option value="intermediate">Intermediate · Practical trade-offs</option>
                    <option value="advanced">Advanced · Competing constraints</option>
                  </select>
                  <span className="mi-field-hint">{difficultyNote(difficulty)}</span>
                </label>
                <label className="mi-check">
                  <input type="checkbox" required checked={consent} disabled={busy}
                    onChange={(event) => setConsent(event.target.checked)} />
                  <span>Allow AI processing of the role, topic, and selected source labels for question planning.</span>
                </label>
              </section>
            ) : null}

            <InterviewDeviceCheck />
          </div>

          <aside className="mi-setup-side">
            <section className="mi-card mi-summary mi-sticky" aria-labelledby="mi-summary-title">
              <p className="mi-overline">Round summary</p>
              <h2 id="mi-summary-title" style={{ fontFamily: "var(--font-display)", fontSize: 24 }}>Before you start</h2>
              <dl className="mi-facts">
                <div><dt>Source</dt><dd>{sourceLabel(selectedSource)}</dd></div>
                <div><dt>Focus</dt><dd>{modeLabel(mode)}</dd></div>
                <div><dt>Questions</dt><dd>{questionCount}</dd></div>
                {personalized ? <div><dt>Difficulty</dt><dd>{difficultyLabel(difficulty)}</dd></div> : null}
                <div><dt>Target role</dt><dd>{targetRole.trim() || "Not set"}</dd></div>
              </dl>
              <ul className="mi-summary-list">
                <li>Questions are fixed once the round starts.</li>
                <li>Answers are kept in this browser tab until you save.</li>
                <li>The saved report is evidence only, with no performance score.</li>
              </ul>
              <Button type="submit" variant="primary" disabled={!ownerId || busy || checkingPreparedSource}>
                {busy ? "Preparing questions…" : "Start practice"}
              </Button>
              {checkingPreparedSource ? <p className="mi-notice" role="status">Checking personalized practice availability…</p> : null}
              {source !== "generic" && capabilities && !capabilities.personalization ? (
                <p className="mi-notice" role="status">Personalized practice is unavailable. You can start generic practice with this setup.</p>
              ) : null}
              {loading ? <p className="mi-notice" role="status">Checking your account…</p> : null}
              {!loading && !ownerId ? <p className="mi-notice" data-tone="danger" role="alert">Your account could not be verified. Reload to try again.</p> : null}
              {error ? <p className="mi-notice" data-tone="danger" role="status">{error}</p> : null}
            </section>
          </aside>
        </form>
      )}
    </div>
  );
}
