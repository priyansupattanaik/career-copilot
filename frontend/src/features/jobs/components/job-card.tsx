import { motion, useReducedMotion } from "motion/react";
import type { Job, Recommendation, SavedJobStatus } from "../model/jobs.types";
import {
  evidenceLabel, formatFullPosted, plainJobText, postedTimeLabel, recommendationStrengthInfo, salaryLabel, sourcePlatformLabel,
} from "../model/jobs.types";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { CrossfadeLabel, SPRING_SNAP } from "@/components/ui/motion-system";
import { CompanyLogo } from "./company-logo";

export function JobCard({ job, recommendation, status, busy, onOpen, onToggleSave }: {
  job: Job;
  recommendation?: Recommendation;
  status?: SavedJobStatus;
  busy: boolean;
  onOpen: (target: HTMLButtonElement) => void;
  onToggleSave: () => void;
}) {
  const salary = salaryLabel(job);
  const evidence = evidenceLabel(recommendation);
  const strength = recommendationStrengthInfo(recommendation);
  const tracked = status && status !== "saved" && status !== "dismissed";
  const eligibility = recommendation?.eligibility;
  const rawEligibility = eligibility ?? job.eligibility_evidence;
  const posted = postedTimeLabel(job.published_at, job.published_at_precision);
  const postedFull = formatFullPosted(job.published_at, job.published_at_precision);
  const sourceLabel = sourcePlatformLabel(job);
  const unavailable = job.availability === "catalog_unavailable" || job.availability === "source_reports_unavailable";
  const reduced = useReducedMotion();

  const chips = (
    <div className="jobs-card-chips">
      <span className="jobs-chip jobs-chip-neutral jobs-source-chip">{sourceLabel}</span>
      {strength ? (
        <span className={`jobs-chip ${strength.tone === "ok" ? "jobs-chip-ok" : strength.tone === "warn" ? "jobs-chip-warn" : "jobs-chip-neutral"}`}>
          {strength.label}
        </span>
      ) : null}
      {salary ? <span className="jobs-chip jobs-chip-neutral jobs-tabular">{salary}</span> : null}
      {eligibility?.status === "explicit_conflict" ? (
        <span className="jobs-chip jobs-chip-danger">Stated eligibility conflict</span>
      ) : eligibility?.status === "no_stated_conflict" ? (
        <span className="jobs-chip jobs-chip-ok">No stated conflict</span>
      ) : eligibility?.status === "insufficient_information" ? (
        <span className="jobs-chip jobs-chip-neutral">Eligibility incomplete</span>
      ) : null}
      {rawEligibility?.mandatory_min_years != null ? (
        <span className="jobs-chip jobs-chip-neutral jobs-tabular">
          Requires at least {rawEligibility.mandatory_min_years} years of relevant experience
        </span>
      ) : null}
      {rawEligibility?.sponsorship === "unavailable" ? (
        <span className="jobs-chip jobs-chip-warn">Sponsorship unavailable</span>
      ) : rawEligibility?.sponsorship === "available" ? (
        <span className="jobs-chip jobs-chip-ok">Sponsorship available</span>
      ) : rawEligibility?.sponsorship === "ambiguous" ? (
        <span className="jobs-chip jobs-chip-warn">Sponsorship ambiguous</span>
      ) : null}
      {unavailable ? <span className="jobs-chip jobs-chip-danger">Listing unavailable</span> : null}
    </div>
  );

  return (
    <motion.article
      className="jobs-listing"
      whileTap={reduced ? undefined : { scale: 0.98 }}
      transition={SPRING_SNAP}
    >
      <CompanyLogo company={job.company} logoUrl={job.company_logo_url} domain={job.company_domain} />
      <div className="jobs-listing-copy">
        <p className="jobs-employer" dir="auto">{job.company}</p>
        <h2>
          <button type="button" className="jobs-title-trigger" dir="auto" onClick={event => onOpen(event.currentTarget)}>
            {plainJobText(job.title) || job.title}
          </button>
        </h2>
        <p className="jobs-listing-meta">
          {[job.location, job.work_mode, job.employment_type].filter(Boolean).join(" · ")}
          {posted ? (
            <>
              {[job.location, job.work_mode, job.employment_type].filter(Boolean).length ? " · " : ""}
              <span title={postedFull ?? undefined}>{posted}</span>
            </>
          ) : null}
        </p>
        {evidence ? <p className="jobs-card-evidence jobs-tabular">{evidence}</p> : null}
      </div>
      <div className="jobs-listing-aside">
        {chips}
        {tracked ? (
          <CrossfadeLabel
            className="jobs-status"
            value={status ?? "applied"}
            labels={["applied", "interviewing", "offer", "rejected", "withdrawn"]}
          />
        ) : (
          <button
            type="button"
            className="wb-button wb-button-ghost jobs-save"
            disabled={busy || (job.availability === "catalog_unavailable" && !status)}
            aria-pressed={status === "saved"}
            onClick={onToggleSave}
            aria-label={status === "saved" ? "Unsave job" : "Save job"}
          >
            <CopilotIcon name="bookmark" size={16} />
            <CrossfadeLabel
              value={busy ? "Saving…" : status === "saved" ? "Saved" : "Save"}
              labels={["Save", "Saved", "Saving…"]}
            />
          </button>
        )}
      </div>
    </motion.article>
  );
}
