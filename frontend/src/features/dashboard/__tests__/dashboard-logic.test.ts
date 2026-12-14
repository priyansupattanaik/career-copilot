import { describe, it, expect } from "vitest";
import {
  buildDashboardView,
  computeCareerReadiness,
  explainCareerReadiness,
  getReadinessTier,
  getReadinessHint,
  greetingForHour,
  normalizeSavedCount,
  normalizeScore,
  resolveNextAction,
} from "../model/dashboard-logic";

describe("Dashboard Psychological Decision Engine", () => {
  it("calculates readiness score as authentic milestone composite across pillars", () => {
    // Brand new user with 0% profile, no resume, no interview
    expect(computeCareerReadiness(0, null, null, false)).toBe(0);

    // Profile only (e.g. 60% completion = 12 pts)
    expect(computeCareerReadiness(60, null, null, false)).toBe(12);

    // Profile 100% completed, but no resume uploaded yet -> exactly 20 pts (Foundational)
    // NEVER falsely claims 100% Elite Ready for empty resumes!
    expect(computeCareerReadiness(100, null, null, false)).toBe(20);

    // Profile 100% + Confirmed Master Resume uploaded (awaiting ATS scan) -> 20 + 15 = 35 pts
    expect(computeCareerReadiness(100, null, null, true)).toBe(35);

    // Profile 100% + Confirmed Resume + ATS match scan of 70% -> 20 + 28 = 48 pts (Advancing)
    expect(computeCareerReadiness(100, 70, null, true)).toBe(48);

    // Completing mock interview with 80/100 -> 20 + 28 + 32 = 80 pts (Job Ready)
    expect(computeCareerReadiness(100, 70, 80, true)).toBe(80);

    // Strong candidate: 100% profile, 90% ATS, 90 interview -> 20 + 36 + 36 = 92 pts (Elite Ready)
    expect(computeCareerReadiness(100, 90, 90, true)).toBe(92);

    // Object parameter form
    expect(
      computeCareerReadiness({
        completion: 100,
        hasConfirmedResume: true,
        atsScore: 85,
        interviewLatest: 85,
      }),
    ).toBe(88);
  });

  it("maps readiness score to appropriate motivational tier boundaries", () => {
    expect(getReadinessTier(100).label).toBe("High");
    expect(getReadinessTier(85).label).toBe("High");
    expect(getReadinessTier(84).label).toBe("On track");
    expect(getReadinessTier(70).label).toBe("On track");
    expect(getReadinessTier(69).label).toBe("In progress");
    expect(getReadinessTier(45).label).toBe("In progress");
    expect(getReadinessTier(44).label).toBe("Just started");
    expect(getReadinessTier(0).label).toBe("Just started");
  });

  it("increases along this sampled path from milestone credit into measured scores", () => {
    const s0 = computeCareerReadiness({ completion: 100, hasConfirmedResume: false, atsScore: null, interviewLatest: null });
    const s1 = computeCareerReadiness({ completion: 100, hasConfirmedResume: true, atsScore: null, interviewLatest: null });
    const s2 = computeCareerReadiness({ completion: 100, hasConfirmedResume: true, atsScore: 65, interviewLatest: null });
    const s3 = computeCareerReadiness({ completion: 100, hasConfirmedResume: true, atsScore: 65, interviewLatest: 70 });
    const s4 = computeCareerReadiness({ completion: 100, hasConfirmedResume: true, atsScore: 85, interviewLatest: 70 });
    const s5 = computeCareerReadiness({ completion: 100, hasConfirmedResume: true, atsScore: 85, interviewLatest: 90 });

    expect(s1).toBeGreaterThanOrEqual(s0);
    expect(s2).toBeGreaterThanOrEqual(s1);
    expect(s3).toBeGreaterThanOrEqual(s2);
    expect(s4).toBeGreaterThanOrEqual(s3);
    expect(s5).toBeGreaterThanOrEqual(s4);
  });

  it("returns honest readiness hints without fabricated percentiles or cohort claims", () => {
    expect(getReadinessHint(90)).toBe("Resume match and practice scores are both high.");
    expect(getReadinessHint(75)).toBe("Resume match and practice scores are in a usable range.");
    expect(getReadinessHint(55)).toBe("Keep going. The next step is below.");
    expect(getReadinessHint(30)).toBe("Follow the next step below.");
  });

  it("prioritizes Step 1 (Upload Resume) when no confirmed resume exists (Hick's Law)", () => {
    const action = resolveNextAction({
      hasConfirmedResume: false,
      hasInterviewScores: false,
      interviewLatest: null,
      atsScore: null,
    });
    expect(action.step).toBe(1);
    expect(action.cta).toBe("Upload resume");
  });

  it("prioritizes Step 2 (Run ATS Scan) when resume exists but no ATS scan performed", () => {
    const action = resolveNextAction({
      hasConfirmedResume: true,
      hasInterviewScores: false,
      interviewLatest: null,
      atsScore: null,
    });
    expect(action.step).toBe(2);
    expect(action.cta).toBe("Compare resume");
  });

  it("starts the first interview only after a match of at least 75", () => {
    const action = resolveNextAction({
      hasConfirmedResume: true,
      hasInterviewScores: false,
      interviewLatest: null,
      atsScore: 82,
    });
    expect(action.step).toBe(4);
    expect(action.cta).toBe("Start Mock Interview");
    expect(action.secondaryLabel).toBe("Explore questions");
    expect(action.secondaryHref).toBe("/mock-interview");
  });

  it("reviews a match under 75 before recommending the first interview", () => {
    const action = resolveNextAction({
      hasConfirmedResume: true,
      hasInterviewScores: false,
      interviewLatest: null,
      atsScore: 64,
    });
    expect(action.step).toBe(3);
    expect(action.cta).toBe("Review report");
    expect(action.secondaryHref).toBe("/resume-analysis?tab=upload");
  });

  it("still reviews a weak match when an interview score already exists", () => {
    const action = resolveNextAction({
      hasConfirmedResume: true,
      hasInterviewScores: true,
      interviewLatest: 82,
      atsScore: 68,
    });
    expect(action.step).toBe(3);
    expect(action.cta).toBe("Review report");
  });

  it("prioritizes Step 5 (Interview Calibration) when ATS is high but interview score < 75", () => {
    const action = resolveNextAction({
      hasConfirmedResume: true,
      hasInterviewScores: true,
      interviewLatest: 68,
      atsScore: 85,
    });
    expect(action.step).toBe(5);
    expect(action.cta).toBe("Practice Interview");
  });

  it("recommends Continuous Mastery when interview & ATS match are strong", () => {
    const action = resolveNextAction({
      hasConfirmedResume: true,
      hasInterviewScores: true,
      interviewLatest: 88,
      atsScore: 84,
    });
    expect(action.step).toBe(6);
    expect(action.cta).toBe("Start practice");
    expect(action.secondaryLabel).toBe("View reports");
    expect(action.secondaryHref).toBe("/mock-interview");
  });

  it("keeps the breakdown equal to the composite for valid inputs", () => {
    const params = { completion: 100, hasConfirmedResume: true, atsScore: 88, interviewLatest: 90, sessionsCompleted: 3 };
    const parts = explainCareerReadiness(params);
    expect(parts.profilePts + parts.resumePts + parts.interviewPts).toBe(parts.total);
    expect(parts.total).toBe(computeCareerReadiness(params));
    expect(parts).toMatchObject({ profilePts: 20, resumePts: 35, interviewPts: 36, total: 91 });
  });

  it("shows that a low match can replace the 15-point resume credit with a smaller total", () => {
    const credited = computeCareerReadiness({ completion: 100, hasConfirmedResume: true, atsScore: null, interviewLatest: null });
    const measured = computeCareerReadiness({ completion: 100, hasConfirmedResume: true, atsScore: 10, interviewLatest: null });
    expect(credited).toBe(35);
    expect(measured).toBe(24);
    expect(measured).toBeLessThan(credited);
    expect(explainCareerReadiness({ completion: 100, hasConfirmedResume: true, atsScore: null, interviewLatest: null }).resumeBasis).toBe("milestone");
  });

  it("uses the 75 boundary for resume and interview branches", () => {
    expect(resolveNextAction({ hasConfirmedResume: true, hasInterviewScores: false, interviewLatest: null, atsScore: 74 }).step).toBe(3);
    expect(resolveNextAction({ hasConfirmedResume: true, hasInterviewScores: false, interviewLatest: null, atsScore: 75 }).step).toBe(4);
    expect(resolveNextAction({ hasConfirmedResume: true, hasInterviewScores: true, interviewLatest: 74, atsScore: 76 }).step).toBe(5);
    expect(resolveNextAction({ hasConfirmedResume: true, hasInterviewScores: true, interviewLatest: 75, atsScore: 75 }).step).toBe(6);
    expect(resolveNextAction({ hasConfirmedResume: true, hasInterviewScores: true, interviewLatest: 0, atsScore: 80 }).cta).toBe("Practice Interview");
  });

  it("does not recommend a score-based step from an out-of-range value", () => {
    const action = resolveNextAction({
      hasConfirmedResume: true,
      hasInterviewScores: false,
      interviewLatest: 200,
      atsScore: 140,
    });
    expect(action.step).toBe(0);
    expect(action.actionHref).toBe("/resume-analysis");
    expect(action.secondaryHref).toBeUndefined();
  });

  it("keeps a past match visible without calling the resume confirmed", () => {
    const view = buildDashboardView({
      profile: { full_name: "Demo Candidate", profile_completion: 62 },
      workspace: { profile_completion: 62, has_confirmed_resume: false },
      latest_ats_analysis: { id: "ats-64", overall_score: 64 },
      interview_progress: { latest_overall: 76, sessions_completed: 1, history: [{ overall_score: 76 }] },
      latest_actions: { last_interview: { id: "demo-interview-4" } },
      counts: { saved_jobs: 0 },
    }, new Date("2026-12-05T08:00:00"));
    expect(view.readiness).toMatchObject({ status: "ready", total: 68, profilePts: 12, resumePts: 26, interviewPts: 30 });
    expect(view.next.cta).toBe("Review report");
    expect(view.next.actionHref).toBe("/resume-analysis/report/ats-64");
    expect(view.next.description).toContain("not confirmed");
    expect(view.resume.value).toBe("64%");
    expect(view.saved.value).toBe("0");
  });

  it("covers the required candidate fixtures", () => {
    const at = new Date("2026-12-05T15:30:00");
    const score = (source: Parameters<typeof buildDashboardView>[0]) => {
      const view = buildDashboardView(source, at);
      return view.readiness.status === "ready" ? view.readiness.total : view.readiness.status;
    };
    expect(score({ profile: { full_name: "Ava", profile_completion: 0 }, workspace: { profile_completion: 0 }, counts: { saved_jobs: 0 } })).toBe(0);
    expect(score({ profile: { profile_completion: 37 }, workspace: { profile_completion: 37 }, counts: { saved_jobs: 0 } })).toBe(7);
    expect(score({ profile: { profile_completion: 50 }, workspace: { profile_completion: 50, has_confirmed_resume: true }, counts: { saved_jobs: 0 } })).toBe(25);
    const weak = buildDashboardView({
      profile: { profile_completion: 62 },
      workspace: { profile_completion: 62, has_confirmed_resume: true },
      latest_ats_analysis: { id: "ats-64", overall_score: 64 },
      counts: { saved_jobs: 0 },
    }, at);
    expect(weak.readiness).toMatchObject({ status: "ready", total: 38 });
    expect(weak.next.cta).toBe("Review report");
    expect(score({
      profile: { profile_completion: 62 },
      workspace: { profile_completion: 62, has_confirmed_resume: true },
      latest_ats_analysis: { overall_score: 82 },
      interview_progress: { latest_overall: 76, sessions_completed: 1 },
    })).toBe(75);
    expect(score({ profile: { profile_completion: 40 }, workspace: { profile_completion: 40 }, counts: { saved_jobs: 3 } })).toBe(8);
    expect(score({
      profile: { profile_completion: 100 },
      workspace: { profile_completion: 100, has_confirmed_resume: true },
      latest_ats_analysis: { overall_score: 88 },
      interview_progress: { latest_overall: 90, sessions_completed: 3 },
      counts: { saved_jobs: 5 },
    })).toBe(91);
    expect(score({
      profile: { profile_completion: 0 },
      workspace: { profile_completion: 0 },
      interview_progress: { latest_overall: null, sessions_completed: 2 },
    })).toBe(15);
  });

  it("distinguishes zero, missing, and invalid metrics without using an application as a saved job", () => {
    expect(normalizeScore(0)).toEqual({ status: "value", value: 0 });
    expect(normalizeScore(null)).toEqual({ status: "missing" });
    expect(normalizeScore(undefined)).toEqual({ status: "missing" });
    expect(normalizeScore(140).status).toBe("invalid");
    expect(normalizeScore(Number.POSITIVE_INFINITY).status).toBe("invalid");
    expect(normalizeScore("64").status).toBe("invalid");
    expect(normalizeSavedCount(0)).toEqual({ status: "value", value: 0 });
    expect(normalizeSavedCount(3)).toEqual({ status: "value", value: 3 });
    expect(normalizeSavedCount(undefined).status).toBe("missing");
    expect(normalizeSavedCount(1.5).status).toBe("invalid");
    const view = buildDashboardView({
      profile: { full_name: "Ava", profile_completion: 10 },
      workspace: { profile_completion: 10 },
      counts: {},
      latest_actions: { last_job_applied: { job_id: "job-1" } },
      latest_ats_analysis: { overall_score: 140 },
      interview_progress: { latest_overall: 200 },
    });
    expect(view.saved.value).toBe("Not available");
    expect(view.resume.value).toBe("Score unavailable");
    expect(view.interview.value).toBe("Score unavailable");
    expect(view.readiness.status).toBe("unavailable");
    expect(view.next.step).toBe(0);
    expect(view.profile).toMatchObject({ status: "value", percent: 10 });
  });

  it("does not treat a missing profile as zero and formats names and greetings", () => {
    const unknown = buildDashboardView({ profile: null, workspace: null, counts: { saved_jobs: 0 } }, new Date("2026-12-05T18:00:00"));
    expect(unknown.profile.status).toBe("unknown");
    expect(unknown.readiness.status).toBe("unavailable");
    expect(unknown.greeting).toBe("Good evening, there.");
    expect(greetingForHour(11, "Ava Chen")).toBe("Good morning, Ava.");
    expect(greetingForHour(12, "Ava Chen")).toBe("Good afternoon, Ava.");
    expect(greetingForHour(16, "  ")).toBe("Good afternoon, there.");
    expect(greetingForHour(17, "李明")).toBe("Good evening, 李明.");
    expect(greetingForHour(0, "Alexandria-Christopher Ōtsuka")).toBe("Good morning, Alexandria-Christopher.");
    const zeros = buildDashboardView({
      profile: { full_name: "Ava", profile_completion: 0 },
      workspace: { profile_completion: 0, has_confirmed_resume: true },
      latest_ats_analysis: { id: "ats-0", overall_score: 0 },
      interview_progress: { latest_overall: 0, sessions_completed: 1 },
      counts: { saved_jobs: 0 },
    });
    expect(zeros.readiness).toMatchObject({ status: "ready", total: 0 });
    expect(zeros.resume.value).toBe("0%");
    expect(zeros.interview.value).toBe("0/100");
    expect(zeros.saved.value).toBe("0");
    expect(zeros.next.cta).toBe("Review report");
  });

  it("renders only activity rows that already have a summary and a timestamp", () => {
    const view = buildDashboardView({
      profile: { full_name: "Ava", profile_completion: 20 },
      workspace: { profile_completion: 20 },
      counts: { saved_jobs: 1 },
      recent_activity: [
        { id: "a1", summary: "Compared a resume", created_at: "2026-11-02T00:00:00Z", event_type: "resume" },
        { id: "a2", summary: "Missing time" },
        { id: "", summary: "No id", created_at: "2026-11-03T00:00:00Z" },
      ],
    });
    expect(view.activity).toEqual([{ id: "a1", summary: "Compared a resume", when: "2 Nov 2026" }]);
  });
});
