export type HeroMatch = {
  term: string;
  found: boolean;
  before: string;
  highlight: string;
  after: string;
  verdict: string;
};

export type HeroRole = {
  id: string;
  label: string;
  jobTitle: string;
  jobParts: Array<string | { match: number }>;
  matches: HeroMatch[];
};

export const HERO_ROLES: HeroRole[] = [
  {
    id: "software",
    label: "Software",
    jobTitle: "AI Engineer",
    jobParts: [
      "We are hiring an AI Engineer. You will write ",
      { match: 0 },
      " services for document processing, ship ",
      { match: 1 },
      " endpoints for search, connect a ",
      { match: 2 },
      " workflow for internal search and package it with ",
      { match: 3 },
      " for local deployments.",
    ],
    matches: [
      {
        term: "Python",
        found: true,
        before: "Built ",
        highlight: "Python",
        after: " services for document processing.",
        verdict: "Proves Python with named work",
      },
      {
        term: "FastAPI",
        found: true,
        before: "Developed ",
        highlight: "FastAPI",
        after: " endpoints for search.",
        verdict: "Proves FastAPI with named work",
      },
      {
        term: "RAG",
        found: true,
        before: "Implemented a ",
        highlight: "RAG",
        after: " workflow for internal search.",
        verdict: "Proves RAG with named work",
      },
      {
        term: "Docker",
        found: false,
        before: "",
        highlight: "Docker",
        after: "",
        verdict: "Not found yet",
      },
    ],
  },
  {
    id: "data",
    label: "Data",
    jobTitle: "Data Analyst",
    jobParts: [
      "Join our analytics team. You will write ",
      { match: 0 },
      " queries for weekly reporting, build ",
      { match: 1 },
      " dashboards for product leads, automate checks in ",
      { match: 2 },
      " and run ",
      { match: 3 },
      " models in production.",
    ],
    matches: [
      {
        term: "SQL",
        found: true,
        before: "Wrote ",
        highlight: "SQL",
        after: " queries for weekly retention reports.",
        verdict: "Proves SQL with recurring reporting",
      },
      {
        term: "Power BI",
        found: true,
        before: "Built ",
        highlight: "Power BI",
        after: " dashboards for funnel conversion.",
        verdict: "Proves Power BI with shipped views",
      },
      {
        term: "Python",
        found: true,
        before: "Automated anomaly checks in ",
        highlight: "Python",
        after: " across daily exports.",
        verdict: "Proves Python automation",
      },
      {
        term: "dbt",
        found: false,
        before: "",
        highlight: "dbt",
        after: "",
        verdict: "Not found yet",
      },
    ],
  },
  {
    id: "marketing",
    label: "Marketing",
    jobTitle: "Growth Analyst",
    jobParts: [
      "We need a Growth Analyst who owns ",
      { match: 0 },
      " attribution, ships ",
      { match: 1 },
      " landing experiments, reports pipeline in ",
      { match: 2 },
      " and manages ",
      { match: 3 },
      " paid acquisition.",
    ],
    matches: [
      {
        term: "GA4",
        found: true,
        before: "Configured ",
        highlight: "GA4",
        after: " attribution across signup funnels.",
        verdict: "Proves GA4 funnel tracking",
      },
      {
        term: "A/B testing",
        found: true,
        before: "Ran 14 ",
        highlight: "A/B testing",
        after: " experiments on onboarding copy.",
        verdict: "Proves experimentation",
      },
      {
        term: "HubSpot",
        found: true,
        before: "Built ",
        highlight: "HubSpot",
        after: " lifecycle reports for weekly reviews.",
        verdict: "Proves HubSpot reporting",
      },
      {
        term: "Meta Ads",
        found: false,
        before: "",
        highlight: "Meta Ads",
        after: "",
        verdict: "Not found yet",
      },
    ],
  },
];

export type StageKey = "resume" | "interview" | "learn" | "apply";
export type FeatureKey = "resume" | "interview" | "learn" | "jobs";

export const JOURNEY_STEPS: Array<{
  key: StageKey;
  tag: string;
  title: string;
  copy: string;
  shot: string;
}> = [
  {
    key: "resume",
    tag: "Resume",
    title: "Compare line by line.",
    copy: "Each requirement points directly at the resume line that proves it — or flags it honestly as not found.",
    shot: "Resume workspace",
  },
  {
    key: "interview",
    tag: "Interview",
    title: "Practise the explanation.",
    copy: "Answer on camera and see where you gave a situation, an action and a result. No arbitrary score.",
    shot: "Interview studio",
  },
  {
    key: "learn",
    tag: "Learn",
    title: "Study only what is missing.",
    copy: "A focused gap plan with real lessons so your next application carries verifiable proof.",
    shot: "Gap study plan",
  },
  {
    key: "apply",
    tag: "Apply",
    title: "Track the roles you save.",
    copy: "Move shortlisted roles cleanly from Saved to Applied to Interviewing in one workspace.",
    shot: "Job pipeline",
  },
];

export const RESUME_MAP_ROWS = [
  { req: "Python", proof: "Built Python services for document processing.", found: true },
  { req: "FastAPI", proof: "Developed FastAPI endpoints for search.", found: true },
  { req: "RAG", proof: "Implemented a RAG workflow for internal search.", found: true },
  { req: "Docker", proof: "Not found yet — add only if you can point to real work.", found: false },
];

export const STUDY_STEPS = [
  { text: "Write a multi-stage Dockerfile for the FastAPI service", time: "12m", done: true },
  { text: "Run and verify the container locally with compose", time: "18m", done: true },
  { text: "Add the verified project bullet to your resume", time: "Next", done: false },
];

export const SAVED_JOBS_COLUMNS = [
  {
    label: "Saved",
    items: [
      { title: "AI Engineer", meta: "Northstar Labs · Bengaluru · Hybrid" },
      { title: "Backend Intern", meta: "Kiteworks · Remote" },
    ],
  },
  {
    label: "Applied",
    items: [{ title: "Data Analyst", meta: "Harbor Systems · Hyderabad · On-site" }],
  },
  {
    label: "Interviewing",
    items: [{ title: "Growth Analyst", meta: "Fieldnote · Round 1 · Thu" }],
  },
];

export const PRACTICE_POINTS = [
  "Camera and microphone check before you start",
  "Word-by-word captions with evidence labels",
  "A clear review of each answer",
];

export const MANIFESTO_HEADING = "We show the evidence. Not a verdict.";

export const PROMISES = [
  {
    title: "Readiness is not a chance of being hired.",
    copy: "We show what your resume supports today. Hiring depends on the team, the role and the conversation.",
  },
  {
    title: "Missing means not found, not a judgement.",
    copy: "If a requirement has no matching line, the skill may still be yours. Add it only when you can point to work you did.",
  },
  {
    title: "Interview reports show evidence only.",
    copy: "See where your answer gave a situation, an action and a result. No pass mark, no performance score.",
  },
];

export const FEATURES: Array<{
  key: FeatureKey;
  title: string;
  caption: string;
}> = [
  {
    key: "resume",
    title: "Resume evidence",
    caption: "Each requirement is tied to a resume line, or marked not found.",
  },
  {
    key: "interview",
    title: "Live interview",
    caption: "A question, your answer, and evidence marks. No performance score.",
  },
  {
    key: "learn",
    title: "Gap study plan",
    caption: "A study plan for a gap, with lessons you can actually open.",
  },
  {
    key: "jobs",
    title: "Saved jobs",
    caption: "Roles you save, in the stages you move them through.",
  },
];

export const CLOSE_HEADING = ["Know your fit.", "Show up ready."] as const;
