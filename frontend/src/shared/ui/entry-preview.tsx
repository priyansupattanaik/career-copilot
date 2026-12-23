import { useState, type ReactNode } from "react";
import { AudioLines, Check, FileCheck2, LockKeyhole, Map, Mic, ScanText } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { PANEL_SPRING_TRANSITION, SPRING_SNAP } from "@/components/ui/motion-system";

const tools = [
  { title: "Resume match", icon: ScanText, detail: "Backend Engineer" },
  { title: "Mock interview", icon: Mic, detail: "System design" },
  { title: "Study plan", icon: Map, detail: "4 of 6 lessons complete" },
];

function Waveform() {
  return (
    <span className="auth-wave" aria-hidden="true">
      {[6, 12, 8, 19, 29, 15, 9, 20, 34, 24, 13, 19, 8, 14, 26, 18, 10, 5].map((height, i) =>
        <i key={i} style={{ height, animationDelay: `-${i * 0.17}s` }} />,
      )}
    </span>
  );
}

export function EntryPreview({ background }: { background: ReactNode }) {
  const [active, setActive] = useState(0);
  const reduced = useReducedMotion();
  return (
    <aside className="auth-showcase" aria-label="Career Copilot product preview">
      {background}
      <div className="auth-stack" role="group" aria-label="Sample workspace. Select a card for details.">
        {tools.map(({ title, icon: Icon, detail }, index) => {
          const slot = (index - active + tools.length) % tools.length;
          return (
            <motion.button type="button" key={title} layout="position"
              whileTap={reduced ? undefined : { scale: 0.98 }}
              transition={reduced ? { duration: 0 } : { ...SPRING_SNAP, layout: PANEL_SPRING_TRANSITION }}
              className="auth-tile" data-slot={slot} aria-pressed={active === index}
              onClick={() => setActive(index)}>
              <span className="auth-glass">
                <span className="auth-tile-row">
                  <span className={`auth-symbol auth-symbol-${index}`}><Icon size={21} /></span>
                  <span className="auth-tile-copy"><strong>{title}</strong><span>{detail}</span></span>
                  {index === 0 && <span className="auth-score">88%</span>}
                  {index === 1 && <Waveform />}
                  {index === 2 && <span className="auth-progress" aria-hidden="true"><i /><i /><i /><i /><i /><i /></span>}
                </span>
                {slot === 0 && (
                  <span className="auth-detail">
                    {index === 0 && <>
                      <span className="auth-detail-title">Matched skills</span>
                      <span className="auth-skills">{["Python", "FastAPI", "SQL"].map(skill =>
                        <span key={skill}><Check size={13} />{skill}</span>)}</span>
                    </>}
                    {index === 1 && <><span className="auth-detail-title">Practice question</span>How would you keep search fast as your dataset grows?</>}
                    {index === 2 && <><span className="auth-detail-title">Up next · 35 min</span>Build a multi-stage Docker image for your API.</>}
                  </span>
                )}
              </span>
            </motion.button>
          );
        })}
      </div>
      <div className="auth-editorial">
        <h2>One workspace.<br /><span>Your next role.</span></h2>
        <ul>
          <li><FileCheck2 />Resume insights</li>
          <li><AudioLines />Voice practice</li>
          <li><LockKeyhole />Private by default</li>
        </ul>
      </div>
    </aside>
  );
}
