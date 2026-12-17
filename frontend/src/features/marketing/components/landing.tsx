import { useEffect, useState, type ReactNode } from "react";
import { BrandMark } from "@/components/ui/brand-mark";
import { CopilotIcon, type CopilotIconName } from "@/components/ui/copilot-icons";
import { Navigation5 } from "@/components/ui/navigation-5";
import { prefetchRoute, warmUpBackend } from "@/shared/route-prefetch";
import { Link } from "@/shared/ui/router-link";
import { InterviewDemo } from "./interview-demo";
import "../landing.css";

const workflow = [
  { icon: "resume", title: "Compare your resume.", copy: "See how your experience aligns with the requirements of a specific job." },
  { icon: "interview", title: "Prepare your answers.", copy: "Use the comparison to focus your preparation on the skills and experience that matter." },
  { icon: "learning", title: "Build a skill.", copy: "Follow a learning path for the skills you want to strengthen." },
  { icon: "jobs", title: "Keep track of roles.", copy: "Save relevant opportunities and track the roles you are considering." },
] as const;

const sampleEvidence = [
  ["Python", "Built Python services for document processing."],
  ["FastAPI", "Developed FastAPI endpoints for search."],
  ["RAG", "Implemented a RAG workflow for internal knowledge search."],
] as const;

function PrimaryLink() {
  return (
    <Link
      href="/sign-up"
      className="lp-button lp-primary"
      onMouseEnter={() => prefetchRoute("/sign-up")}
      onFocus={() => prefetchRoute("/sign-up")}
    >
      Get started <CopilotIcon name="go" size={16} />
    </Link>
  );
}

function ProtectedLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="lp-text-action" onMouseEnter={() => prefetchRoute(href)} onFocus={() => prefetchRoute(href)}>
      {children} <CopilotIcon name="go" size={16} />
    </Link>
  );
}

function SampleRow({ icon, title, description, status }: { icon: CopilotIconName; title: string; description: string; status: string }) {
  return (
    <li className="lp-sample-row">
      <span className="lp-row-icon"><CopilotIcon name={icon} size={18} /></span>
      <div>
        <strong>{title}</strong>
        <p>{description}</p>
      </div>
      <span className="lp-caption">{status}</span>
    </li>
  );
}

function PracticePreview() {
  return (
    <article className="lp-card lp-sample" aria-labelledby="practice-example-title">
      <header className="lp-sample-heading">
        <h3 id="practice-example-title">Session history</h3>
        <span className="lp-tag">Example only</span>
      </header>
      <div className="lp-history-total">
        <strong>03</strong>
        <span>Sample completed sessions</span>
        <span className="lp-history-marks" aria-hidden="true"><i /><i /><i /></span>
      </div>
      <ul className="lp-sample-rows">
        <SampleRow icon="check" title="Camera and microphone" description="Readiness checked before the session" status="Ready" />
        <SampleRow icon="history" title="Session review" description="Available after the session" status="Saved" />
      </ul>
    </article>
  );
}

function ProfilePreview() {
  return (
    <article className="lp-card lp-sample lp-profile-card" aria-labelledby="profile-example-title">
      <header className="lp-sample-heading lp-profile-heading">
        <span className="lp-avatar" aria-hidden="true">YP</span>
        <div>
          <h3 id="profile-example-title">Sample profile</h3>
          <p className="lp-caption">Not your data</p>
        </div>
        <span className="lp-tag">Example only</span>
      </header>
      <ul className="lp-sample-rows">
        <SampleRow icon="resume" title="Resume" description="One file uploaded" status="Saved" />
        <SampleRow icon="interview" title="Practice" description="Three example sessions" status="Sample" />
        <SampleRow icon="jobs" title="Saved jobs" description="One example role" status="Sample" />
      </ul>
    </article>
  );
}

function LandingFooter() {
  return (
    <footer className="lp-footer">
      <div className="lp-frame">
        <div className="lp-footer-grid">
          <div>
            <Link href="/" className="lp-nav-brand" aria-label="Career Copilot home">
              <BrandMark compact currentThemeOnly /> <span>Career Copilot</span>
            </Link>
            <p>A clearer way to prepare for your next career move.</p>
          </div>
          <nav className="lp-footer-links" aria-label="Product">
            <p className="lp-footer-group" aria-hidden="true">Product</p>
            <a href="#practice">Video practice</a>
            <a href="#system">How it works</a>
            <Link href="/teams">Team</Link>
          </nav>
          <nav className="lp-footer-links" aria-label="Account">
            <p className="lp-footer-group" aria-hidden="true">Account</p>
            <Link href="/sign-in">Sign in</Link>
            <Link href="/sign-up">Get started</Link>
          </nav>
        </div>
        <div className="lp-footer-meta">
          <span>© 2026 Career Copilot</span>
          <span>Built for candidates</span>
        </div>
      </div>
    </footer>
  );
}

export function LandingPage() {
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    function revealMatch() {
      if (window.scrollY < 120) return;
      setChecked(true);
      window.removeEventListener("scroll", revealMatch);
    }
    window.addEventListener("scroll", revealMatch, { passive: true });
    return () => window.removeEventListener("scroll", revealMatch);
  }, []);

  useEffect(() => { warmUpBackend(); }, []);

  return (
    <div className="landing-page">
      <a href="#main-content" className="skip-link" tabIndex={0}>Skip to main content</a>
      <Navigation5 landing />

      <main id="main-content" tabIndex={-1}>
        <section className="match-demo lp-frame" aria-labelledby="home-hero-title" data-checked={checked}>
          <div className="match-intro">
            <h1 className="ui-word" id="home-hero-title">What does your<br /> resume prove?</h1>
            <div className="match-prompt">
              <p>See which job requirements your resume backs up, line by line.</p>
              <button type="button" className="lp-button lp-primary" aria-controls="sample-documents"
                aria-pressed={checked} onClick={() => setChecked(value => !value)}>
                {checked ? "Clear marks" : "Check the match"}
              </button>
            </div>
          </div>
          <div className="match-documents" id="sample-documents">
            <article>
              <h2><CopilotIcon name="resume" size={19} /> Sample resume</h2>
              <h3>Experience</h3>
              {sampleEvidence.map(([term, line], index) => {
                const [before, after] = line.split(term);
                return (
                  <div key={term}>
                    {index === 2 && <h3>Projects</h3>}
                    <p className="sample-line">
                      <span aria-hidden="true">0{index + 1}</span>
                      <span>{before}<mark>{term}</mark>{after}</span>
                      {checked && <span className="match-tick" aria-label="Matched">✓</span>}
                    </p>
                  </div>
                );
              })}
            </article>
            <article>
              <h2><CopilotIcon name="jobs" size={19} /> Sample job post</h2>
              <h3>AI Engineer</h3>
              <p className="job-excerpt">Build search services with <mark>Python</mark> and <mark>FastAPI</mark>. Work with <mark>RAG</mark> and deploy with <span className="sample-gap">Docker</span>.</p>
              <div className="match-note" role="status">
                {checked ? (
                  <>
                    <svg viewBox="0 0 40 40" aria-hidden="true"><path d="M36 34Q5 35 8 5M1 15 8 4 18 14" /></svg>
                    <div><strong>Docker is missing.</strong><p>Only add it if you can point to work you did.</p></div>
                  </>
                ) : <span>Check the match to see what’s missing.</span>}
              </div>
            </article>
          </div>
          <div className="match-foot">
            <a href="#practice" className="lp-text-action">See an example</a>
            <ProtectedLink href="/resume-analysis?tab=upload">Check your own resume</ProtectedLink>
          </div>
        </section>

        <section id="practice" tabIndex={-1} className="lp-section lp-practice" aria-labelledby="practice-title">
          <div className="lp-frame lp-split">
            <div className="lp-copy">
              <p className="lp-eyebrow">01 / Interview practice</p>
              <h2 id="practice-title">Confidence comes with practice.</h2>
              <p>Practise realistic interview questions on camera and review your session before the real conversation.</p>
              <ul className="lp-checklist">
                {["Camera and microphone readiness", "Feedback on individual answers", "A clear session review"].map(text => (
                  <li key={text}><CopilotIcon name="check" size={16} /> {text}</li>
                ))}
              </ul>
              <ProtectedLink href="/mock-interview/preparation">Sign in to start a practice interview</ProtectedLink>
            </div>
            <InterviewDemo />
          </div>
        </section>

        <section id="system" tabIndex={-1} className="lp-section lp-system" aria-labelledby="system-title">
          <div className="lp-frame">
            <div className="lp-copy lp-system-intro">
              <p className="lp-eyebrow">02 / Your career workflow</p>
              <h2 id="system-title">From resume to interview readiness.</h2>
              <p>Understand what a role needs, identify the gaps in your experience, and prepare for the conversations that follow.</p>
            </div>
            <div className="lp-split lp-workflow">
              <ol className="lp-stages">
                {workflow.map(({ icon, title, copy }) => (
                  <li key={title}>
                    <div className="lp-stage-icon"><CopilotIcon name={icon} size={20} /></div>
                    <div><h3>{title}</h3><p>{copy}</p></div>
                  </li>
                ))}
              </ol>
              <PracticePreview />
            </div>
          </div>
        </section>

        <section className="lp-section lp-profile home-profile" aria-labelledby="profile-title">
          <div className="lp-frame lp-split lp-profile-grid">
            <div className="lp-copy">
              <p className="lp-eyebrow">03 / Everything connected</p>
              <h2 id="profile-title">See your progress in one place.</h2>
              <p>Keep your resume, interview practice and saved opportunities connected as you prepare for your next role.</p>
              <ProtectedLink href="/resume-analysis?tab=upload">Sign in to upload a resume</ProtectedLink>
            </div>
            <ProfilePreview />
          </div>
        </section>

        <section className="lp-final" aria-labelledby="final-title">
          <div className="lp-frame">
            <div className="lp-final-card">
              <p className="lp-eyebrow">Your next step</p>
              <h2 id="final-title">Make your next move count.</h2>
              <p>Bring your resume, prepare for your next interview, and move forward with a clearer understanding of your career.</p>
              <PrimaryLink />
              <p className="lp-final-account">Already have an account? <Link href="/sign-in">Sign in</Link></p>
            </div>
          </div>
        </section>
      </main>

      <LandingFooter />
    </div>
  );
}
