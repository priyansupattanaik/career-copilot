import { expect, test, type Page } from "@playwright/test";

const STAMP = "2026-12-14T10:00:00Z";

function authStorage(page: Page) {
  return page.addInitScript(() => {
    localStorage.setItem("career_copilot_access_token", "synthetic-rc-token");
    sessionStorage.removeItem("career_copilot_bootstrap_cache");
  });
}

test.describe("Phase 4.1 release-critical frontend behavior", () => {
  test("partially scanned warning, unreadable document recovery, historical report, unavailable evidence, and deletion error", async ({ page, baseURL }) => {
    await authStorage(page);
    const origin = new URL(baseURL!).origin;
    let uploadAttempts = 0;
    const deleteFails = true;

    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const reply = (json: unknown, status = 200) => route.fulfill({ json, status }).catch(() => {});
      if (url.pathname.endsWith("/auth/v1/user")) {
        return reply({ id: "owner-rc-1", email: "rc@example.com", aud: "authenticated", role: "authenticated" });
      }
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return request.method() === "GET" ? route.continue() : route.abort();

      const path = url.pathname.replace(/^\/api\/(backend|v1)/, "");
      const method = request.method();

      if (path.includes("/health")) return reply({ status: "ok" });
      if (path === "/auth/session") return reply({ user: { id: "owner-rc-1", email: "rc@example.com" } });
      if (path === "/me/bootstrap") {
        return reply({
          profile: { full_name: "RC Candidate", profile_completion: 100 },
          workspace: { has_confirmed_resume: true, profile_completion: 100 },
          counts: {},
        });
      }
      if (path === "/resumes" && method === "GET") {
        return reply([
          {
            id: "res-1",
            title: "Platform Resume",
            is_active: true,
            created_at: STAMP,
            latest_version: {
              id: "ver-1",
              version_number: 1,
              original_filename: "platform.pdf",
              created_at: STAMP,
              extraction_status: "confirmed",
            },
          },
        ]);
      }
      if (path === "/resumes/res-1" && method === "DELETE") {
        if (deleteFails) {
          return reply({ error: { code: "delete_failed", message: "Could not delete resume right now." } }, 503);
        }
        return route.fulfill({ status: 204 }).catch(() => {});
      }
      if (path === "/resumes" && method === "POST") {
        uploadAttempts += 1;
        if (uploadAttempts === 1) {
          return reply({
            error: {
              code: "document_has_no_text",
              message: "No extractable text layer was found.",
            },
          }, 422);
        }
        return reply({
          resume: { id: "res-2", title: "Partial Scan Resume", is_active: true, created_at: STAMP },
          version: {
            id: "ver-2",
            version_number: 1,
            original_filename: "partial-scan.pdf",
            created_at: STAMP,
            extraction_status: "review_required",
            structured_content: {
              schema_version: "resume-extraction-v1",
              sections: { skills: ["Python, PostgreSQL"] },
              warnings: ["1 of 2 pages had no text layer and could not be read; OCR is not used."],
              extraction: {
                backend: "pymupdf",
                pages: 2,
                pages_with_text: 1,
                partially_scanned: true,
                warnings: ["1 of 2 pages had no text layer and could not be read; OCR is not used."],
              },
            },
          },
        }, 201);
      }
      if (path === "/job-descriptions" && method === "POST") {
        return reply({
          id: "jd-1",
          title: "Backend Engineer",
          role_title: "Backend Engineer",
          extraction_status: "review_required",
          raw_text: "Required: Python and PostgreSQL for backend services.",
          structured_content: { sections: { requirements: ["Python", "PostgreSQL"] } },
        }, 201);
      }
      if (path === "/ats-analyses" && method === "GET") {
        return reply([
          {
            id: "hist-1",
            status: "completed",
            created_at: STAMP,
            overall_score: 75,
            resume_version_id: "ver-deleted",
            job_description_id: "jd-1",
            resume: { id: "res-old", title: "Deleted resume", unavailable: true },
            job_description: { id: "jd-1", title: "Backend Engineer", role_title: "Backend Engineer", unavailable: false },
            score_breakdown: {
              algorithm_version: "evidence-keyword-coverage-v6-nemotron",
              keyword_coverage_score: 75,
              required_score: 100,
              preferred_score: 50,
              total_terms: 2,
            },
            summary: { total: 2, report_status: "unavailable" },
          },
        ]);
      }
      if (path === "/ats-analyses/hist-1" && method === "GET") {
        return reply({
          id: "hist-1",
          status: "completed",
          created_at: STAMP,
          overall_score: 75,
          resume_version_id: "ver-deleted",
          job_description_id: "jd-1",
          resume: { id: "res-old", title: "Deleted resume", unavailable: true },
          job_description: { id: "jd-1", title: "Backend Engineer", role_title: "Backend Engineer", unavailable: false },
          score_breakdown: {
            algorithm_version: "evidence-keyword-coverage-v6-nemotron",
            keyword_coverage_score: 75,
            required_score: 100,
            preferred_score: 50,
            total_terms: 2,
          },
          summary: { total: 2, report_status: "unavailable" },
        });
      }
      if (path === "/ats-analyses/hist-1/evidence" && method === "GET") {
        return reply([
          {
            id: "ev-1",
            analysis_id: "hist-1",
            category: "keyword_coverage",
            rule_id: "exact_resume_quote_match_v3",
            requirement_type: "required",
            requirement_text: "Python",
            resume_evidence_text: null,
            match_status: "unavailable",
            score_contribution: 50,
            resume_source_reference: null,
            job_description_source_reference: { job_description_id: "jd-1", requirement: "Python" },
          },
        ]);
      }
      return route.abort();
    });

    // 1. Source-deletion error in Resume Library
    await page.goto("/resume-analysis?tab=resumes", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Platform Resume")).toBeVisible();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Delete" }).first().click();
    await expect(page.getByRole("alert")).toContainText("Could not delete resume right now.");
    await expect(page.getByText("Platform Resume")).toBeVisible();

    // 2. Unreadable document recovery -> retry with partially scanned PDF -> warning rendered
    await page.goto("/resume-analysis?tab=upload", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Upload new" }).click();
    await page.getByRole("button", { name: "Paste text" }).click();
    await page.locator('input[type="file"]').first().setInputFiles({
      name: "scanned.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
    });
    await page.getByRole("textbox").last().fill("Required: Python and PostgreSQL for backend services.");
    await page.getByRole("button", { name: "Proceed to review" }).click();
    await expect(page.getByRole("alert")).toContainText("Text inside images cannot be read");

    await page.locator('input[type="file"]').first().setInputFiles({
      name: "partial-scan.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
    });
    await page.getByRole("button", { name: "Proceed to review" }).click();
    await expect(page.getByRole("heading", { name: "Check the extracted content" })).toBeVisible();
    await expect(page.locator(".ra-review").getByRole("status")).toContainText("1 of 2 pages had no text layer");

    // 3 & 4. Historical report rendering + ATS evidence marked unavailable after source deletion
    await page.goto("/resume-analysis/report/hist-1", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("75 / 100")).toBeVisible();
    await expect(page.getByText("Evidence unavailable")).toBeVisible();
    await expect(page.getByText("Original source was deleted; evidence text is no longer available.")).toBeVisible();
  });

  test("title-only job recommendation labels, recommendation strength, and provider failure recovery", async ({ page, baseURL }) => {
    await authStorage(page);
    const origin = new URL(baseURL!).origin;
    let recCalls = 0;

    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const reply = (json: unknown, status = 200) => route.fulfill({ json, status }).catch(() => {});
      if (url.pathname.endsWith("/auth/v1/user")) {
        return reply({ id: "owner-rc-1", email: "rc@example.com", aud: "authenticated", role: "authenticated" });
      }
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return request.method() === "GET" ? route.continue() : route.abort();

      const path = url.pathname.replace(/^\/api\/(backend|v1)/, "");
      const method = request.method();

      if (path.includes("/health")) return reply({ status: "ok" });
      if (path === "/auth/session") return reply({ user: { id: "owner-rc-1", email: "rc@example.com" } });
      if (path === "/me/bootstrap") {
        return reply({
          profile: { full_name: "RC Candidate", profile_completion: 100 },
          workspace: { has_confirmed_resume: true, profile_completion: 100 },
          counts: {},
        });
      }
      if (path === "/resumes" && method === "GET") {
        return reply([
          {
            id: "res-1",
            is_active: true,
            latest_version: { id: "ver-1", extraction_status: "confirmed" },
          },
        ]);
      }
      if (path === "/saved-jobs" && method === "GET") return reply([]);
      if (path === "/jobs/discovery-preferences" && method === "GET") {
        return reply({ target_role: "Backend Engineer", locations: ["Remote"], work_modes: ["remote"] });
      }
      if (path === "/jobs/job-title" && method === "GET") {
        return reply({ id: "job-title", title: "Backend Engineer", company: "Northwind", location: "Remote", work_mode: "remote" });
      }
      if (path === "/jobs/job-supported" && method === "GET") {
        return reply({ id: "job-supported", title: "Platform Engineer", company: "Contoso", location: "Remote", work_mode: "remote" });
      }
      if (path === "/job-recommendations/generate" && method === "POST") {
        recCalls += 1;
        if (recCalls === 1) {
          return reply({ error: { code: "llm_generation_failed", message: "Provider temporarily unavailable. Retry." } }, 503);
        }
        return reply({
          resume_version_id: "ver-1",
          total: 2,
          catalog_total: 2,
          shortlist_limit: 20,
          recommendations: [
            {
              id: "rec-title-only",
              match_score: 55,
              job: { id: "job-title", title: "Backend Engineer", company: "Northwind", location: "Remote", work_mode: "remote" },
              eligibility: { status: "no_stated_conflict" },
              match_breakdown: {
                title_only: true,
                recommendation_strength: "title_only",
                requirement_coverage: 0,
                matched_requirements: [],
                missing_requirements: ["Kubernetes", "Go"],
                requirement_evidence: [
                  { term: "Kubernetes", outcome: "not_found" },
                  { term: "Go", outcome: "not_found" },
                ],
              },
            },
            {
              id: "rec-supported",
              match_score: 92,
              job: { id: "job-supported", title: "Platform Engineer", company: "Contoso", location: "Remote", work_mode: "remote" },
              eligibility: { status: "no_stated_conflict" },
              match_breakdown: {
                title_only: false,
                recommendation_strength: "supported_skills",
                requirement_coverage: 1,
                matched_requirements: ["Python"],
                missing_requirements: [],
                requirement_evidence: [{ term: "Python", outcome: "supported" }],
              },
            },
          ],
        });
      }
      if (path === "/interviews/capabilities") return reply({ personalization: false });
      return route.abort();
    });

    await page.goto("/jobs?mode=recommended", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("alert")).toContainText("Provider temporarily unavailable");
    await page.getByRole("button", { name: "Reload results" }).click();

    await expect(page.getByText("Title match only")).toBeVisible();
    await expect(page.getByText("Supported skills")).toBeVisible();

    await page.getByRole("button", { name: /Backend Engineer/i }).first().click();
    await expect(page.getByText("Title match only: Matched by job title only — no listed requirements were verified in your resume.")).toBeVisible();
  });

  test("Teams mobile sheet close target is at least 44x44px", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/teams", { waitUntil: "domcontentloaded" });
    const openBtn = page.getByRole("button", { name: "Open navigation" });
    await expect(openBtn).toBeVisible();
    await openBtn.click();

    const closeBtn = page.getByRole("button", { name: "Close menu" });
    await expect(closeBtn).toBeVisible();
    const box = await closeBtn.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  });
});
