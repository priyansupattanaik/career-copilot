import { Dialog } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { CrossfadeLabel, SPRING_EXIT, SPRING_PANEL } from "@/components/ui/motion-system";
import { Link } from "@/shared/ui/router-link";
import { apiRequest } from "@/shared/lib/client";
import { getJob } from "../jobs.api";
import { CompanyLogo } from "./company-logo";
import { JobSignalPills } from "./job-card";
import { currentJobsSession } from "../use-jobs-session";
import type { Job, Recommendation, SavedJobStatus } from "../model/jobs.types";
import {
  applicationDestination, evidenceLabel, formatDisplayDate, formatFullPosted, postedTimeLabel,
  recommendationStrengthInfo, salaryStatus, sourcePlatformLabel,
} from "../model/jobs.types";

type DescriptionBlock =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: string[] };

const SECTION_HEADER_RE = /^(?:about(?:\s+the)?\s+(?:role|company|team|us|job|position)|responsibilities|key\s+responsibilities|what\s+you(?:'ll|\s+will)\s+do|requirements|minimum\s+qualifications|preferred\s+qualifications|qualifications|skills(?:\s+required)?|nice\s+to\s+have|benefits(?:\s+&\s+perks)?|compensation|education|experience|how\s+to\s+apply)\s*:\s*/i;
const INLINE_TITLE_HEADING_RE = /^(About\s+(?:the\s+(?:role|company|team|us|job|position)|[A-Z][A-Za-z0-9&'-]+(?:\s+(?!At\b|In\b|On\b|We\b|Our\b|The\b|For\b|With\b|As\b|To\b)[A-Z][A-Za-z0-9&'-]+){0,2})|Responsibilities|Key\s+Responsibilities|What\s+you(?:'ll|\s+will)\s+do|Requirements|Minimum\s+Qualifications|Preferred\s+Qualifications|Qualifications|Benefits(?:\s+&\s+Perks)?|Compensation)\s+(?=[A-Z])/;
const INLINE_ALLCAPS_HEADING_RE = /^([A-Z][A-Z0-9&'/-]{1,}(?:\s+[A-Z0-9&'/-]{2,}){1,6})\s+(?=[A-Z][a-z])/;
const STANDALONE_HEADER_RE = /^[A-Z][A-Za-z0-9 &/'()-]{1,48}:$/;
const BULLET_LINE_RE = /^(?:[•▪◦‣⁃]|[-*–])\s+(.+)$/;
const ABBREVIATION_END_RE = /(?:^|[\s(])(?:e\.g|i\.e|inc|ltd|u\.s|u\.k|dr|sr|jr|mr|mrs|ms|prof|vs|etc|co|corp|no|fig|approx|est|[A-Z])\.$/i;
const DOMAIN_TECH_END_RE = /(?:[A-Za-z0-9-]+\.(?:js|ts|jsx|tsx|py|com|io|ai|org|net))$/i;

function splitLongWallOfText(text: string): string[] {
  if (text.length <= 500) return [text];

  const sentences: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    const next = text.slice(i + 1);
    const spaceMatch = /^\s+(?=[A-Z"'(])/.exec(next);
    if (!spaceMatch) continue;

    const candidate = text.slice(start, i + 1);
    if (ch === "." && (ABBREVIATION_END_RE.test(candidate) || DOMAIN_TECH_END_RE.test(candidate))) {
      continue;
    }
    sentences.push(candidate.trim());
    start = i + 1 + spaceMatch[0].length;
    i = start - 1;
  }

  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  if (sentences.length <= 2) return [text];

  const paragraphs: string[] = [];
  let bucket: string[] = [];
  let bucketLen = 0;
  for (const sentence of sentences) {
    bucket.push(sentence);
    bucketLen += sentence.length;
    if (bucket.length >= 3 || (bucket.length >= 2 && bucketLen >= 260)) {
      paragraphs.push(bucket.join(" "));
      bucket = [];
      bucketLen = 0;
    }
  }
  if (bucket.length) {
    paragraphs.push(bucket.join(" "));
  }
  return paragraphs;
}

function cleanDescriptionText(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|ul|ol|blockquote)>/gi, "\n\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\r\n?/g, "\n");
}

function formatJobDescription(raw?: string | null): DescriptionBlock[] {
  const text = cleanDescriptionText(raw).trim();
  if (!text) return [];

  // Normalize inline bullets and inline section headers into line breaks.
  const expanded = text
    .replace(/\s+[•▪◦]\s+/g, "\n• ")
    .replace(/([.!?])\s+(?=(?:Responsibilities|Key\s+Responsibilities|Requirements|Minimum\s+Qualifications|Preferred\s+Qualifications|Qualifications|Benefits(?:\s+&\s+Perks)?|Skills|What\s+you(?:'ll|\s+will)\s+do|About\s+(?:the\s+(?:role|company|team|us)|[A-Z][A-Za-z0-9&'-]+))\s*(?::|(?=[A-Z])))/gi, "$1\n\n");

  const blocks: DescriptionBlock[] = [];
  let listItems: string[] = [];
  let paragraphLines: string[] = [];

  const flushList = () => {
    if (listItems.length) {
      blocks.push({ kind: "list", items: listItems });
      listItems = [];
    }
  };
  const flushParagraph = () => {
    if (paragraphLines.length) {
      const joined = paragraphLines.join(" ");
      for (const chunk of splitLongWallOfText(joined)) {
        blocks.push({ kind: "paragraph", text: chunk });
      }
      paragraphLines = [];
    }
  };

  for (const rawLine of expanded.split("\n")) {
    const line = rawLine.replace(/[ \t]+/g, " ").trim();
    if (!line) {
      flushList();
      flushParagraph();
      continue;
    }

    const bulletMatch = BULLET_LINE_RE.exec(line);
    if (bulletMatch) {
      flushParagraph();
      listItems.push(bulletMatch[1].trim());
      continue;
    }

    const inlineHeaderMatch = SECTION_HEADER_RE.exec(line);
    if (inlineHeaderMatch) {
      flushList();
      flushParagraph();
      const heading = inlineHeaderMatch[0].trim().replace(/:$/, "");
      const rest = line.slice(inlineHeaderMatch[0].length).trim();
      blocks.push({ kind: "heading", text: heading });
      if (rest) {
        const restBullet = BULLET_LINE_RE.exec(rest);
        if (restBullet) listItems.push(restBullet[1].trim());
        else paragraphLines.push(rest);
      }
      continue;
    }

    const titleHeaderMatch = INLINE_TITLE_HEADING_RE.exec(line);
    if (titleHeaderMatch) {
      flushList();
      flushParagraph();
      blocks.push({ kind: "heading", text: titleHeaderMatch[1].trim() });
      const rest = line.slice(titleHeaderMatch[1].length).trim();
      if (rest) paragraphLines.push(rest);
      continue;
    }

    const allCapsHeaderMatch = INLINE_ALLCAPS_HEADING_RE.exec(line);
    if (allCapsHeaderMatch) {
      flushList();
      flushParagraph();
      blocks.push({ kind: "heading", text: allCapsHeaderMatch[1].trim() });
      const rest = line.slice(allCapsHeaderMatch[1].length).trim();
      if (rest) paragraphLines.push(rest);
      continue;
    }

    if (STANDALONE_HEADER_RE.test(line)) {
      flushList();
      flushParagraph();
      blocks.push({ kind: "heading", text: line.replace(/:$/, "") });
      continue;
    }

    flushList();
    paragraphLines.push(line);
  }

  flushList();
  flushParagraph();
  return blocks;
}

export type JobAction = "toggle-save" | "applied" | "rejected" | "dismissed";

export function JobFacts({ preview = false, job, recommendation, status, busy, error, onAction }: {
  preview?: boolean;
  job: Job;
  recommendation?: Recommendation;
  status?: SavedJobStatus;
  busy?: boolean;
  error?: string;
  onAction?: (action: JobAction) => void;
}) {
  const eligibility = recommendation?.eligibility ?? job.eligibility_evidence;
  const evidence = evidenceLabel(recommendation);
  const strength = recommendationStrengthInfo(recommendation);
  const salary = salaryStatus(job);
  const published = formatDisplayDate(job.published_at);
  const sourceLabel = sourcePlatformLabel(job);
  const postedRelative = postedTimeLabel(job.published_at, job.published_at_precision);
  const postedFull = formatFullPosted(job.published_at, job.published_at_precision) ?? published;
  const retrieved = formatDisplayDate(job.retrieved_at);
  const observed = formatDisplayDate(job.last_observed_at);
  const expires = formatDisplayDate(job.expires_at);
  const descriptionBlocks = formatJobDescription(job.description);

  return (
    <div className="jobs-facts">
      <section className="jobs-detail-section">
        <h2 className="jobs-section-title">Description</h2>
        {descriptionBlocks.length ? (
          <div className="jobs-description jobs-description-blocks" dir="auto">
            {descriptionBlocks.map((block, idx) => {
              if (block.kind === "heading") {
                return <h3 key={idx} className="jobs-description-heading">{block.text}</h3>;
              }
              if (block.kind === "list") {
                return (
                  <ul key={idx} className="jobs-description-list">
                    {block.items.map((item, itemIdx) => <li key={itemIdx}>{item}</li>)}
                  </ul>
                );
              }
              return <p key={idx} className="jobs-description-paragraph">{block.text}</p>;
            })}
          </div>
        ) : (
          <p className="jobs-description" dir="auto">No description supplied.</p>
        )}
      </section>
      <div className="jobs-detail-summary">
        <div className="jobs-detail-meta-row">
          <p className="jobs-detail-meta">
            <span className="jobs-chip jobs-chip-neutral jobs-source-chip">{sourceLabel}</span>
            {[job.location, job.work_mode, job.employment_type].filter(Boolean).length ? (
              <span>{" "}{[job.location, job.work_mode, job.employment_type].filter(Boolean).join(" / ")}</span>
            ) : null}
          </p>
          <p className="jobs-detail-salary jobs-tabular">{salary.label}</p>
        </div>
        {error ? <p role="alert" className="jobs-feedback-error">{error}</p> : null}
        {onAction ? <JobActions job={job} status={status} busy={Boolean(busy)} onAction={onAction} /> : null}
      </div>

      <div className="jobs-detail-cards">
        <section className="jobs-detail-panel" aria-label="Eligibility">
          <h2 className="jobs-section-title">Eligibility</h2>
          {recommendation?.eligibility?.status === "no_stated_conflict" ? (
            <p className="jobs-chip jobs-chip-ok">No conflict among the stated criteria compared.</p>
          ) : null}
          {recommendation?.eligibility?.status === "insufficient_information" ? (
            <p className="jobs-chip jobs-chip-neutral">Eligibility information is incomplete.</p>
          ) : null}
          {recommendation?.eligibility?.status === "not_applicable" ? (
            <p className="jobs-chip jobs-chip-neutral">The source reports no applicable criteria.</p>
          ) : null}
          {recommendation?.eligibility?.status === "explicit_conflict" ? (
            <p className="jobs-chip jobs-chip-danger">
              Stated eligibility conflict.{" "}
              {recommendation.eligibility.conflicts?.map(reason => ({
                mandatory_experience: "The stated minimum exceeds the experience you entered for this role.",
                sponsorship: "The listing excludes sponsorship in the destination you entered.",
                mandatory_location: "The stated location differs from your required location.",
              }[reason])).filter(Boolean).join(" ")}
            </p>
          ) : null}
          <ul className="jobs-fact-list">
            {eligibility?.mandatory_min_years != null ? (
              <li className="jobs-tabular">Requires at least {eligibility.mandatory_min_years} years of relevant experience.</li>
            ) : null}
            <li>
              {eligibility?.sponsorship === "available"
                ? "Source states sponsorship is available."
                : eligibility?.sponsorship === "unavailable"
                ? "Source states sponsorship is unavailable."
                : eligibility?.sponsorship === "ambiguous"
                ? "Source sponsorship wording is ambiguous."
                : "Sponsorship not stated."}
            </li>
            {eligibility?.destination_country ? <li>Stated destination: {eligibility.destination_country}</li> : null}
            {eligibility?.mandatory_location ? <li>Required location: {eligibility.mandatory_location}</li> : null}
            {eligibility?.work_authorization ? <li>{eligibility.work_authorization}</li> : null}
            {eligibility?.source_text ? <li>{eligibility.source_text}</li> : null}
          </ul>
        </section>

        {evidence || strength ? (
          <section className="jobs-detail-panel" aria-label="Resume evidence">
            <h2 className="jobs-section-title">Resume evidence</h2>
            {strength ? (
              <p className={`jobs-chip ${strength.tone === "ok" ? "jobs-chip-ok" : strength.tone === "warn" ? "jobs-chip-warn" : "jobs-chip-neutral"}`}>
                {!preview && `${strength.label}: `}{strength.explanation}
              </p>
            ) : null}
            {evidence ? <p>{evidence}. Resume wording is evidence of a mention. Eligibility is evaluated separately.</p> : null}
            {recommendation?.match_breakdown?.requirement_evidence?.length ? (
              <details className="jobs-evidence">
                <summary>Review resume evidence</summary>
                <ul className="jobs-evidence-list">
                  {recommendation.match_breakdown.requirement_evidence.map(row => (
                    <li key={row.term}>
                      <span>{row.term}</span>
                      <span className={`jobs-chip ${row.outcome === "supported" ? "jobs-chip-ok" : row.outcome === "negated" ? "jobs-chip-danger" : "jobs-chip-neutral"}`}>
                        {{
                          supported: "Supported mention",
                          negated: "Negated mention",
                          planned: "Planned learning",
                          ambiguous: "Ambiguous wording",
                          not_found: "Not found",
                        }[row.outcome]}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </section>
        ) : null}
      </div>

      <JobPreparation key={job.id} job={job} />

      {job.requirements?.length ? (
        <section className="jobs-detail-section">
          <h2 className="jobs-section-title">Requirements</h2>
          <ul className="jobs-req-list">
            {[...new Set(job.requirements)].map(requirement => <li key={requirement} className="jobs-chip jobs-chip-neutral">{requirement}</li>)}
          </ul>
        </section>
      ) : null}



      <footer className="jobs-provenance">
        <span>{sourceLabel}</span>
        {" / "}
        {postedRelative ? (
          <>
            <span title={postedFull ?? undefined}>{postedRelative}</span>
            {" / "}
          </>
        ) : (
          <>Posting date not stated{" / "}</>
        )}
        {[
          retrieved ? `First retrieved ${retrieved}` : null,
          observed ? `Last observed ${observed}` : null,
          expires ? `Source expiration ${expires}` : null,
          job.availability === "catalog_unavailable"
            ? "Saved snapshot / catalog listing unavailable"
            : job.availability === "source_reports_unavailable"
            ? "Source reports unavailable"
            : job.availability === "source_reports_active"
            ? "Source reports active"
            : "Current availability unknown",
        ].filter(Boolean).join(" / ")}
      </footer>
    </div>
  );
}

export function JobPreparation({ job }: { job: Job }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [capabilities, setCapabilities] = useState<{ personalization: boolean }>();
  const pending = useRef<AbortController | null>(null);
  const copyTimer = useRef<number | null>(null);
  useEffect(() => () => { if (copyTimer.current) window.clearTimeout(copyTimer.current); }, []);
  useEffect(() => {
    if (!open) return;
    const session = currentJobsSession();
    const controller = new AbortController();
    void apiRequest<{ personalization: boolean }>("/interviews/capabilities", { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted && session === currentJobsSession()) setCapabilities(value);
    }).catch(() => { /* Manual preparation remains available. */ });
    return () => { controller.abort(); pending.current?.abort(); };
  }, [open]);

  async function copy() {
    if (pending.current) return;
    const session = currentJobsSession();
    const controller = new AbortController();
    pending.current = controller;
    setNotice("");
    try {
      const fresh = await getJob(job.id, controller.signal);
      if (controller.signal.aborted || session !== currentJobsSession()) return;
      if (
        fresh.id !== job.id ||
        fresh.description !== job.description ||
        fresh.source !== job.source ||
        fresh.last_observed_at !== job.last_observed_at ||
        fresh.availability === "catalog_unavailable" ||
        fresh.availability === "source_reports_unavailable"
      ) {
        setNotice("The listing changed or became unavailable. Reopen its details before copying.");
        return;
      }
      await navigator.clipboard.writeText(fresh.description || "");
      if (!controller.signal.aborted && session === currentJobsSession()) {
        setCopied(true);
        if (copyTimer.current) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
        setNotice("Description copied. Paste and review it in Resume Analysis.");
      }
    } catch {
      if (!controller.signal.aborted && session === currentJobsSession()) setNotice("Copy unavailable. Select and copy the description from this page.");
    } finally {
      pending.current = null;
    }
  }

  const canCopy = Boolean(job.description) && job.availability !== "catalog_unavailable" && job.availability !== "source_reports_unavailable";
  return (
    <details className="jobs-preferences jobs-prep-card" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Prepare for this listing</summary>
      {canCopy ? <p>Copy the source description and enter it for review in Resume Analysis.</p> : <p>There is no current description to copy.</p>}
      <div className="jobs-actions">
        {canCopy ? (
          <button type="button" className="wb-button wb-button-secondary" onClick={() => void copy()}>
            <CrossfadeLabel value={copied ? "Copied" : "Copy job description"} labels={["Copy job description", "Copied"]} />
          </button>
        ) : null}
        <Link className="wb-button wb-button-ghost" href="/resume-analysis/new">Open Resume Analysis</Link>
        <Link className="wb-button wb-button-ghost" href="/mock-interview/live">Start live interview</Link>
      </div>
      <p className="jobs-pref-note">
        {capabilities?.personalization === false
          ? "Personalized practice is unavailable. Generic practice uses the practice question bank."
          : "Generic practice opens setup independently of this listing."}
      </p>
      {notice ? <p role="status" className="jobs-feedback-ok">{notice}</p> : null}
    </details>
  );
}

export function JobActions({ job, status, busy, onAction }: {
  job: Job;
  status?: SavedJobStatus;
  busy: boolean;
  onAction: (action: JobAction) => void;
}) {
  const destination = applicationDestination(job);
  const tracked = status && status !== "saved" && status !== "dismissed";
  const editable = job.availability !== "catalog_unavailable";
  const canRecord = editable && !["applied", "interviewing", "offer"].includes(status ?? "");
  return (
    <div className="jobs-actions">
      {!tracked && (editable || status === "saved") ? (
        <button type="button" className="wb-button wb-button-primary" disabled={busy} onClick={() => onAction("toggle-save")}>
          <CrossfadeLabel value={status === "saved" ? "Unsave" : "Save job"} labels={["Save job", "Unsave"]} />
        </button>
      ) : null}
      {destination ? (
        <a className="wb-button wb-button-primary" href={destination.href} target="_blank" rel="noopener noreferrer">
          {job.destination_kind === "provider_listing" ? "Open provider listing" : "Open application site"} / {destination.hostname}
        </a>
      ) : <span className="jobs-chip jobs-chip-neutral">Application destination unavailable.</span>}
      {canRecord ? (
        <button type="button" className="wb-button wb-button-ghost" disabled={busy} onClick={() => onAction("applied")}>Mark applied</button>
      ) : null}
      {editable && status !== "rejected" ? (
        <button type="button" className="wb-button wb-button-ghost" disabled={busy} onClick={() => onAction("rejected")}>Mark rejected</button>
      ) : null}
      {editable ? (
        <button type="button" className="wb-button wb-button-ghost" disabled={busy} onClick={() => onAction("dismissed")}>Dismiss listing</button>
      ) : null}
      {tracked ? (
        <p className="jobs-status" data-status={status}>
          Recorded status:{" "}
          <CrossfadeLabel
            value={status ?? "applied"}
            labels={["applied", "interviewing", "offer", "rejected", "withdrawn"]}
          />
        </p>
      ) : null}
      {busy ? <p role="status">Updating saved jobs…</p> : null}
    </div>
  );
}

export function JobModal({ open, job, recommendation, status, busy, error, onAction, onClose, trigger }: {
  open: boolean;
  job: Job | null;
  recommendation?: Recommendation;
  status?: SavedJobStatus;
  busy: boolean;
  error: string;
  onAction: (action: JobAction) => void;
  onClose: () => void;
  trigger: HTMLButtonElement | null;
}) {
  const reduced = useReducedMotion();
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const wasShown = useRef(false);
  useEffect(() => {
    if (trigger) returnFocus.current = trigger;
  }, [trigger]);
  const [lastView, setLastView] = useState<{
    job: Job;
    recommendation?: Recommendation;
    status?: SavedJobStatus;
    busy: boolean;
    error: string;
    trigger: HTMLButtonElement | null;
  } | null>(null);
  const [shown, setShown] = useState(false);
  const currentView = job ? { job, recommendation, status, busy, error, trigger } : null;
  const view = currentView ?? lastView;
  const leaving = !open;

  useEffect(() => {
    if (!open || !job) return;
    setLastView({ job, recommendation, status, busy, error, trigger });
    setShown(true);
  }, [open, job, recommendation, status, busy, error, trigger]);

  useEffect(() => {
    if (shown) {
      wasShown.current = true;
      return;
    }
    if (!wasShown.current) return;
    wasShown.current = false;
    const target = returnFocus.current;
    if (target?.isConnected) target.focus();
    else {
      const heading = document.querySelector<HTMLElement>(".jobs-radar-page h1");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    }
  }, [shown]);

  if (!shown || !view) return null;
  const focusTrigger = view.trigger;

  return (
    <Dialog.Root open={shown} onOpenChange={next => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay asChild>
          <motion.div
            className="jobs-dialog-overlay"
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: leaving ? 0 : 1 }}
            transition={reduced ? { duration: 0 } : leaving
              ? { duration: 0.18, ease: [0.4, 0, 1, 1] }
              : { duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          />
        </Dialog.Overlay>
        <Dialog.Content asChild aria-describedby={undefined} onCloseAutoFocus={event => {
          event.preventDefault();
          if (focusTrigger?.isConnected) focusTrigger.focus();
          else {
            const heading = document.querySelector<HTMLElement>(".jobs-radar-page h1");
            if (heading) {
              heading.tabIndex = -1;
              heading.focus();
            }
          }
        }}>
          <motion.div
            data-workspace-overlay=""
            className="jobs-dialog"
            initial={reduced ? false : { opacity: 0, y: 8 }}
            animate={reduced
              ? { opacity: leaving ? 0 : 1, y: 0 }
              : leaving
                ? { opacity: 0, y: 6 }
                : { opacity: 1, y: 0 }}
            transition={reduced ? { duration: 0 } : leaving ? SPRING_EXIT : SPRING_PANEL}
            onAnimationComplete={() => { if (!open) setShown(false); }}
          >
            <header className="jobs-dialog-header">
              <div className="jobs-dialog-identity">
                <CompanyLogo company={view.job.company} logoUrl={view.job.company_logo_url} domain={view.job.company_domain} />
                <div>
                  <Dialog.Title dir="auto">{view.job.title}</Dialog.Title>
                  <p dir="auto">{view.job.company} · {sourcePlatformLabel(view.job)}</p>
                  <div className="jobs-card-chips">
                    <JobSignalPills
                      eligibility={view.recommendation?.eligibility}
                      evidence={view.recommendation?.eligibility ?? view.job.eligibility_evidence}
                    />
                  </div>
                </div>
              </div>
              <Dialog.Close className="wb-button wb-button-ghost jobs-dialog-close" aria-label="Close details">
                <CopilotIcon name="close" size={18} />
              </Dialog.Close>
            </header>
            <div className="jobs-dialog-body">
              <JobFacts
                job={view.job}
                recommendation={view.recommendation}
                status={view.status}
                busy={view.busy}
                error={view.error}
                onAction={onAction}
              />
            </div>
          </motion.div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
