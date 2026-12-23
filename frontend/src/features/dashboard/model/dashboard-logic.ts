import {
  extractMissing,
  resolveCompletion,
  type ProfileCompletionDetails,
  type ProfileMissingItem,
} from "@/features/profile/model/profile-completion";

/**
 * Career Copilot — Dashboard decision model.
 *
 * Readiness weights for valid inputs stay 20 / 40 / 40.
 * A measured score replaces the 15-point activity credit. A low score can
 * lower the total. That is expected, and this module does not promise that
 * every new activity raises readiness.
 */

export type ReadinessTier = {
  label: string;
  color: string;
  description: string;
};

export type NextBestAction = {
  step: number;
  badge: string;
  title: string;
  description: string;
  actionLabel: string;
  cta: string;
  actionHref: string;
  secondaryLabel?: string;
  secondaryHref?: string;
};

export type CareerReadinessParams = {
  completion: number;
  hasConfirmedResume?: boolean;
  atsScore?: number | null;
  interviewLatest?: number | null;
  sessionsCompleted?: number;
};

export type ReadinessBasis = "score" | "milestone" | "none";

export type ReadinessParts = {
  profilePts: number;
  resumePts: number;
  interviewPts: number;
  total: number;
  resumeBasis: ReadinessBasis;
  interviewBasis: ReadinessBasis;
};

export type ScoreReading =
  | { status: "value"; value: number }
  | { status: "missing" }
  | { status: "invalid" };

export type CountReading =
  | { status: "value"; value: number }
  | { status: "missing" }
  | { status: "invalid" };

const NEXT_BADGE = "Recommended next step";
const KEEP_BADGE = "Keep practicing";

function clampUnit(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function readinessParts(input: {
  completion: number;
  confirmed: boolean;
  ats: number | null;
  interview: number | null;
  sessions: number;
}): ReadinessParts {
  const profilePts = Math.round(clampUnit(input.completion) * 0.2);

  let resumePts = 0;
  let resumeBasis: ReadinessBasis = "none";
  if (input.ats != null) {
    resumePts = Math.round((clampUnit(input.ats) / 100) * 40);
    resumeBasis = "score";
  } else if (input.confirmed) {
    resumePts = 15;
    resumeBasis = "milestone";
  }

  let interviewPts = 0;
  let interviewBasis: ReadinessBasis = "none";
  if (input.interview != null) {
    interviewPts = Math.round((clampUnit(input.interview) / 100) * 40);
    interviewBasis = "score";
  } else if (input.sessions > 0) {
    interviewPts = 15;
    interviewBasis = "milestone";
  }

  const total = Math.max(0, Math.min(100, profilePts + resumePts + interviewPts));
  return { profilePts, resumePts, interviewPts, total, resumeBasis, interviewBasis };
}

function paramsFromArgs(
  completionOrParams: number | CareerReadinessParams,
  atsScore?: number | null,
  interviewLatest?: number | null,
  hasConfirmedResume?: boolean,
): {
  completion: number;
  confirmed: boolean;
  ats: number | null;
  interview: number | null;
  sessions: number;
} {
  if (typeof completionOrParams === "object" && completionOrParams !== null) {
    return {
      completion: completionOrParams.completion ?? 0,
      confirmed: Boolean(completionOrParams.hasConfirmedResume),
      ats: completionOrParams.atsScore ?? null,
      interview: completionOrParams.interviewLatest ?? null,
      sessions: completionOrParams.sessionsCompleted ?? 0,
    };
  }
  return {
    completion: completionOrParams ?? 0,
    confirmed: Boolean(hasConfirmedResume),
    ats: atsScore ?? null,
    interview: interviewLatest ?? null,
    sessions: 0,
  };
}

/**
 * Composite preparation score for valid numeric inputs.
 * Out-of-range numbers are still clamped here so existing callers keep the
 * same contract. The Dashboard view refuses those values before calling this.
 */
export function computeCareerReadiness(
  completionOrParams: number | CareerReadinessParams,
  atsScore?: number | null,
  interviewLatest?: number | null,
  hasConfirmedResume?: boolean,
): number {
  return readinessParts(
    paramsFromArgs(completionOrParams, atsScore, interviewLatest, hasConfirmedResume),
  ).total;
}

export function explainCareerReadiness(params: CareerReadinessParams): ReadinessParts {
  return readinessParts(paramsFromArgs(params));
}

export function getReadinessTier(score: number): ReadinessTier {
  if (score >= 85) {
    return {
      label: "High",
      color: "var(--ok)",
      description: "Resume match and practice scores are both high.",
    };
  }
  if (score >= 70) {
    return {
      label: "On track",
      color: "var(--accent)",
      description: "Resume match and practice scores are in a usable range.",
    };
  }
  if (score >= 45) {
    return {
      label: "In progress",
      color: "var(--warn)",
      description: "Keep going. The next step is below.",
    };
  }
  return {
    label: "Just started",
    color: "var(--ink-3)",
    description: "Follow the next step below.",
  };
}

export function getReadinessHint(score: number): string {
  return getReadinessTier(score).description;
}

export function isUsableScore(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function scoreIsInvalid(value: number | null | undefined): boolean {
  return value != null && !isUsableScore(value);
}

/**
 * Priority for coherent inputs:
 * 1. No confirmed resume and no usable match score → upload.
 * 2. Confirmed resume and no match score → compare.
 * 3. Usable match below 75 → review the report, even if an interview exists.
 * 4. Match at least 75 and no interview score → start practice.
 * 5. Match at least 75 and interview below 75 → practice again.
 * 6. Both at least 75 → optional practice.
 * A past match score is not treated as a confirmed current resume.
 * Invalid scores do not choose a score-dependent step.
 */
export function resolveNextAction(params: {
  hasConfirmedResume: boolean;
  hasInterviewScores: boolean;
  interviewLatest: number | null;
  atsScore: number | null;
  atsReportId?: string | null;
  interviewHref?: string;
  sessionsCompleted?: number;
}): NextBestAction {
  const ats = params.atsScore;
  const interview = params.interviewLatest;
  const reportHref = params.atsReportId
    ? `/resume-analysis/report/${params.atsReportId}`
    : "/resume-analysis";
  const interviewHref = params.interviewHref || "/mock-interview";

  if (scoreIsInvalid(ats) || scoreIsInvalid(interview)) {
    return {
      step: 0,
      badge: NEXT_BADGE,
      title: "Check your preparation data",
      description:
        "A resume or interview value is outside the 0–100 range, so this page will not turn it into a next step.",
      actionLabel: "Open resume analysis",
      cta: "Open resume analysis",
      actionHref: "/resume-analysis",
    };
  }

  const atsKnown = isUsableScore(ats);
  const interviewKnown = isUsableScore(interview);
  const practiced = interviewKnown || (params.sessionsCompleted ?? 0) > 0 || params.hasInterviewScores;

  if (!params.hasConfirmedResume && !atsKnown) {
    return {
      step: 1,
      badge: NEXT_BADGE,
      title: "Upload a resume",
      description: practiced
        ? "There is interview history, but no confirmed resume and no match score. A resume is still the useful next step. A past practice score is not a resume."
        : "Job matches and practice questions use the resume you confirm. Nothing is added that is not in the file.",
      actionLabel: "Upload resume",
      cta: "Upload resume",
      actionHref: "/resume-analysis?tab=upload",
      secondaryLabel: "Or paste text",
      secondaryHref: "/resume-analysis",
    };
  }

  if (params.hasConfirmedResume && !atsKnown) {
    return {
      step: 2,
      badge: NEXT_BADGE,
      title: "Compare your resume",
      description:
        "A resume is confirmed and there is no match score yet. Paste a job description to see which required words appear.",
      actionLabel: "Compare resume",
      cta: "Compare resume",
      actionHref: "/resume-analysis?tab=upload",
      secondaryLabel: "View jobs",
      secondaryHref: "/jobs",
    };
  }

  if (atsKnown && ats < 75) {
    return {
      step: 3,
      badge: NEXT_BADGE,
      title: "Review your resume match",
      description: params.hasConfirmedResume
        ? "The latest match score is under 75. Open the report and change the resume only where the experience is true."
        : "A past match score is under 75, and your current resume is not confirmed. That score is not proof the same resume is still on file. Review the report before uploading a replacement.",
      actionLabel: "Review report",
      cta: "Review report",
      actionHref: reportHref,
      secondaryLabel: "Scan new job",
      secondaryHref: "/resume-analysis?tab=upload",
    };
  }

  if (atsKnown && ats >= 75 && !interviewKnown) {
    return {
      step: 4,
      badge: NEXT_BADGE,
      title: "Start a practice interview",
      description: params.hasConfirmedResume
        ? "The latest match score is at least 75, and there is no interview score yet."
        : "A past match score is at least 75, but your current resume is not confirmed. You can start practice, and the report is still available if you need to check that resume.",
      actionLabel: "Start Mock Interview",
      cta: "Start Mock Interview",
      actionHref: "/mock-interview/live",
      secondaryLabel: "Explore questions",
      secondaryHref: "/mock-interview",
    };
  }

  if (interviewKnown && interview < 75) {
    return {
      step: 5,
      badge: NEXT_BADGE,
      title: "Refine your interview skills",
      description:
        "The latest match is at least 75 and the latest practice score is under 75. Read the last session, then try another one if you want.",
      actionLabel: "Practice Interview",
      cta: "Practice Interview",
      actionHref: "/mock-interview/live",
      secondaryLabel: "Review last session",
      secondaryHref: interviewHref,
    };
  }

  return {
    step: 6,
    badge: KEEP_BADGE,
    title: "Keep your skills sharp",
    description:
      "Your latest match and practice scores are both at least 75. Another session is optional.",
    actionLabel: "Start practice",
    cta: "Start practice",
    actionHref: "/mock-interview/live",
    secondaryLabel: "View reports",
    secondaryHref: "/mock-interview",
  };
}

export function normalizeScore(raw: unknown): ScoreReading {
  if (raw == null || raw === "") return { status: "missing" };
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 100) {
    return { status: "invalid" };
  }
  return { status: "value", value: raw };
}

export function normalizeSavedCount(raw: unknown): CountReading {
  if (raw == null || raw === "") return { status: "missing" };
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
    return { status: "invalid" };
  }
  return { status: "value", value: raw };
}

export function greetingForHour(hour: number, fullName: string | null | undefined): string {
  const safeHour = Number.isFinite(hour) ? hour : 12;
  const time = safeHour < 12 ? "Good morning" : safeHour < 17 ? "Good afternoon" : "Good evening";
  const trimmed = String(fullName ?? "").trim();
  const first = trimmed ? trimmed.split(/\s+/)[0] : "";
  return `${time}, ${first || "there"}.`;
}

type CompletionDetails = {
  total?: unknown;
  completed_points?: unknown;
  missing?: Array<{ key?: string; label?: string; points?: unknown }> | null;
};

function inCompletionRange(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

export function readProfileCompletion(input: {
  stored: unknown;
  details?: CompletionDetails | null;
  missing?: Array<{ key?: string; label?: string; points?: number }> | null;
}): { status: "value"; value: number } | { status: "unknown" } | { status: "invalid" } {
  const details = input.details;
  const storedOk = inCompletionRange(input.stored);
  const totalOk = inCompletionRange(details?.total);
  const pointsOk = inCompletionRange(details?.completed_points);
  if (!storedOk && !totalOk && !pointsOk) {
    const list = Array.isArray(details?.missing) ? details.missing : input.missing;
    const usable = Array.isArray(list) && list.length > 0 && list.every((item) => typeof item?.points === "number");
    if (!usable) {
      const outside = [input.stored, details?.total, details?.completed_points].some(
        (value) => typeof value === "number" && Number.isFinite(value) && (value < 0 || value > 100),
      );
      return { status: outside ? "invalid" : "unknown" };
    }
  }
  const value = resolveCompletion(input.stored, details as ProfileCompletionDetails | null, input.missing as ProfileMissingItem[] | null);
  if (!Number.isFinite(value)) return { status: "unknown" };
  return { status: "value", value };
}

export type DashboardActivity = {
  id: string;
  summary: string;
  when: string;
};

export type DashboardMetric = {
  label: string;
  value: string;
  context: string;
  href: string;
};

export type DashboardView = {
  greeting: string;
  support: string;
  profile:
    | { status: "value"; percent: number; actionHref: "/settings/profile" | null; actionLabel: string | null }
    | { status: "unknown" }
    | { status: "invalid" };
  readiness:
    | {
        status: "ready";
        total: number;
        tier: string;
        hint: string;
        profilePts: number;
        resumePts: number;
        interviewPts: number;
        profileNote: string;
        resumeNote: string;
        interviewNote: string;
      }
    | { status: "unavailable"; reason: string };
  next: NextBestAction;
  resume: DashboardMetric;
  interview: DashboardMetric;
  saved: DashboardMetric;
  activity: DashboardActivity[];
};

type DashboardSource = {
  profile?: {
    full_name?: string | null;
    profile_completion?: unknown;
    profile_completion_details?: ProfileCompletionDetails | null;
  } | null;
  active_resume?: { id?: string | null } | null;
  counts?: Record<string, unknown> | null;
  latest_ats_analysis?: { id?: string | null; overall_score?: unknown } | null;
  latest_actions?: {
    last_resume_upload?: { resume_id?: string | null } | null;
    last_interview?: { id?: string | null } | null;
    last_job_applied?: unknown;
  } | null;
  interview_progress?: {
    sessions_completed?: number | null;
    latest_overall?: unknown;
    history?: unknown[] | null;
  } | null;
  recent_activity?: Array<{ id?: string; summary?: string; created_at?: string; event_type?: string }> | null;
  workspace?: {
    profile_completion?: unknown;
    profile_missing?: ProfileMissingItem[] | null;
    profile_completion_details?: ProfileCompletionDetails | null;
    has_confirmed_resume?: boolean;
  } | null;
};

function roundAts(raw: unknown): unknown {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return raw;
  if (raw < 0 || raw > 100) return raw;
  return Math.round(raw);
}

function groupConsecutiveActivity(items: DashboardActivity[]): DashboardActivity[] {
  const grouped: DashboardActivity[] = [];
  for (const item of items) {
    const previous = grouped[grouped.length - 1];
    const base = previous?.summary.replace(/ \(\d+ times\)$/, "");
    if (previous && base === item.summary && previous.when === item.when) {
      const current = Number(previous.summary.match(/ \((\d+) times\)$/)?.[1] ?? 1);
      previous.summary = `${item.summary} (${current + 1} times)`;
      continue;
    }
    grouped.push({ ...item });
  }
  return grouped;
}

function formatActivityWhen(iso: string): string | null {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(parsed));
}

export function buildDashboardView(source: DashboardSource | null | undefined, now: Date = new Date()): DashboardView {
  const data = source || {};
  const fullName = data.profile?.full_name;
  const details = data.workspace?.profile_completion_details || data.profile?.profile_completion_details || null;
  const missing = extractMissing(details, data.workspace?.profile_missing);
  const stored = data.workspace?.profile_completion ?? data.profile?.profile_completion;
  const profileReading = readProfileCompletion({ stored, details, missing });

  const confirmed = Boolean(
    data.workspace?.has_confirmed_resume || data.active_resume?.id || data.latest_actions?.last_resume_upload?.resume_id,
  );
  const atsRaw = roundAts(data.latest_ats_analysis?.overall_score);
  const ats = normalizeScore(atsRaw);
  const interview = normalizeScore(data.interview_progress?.latest_overall ?? null);
  const sessions = Number(data.interview_progress?.sessions_completed ?? 0);
  const sessionsCompleted = Number.isFinite(sessions) && sessions > 0 ? sessions : 0;
  const history = Array.isArray(data.interview_progress?.history) ? data.interview_progress.history : [];
  const hasInterviewScores = history.some((row) => {
    if (!row || typeof row !== "object") return false;
    return normalizeScore((row as { overall_score?: unknown }).overall_score).status === "value";
  });
  const reportId = data.latest_ats_analysis?.id || null;
  const lastInterviewId = data.latest_actions?.last_interview?.id || null;

  const interviewHref = !lastInterviewId
    ? "/mock-interview"
    : interview.status === "value"
      ? `/mock-interview/report/${lastInterviewId}`
      : interview.status === "missing"
        ? `/mock-interview/reports`
        : "/mock-interview";

  const next = resolveNextAction({
    hasConfirmedResume: confirmed,
    hasInterviewScores,
    interviewLatest: interview.status === "value" ? interview.value : interview.status === "invalid" ? Number.NaN : null,
    atsScore: ats.status === "value" ? ats.value : ats.status === "invalid" ? Number.NaN : null,
    atsReportId: reportId,
    interviewHref,
    sessionsCompleted,
  });

  const scoresBlockReadiness = ats.status === "invalid" || interview.status === "invalid" || profileReading.status !== "value";
  let readiness: DashboardView["readiness"];
  if (scoresBlockReadiness) {
    readiness = {
      status: "unavailable",
      reason: profileReading.status === "invalid"
        ? "Profile completion is outside 0–100, so the preparation total is not shown."
        : profileReading.status === "unknown"
          ? "Profile completion is missing, so the preparation total is not shown."
          : "A score is outside 0–100, so the preparation total is not shown.",
    };
  } else {
    const parts = explainCareerReadiness({
      completion: profileReading.value,
      hasConfirmedResume: confirmed,
      atsScore: ats.status === "value" ? ats.value : null,
      interviewLatest: interview.status === "value" ? interview.value : null,
      sessionsCompleted,
    });
    const tier = getReadinessTier(parts.total);
    readiness = {
      status: "ready",
      total: parts.total,
      tier: tier.label,
      hint: tier.description,
      profilePts: parts.profilePts,
      resumePts: parts.resumePts,
      interviewPts: parts.interviewPts,
      profileNote: "Profile completion, up to 20 points.",
      resumeNote:
        parts.resumeBasis === "milestone"
          ? "Resume confirmed; no match score yet."
          : parts.resumeBasis === "score"
            ? "From the latest match score. This is not the raw percentage."
            : "No confirmed resume and no match score.",
      interviewNote:
        parts.interviewBasis === "milestone"
          ? "Practice completed; no scored result yet."
          : parts.interviewBasis === "score"
            ? "From the latest practice score."
            : "No completed practice session.",
    };
  }

  const resumeHref = ats.status === "value" && reportId ? `/resume-analysis/report/${reportId}` : "/resume-analysis";
  const resume: DashboardMetric = {
    label: "Resume match",
    href: resumeHref,
    value:
      ats.status === "invalid"
        ? "Score unavailable"
        : ats.status === "value"
          ? `${ats.value}%`
          : confirmed
            ? "Not analysed"
            : "Not started",
    context:
      ats.status === "invalid"
        ? "The source value is outside 0–100."
        : ats.status === "value"
          ? "Latest match score."
          : confirmed
            ? "Resume confirmed."
            : "No resume on file.",
  };

  const interviewMetric: DashboardMetric = {
    label: "Interview practice",
    href: interviewHref,
    value:
      interview.status === "invalid"
        ? "Score unavailable"
        : interview.status === "value"
          ? `${interview.value}/100`
          : sessionsCompleted > 0
            ? "Completed · unscored"
            : "Not started",
    context:
      interview.status === "invalid"
        ? "The source value is outside 0–100."
        : interview.status === "value"
          ? "Latest practice session."
          : sessionsCompleted > 0
            ? "A session finished without a score."
            : "No completed session.",
  };

  const savedReading = normalizeSavedCount(data.counts ? data.counts.saved_jobs : undefined);
  const saved: DashboardMetric = {
    label: "Saved jobs",
    href: "/jobs/saved",
    value: savedReading.status === "value" ? String(savedReading.value) : "Not available",
    context:
      savedReading.status === "value"
        ? "Saved roles. Applied jobs are counted separately."
        : "Saved-job count was not included.",
  };

  const activity = groupConsecutiveActivity(
    (data.recent_activity || [])
      .map((item) => {
        const summary = String(item?.summary || "").trim();
        const when = item?.created_at ? formatActivityWhen(item.created_at) : null;
        const id = String(item?.id || "").trim();
        if (!id || !summary || !when) return null;
        return { id, summary, when };
      })
      .filter((item): item is DashboardActivity => Boolean(item)),
  ).slice(0, 5);

  return {
    greeting: greetingForHour(now.getHours(), fullName),
    support: "Here's where your career preparation stands.",
    profile:
      profileReading.status === "value"
        ? {
            status: "value",
            percent: profileReading.value,
            actionHref: profileReading.value < 100 ? "/settings/profile" : null,
            actionLabel: profileReading.value < 100 ? "Finish profile" : "Complete",
          }
        : { status: profileReading.status },
    readiness,
    next,
    resume,
    interview: interviewMetric,
    saved,
    activity,
  };
}
