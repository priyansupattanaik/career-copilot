import { useState } from "react";
import { CopilotIcon } from "@/components/ui/copilot-icons";

type PreviewTab = "ats" | "interview" | "roadmap";

const atsRows = [
  {
    term: "Python",
    proof: "Built Python services for document extraction & scoring.",
    matched: true,
  },
  {
    term: "FastAPI",
    proof: "Designed async FastAPI endpoints for low-latency search.",
    matched: true,
  },
  {
    term: "PostgreSQL",
    proof: "Indexed multi-tenant queries across 2M+ records.",
    matched: true,
  },
  {
    term: "Docker",
    proof: "Missing in resume · Queued to Study Plan",
    matched: false,
  },
] as const;

const roadmapSteps = [
  { step: "01", title: "Containerize FastAPI service", tag: "Docker · 45 min", done: true },
  { step: "02", title: "Add multi-stage production build", tag: "CI/CD · 35 min", done: false },
  { step: "03", title: "Run targeted systems mock", tag: "Interview · 15 min", done: false },
] as const;

const tabs: { id: PreviewTab; label: string; icon: "resume" | "interview" | "learning" }[] = [
  { id: "ats", label: "ATS Trace", icon: "resume" },
  { id: "interview", label: "Mock Interview", icon: "interview" },
  { id: "roadmap", label: "Study Plan", icon: "learning" },
];

export function EntryPreview() {
  const [activeTab, setActiveTab] = useState<PreviewTab>("ats");

  return (
    <aside className="auth-showcase" aria-label="Career Copilot product preview">
      <div className="auth-showcase-aurora" aria-hidden="true" />
      <div className="auth-showcase-grid" aria-hidden="true" />

      <div className="auth-showcase-inner">
        <div className="auth-showcase-top">
          <span className="auth-showcase-badge">
            <span className="auth-showcase-pulse" aria-hidden="true" />
            Evidence-first workspace
          </span>
          <h2 className="auth-showcase-title">
            Every claim proved,
            <br />
            <span className="auth-showcase-accent">line by line.</span>
          </h2>
          <p className="auth-showcase-lede">
            Upload your resume once. Career Copilot traces every job requirement back to your real work, drills the gaps in voice interviews, and builds your study roadmap.
          </p>
        </div>

        <div className="auth-showcase-tabs" role="tablist" aria-label="Preview modes">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`auth-showcase-tab${activeTab === tab.id ? " is-active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <CopilotIcon name={tab.icon} size={14} />
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        <div className="auth-showcase-card" role="tabpanel">
          <div className="auth-showcase-card-bar">
            <div className="auth-showcase-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <span className="auth-showcase-card-label">
              {activeTab === "ats"
                ? "Backend Engineer · ATS Evidence"
                : activeTab === "interview"
                  ? "Voice Practice · Follow-up Drill"
                  : "Gap Closure · Weekly Plan"}
            </span>
            <span className="auth-showcase-sample">Sample</span>
          </div>

          {activeTab === "ats" && (
            <div className="auth-showcase-body">
              <div className="auth-ats-meter">
                <svg className="auth-ats-ring" viewBox="0 0 64 64" aria-hidden="true">
                  <circle className="auth-ats-ring-track" cx="32" cy="32" r="26" />
                  <circle className="auth-ats-ring-fill" cx="32" cy="32" r="26" />
                </svg>
                <div className="auth-ats-meta">
                  <strong>88%</strong>
                  <span>3 strong matches · 1 gap</span>
                </div>
              </div>
              <ul className="auth-trace-list">
                {atsRows.map((row) => (
                  <li key={row.term} className="auth-trace-row" data-matched={row.matched ? "true" : "false"}>
                    <span className="auth-trace-chip">{row.term}</span>
                    <span className="auth-trace-proof">{row.proof}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {activeTab === "interview" && (
            <div className="auth-showcase-body">
              <div className="auth-interview-stage">
                <div className="auth-waveform" aria-hidden="true">
                  <span /><span /><span /><span /><span /><span /><span />
                </div>
                <p className="auth-interview-q">
                  “You indexed multi-tenant PostgreSQL queries across 2M+ rows. How did you prevent lock contention during peak writes?”
                </p>
                <div className="auth-interview-rubric">
                  <span>Grounded in your resume</span>
                  <span>Real-time rubric</span>
                  <span>Audio + transcript</span>
                </div>
              </div>
            </div>
          )}

          {activeTab === "roadmap" && (
            <div className="auth-showcase-body">
              <ul className="auth-roadmap-list">
                {roadmapSteps.map((item) => (
                  <li key={item.step} className="auth-roadmap-row" data-done={item.done ? "true" : "false"}>
                    <span className="auth-roadmap-num">{item.step}</span>
                    <div className="auth-roadmap-copy">
                      <strong>{item.title}</strong>
                      <span>{item.tag}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="auth-showcase-footer">
          <span>
            <CopilotIcon name="resume" size={14} />
            Deterministic ATS
          </span>
          <span>
            <CopilotIcon name="interview" size={14} />
            Voice interviews
          </span>
          <span>
            <CopilotIcon name="jobs" size={14} />
            Instant access
          </span>
        </div>
      </div>
    </aside>
  );
}
