import { MarketingLayout } from "./marketing-layout";
import { Link } from "@/shared/ui/router-link";

type LegalSection = {
  heading: string;
  body: string[];
  bullets?: string[];
};

const PRIVACY_SECTIONS: LegalSection[] = [
  {
    heading: "1. What we collect",
    body: [
      "Career Copilot processes the account details and career materials you choose to submit so the workspace can produce evidence-based feedback, study plans, and interview practice reports.",
    ],
    bullets: [
      "Account details such as your name, email address, username, and optional phone number.",
      "Uploaded resumes, job descriptions, and analysis history submitted through Resume Analysis.",
      "Mock interview setup details, transcripts, and audio or video practice recordings when you run a session.",
      "Learning path progress, saved jobs, and optional profile details you publish at /:username.",
    ],
  },
  {
    heading: "2. How your career data is used",
    body: [
      "We use your submitted data solely to operate Career Copilot features for your account: parsing resumes for ATS and gap analysis, generating structured mock interview questions and reports, organizing learning paths, and displaying public profiles you opt to share.",
      "We do not sell your personal information, uploaded resumes, or interview practice sessions to advertisers or data brokers.",
    ],
  },
  {
    heading: "3. Public profiles (/:username)",
    body: [
      "Your Career Copilot workspace is private by default. If you choose to publish a public profile at /:username, only the profile fields you mark for public visibility are shown on that page. Resume files, private analysis reports, and mock interview recordings are never published to your public profile.",
      "You can adjust public profile visibility and sharing preferences at any time from Settings → Privacy.",
    ],
  },
  {
    heading: "4. Storage, retention, and account deletion",
    body: [
      "Your data is retained while your account remains active so you can review past analyses, interview reports, and learning progress. You can remove individual items or request account deletion from your workspace privacy controls.",
      "When you delete your account, we initiate removal of your profile, uploaded resumes, interview records, and learning history from active systems.",
    ],
  },
  {
    heading: "5. Your privacy controls",
    body: [
      "You can review and update your profile visibility, connected account settings, and data preferences directly in Settings → Privacy (/settings/privacy).",
    ],
  },
];

const TERMS_SECTIONS: LegalSection[] = [
  {
    heading: "1. Using Career Copilot",
    body: [
      "Career Copilot provides resume analysis, mock interview practice, job tracking, and structured learning paths to help you prepare for job applications. By creating an account or using the service, you agree to these terms.",
    ],
  },
  {
    heading: "2. Your content and ownership",
    body: [
      "You retain full ownership of the resumes, job descriptions, profile information, and practice recordings you upload to Career Copilot. You grant us a limited license to process that content solely to generate your requested analyses, feedback, and study plans.",
      "You are responsible for ensuring you have the right to upload any document or media you submit to the service.",
    ],
  },
  {
    heading: "3. Evidence, not a guarantee",
    body: [
      "Career Copilot generates automated suggestions based on the materials you provide. Resume checks, ATS scores, interview reports, and learning recommendations are preparation aids—they do not guarantee interviews, job offers, or specific hiring outcomes.",
    ],
  },
  {
    heading: "4. Acceptable use",
    body: [
      "Please use Career Copilot respectfully and lawfully. Do not:",
    ],
    bullets: [
      "Upload unlawful, harmful, or infringing content, or someone else's private documents without permission.",
      "Attempt to bypass authentication, probe system vulnerabilities, or disrupt service availability.",
      "Impersonate another person or publish misleading information on a public /:username profile.",
    ],
  },
  {
    heading: "5. Public profiles and account controls",
    body: [
      "Public /:username pages are optional and controlled through Settings → Privacy (/settings/privacy). You may update your username, hide your public profile, or delete your account at any time.",
    ],
  },
  {
    heading: "6. 100% Free & Fair Use",
    body: [
      "Career Copilot is completely free to use — there are no paid tiers, paywalls, or billing requirements. To keep AI-powered resume analysis, mock interviews, and learning paths fast and reliable for everyone, we apply transparent daily fair-use limits per account.",
      "Daily quotas reset automatically every day at 00:00 UTC. Automated scraping or attempts to bypass fair-use limits are not permitted.",
    ],
  },
  {
    heading: "7. Changes to these terms",
    body: [
      "We may update these terms as Career Copilot evolves. Material changes will be reflected by updating the effective date on this page. Continued use of the service after changes are posted constitutes acceptance of the updated terms.",
    ],
  },
];

function LegalDocument({
  eyebrow,
  title,
  summary,
  effectiveDate,
  sections,
  crossLinkHref,
  crossLinkLabel,
}: {
  eyebrow: string;
  title: string;
  summary: string;
  effectiveDate: string;
  sections: LegalSection[];
  crossLinkHref: string;
  crossLinkLabel: string;
}) {
  return (
    <MarketingLayout>
      <section
        style={{
          background: "var(--mkt-canvas)",
          color: "var(--mkt-ink)",
          paddingTop: "132px",
          paddingBottom: "96px",
        }}
      >
        <div className="lr-frame" style={{ maxWidth: "820px" }}>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "6px 12px",
              borderRadius: "999px",
              border: "1px solid var(--mkt-line)",
              background: "var(--mkt-card)",
              fontSize: "13px",
              fontWeight: 600,
              color: "var(--mkt-ink)",
              marginBottom: "20px",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: "8px",
                height: "8px",
                borderRadius: "999px",
                background: "var(--lr-neon)",
              }}
            />
            {eyebrow}
          </div>

          <h1
            className="lr-h2"
            style={{
              fontSize: "clamp(36px, 4.5vw, 56px)",
              marginBottom: "16px",
            }}
          >
            {title}
          </h1>

          <p
            className="lr-lead"
            style={{
              color: "var(--mkt-ink-2)",
              fontSize: "18px",
              lineHeight: 1.6,
              marginBottom: "16px",
            }}
          >
            {summary}
          </p>

          <p
            style={{
              margin: "0 0 40px",
              fontSize: "14px",
              color: "var(--mkt-ink-2)",
              paddingBottom: "24px",
              borderBottom: "1px solid var(--mkt-line)",
            }}
          >
            Effective date: {effectiveDate} · Manage your controls in{" "}
            <Link
              href="/settings/privacy"
              style={{
                color: "var(--mkt-ink)",
                fontWeight: 600,
                textDecoration: "underline",
                textUnderlineOffset: "3px",
              }}
            >
              Settings → Privacy
            </Link>
            .
          </p>

          <div style={{ display: "grid", gap: "20px" }}>
            {sections.map((section) => (
              <article
                key={section.heading}
                style={{
                  background: "var(--mkt-card)",
                  border: "1px solid var(--mkt-line)",
                  borderRadius: "var(--radius-card, 16px)",
                  padding: "28px",
                }}
              >
                <h2
                  style={{
                    margin: "0 0 12px",
                    fontSize: "20px",
                    fontWeight: 600,
                    letterSpacing: "-0.02em",
                    color: "var(--mkt-ink)",
                  }}
                >
                  {section.heading}
                </h2>
                {section.body.map((paragraph, idx) => (
                  <p
                    key={idx}
                    style={{
                      margin: idx === 0 ? 0 : "12px 0 0",
                      fontSize: "15.5px",
                      lineHeight: 1.65,
                      color: "var(--mkt-ink-2)",
                    }}
                  >
                    {paragraph}
                  </p>
                ))}
                {section.bullets && (
                  <ul
                    style={{
                      margin: "14px 0 0",
                      paddingLeft: "20px",
                      display: "grid",
                      gap: "8px",
                      color: "var(--mkt-ink-2)",
                      fontSize: "15.5px",
                      lineHeight: 1.6,
                    }}
                  >
                    {section.bullets.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>

          <div
            style={{
              marginTop: "36px",
              paddingTop: "24px",
              borderTop: "1px solid var(--mkt-line)",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
            }}
          >
            <Link
              href="/"
              style={{
                display: "inline-flex",
                alignItems: "center",
                minHeight: "44px",
                color: "var(--mkt-ink-2)",
                fontSize: "14px",
                fontWeight: 500,
                textDecoration: "none",
              }}
            >
              ← Back to Career Copilot
            </Link>
            <Link
              href={crossLinkHref}
              style={{
                display: "inline-flex",
                alignItems: "center",
                minHeight: "44px",
                color: "var(--mkt-ink)",
                fontSize: "14px",
                fontWeight: 600,
                textDecoration: "underline",
                textUnderlineOffset: "4px",
              }}
            >
              {crossLinkLabel}
            </Link>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}

export function PrivacyPolicyPage() {
  return (
    <LegalDocument
      eyebrow="Legal & Trust"
      title="Privacy Policy"
      summary="How Career Copilot handles your uploaded resumes, mock interview practice recordings, learning paths, public /:username profiles, and account deletion."
      effectiveDate="2026"
      sections={PRIVACY_SECTIONS}
      crossLinkHref="/terms"
      crossLinkLabel="Read Terms of Service →"
    />
  );
}

export function TermsOfServicePage() {
  return (
    <LegalDocument
      eyebrow="Legal & Trust"
      title="Terms of Service"
      summary="Plain-language terms for using Career Copilot's resume analysis, mock interview practice, learning paths, and optional public profiles."
      effectiveDate="2026"
      sections={TERMS_SECTIONS}
      crossLinkHref="/privacy"
      crossLinkLabel="Read Privacy Policy →"
    />
  );
}
