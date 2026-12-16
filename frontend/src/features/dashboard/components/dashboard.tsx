import { useEffect, useState } from "react";
import { Link } from "@/shared/ui/router-link";
import { useWorkspaceBootstrap } from "@/features/workspace/bootstrap-context";
import { buildDashboardView, type DashboardMetric } from "@/features/dashboard/model/dashboard-logic";
import { CopilotIcon, type CopilotIconName } from "@/components/ui/copilot-icons";
import { Button, InlineNotice, Skeleton, Surface } from "@/shared/ui/workbench";
import "@/features/dashboard/dashboard.css";

function ReadinessMeter({ score, tier }: { score: number; tier: string }) {
  const [display, setDisplay] = useState(score);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now();
    let frame = requestAnimationFrame(tick);
    function tick(now: number) {
      const progress = Math.max(0, Math.min(1, (now - start) / 360));
      setDisplay(progress === 1 ? score : Math.round(score * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    return () => cancelAnimationFrame(frame);
  }, [score]);
  const size = 108;
  const stroke = 7;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (display / 100) * circumference;
  return (
    <div
      className="dash-meter"
      role="meter"
      aria-label="Career readiness"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={score}
      aria-valuetext={`${score} out of 100. ${tier}. Preparation summary.`}
    >
      <svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="dash-meter-track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} />
        <circle
          className="dash-meter-fill"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={stroke}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      <div className="dash-meter-center" aria-hidden="true">
        <span className="dash-meter-num">{display}</span>
        <span className="dash-meter-denom">/100</span>
      </div>
    </div>
  );
}

function isMilestoneNote(note: string) {
  return note.includes("no match score yet") || note.includes("no scored result yet");
}

function isMeasuredScoreNote(note: string) {
  return note.startsWith("From the latest") || note.startsWith("Profile completion, up to");
}

function Contribution({
  label,
  points,
  max,
  note,
}: {
  label: string;
  points: number;
  max: number;
  note: string;
}) {
  const width = Math.max(0, Math.min(100, (points / max) * 100));
  const milestone = isMilestoneNote(note);
  const showNote = !isMeasuredScoreNote(note);
  return (
    <div className="dash-contrib">
      <div className="dash-contrib-top">
        <span>{label}</span>
        <span className="dash-contrib-value">{points}/{max}</span>
      </div>
      <div className="dash-bar" aria-hidden="true">
        <span style={{ width: `${width}%` }} />
      </div>
      {showNote ? (
        <p className="dash-contrib-note">
          {milestone ? `${note} These 15 points are activity credit, not a measured score.` : note}
        </p>
      ) : null}
    </div>
  );
}

function MetricLink({ metric, icon }: { metric: DashboardMetric; icon: CopilotIconName }) {
  return (
    <Link className="dash-metric" href={metric.href}>
      <span className="dash-metric-icon" aria-hidden="true">
        <CopilotIcon name={icon} size={18} />
      </span>
      <span className="dash-metric-copy">
        <span className="dash-metric-label">{metric.label}</span>
        <span className="dash-metric-context">{metric.context}</span>
      </span>
      <span className="dash-metric-value">{metric.value}</span>
      <span className="dash-metric-go" aria-hidden="true">
        <CopilotIcon name="next" size={16} />
      </span>
    </Link>
  );
}

function DashboardSkeleton() {
  return (
    <div className="dash-root" aria-busy="true">
      <div className="dash-skeleton">
        <Skeleton width="46%" height={40} />
        <Skeleton width="34%" height={16} />
        <div className="dash-board">
          <Skeleton className="dash-skel-action" height={168} />
          <Skeleton className="dash-skel-readiness" height={300} />
          <div className="dash-skel-prep">
            <Skeleton height={68} />
            <Skeleton height={68} />
            <Skeleton height={68} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="dash-root">
      <h1 className="dash-greeting">We couldn't load your dashboard.</h1>
      <InlineNotice
        tone="error"
        message="Check your connection and try again."
        details={message}
        action={<Button variant="secondary" onClick={onRetry}>Try again</Button>}
      />
    </div>
  );
}

export function Dashboard() {
  const { data, error, loading, refresh } = useWorkspaceBootstrap();
  const [disclosureOpen, setDisclosureOpen] = useState(false);

  if (!data) {
    if (loading && !error) return <DashboardSkeleton />;
    return <Failure message={error} onRetry={() => refresh()} />;
  }

  const view = buildDashboardView(data);
  const ready = view.readiness.status === "ready" ? view.readiness : null;
  const hasMeasuredScore = Boolean(
    ready && (
      isMeasuredScoreNote(ready.resumeNote) || isMeasuredScoreNote(ready.interviewNote)
    ),
  );

  return (
    <div className="dash-root" data-readiness={ready ? ready.total : "unavailable"} data-next-step={view.next.step}>
      {error ? (
        <InlineNotice
          tone="error"
          message="Couldn't refresh your dashboard. Showing the last available information."
          details={error}
          action={<Button variant="secondary" onClick={() => refresh()}>Try again</Button>}
        />
      ) : null}

      <header className="dash-mast">
        <div className="dash-mast-copy">
          <h1 className="dash-greeting">{view.greeting}</h1>
          <p className="dash-support">{view.support}</p>
        </div>
        <section className="dash-profile" aria-label="Profile completion">
          <span className="dash-profile-label">Profile completion</span>
          {view.profile.status === "value" ? (
            <span className="dash-profile-value">{view.profile.percent}%</span>
          ) : (
            <span className="dash-profile-value">Not available</span>
          )}
          {view.profile.status === "value" && view.profile.actionHref ? (
            <Link className="dash-profile-link" href={view.profile.actionHref}>
              {view.profile.actionLabel}
            </Link>
          ) : null}
          {view.profile.status === "value" && !view.profile.actionHref ? (
            <span className="dash-profile-done">{view.profile.actionLabel}</span>
          ) : null}
        </section>
      </header>

      <div className="dash-board">
        <Surface className="dash-action">
          <p className="dash-kicker">{view.next.badge}</p>
          {view.next.step === 1 && !view.activity.length && (
            <ol className="dash-start" aria-label="Getting started">
              <li>1. Add resume</li>
              <li>2. Check match</li>
              <li>3. Practice</li>
            </ol>
          )}
          <h2 className="dash-action-title">{view.next.title}</h2>
          <p className="dash-copy">{view.next.description}</p>
          <div className="dash-actions">
            <Link className="wb-button wb-button-primary" href={view.next.actionHref}>
              {view.next.actionLabel}
            </Link>
            {view.next.secondaryHref && view.next.secondaryLabel ? (
              <Link className="wb-button wb-button-secondary" href={view.next.secondaryHref}>
                {view.next.secondaryLabel}
              </Link>
            ) : null}
          </div>
        </Surface>

        <Surface className="dash-readiness" aria-label="Career readiness">
          <h2 className="dash-section-title">Career readiness</h2>
          {ready ? (
            <>
              <div className="dash-readiness-head">
                <ReadinessMeter key={ready.total} score={ready.total} tier={ready.tier} />
                <div>
                  <p className="dash-tier">{ready.tier}</p>
                  <p className="dash-note">{ready.hint}</p>
                  <p className="dash-note">Preparation summary. This is not a chance of being hired.</p>
                </div>
              </div>
              <div className="dash-contribs">
                <Contribution label="Profile" points={ready.profilePts} max={20} note={ready.profileNote} />
                <Contribution label="Resume" points={ready.resumePts} max={40} note={ready.resumeNote} />
                <Contribution label="Interview" points={ready.interviewPts} max={40} note={ready.interviewNote} />
              </div>
              <p className="dash-shared-note">
                Points use a 20 / 40 / 40 weighting.
                {hasMeasuredScore ? " A measured score replaces activity credit and can lower the total." : " Activity credit is labeled on the row it applies to."}
              </p>
            </>
          ) : (
            <>
              <p className="dash-unavailable-value">Unavailable</p>
              <p className="dash-copy">{view.readiness.status === "unavailable" ? view.readiness.reason : ""}</p>
            </>
          )}
          <details className="dash-disclosure" onToggle={(event) => setDisclosureOpen(event.currentTarget.open)}>
            <summary aria-expanded={disclosureOpen}>
              <span>How readiness is calculated</span>
              <span className="dash-chevron" aria-hidden="true">
                <CopilotIcon name="expand" size={16} />
              </span>
            </summary>
            <div className="dash-disclosure-body">
              <p>
                Career readiness adds three parts: profile up to 20, resume up to 40, and interview up to 40.
                A raw assessment score is not the same as its contribution points.
              </p>
              <p>
                A confirmed resume with no match score adds 15 activity-credit points. A completed practice session with no score adds 15.
                A measured score replaces that credit, so a low score can lower the total. A real zero stays zero.
              </p>
              <p>
                Missing or out-of-range values stay unavailable. They are not shown as zero or as a perfect score.
                This total is not a hiring probability, an interview-success probability, or an ATS pass rate.
              </p>
            </div>
          </details>
        </Surface>

        <section className="dash-prep" aria-labelledby="dash-preparation">
          <h2 id="dash-preparation" className="dash-section-title">Your preparation</h2>
          <div className="dash-metrics">
            <MetricLink metric={view.resume} icon="resume" />
            <MetricLink metric={view.interview} icon="interview" />
            <MetricLink metric={view.saved} icon="save" />
          </div>
        </section>

        {view.activity.length > 0 ? (
          <section className="dash-activity-block" aria-labelledby="dash-activity">
            <h2 id="dash-activity" className="dash-section-title">Recent activity</h2>
            <ul className="dash-activity">
              {view.activity.map((item) => (
                <li key={item.id}>
                  <span>{item.summary}</span>
                  <span className="dash-activity-when">{item.when}</span>
                </li>
              ))}
            </ul>
            <p className="dash-activity-note">Shown from the records already loaded with this dashboard.</p>
          </section>
        ) : null}
      </div>
    </div>
  );
}
