import { createServer } from "vite";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync } from "node:fs";

const out = "../audit-output/career-copilot-modern-polished-final";
const descriptions = {
  dashboard: "Today / overview",
  resume: "Resume document",
  interview: "Mock interview conversation",
  learning: "Learning path",
  jobs: "Jobs briefcase",
  community: "Community people",
  profile: "Profile",
  settings: "Settings controls",
  evidence: "Verified evidence",
  skills: "Skill signal",
  projects: "Projects stack",
  assist: "AI assist",
  scan: "Resume analysis / inspection",
  search: "Search",
  check: "Confirm / check",
  close: "Close",
  add: "Add",
  edit: "Edit",
  trash: "Delete",
  save: "Save / bookmark",
  reject: "Reject",
  show: "Show",
  hide: "Hide",
  upload: "Upload",
  history: "History",
  play: "Play",
  lesson: "Lesson media",
  "lesson-check": "Completed lesson",
  external: "External link",
  refresh: "Retry / refresh",
  alert: "Warning / error",
  empty: "Empty state",
  mail: "Email",
  pin: "Location",
  company: "Company",
  pay: "Salary",
  applicants: "Applicants / people",
  loader: "Loading",
  link: "Link",
  menu: "Menu",
  next: "Next / chevron right",
  back: "Back / chevron left",
  expand: "Expand / chevron down",
  go: "Forward / arrow right",
  account: "Account",
  logout: "Log out",
  sun: "Light theme",
  moon: "Dark theme",
  work: "Work",
  linkedin: "LinkedIn",
  github: "GitHub",
  twitter: "X / Twitter",
  dribbble: "Dribbble",
  website: "Website",
  more: "More destinations",
  improve: "Resume improvement",
  audio: "Audio playback",
  voice: "Voice input",
  privacy: "Privacy / shield",
  export: "Export / download",
};

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
try {
  const { careerIcons } = await server.ssrLoadModule("/src/shared/ui/icon-map.ts");
  const rows = Object.entries(careerIcons).map(([key, Icon]) => {
    const exportName = Icon.displayName || Icon.name || "Icon";
    const regular = renderToStaticMarkup(React.createElement(Icon, { size: 24, weight: "regular", "aria-hidden": true }));
    const fill = renderToStaticMarkup(React.createElement(Icon, { size: 24, weight: "fill", "aria-hidden": true }));
    return `<tr><td><code>${key}</code><br><small>${descriptions[key] || ""}</small></td><td><code>${exportName}</code></td><td class="glyph">${regular}</td><td class="glyph fill">${fill}</td></tr>`;
  });
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Career Copilot icon system — selection sheet</title>
<style>
  :root { color-scheme: light; --ink:#182033; --muted:#4E5666; --line:#D8DEE8; --accent:#C9F24A; --surface:#FFFFFF; --canvas:#EEF0F4; }
  * { box-sizing:border-box; }
  body { margin:0; padding:36px; background:var(--canvas); color:var(--ink); font-family:"Onest Variable",system-ui,sans-serif; }
  header { max-width:1120px; margin:0 auto 24px; }
  h1 { font-size:34px; letter-spacing:-0.03em; margin:0 0 8px; }
  h2 { font-size:20px; margin:28px 0 10px; }
  p { color:var(--muted); line-height:1.55; max-width:880px; }
  .panel { max-width:1120px; margin:0 auto 20px; background:var(--surface); border:1px solid var(--line); border-radius:24px; padding:22px 26px; }
  .chips { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }
  .chip { border:1px solid var(--line); border-radius:999px; padding:5px 11px; font-size:12px; font-weight:600; }
  .chip.selected { background:var(--ink); color:#fff; border-color:var(--ink); }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th { text-align:left; padding:8px 10px; border-bottom:1px solid var(--line); color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:.08em; }
  td { padding:9px 10px; border-bottom:1px solid #EEF1F6; vertical-align:middle; }
  small { color:var(--muted); font-size:11px; }
  code { font-family:ui-monospace,monospace; font-size:12px; }
  .glyph { width:74px; }
  .glyph svg { display:block; }
  .light { background:#fff; }
  .dark { background:#1C2130; color:#F2F4F8; border-radius:14px; display:flex; gap:18px; padding:14px 18px; width:max-content; margin-top:12px; }
  .dark .muted { color:#B7BECB; font-size:12px; }
  .nav-demo { display:flex; gap:18px; background:#fff; border:1px solid var(--line); border-radius:22px; padding:12px 16px; width:max-content; margin-top:12px; }
  .slot { display:flex; flex-direction:column; align-items:center; gap:4px; font-size:11px; font-weight:600; min-width:58px; padding:7px 8px; border-radius:999px; }
  .slot.active { background:var(--ink); color:#fff; }
  .slot.lime svg { background:var(--accent); color:#10151F; border-radius:999px; padding:5px; box-sizing:content-box; }
</style></head>
<body>
<header>
  <h1>Open-source icon system selection</h1>
  <p>Career Copilot uses one family: <strong>Phosphor Icons</strong> (<code>@phosphor-icons/react</code> 2.1.10, MIT). Every mark is rendered from the central map in <code>frontend/src/shared/ui/icon-map.ts</code>. Feature code never imports the icon package directly.</p>
  <div class="chips">
    <span class="chip selected">Phosphor Icons — selected</span>
    <span class="chip">Iconoir — reviewed, not installed</span>
    <span class="chip">Tabler Icons — reviewed, not installed</span>
    <span class="chip">Remix Icon — reviewed, not installed</span>
  </div>
</header>
<section class="panel">
  <h2>Selection criteria</h2>
  <p>Phosphor provides a consistent 24px grid with six weights (thin, light, regular, bold, fill, duotone). That weight range directly supports the navigation rule: regular outline for inactive destinations and filled weight for the active destination. It is MIT licensed, actively published, tree-shakes unused marks, and renders through React with no extra runtime. Iconoir, Tabler and Remix each have outline/filled pairs, but do not provide the same six-weight range from one geometric family; mixing them with existing marks would add a second visual language. Only Phosphor is installed.</p>
  <h2>Size hierarchy</h2>
  <div class="nav-demo" aria-label="Navigation icon sizes">
    <div class="slot"><span class="glyph">${renderToStaticMarkup(React.createElement(careerIcons.dashboard, { size: 22, weight: "regular", "aria-hidden": true }))}</span>Today</div>
    <div class="slot active"><span class="glyph">${renderToStaticMarkup(React.createElement(careerIcons.resume, { size: 22, weight: "fill", "aria-hidden": true }))}</span>Resume</div>
    <div class="slot"><span class="glyph">${renderToStaticMarkup(React.createElement(careerIcons.interview, { size: 22, weight: "regular", "aria-hidden": true }))}</span>Interview</div>
    <div class="slot"><span class="glyph">${renderToStaticMarkup(React.createElement(careerIcons.jobs, { size: 22, weight: "regular", "aria-hidden": true }))}</span>Jobs</div>
    <div class="slot lime"><span class="glyph">${renderToStaticMarkup(React.createElement(careerIcons.more, { size: 22, weight: "fill", "aria-hidden": true }))}</span>More</div>
  </div>
  <p style="margin-bottom:0">16px for inline metadata, 18–20px for standard actions, 22–24px for primary navigation. Decorative icons are <code>aria-hidden</code>; icon-only controls keep an accessible name from the button or link.</p>
  <div class="dark"><span class="light" style="background:transparent;color:#F2F4F8">${renderToStaticMarkup(React.createElement(careerIcons.dashboard, { size: 22, weight: "regular", "aria-hidden": true }))}</span><span class="muted">Dark surface check: active marks use fill weight, inactive marks stay regular.</span></div>
</section>
<section class="panel">
  <h2>Mapped marks (${Object.keys(careerIcons).length})</h2>
  <table>
    <thead><tr><th>Career Copilot name</th><th>Phosphor export</th><th>Regular (inactive)</th><th>Fill (active)</th></tr></thead>
    <tbody>${rows.join("")}</tbody>
  </table>
</section>
</body></html>`;
  writeFileSync(`${out}/icon-system.html`, html);
  console.log(`Wrote ${out}/icon-system.html with ${Object.keys(careerIcons).length} mapped icons`);
} finally {
  await server.close();
}
