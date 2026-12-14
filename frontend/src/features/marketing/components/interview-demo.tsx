import { useEffect, useRef, useState } from "react";
import { CopilotIcon } from "@/components/ui/copilot-icons";

const questions = [
  {
    topic: "Behavioural",
    question: "Tell me about a time you led a project under a tight deadline.",
    answer: "I broke the work into daily milestones, flagged the risk on day two, and shipped on time by cutting one non-essential feature.",
  },
  {
    topic: "Delivery",
    question: "Tell me about a project you shipped.",
    answer: "We reduced onboarding drop-off by rebuilding the first-run flow around one clear action, measured with a before/after funnel.",
  },
  {
    topic: "Prioritisation",
    question: "How do you decide what to do first?",
    answer: "I rank by impact and reversibility — high-impact, hard-to-reverse decisions get the most scrutiny first.",
  },
  {
    topic: "Reflection",
    question: "What would you change about a past technical choice?",
    answer: "I would add tests earlier. The rewrite was right, but we paid for missing coverage in the first month.",
  },
];

const questionMs = 3200;
const characterMs = 32;
const segmentMs = (answer: string) => questionMs + answer.length * characterMs + 1600;
const cycleMs = questions.reduce((sum, item) => sum + segmentMs(item.answer), 0);
const recording = "/media/interview-practice.mp4";
const poster = "/media/interview-practice-poster.webp";

function frameAt(elapsed: number) {
  let position = elapsed % cycleMs;
  for (const item of questions) {
    const length = segmentMs(item.answer);
    if (position < length) {
      const count = Math.max(0, Math.floor((position - questionMs) / characterMs));
      return { item, count, answering: position >= questionMs };
    }
    position -= length;
  }
  return { item: questions[0], count: 0, answering: false };
}

export function InterviewDemo() {
  const figure = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [elapsed, setElapsed] = useState(0);
  const [intent, setIntent] = useState<"automatic" | "play" | "pause">("automatic");
  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  const [reduced, setReduced] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [unavailable, setUnavailable] = useState(false);
  const [mediaActive, setMediaActive] = useState(false);

  useEffect(() => {
    const element = figure.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      setInView(entry.isIntersecting);
    }, { threshold: 0.2 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const onPreferenceChange = (event: MediaQueryListEvent) => {
      setReduced(event.matches);
      if (event.matches) setIntent(current => current === "play" ? "automatic" : current);
    };
    const onVisibilityChange = () => setPageVisible(!document.hidden);
    preference.addEventListener("change", onPreferenceChange);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      preference.removeEventListener("change", onPreferenceChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  const wantsPlayback = intent === "play" || (intent === "automatic" && !reduced);
  const playing = wantsPlayback && inView && pageVisible;

  useEffect(() => {
    const media = video.current;
    if (!playing) {
      media?.pause();
      return;
    }

    let active = true;
    let last = 0;
    let animation = 0;
    const tick = (now: number) => {
      if (!active || document.hidden) return;
      const delta = now - last;
      if (delta >= characterMs) {
        last = now;
        setElapsed(value => value + delta);
      }
      animation = requestAnimationFrame(tick);
    };
    const startTimeline = () => {
      if (!active || document.hidden) return;
      last = performance.now();
      animation = requestAnimationFrame(tick);
    };
    if (media) {
      void media.play().then(startTimeline, () => {
        if (active) setIntent("pause");
      });
    } else {
      startTimeline();
    }

    return () => {
      active = false;
      cancelAnimationFrame(animation);
      media?.pause();
    };
  }, [playing, unavailable]);

  const { item, count, answering } = frameAt(elapsed);
  const initialStill = (reduced || unavailable) && intent !== "play" && elapsed === 0;
  const response = initialStill ? item.answer : item.answer.slice(0, count);
  const finished = count >= item.answer.length;
  const seconds = 258 + Math.floor(elapsed / 1000);
  const clock = String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");

  const togglePlayback = () => {
    if (wantsPlayback) video.current?.pause();
    setIntent(wantsPlayback ? "pause" : "play");
  };

  return (
    <figure ref={figure} className="lp-card lp-demo" id="interview-example" aria-labelledby="interview-example-title">
      <header className="lp-demo-header">
        <div className="lp-demo-identity">
          <span className="lp-demo-icon"><CopilotIcon name="interview" size={18} /></span>
          <div>
            <h2 id="interview-example-title">Interview practice</h2>
            <span className="lp-caption">Prerecorded example</span>
          </div>
        </div>
        <div className="lp-demo-controls">
          <time className="lp-timer" data-demo-clock dateTime={"PT" + seconds + "S"}>{clock}</time>
          <button
            type="button"
            className="lp-icon-button lp-demo-toggle"
            aria-label={wantsPlayback ? "Pause demo" : "Play demo"}
            onClick={togglePlayback}
          >
            {wantsPlayback ? <span className="lp-pause-icon" aria-hidden="true" /> : <CopilotIcon name="play" size={18} />}
          </button>
        </div>
      </header>

      <div className="lp-demo-body">
        <div className="lp-demo-portrait">
          {unavailable ? (
            <img src={poster} alt="Candidate wearing a headset during the example interview" width="384" height="576" />
          ) : (
            <video
              ref={video}
              src={recording}
              poster={poster}
              width="720"
              height="1080"
              preload="none"
              muted
              loop
              playsInline
              onError={() => setUnavailable(true)}
              onPlaying={() => setMediaActive(true)}
              onPause={() => setMediaActive(false)}
              onWaiting={() => setMediaActive(false)}
              aria-label="Silent example footage of a candidate answering an interview question"
            />
          )}
        </div>
        <div className="lp-demo-transcript">
          <span className="lp-tag">{item.topic}</span>
          <h3 className="lp-demo-label">Question</h3>
          <div className="lp-demo-text-slot">
            <p className="lp-demo-question" data-demo-question>{item.question}</p>
            {questions.map(entry => <p key={entry.topic} className="lp-demo-question lp-demo-reserve" aria-hidden="true">{entry.question}</p>)}
          </div>
          <h3 className="lp-demo-label lp-demo-response-label">Example response</h3>
          <div className="lp-demo-text-slot">
            <p className="lp-demo-response" data-demo-response>{response || "The example answer will appear here."}</p>
            {questions.map(entry => <p key={entry.topic} className="lp-demo-response lp-demo-reserve" aria-hidden="true">{entry.answer}</p>)}
          </div>
          <p className="sr-only" role="status">{finished ? "Example response complete." : ""}</p>
        </div>
      </div>

      <figcaption className="lp-demo-caption">
        <span className="lp-demo-status" data-active={playing && mediaActive && !unavailable}>
          <span aria-hidden="true" />
          {unavailable ? "Still image · transcript available" : initialStill ? "Still preview" : !playing ? "Paused" : !mediaActive ? "Preparing preview" : answering ? "Example response" : "Reading the question"}
        </span>
        <span>Illustrative session</span>
      </figcaption>
    </figure>
  );
}
