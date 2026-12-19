import { CopilotIcon } from "@/components/ui/copilot-icons";

const sampleRows = [
  {
    term: "Python",
    proof: "Built Python services for document processing.",
    matched: true,
  },
  {
    term: "FastAPI",
    proof: "Developed FastAPI endpoints for internal search.",
    matched: true,
  },
  {
    term: "Docker",
    proof: "Not found yet · Queued for Learning Path",
    matched: false,
  },
] as const;

const pillars = [
  { icon: "resume", label: "Resume check" },
  { icon: "interview", label: "Mock interview" },
  { icon: "learning", label: "Study plan" },
] as const;

export function EntryPreview() {
  return (
    <aside className="entry-preview ui-card ui-hero" aria-hidden="true">
      <div className="entry-preview-head">
        <strong className="ui-word">Evidence first, every step.</strong>
        <p className="entry-preview-lede">
          Upload your resume once. Every interview question, study topic and job match stays grounded in real work.
        </p>
      </div>

      <div className="entry-preview-board ui-enter">
        <div className="entry-preview-bar">
          <span className="entry-preview-role">AI Engineer · Resume trace</span>
          <span className="entry-preview-sample">Sample</span>
        </div>
        <ul className="entry-preview-list">
          {sampleRows.map((row) => (
            <li key={row.term} className="entry-preview-row" data-matched={row.matched ? "true" : "false"}>
              <span className="entry-preview-dot" />
              <div className="entry-preview-row-copy">
                <span className="entry-preview-term">{row.term}</span>
                <span className="entry-preview-proof">{row.proof}</span>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="entry-preview-pillars">
        {pillars.map((item) => (
          <span key={item.label} className="entry-preview-pill">
            <CopilotIcon name={item.icon} size={15} />
            {item.label}
          </span>
        ))}
      </div>
    </aside>
  );
}
