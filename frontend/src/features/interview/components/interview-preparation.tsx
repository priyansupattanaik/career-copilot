import { Link } from "@/shared/ui/router-link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "@/shared/lib/client";
import { Button, PageHeader } from "@/shared/ui/workbench";
import {
  createInterviewPreparation,
  type ConfirmedJobDescription,
  type ConfirmedResume,
  type InterviewPreparation,
  type PreparationQuestion,
} from "@/features/interview/preparation";
import type { InterviewCapabilities } from "../interview.types";
import "@/features/interview/interview-phase-four.css";

function sourceLabel(source: PreparationQuestion["source"]) {
  return source === "ai" ? "Targeted" : source === "question_bank" ? "Practice bank" : "Your context";
}

function difficultyTone(difficulty: PreparationQuestion["difficulty"]) {
  return difficulty === "hard" ? "warning" : difficulty === "medium" ? "accent" : undefined;
}

function QuestionList({ title, description, questions }: { title: string; description: string; questions: PreparationQuestion[] }) {
  return (
    <section className="mi-card mi-qlist" aria-label={title}>
      <div className="mi-qlist-head">
        <div className="mi-card-head">
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        <span className="mi-qlist-count">{questions.length} {questions.length === 1 ? "question" : "questions"}</span>
      </div>
      {questions.length ? (
        <ol className="mi-qlist-items">
          {questions.map((item, index) => (
            <li key={`${item.question}-${index}`}>
              <p>{item.question}</p>
              <div className="mi-qlist-tags">
                {item.skill ? <span className="mi-tag">{item.skill}</span> : null}
                <span className="mi-tag" data-tone={difficultyTone(item.difficulty)}>{item.difficulty}</span>
                <span className="mi-tag">{sourceLabel(item.source)}</span>
              </div>
            </li>
          ))}
        </ol>
      ) : <p className="mi-muted">No questions are available for this section.</p>}
    </section>
  );
}

export function InterviewPreparationHome() {
  const [resumes, setResumes] = useState<ConfirmedResume[]>([]);
  const [jobs, setJobs] = useState<ConfirmedJobDescription[]>([]);
  const [resumeVersionId, setResumeVersionId] = useState("");
  const [personalization, setPersonalization] = useState(false);
  const [jobDescriptionId, setJobDescriptionId] = useState("");
  const [sourceLoading, setSourceLoading] = useState(true);
  const [sourceError, setSourceError] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState<InterviewPreparation | null>(null);

  const confirmedResumes = useMemo(
    () => resumes.filter((resume) => resume.latest_version?.extraction_status === "confirmed"),
    [resumes],
  );
  const confirmedJobs = useMemo(
    () => jobs.filter((job) => job.extraction_status === "confirmed"),
    [jobs],
  );

  const loadSources = useCallback(async () => {
    setSourceLoading(true);
    setSourceError("");
    try {
      const [resumeRows, jobRows] = await Promise.all([
        apiRequest<ConfirmedResume[]>("/resumes"),
        apiRequest<ConfirmedJobDescription[]>("/job-descriptions"),
      ]);
      const availableResumes = resumeRows.filter((resume) => resume.latest_version?.extraction_status === "confirmed");
      const availableJobs = jobRows.filter((job) => job.extraction_status === "confirmed");
      setResumes(resumeRows);
      setJobs(jobRows);
      setResumeVersionId((current) => availableResumes.some((resume) => resume.latest_version?.id === current) ? current : availableResumes.find((resume) => resume.is_active)?.latest_version?.id || availableResumes[0]?.latest_version?.id || "");
      setJobDescriptionId((current) => availableJobs.some((job) => job.id === current) ? current : availableJobs[0]?.id || "");
    } catch (reason) {
      setSourceError(reason instanceof Error ? reason.message : "Your preparation sources could not be loaded.");
    } finally {
      setSourceLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<InterviewCapabilities>("/interviews/capabilities", { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setPersonalization(value.personalization); }, () => undefined);
    queueMicrotask(() => {
      void loadSources();
    });
    return () => controller.abort();
  }, [loadSources]);

  async function generate() {
    if (!resumeVersionId || !jobDescriptionId) return;
    setLoading(true);
    setError("");
    try {
      setData(await createInterviewPreparation({ resume_version_id: resumeVersionId, job_description_id: jobDescriptionId }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Interview preparation could not be generated.");
    } finally {
      setLoading(false);
    }
  }

  const setupHref = data
    ? "/mock-interview/live?" + new URLSearchParams({
      target_role: data.target_role,
      ...(personalization ? { resume_version_id: data.resume_version_id, job_description_id: data.job_description_id } : {}),
    }).toString()
    : "/mock-interview/live";

  const documentsReady = confirmedResumes.length > 0 && confirmedJobs.length > 0;

  return (
    <div className="mi-page mi-preparation">
      <PageHeader
        title="Prepare from your *resume*"
        actions={confirmedResumes.length > 0 && confirmedJobs.length > 0 ?
          <Link className="wb-button wb-button-secondary" href="/mock-interview/live">Start live interview</Link> : undefined}
      />

      {sourceLoading ? (
        <div className="mi-prep-grid" role="status" aria-label="Loading preparation sources">
          <div className="mi-skeleton"><span style={{ width: "46%" }} /><span style={{ width: "88%" }} /><span style={{ width: "70%" }} /></div>
          <div className="mi-skeleton"><span style={{ width: "60%" }} /><span style={{ width: "80%" }} /></div>
        </div>
      ) : sourceError ? (
        <section className="mi-card">
          <div className="mi-state">
            <p className="mi-overline">Preparation unavailable</p>
            <h2>Your preparation sources could not be loaded</h2>
            <p className="mi-muted">{sourceError}</p>
            <div className="mi-card-actions">
              <Button onClick={() => void loadSources()}>Try again</Button>
              <Link className="wb-button wb-button-secondary" href="/mock-interview/live">Start live interview</Link>
            </div>
          </div>
        </section>
      ) : !documentsReady ? (
        <div className="mi-prep-empty">
          <section className="mi-card" aria-labelledby="mi-sources-title">
            <div className="mi-card-head">
              <p className="mi-overline">Preparation sources</p>
              <h2 id="mi-sources-title">Two confirmed documents unlock preparation</h2>
              <p>Preparation compares the words in a confirmed job description with a confirmed resume. It does not score you.</p>
            </div>
            <ul className="mi-check-list">
              <li data-ready={confirmedResumes.length > 0}>
                <span className="mi-check-mark" aria-hidden="true">{confirmedResumes.length > 0 ? "✓" : "1"}</span>
                <span className="mi-check-copy">
                  <strong>Confirmed resume</strong>
                  <span className="mi-fine">{confirmedResumes.length > 0 ? `${confirmedResumes.length} confirmed resume${confirmedResumes.length === 1 ? "" : "s"} available.` : "Confirm a resume in Resume Analysis to use it here."}</span>
                </span>
                <Link className="mi-link" href="/resume-analysis">Review resume</Link>
              </li>
              <li data-ready={confirmedJobs.length > 0}>
                <span className="mi-check-mark" aria-hidden="true">{confirmedJobs.length > 0 ? "✓" : "2"}</span>
                <span className="mi-check-copy">
                  <strong>Confirmed job description</strong>
                  <span className="mi-fine">{confirmedJobs.length > 0 ? `${confirmedJobs.length} confirmed job description${confirmedJobs.length === 1 ? "" : "s"} available.` : "Confirm a job description from Jobs to use it here."}</span>
                </span>
                <Link className="mi-link" href="/jobs">Find a job</Link>
              </li>
            </ul>
          </section>
          <aside className="mi-card" aria-labelledby="mi-generic-prep-title">
            <p className="mi-overline">Available now</p>
            <h2 id="mi-generic-prep-title" style={{ fontFamily: "var(--font-display)", fontSize: 24 }}>Start without documents</h2>
            <p className="mi-muted">
              Start a live interview with Elena Vance. No resume or job description is required to begin.
            </p>
            <div className="mi-card-actions">
              <Link className="wb-button wb-button-primary" href="/mock-interview/live">Start live interview</Link>
            </div>
          </aside>
        </div>
      ) : (
        <>
          <div className="mi-prep-grid">
            <div className="mi-stack">
              <section className="mi-card" aria-labelledby="mi-context-title">
                <div className="mi-card-head">
                  <p className="mi-overline">Preparation context</p>
                  <h2 id="mi-context-title">Choose the documents to compare</h2>
                  <p>Your active confirmed resume is selected by default. Use the same resume and job as the resume check when you can.</p>
                </div>
                <div className="mi-field-row">
                  <label className="mi-field">
                    <span className="mi-field-label">Confirmed resume</span>
                    <span className="mi-select-wrap">
                      <select className="mi-select" value={resumeVersionId} onChange={(event) => setResumeVersionId(event.target.value)}>
                        {confirmedResumes.map((resume) => <option key={resume.latest_version?.id} value={resume.latest_version?.id}>{resume.title}{resume.is_active ? " (active)" : ""}</option>)}
                      </select>
                      <svg className="mi-select-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  </label>
                  <label className="mi-field">
                    <span className="mi-field-label">Confirmed job description</span>
                    <span className="mi-select-wrap">
                      <select className="mi-select" value={jobDescriptionId} onChange={(event) => setJobDescriptionId(event.target.value)}>
                        {confirmedJobs.map((job) => <option key={job.id} value={job.id}>{job.role_title || job.title}{job.company ? " / " + job.company : ""}</option>)}
                      </select>
                      <svg className="mi-select-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  </label>
                </div>
                <div className="mi-card-actions">
                  <Button variant="primary" disabled={loading || !resumeVersionId || !jobDescriptionId} loading={loading} onClick={() => void generate()}>
                    {loading ? "Loading preparation…" : data ? "Refresh preparation" : "Review preparation"}
                  </Button>
                  {data ? <Link className="wb-button wb-button-secondary" href={setupHref}>{personalization ? "Use sources in setup" : "Set up generic practice"}</Link> : null}
                </div>
              </section>

              {data ? (
                <section className="mi-card" aria-labelledby="mi-readiness-title">
                  <div className="mi-card-head">
                    <p className="mi-overline">Document overlap</p>
                    <h2 id="mi-readiness-title"><span className="mi-readiness-score">{data.interview_readiness.score}%</span> of the job words are in the resume</h2>
                    <p>{data.interview_readiness.summary}</p>
                  </div>
                  <div className="mi-readiness">
                    <div className="mi-meter" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, data.interview_readiness.score))}%` }} /></div>
                    <p className="mi-fine">
                      {data.interview_readiness.source_analysis_id ? "Carried over from your resume analysis." : "Measured from the saved documents."}
                    </p>
                  </div>
                  <div className="mi-field-row">
                    <div className="mi-stack-tight">
                      <span className="mi-field-label">Matched requirements</span>
                      <div className="mi-qlist-tags">
                        {data.interview_readiness.matched_skills.length ? data.interview_readiness.matched_skills.map((skill) => <span className="mi-tag" key={skill} data-tone="accent">{skill}</span>) : <span className="mi-muted">No matched requirements were returned.</span>}
                      </div>
                    </div>
                    <div className="mi-stack-tight">
                      <span className="mi-field-label">Not found in the resume</span>
                      <div className="mi-qlist-tags">
                        {data.interview_readiness.missing_skills.length ? data.interview_readiness.missing_skills.map((skill) => <span className="mi-tag" key={skill} data-tone="warning">{skill}</span>) : <span className="mi-muted">No missing requirements were returned.</span>}
                      </div>
                    </div>
                  </div>
                </section>
              ) : null}

              {data ? (
                <section className="mi-card" aria-labelledby="mi-study-title">
                  <div className="mi-card-head">
                    <p className="mi-overline">Study plan</p>
                    <h2 id="mi-study-title">Requirements to revisit</h2>
                    <p>These are job requirements that were not found in the selected resume. Not found is not the same as missing from your ability.</p>
                  </div>
                  {data.study_topics.length ? data.study_topics.map((topic) => (
                    <article key={topic.topic} className="mi-stack-tight" style={{ paddingTop: 14, borderTop: "1px solid var(--hairline)" }}>
                      <div className="mi-history-row-top">
                        <strong style={{ fontSize: 14 }}>{topic.topic}</strong>
                        <span className="mi-tag" data-tone={topic.priority === "high" ? "warning" : topic.priority === "medium" ? "accent" : undefined}>{topic.priority} priority</span>
                      </div>
                      <p className="mi-muted">{topic.reason}</p>
                    </article>
                  )) : <p className="mi-muted">No missing requirements were found in the selected resume.</p>}
                </section>
              ) : null}
            </div>

            <aside className="mi-stack mi-sticky">
              <section className="mi-card" aria-labelledby="mi-method-title">
                <p className="mi-overline">How this works</p>
                <h2 id="mi-method-title" style={{ fontFamily: "var(--font-display)", fontSize: 22 }}>Word overlap, honestly labeled</h2>
                <ul className="mi-summary-list">
                  <li>The percentage compares job-description wording with resume wording.</li>
                  <li>It is not a hiring prediction, readiness score, or assessment of ability.</li>
                  <li>Questions are preparation prompts; answers still belong to you.</li>
                </ul>
                {data?.interview_readiness.missing_skills.length ? (
                  <div className="mi-summary-note">
                    <Link className="mi-link" href="/learning">Explore Learning Path for focus areas</Link>
                  </div>
                ) : null}
              </section>
            </aside>
          </div>

          {error ? <p className="mi-notice" data-tone="danger" role="alert">{error}</p> : null}
          {loading ? <div className="mi-skeleton" role="status" aria-label="Generating preparation"><span style={{ width: "52%" }} /><span style={{ width: "90%" }} /><span style={{ width: "76%" }} /></div> : null}

          {data ? (
            <div className="mi-stack">
              <QuestionList title="Resume questions" description="Explain only skills and experience documented in the selected resume." questions={data.resume_questions} />
              {data.project_questions.map((project) => <QuestionList key={project.project_name} title={`${project.project_name} project questions`} description="Discuss your responsibilities, decisions, and next improvements honestly." questions={project.questions} />)}
              <QuestionList title="Job-description questions" description="Questions from the job description you selected." questions={data.jd_questions} />
              <QuestionList title="Focus-area questions" description="Use these requirements to guide preparation; missing means not found in the selected resume, not that you lack the skill." questions={data.missing_skill_questions} />
              <QuestionList title="Coding questions" description="State your approach, edge cases, tests, and complexity before implementation." questions={data.coding_questions} />
              <QuestionList title="HR questions" description="Use concise, truthful examples from your experience." questions={data.hr_questions} />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
