import { Link } from "@/shared/ui/router-link";
import { PageHeader } from "@/shared/ui/workbench";
import { InterviewReportList } from "./interview-report-list";
import { PRIVACY_NOTE } from "../presentation";
import "@/features/interview/interview-phase-four.css";

export function InterviewHome() {
  return (
    <div className="mi-page mi-hub">
      <PageHeader
        title="Mock *interview*"
        actions={
          <Link className="wb-button wb-button-secondary" href="/mock-interview/preparation">
            Prepare from a resume
          </Link>
        }
      />

      <p className="mi-privacy-note" role="note">
        {PRIVACY_NOTE}
      </p>

      <div className="mi-action-cards">
        <section className="mi-card mi-action-card mi-action-card-live" aria-labelledby="mi-live-title">
          <div className="mi-card-head">
            <p className="mi-overline">Live interview</p>
            <h2 id="mi-live-title">Start Live Interview</h2>
            <p>
              Join a realistic two-way call with Elena Vance, Principal Technical Recruiter. Share
              your resume live, answer follow-up questions aloud or by text, and end the call to get
              a transcript-grounded performance report.
            </p>
          </div>
          <div className="mi-live-card-meta">
            <img
              className="mi-live-avatar"
              src="/interview/elena/elena-still.webp"
              alt="Elena Vance"
              loading="lazy"
            />
            <div>
              <strong>Elena Vance</strong>
              <span>Principal Technical Recruiter &amp; Bar Raiser</span>
            </div>
          </div>
          <div className="mi-card-actions">
            <Link className="wb-button wb-button-primary" href="/mock-interview/live">
              Start Live Interview with Elena
            </Link>
            <Link className="mi-link" href="/mock-interview/preparation">
              Review resume preparation
            </Link>
          </div>
        </section>

        <section className="mi-card mi-action-card" aria-labelledby="mi-reports-title">
          <div className="mi-card-head">
            <p className="mi-overline">History</p>
            <h2 id="mi-reports-title">View Interview Reports</h2>
            <p>
              Revisit every completed interview: exact date and time, duration, performance score,
              and the full timestamped conversation transcript.
            </p>
          </div>
          <dl className="mi-facts">
            <div>
              <dt>Stored</dt>
              <dd>Text transcript, date/time, scores</dd>
            </div>
            <div>
              <dt>Never stored</dt>
              <dd>Video or raw audio recordings</dd>
            </div>
            <div>
              <dt>Export</dt>
              <dd>Copy or download transcript as .txt</dd>
            </div>
          </dl>
          <div className="mi-card-actions">
            <Link className="wb-button wb-button-secondary" href="/mock-interview/reports">
              View Interview Reports
            </Link>
          </div>
        </section>
      </div>

      <section className="mi-card mi-hub-reports" aria-labelledby="mi-recent-reports-title">
        <div className="mi-card-head">
          <p className="mi-overline">Reports</p>
          <h2 id="mi-recent-reports-title">Recent interview reports</h2>
          <p>Newest first. Only completed interviews appear here.</p>
        </div>
        <InterviewReportList limit={3} showViewAll />
      </section>
    </div>
  );
}

export function InterviewReports() {
  return (
    <div className="mi-page mi-reports">
      <PageHeader
        title="Interview *reports*"
        description="Review completed live interviews, scores, and full text transcripts."
        actions={
          <Link className="wb-button wb-button-primary" href="/mock-interview/live">
            Start Live Interview
          </Link>
        }
      />

      <p className="mi-privacy-note" role="note">
        {PRIVACY_NOTE}
      </p>

      <section className="mi-card" aria-labelledby="mi-reports-list-title">
        <div className="mi-card-head">
          <p className="mi-overline">Saved interviews</p>
          <h2 id="mi-reports-list-title">Transcript-only reports</h2>
          <p>
            Each card shows the exact local date and time, duration, score, and transcript size.
            Delete removes the transcript and report permanently.
          </p>
        </div>
        <InterviewReportList />
      </section>
    </div>
  );
}
