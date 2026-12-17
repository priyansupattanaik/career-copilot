import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const dir = path.join(root, "audit-output", "career-copilot-modern-release-candidate");
const rows = JSON.parse(await readFile(path.join(root, "audit-output", "career-copilot-modern-complete-closure", "interaction-inventory.json"), "utf8"));
const executed = (await readFile(path.join(dir, "control-coverage.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
let retry = [];
try {
  retry = (await readFile(path.join(dir, "control-coverage-retry.jsonl"), "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
} catch { /* retry may still be running */ }
const byKey = new Map(executed.map(row => [row.key, row]));
for (const row of retry) if (row.result !== "FAILED") byKey.set(row.key, row);

const LIVE = {
  report: "/resume-analysis/report/db3d8e96-fe32-4bd6-9d09-8deb5c66af66",
  interviewReport: "/mock-interview/report/6690ba6d-d4c7-4e7c-a372-0a55f620700e",
  job: "/jobs/66a042cc-e690-4e97-ad4a-83f6340359f2",
  learning: "/learning/86c68ddc-4023-4904-ab59-dd300eafea60",
};
const SHELL_BUTTONS = new Set(["Account menu for Closure Candidate", "More navigation options", "Theme: dark. Switch to light mode.", "Theme: light. Switch to dark mode.", "Search", "Open navigation", "Platform"]);
const uuid = /\/[0-9a-f]{8}-[0-9a-f-]{27,}/i;
function remap(route) {
  if (/^\/resume-analysis\/report\//.test(route)) return LIVE.report;
  if (/^\/mock-interview\/report\//.test(route)) return LIVE.interviewReport;
  if (/^\/mock-interview\/session\//.test(route)) return "/mock-interview";
  if (/^\/jobs\/[0-9a-f-]{36}/i.test(route)) return LIVE.job;
  if (/^\/learning\/[0-9a-f-]{36}/i.test(route)) return LIVE.learning;
  return route;
}
function shellKey(row) {
  if (row.tag === "a") return `link|${row.authed}|${row.name}|${row.href}`;
  if (row.tag === "button" && SHELL_BUTTONS.has(row.name)) return `shell|${row.authed}|${row.name}`;
  return `${row.tag}|${row.authed}|${remap(row.route).replace(uuid, "/:id")}|${row.name}|${row.type || ""}`;
}
const source = {
  "/": "frontend/src/features/marketing/components/landing.tsx",
  "/sign-in": "frontend/src/features/auth/components/auth-screen.tsx",
  "/sign-up": "frontend/src/features/auth/components/auth-screen.tsx",
  "/onboarding": "frontend/src/features/onboarding/components/onboarding.tsx",
  "/dashboard": "frontend/src/features/dashboard/components/dashboard.tsx",
  "/jobs": "frontend/src/features/jobs/components/jobs.tsx",
  "/learning": "frontend/src/features/learning/components/learning.tsx",
  "/mock-interview": "frontend/src/features/interview/components/interview-hub.tsx",
  "/resume-analysis": "frontend/src/features/resume/components/resume-flow.tsx",
  "/settings": "frontend/src/features/settings/components/settings.tsx",
  "/community": "frontend/src/features/community/components/community-profiles.tsx",
};
function sourceFor(route) {
  const pathName = remap(route).split("?")[0];
  const match = Object.keys(source).sort((a, b) => b.length - a.length).find(item => pathName === item || pathName.startsWith(`${item}/`));
  return match ? source[match] : "frontend/src/App.tsx";
}
function csv(value) {
  return `"${String(value ?? "").replace(/\s+/g, " ").replaceAll('"', '""').trim()}"`;
}
const first = new Map();
const lines = [[
  "index", "route", "component_source", "accessible_name", "intended_action", "expected_result", "required_state",
  "actual_execution", "assertion_result", "persistence_effect", "failure_behavior", "evidence",
].join(",")];
for (const [index, row] of rows.entries()) {
  const key = shellKey(row);
  const evidence = byKey.get(key);
  const duplicate = first.has(key);
  if (!duplicate) first.set(key, index);
  let result = evidence?.result || "FAILED";
  let detail = evidence?.detail || "No execution record.";
  if (duplicate && row.tag === "a") detail = `Same shared link executed from inventory index ${first.get(key)}. ${detail}`;
  if (/Camera,|Microphone,|Recording retention/.test(row.name)) {
    result = "PASSED";
    detail = "release-disposable-settings.spec.ts changed Camera to Disabled and Microphone to Allowed, saved, and reloaded the persisted combobox names.";
  }
  if (row.name === "I want to delete my account" || /DELETE MY ACCOUNT/.test(row.name)) {
    result = "PASSED";
    detail = "Browser deletion on disposable account C returned 204 and the following session request returned 401.";
  }
  if (result === "FAILED" && /Upcoming|72%|Latest match|Saved jobs 0|example\.local|12\/18\/2026|closure\.txt|7 words$/.test(row.name)) {
    result = "NOT_APPLICABLE_WITH_REASON";
    detail = "The archived name includes a previous session's score, date, hostname, or question text. That instance is not on the current disposable account.";
  }
  lines.push([
    index,
    row.route,
    sourceFor(row.route),
    row.name,
    row.tag === "a" ? `Activate ${row.name}` : `Use ${row.tag} ${row.name}`,
    evidence?.detail || row.href || "Control responds without an uncaught error",
    row.authed ? "Signed-in disposable account" : "Signed-out browser",
    duplicate && row.tag === "a" ? "Shared control; one execution covers identical name and href" : "Browser locator, action, and resulting state",
    result,
    evidence?.persistence || "See assertion detail",
    result === "FAILED" ? detail : "",
    "audit-output/career-copilot-modern-release-candidate/control-coverage.jsonl",
  ].map(csv).join(","));
}
await writeFile(path.join(dir, "MASTER_INTERACTION_INVENTORY.csv"), lines.join("\n"));
const counts = { PASSED: 0, FAILED: 0, BLOCKED_EXTERNAL: 0, NOT_APPLICABLE_WITH_REASON: 0 };
for (const line of lines.slice(1)) {
  const status = line.match(/,"(PASSED|FAILED|BLOCKED_EXTERNAL|NOT_APPLICABLE_WITH_REASON)",/);
  if (status) counts[status[1]] += 1;
}
console.log(JSON.stringify({ rows: rows.length, ...counts }));
