import { useEffect, useState } from "react";

interface ScoreMeterProps {
  score: number;
  label: string;
  description?: string;
  unit?: string;
}

export function ScoreMeter({ score, label, description, unit = "" }: ScoreMeterProps) {
  const [display, setDisplay] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches ? score : 0);
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motion.matches) return;
    const start = performance.now();
    let frame = requestAnimationFrame(tick);
    function tick(now: number) {
      if (motion.matches || document.activeElement?.matches("input, textarea, [contenteditable=true]")) {
        setDisplay(score);
        return;
      }
      const progress = Math.max(0, Math.min(1, (now - start) / 600));
      const eased = 1 - (1 - progress) ** 3;
      setDisplay(progress === 1 ? score : Math.round(score * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    return () => cancelAnimationFrame(frame);
  }, [score]);
  return (
    <div
      className="ui-ring"
      style={{ "--value": display } as React.CSSProperties}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={score}
      aria-valuetext={description ?? score + unit}
    >
      <strong aria-hidden="true" style={{ fontVariantNumeric: "tabular-nums", minWidth: "4ch", textAlign: "center" }}>{display}{unit}</strong>
    </div>
  );
}
