import { useEffect, useState } from "react";
import { Link } from "@/shared/ui/router-link";
import { useWorkspaceBootstrap } from "@/features/workspace/bootstrap-context";
import { buildDashboardView, type DashboardMetric } from "@/features/dashboard/model/dashboard-logic";
import { CopilotIcon, type CopilotIconName } from "@/components/ui/copilot-icons";
import { Button, InlineNotice, Skeleton } from "@/shared/ui/workbench";
import "@/features/dashboard/dashboard.css";

function ReadinessMeter({ score, tier }: { score: number; tier: string }) {
  const [display, setDisplay] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches ? score : 0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now();
    let frame = requestAnimationFrame(tick);
    function tick(now: number) {
      const progress = Math.max(0, Math.min(1, (now - start) / 600));
      setDisplay(progress === 1 ? score : Math.round(score * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    return () => cancelAnimationFrame(frame);
  }, [score]);
  return (
    <div
      className="ui-ring" style={{ "--value": display } as React.CSSProperties}
      role="meter"
      aria-label="Career readiness"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={score}
      aria-valuetext={`${score} out of 100. ${tier}. Preparation summary.`}
    >
      <strong aria-hidden="true">{display}</strong>
    </div>
  );
}

function PreparationPath({ step }: { step: number }) {
  const current = step >= 4 ? "Interview" : step > 0 ? "Resume" : null;
  const stages = [
    ["Resume", "/resume-analysis"],
    ["Interview", "/mock-interview"],
    ["Learn", "/learning"],
    ["Apply", "/jobs"],
  ];
  return (
    <nav className="today-path ui-card ui-enter" aria-label="Preparation path">
      {stages.map(([name, href], index) => (
        <Link key={name} href={href} data-done={index === 0 && step >= 4} aria-current={current === name ? "step" : undefined}>
          <i aria-hidden="true"><span className="ui-fill" /></i>
          <b>{name}</b>
          <small>{current === name ? "Current" : index === 0 && step >= 4 ? "Done" : "Upcoming"}</small>
        </Link>
      ))}
    </nav>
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
    <Link className="dash-metric ui-card ui-enter" data-icon={icon} href={metric.href}>
      <span>{metric.label}</span>
      <b data-word={!/^\d/.test(metric.value)}>{metric.value.replace(" · ", ", ").replace("/100", "")}</b>
      <small>{metric.value.endsWith("/100") ? "Latest session, out of 100" : metric.context}</small>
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

      <div className="dash-board ui-grid">
        <section className="dash-action ui-hero ui-card ui-enter">
          <div>
            <h1>{view.next.title.split(" ").map((word, i) =>
              <span key={i}><span className="ui-word" style={{ animationDelay: Math.min(i, 5) * 60 + "ms" }}>{word}</span>{" "}</span>
            )}</h1>
            <p>{view.next.step === 3 && view.resume.value.endsWith("%")
              ? `Your latest match is ${view.resume.value}. See the gaps before you apply.`
              : view.next.description}</p>
          </div>
          <Link className="ui-button" href={view.next.actionHref}>{view.next.actionLabel}</Link>
        </section>
        <aside className="dash-readiness ui-card ui-enter" aria-label="Career readiness">
          <h2>Career readiness</h2>
          {ready ? <>
            <ReadinessMeter key={ready.total} score={ready.total} tier={ready.tier} />
            <small>A preparation summary, not a chance of being hired</small>
          </> : <p>{view.readiness.status === "unavailable" ? view.readiness.reason : "Unavailable"}</p>}
        </aside>
        <section className="dash-prep" aria-label="Your work">
          <PreparationPath step={view.next.step} />
          <div className="dash-metrics">
            <MetricLink metric={view.resume} icon="resume" />
            <MetricLink metric={view.interview} icon="interview" />
            <MetricLink metric={view.saved} icon="save" />
          </div>
        </section>
        <section className="dash-info ui-card">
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
          {view.next.secondaryHref && view.next.secondaryLabel && <Link href={view.next.secondaryHref}>{view.next.secondaryLabel}</Link>}
          <details><summary>Why this action?</summary><p>{view.next.description}</p></details>
          {ready && <>
            <h2>{ready.tier}</h2><p>{ready.hint.replace(/The next step is below\.|Follow the next step below\./g, "").trim()}</p>
              <div className="dash-contribs">
                <Contribution label="Profile" points={ready.profilePts} max={20} note={ready.profileNote} />
                <Contribution label="Resume" points={ready.resumePts} max={40} note={ready.resumeNote} />
                <Contribution label="Interview" points={ready.interviewPts} max={40} note={ready.interviewNote} />
              </div>
              <p className="dash-shared-note">
                Points use a 20 / 40 / 40 weighting.
                {hasMeasuredScore ? " A measured score replaces activity credit and can lower the total." : " Activity credit is labeled on the row it applies to."}
              </p>
          </>}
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
        </section>
        {view.activity.length > 0 ? (
          <section className="dash-activity-block ui-card" aria-labelledby="dash-activity">
            <h2 id="dash-activity" className="dash-section-title">Recent activity</h2>
            <ul className="dash-activity">
              {view.activity.map((item) => (
                <li key={item.id}>
                  <span>{item.summary.replaceAll(" · ", ", ")}</span>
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
