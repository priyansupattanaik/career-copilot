import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AtsV2Scorecard } from "../components/ats-v2-scorecard";

import { atsFixture } from "./ats-v2-fixture";

function render(ready: boolean) {
  const report = atsFixture(ready);
  return renderToStaticMarkup(createElement(AtsV2Scorecard, { report }));
}

const guidance = ["Model commentary", "Model summary", "License required", "Project delivery",
  "Include volume", "Built API", "Describe scope", "Verified Strengths", "Priority Fixes", "Resume Bullet Critiques"];

it("renders NVIDIA review and four measurements", () => {
  const html = render(true);
  for (const text of [...guidance, "Strong Fit", "Powered by NVIDIA AI · test-model", "AI calibration +4 pts",
    "Role &amp; Skill Evidence", "Experience &amp; Seniority Fit", "Impact &amp; Bullet Quality", "ATS Parseability &amp; Structure"]) {
    expect(html).toContain(text);
  }
});

it("hides even stale guidance when unavailable", () => {
  const html = render(false);
  expect(html).toContain("Live NVIDIA AI feedback is unavailable. Offline");
  for (const text of guidance) expect(html).not.toContain(text);
});
