import { ScoreMeter } from "@/shared/ui/score-meter";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Link } from "@/shared/ui/router-link";
import { useWorkspaceBootstrap } from "@/features/workspace/bootstrap-context";
import { buildDashboardView, type DashboardMetric } from "@/features/dashboard/model/dashboard-logic";
import { CopilotIcon, type CopilotIconName } from "@/components/ui/copilot-icons";
import { CopilotElephant, type MascotEmotion } from "@/components/mascot/CopilotElephant";
import { Button, InlineNotice, Skeleton } from "@/shared/ui/workbench";
import { StateLabelCrossfade } from "@/shared/ui/state-label-crossfade";
import { SPRING_SNAP } from "@/components/ui/motion-system";
import "@/features/dashboard/dashboard.css";

const VIEW_CROSSFADE = {
  opacity: { duration: 0.18, ease: [0.16, 1, 0.3, 1] as const },
  scale: SPRING_SNAP,
};

interface MascotOverride {
  emotion: MascotEmotion;
  message: string;
}

function useMascotSize(): number {
  const [size, setSize] = useState<number>(() => {
    if (typeof window === "undefined") return 118;
    if (window.innerWidth <= 640) return 82;
    if (window.innerWidth <= 1023) return 98;
    return 118;
  });

  useEffect(() => {
    const update = () => {
      if (window.innerWidth <= 640) setSize(82);
      else if (window.innerWidth <= 1023) setSize(98);
      else setSize(118);
    };
    window.addEventListener("resize", update, { passive: true });
    return () => window.removeEventListener("resize", update);
  }, []);

  return size;
}

function PreparationPath({
  step,
  onReact,
  onReset,
}: {
  step: number;
  onReact: (emotion: MascotEmotion, message: string) => void;
  onReset: () => void;
}) {
  const reduced = useReducedMotion() === true;
  const current = step >= 4 ? "Interview" : step > 0 ? "Resume" : null;
  const stages: Array<[string, string, MascotEmotion, string]> = [
    ["Resume", "/resume-analysis", "thinking", "Step 1 · Check which resume lines back each requirement."],
    ["Interview", "/mock-interview", "listening", "Step 2 · Practice explaining your projects out loud."],
    ["Learn", "/learning", "focused", "Step 3 · Close skill gaps with focused study modules."],
    ["Apply", "/jobs", "celebrating", "Step 4 · Track matched roles and celebrate milestones!"],
  ];
  return (
    <nav className="today-path ui-card" aria-label="Preparation path">
      {stages.map(([name, href, emotion, tip], index) => {
        const done = index === 0 && step >= 4;
        const fill = done ? 1 : current === name ? 0.55 : 0;
        return (
          <Link
            key={name}
            href={href}
            data-done={done}
            aria-current={current === name ? "step" : undefined}
            onMouseEnter={() => onReact(emotion, tip)}
            onMouseLeave={onReset}
            onFocus={() => onReact(emotion, tip)}
            onBlur={onReset}
          >
            <i aria-hidden="true">
              <motion.span
                initial={false}
                animate={{ scaleX: fill }}
                transition={reduced ? { duration: 0 } : SPRING_SNAP}
                style={{ transformOrigin: "left center" }}
              />
            </i>
            <b>{name}</b>
            <small>{current === name ? "Current" : done ? "Done" : "Upcoming"}</small>
          </Link>
        );
      })}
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
  const reduced = useReducedMotion() === true;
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
        <motion.span
          initial={false}
          animate={{ scaleX: width / 100 }}
          transition={reduced ? { duration: 0 } : SPRING_SNAP}
          style={{ transformOrigin: "left center" }}
        />
      </div>
      {showNote ? (
        <p className="dash-contrib-note">
          {milestone ? `${note} These 15 points are activity credit, not a measured score.` : note}
        </p>
      ) : null}
    </div>
  );
}

function MetricLink({
  metric,
  icon,
  onReact,
  onReset,
}: {
  metric: DashboardMetric;
  icon: CopilotIconName;
  onReact: (emotion: MascotEmotion, message: string) => void;
  onReset: () => void;
}) {
  const hoverEmotion: MascotEmotion =
    icon === "interview"
      ? "listening"
      : icon === "save"
        ? "excited"
        : metric.value.endsWith("%") && Number.parseInt(metric.value, 10) >= 80
          ? "happy"
          : "confused";

  const hoverMessage =
    icon === "interview"
      ? `Mock interview: ${metric.value.replace(" · ", ", ")}. Ready for another round?`
      : icon === "save"
        ? `Saved jobs: ${metric.value}. Want to tailor your resume for one?`
        : `Latest resume: ${metric.value}. Tap to review line-by-line proof.`;

  return (
    <Link
      className="dash-metric ui-card"
      data-icon={icon}
      href={metric.href}
      onMouseEnter={() => onReact(hoverEmotion, hoverMessage)}
      onMouseLeave={onReset}
      onFocus={() => onReact(hoverEmotion, hoverMessage)}
      onBlur={onReset}
    >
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

function WorkPane({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  const reduced = useReducedMotion() === true;
  return (
    <motion.div
      className="dash-work-pane"
      inert={active ? undefined : true}
      aria-hidden={active ? undefined : true}
      initial={false}
      animate={{
        opacity: active ? 1 : 0,
        scale: active || reduced ? 1 : 0.96,
      }}
      transition={reduced ? { duration: 0 } : VIEW_CROSSFADE}
      style={{ gridArea: "1 / 1", pointerEvents: active ? "auto" : "none" }}
    >
      {children}
    </motion.div>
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
  const [workView, setWorkView] = useState<"cards" | "table">("cards");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [mascotOverride, setMascotOverride] = useState<MascotOverride | null>(null);
  const [isSleeping, setIsSleeping] = useState(false);
  const petTimerRef = useRef<number | null>(null);
  const mascotSize = useMascotSize();
  const reduced = useReducedMotion() === true;
  const tap = reduced ? undefined : { scale: 0.98 };

  const toggleBlock = (key: string) => setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));

  const triggerMascot = useCallback((emotion: MascotEmotion, message: string, durationMs = 0) => {
    setIsSleeping(false);
    if (petTimerRef.current !== null) {
      window.clearTimeout(petTimerRef.current);
      petTimerRef.current = null;
    }
    setMascotOverride({ emotion, message });
    if (durationMs > 0) {
      petTimerRef.current = window.setTimeout(() => {
        setMascotOverride(null);
        petTimerRef.current = null;
      }, durationMs);
    }
  }, []);

  const clearMascotOverride = useCallback(() => {
    if (petTimerRef.current !== null) return;
    setMascotOverride(null);
  }, []);

  // Gently transition mascot to sleeping after 60s of inactivity, waking on interaction
  useEffect(() => {
    let idleTimer = window.setTimeout(() => setIsSleeping(true), 60_000);
    const wake = () => {
      setIsSleeping(false);
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => setIsSleeping(true), 60_000);
    };
    window.addEventListener("pointerdown", wake, { passive: true });
    window.addEventListener("keydown", wake, { passive: true });
    return () => {
      window.clearTimeout(idleTimer);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
      if (petTimerRef.current !== null) window.clearTimeout(petTimerRef.current);
    };
  }, []);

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

  // Derive default mascot emotion & micro-copy from live dashboard state
  const baseMascot: MascotOverride = error
    ? { emotion: "sad", message: "Hit a snag syncing — tap Try again anytime." }
    : ready && ready.total >= 80
      ? { emotion: "celebrating", message: `${ready.total}/100 readiness! You're in great shape to apply.` }
      : view.next.step === 3 && view.resume.value.endsWith("%")
        ? { emotion: "confused", message: `Latest match is ${view.resume.value} — let's check the gaps.` }
        : view.next.step >= 4
          ? { emotion: "listening", message: "Ready to practice explaining your projects?" }
          : ready && ready.total < 45
            ? { emotion: "encouraging", message: "Start with one step and we'll build from here!" }
            : { emotion: "happy", message: "Good momentum — pick up where you left off." };

  const activeMascot: MascotOverride = mascotOverride
    ? mascotOverride
    : isSleeping
      ? { emotion: "sleeping", message: "Zzz… tap me whenever you're ready to continue." }
      : baseMascot;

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
        <section className="dash-action ui-hero ui-card">
          <div className="dash-action-layout">
            <div className="dash-action-copy">
              <div>
                <h1>{view.next.title}</h1>
                <p>{view.next.step === 3 && view.resume.value.endsWith("%")
                  ? `Your latest match is ${view.resume.value}. See the gaps before you apply.`
                  : view.next.description}</p>
              </div>
              <Link
                className="ui-button"
                href={view.next.actionHref}
                onMouseEnter={() => triggerMascot("excited", "Let's do it! This step moves your readiness forward.")}
                onMouseLeave={clearMascotOverride}
                onFocus={() => triggerMascot("excited", "Let's do it! This step moves your readiness forward.")}
                onBlur={clearMascotOverride}
              >
                {view.next.actionLabel}
              </Link>
            </div>

            <div className="dash-mascot-slot">
              <CopilotElephant
                emotion={activeMascot.emotion}
                message={activeMascot.message}
                size={mascotSize}
                onPet={() => triggerMascot("love", "Thanks for the pat! Let's crush your goals today.", 2600)}
                onTrunkClick={() => triggerMascot("excited", "Toot-toot! Ready for your next step!", 2400)}
              />
            </div>
          </div>
        </section>
        <aside
          className="dash-readiness ui-card"
          aria-label="Career readiness"
          onMouseEnter={() =>
            triggerMascot(
              ready && ready.total >= 80 ? "celebrating" : "encouraging",
              ready
                ? `Readiness is ${ready.total}/100 (${ready.tier}) across Profile, Resume, and Interview.`
                : "Complete one step to unlock your Career readiness score.",
            )
          }
          onMouseLeave={clearMascotOverride}
        >
          <h2>Career readiness</h2>
          {ready ? <>
            <ScoreMeter
              key={ready.total}
              score={ready.total}
              label="Career readiness"
              description={`${ready.total} out of 100. ${ready.tier}. Preparation summary.`}
            />
            <small>A preparation summary, not a chance of being hired</small>
          </> : <p>{view.readiness.status === "unavailable" ? view.readiness.reason : "Unavailable"}</p>}
        </aside>
        <section className="dash-prep tr-block" aria-label="Your work">
          <div className="tr-block-head">
            <h2 className="tr-block-title">Your work</h2>
            <div className="dash-view-switch" role="group" aria-label="Work layout">
              {(["cards", "table"] as const).map((id) => {
                const active = workView === id;
                return (
                  <motion.button
                    key={id}
                    type="button"
                    className="tr-block-toggle dash-view-toggle"
                    aria-pressed={active}
                    onClick={() => setWorkView(id)}
                    whileTap={tap}
                    transition={SPRING_SNAP}
                  >
                    {active ? (
                      <motion.span
                        layoutId="dash-work-view-pill"
                        className="dash-view-pill"
                        transition={reduced ? { duration: 0 } : SPRING_SNAP}
                        aria-hidden="true"
                      />
                    ) : null}
                    <span className="dash-view-toggle-label">{id === "cards" ? "Cards" : "Table"}</span>
                  </motion.button>
                );
              })}
              <motion.button
                type="button"
                className="tr-block-toggle"
                aria-expanded={!collapsed.work}
                onClick={() => toggleBlock("work")}
                whileTap={tap}
                transition={SPRING_SNAP}
              >
                <StateLabelCrossfade value={collapsed.work ? "Expand" : "Hide"} options={["Expand", "Hide"]} />
              </motion.button>
            </div>
          </div>
          {!collapsed.work ? (
            <>
              <PreparationPath step={view.next.step} onReact={triggerMascot} onReset={clearMascotOverride} />
              <div className="dash-work-stage">
                <WorkPane active={workView === "cards"}>
                  <div className="dash-metrics">
                    <MetricLink metric={view.resume} icon="resume" onReact={triggerMascot} onReset={clearMascotOverride} />
                    <MetricLink metric={view.interview} icon="interview" onReact={triggerMascot} onReset={clearMascotOverride} />
                    <MetricLink metric={view.saved} icon="save" onReact={triggerMascot} onReset={clearMascotOverride} />
                  </div>
                </WorkPane>
                <WorkPane active={workView === "table"}>
                  <div className="dash-table-wrap">
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px" }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid var(--wb-divider)", textAlign: "left", color: "var(--wb-text-secondary)" }}>
                          <th style={{ padding: "8px 10px" }}>Area</th>
                          <th style={{ padding: "8px 10px" }}>Status</th>
                          <th style={{ padding: "8px 10px" }}>Note</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[view.resume, view.interview, view.saved].map((m) => (
                          <tr key={m.label} style={{ borderBottom: "1px solid var(--wb-divider)" }}>
                            <td style={{ padding: "10px" }}><Link href={m.href}>{m.label}</Link></td>
                            <td className="dash-num" style={{ padding: "10px", fontWeight: 600 }}>{m.value}</td>
                            <td style={{ padding: "10px", color: "var(--wb-text-secondary)" }}>{m.context}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </WorkPane>
              </div>
            </>
          ) : null}
        </section>
        <section
          className="dash-info ui-card"
          onMouseEnter={() =>
            triggerMascot(
              "focused",
              view.profile.status === "value"
                ? `Profile is ${view.profile.percent}% complete (worth up to 20 readiness points).`
                : "Profile, Resume, and Interview use a 20 / 40 / 40 weighting.",
            )
          }
          onMouseLeave={clearMascotOverride}
        >
        <section className="dash-profile" aria-label="Profile completion">
          <span className="dash-profile-label">Profile completion</span>
          {view.profile.status === "value" ? (
            <span className="dash-profile-value" style={{ fontVariantNumeric: "tabular-nums" }}>{view.profile.percent}%</span>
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
