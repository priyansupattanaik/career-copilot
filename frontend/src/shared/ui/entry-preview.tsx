export function EntryPreview() {
  return (
    <aside className="entry-preview ui-card ui-hero" aria-hidden="true">
      <strong className="ui-word">Your path to the next role.</strong>
      {["Check your resume", "Practice an interview", "Learn a skill", "Find a job"].map((label, index) => (
        <div className="ui-enter" key={label} style={{ animationDelay: index * 35 + "ms" }}>
          <span>0{index + 1}</span>{label}
        </div>
      ))}
    </aside>
  );
}
