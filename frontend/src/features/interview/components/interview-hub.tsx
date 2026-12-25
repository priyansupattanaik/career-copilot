import { useState } from "react";
import { Link } from "@/shared/ui/router-link";
import { PageHeader } from "@/shared/ui/workbench";
import { InterviewReportList } from "./interview-report-list";
import { PRIVACY_NOTE } from "../presentation";
import "@/features/interview/interview-phase-four.css";

const ELENA_AVATAR_SRC = `${import.meta.env.BASE_URL}interview/elena/elena-still.webp`;

export function InterviewHome() {
  const [avatarFailed, setAvatarFailed] = useState(false);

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
            <p>Two-way call, then a report.</p>
            <p className="mi-pill-row">
              <span className="mi-pill">
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
                  <rect x="6" y="1.5" width="4" height="8" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                  <path d="M4 7.5a4 4 0 0 0 8 0M8 11.5V14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
                Voice · ~5 min · Live AI
              </span>
            </p>
          </div>
          <div className="mi-live-card-meta">
            {avatarFailed ? (
              <span className="mi-live-avatar mi-live-avatar-fallback" role="img" aria-label="Elena Vance">
                EV
              </span>
            ) : (
              <img
                className="mi-live-avatar"
                src={ELENA_AVATAR_SRC}
                alt="Elena Vance"
                decoding="async"
                onError={() => setAvatarFailed(true)}
              />
            )}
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
            <p>Scores, times, and transcripts.</p>
            <p className="mi-pill-row">
              <span className="mi-pill">Scores · Transcripts · No video</span>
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
          <p>Completed interviews, newest first.</p>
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
        description="Review scores and transcripts."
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
          <p>Date, duration, score, transcript.</p>
        </div>
        <InterviewReportList />
      </section>
    </div>
  );
}
