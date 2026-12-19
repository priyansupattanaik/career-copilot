import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  interviewAssetBase,
  interviewDemoCopy,
  interviewMarkLabels,
  interviewScenes,
  type AnswerMark,
  type ClipKind,
  type InterviewScene,
} from "../landing-interview-scenes";
import "../landing-interview.css";

const SCENE_MS = 15_000;
const QUESTION_START_MS = 300;
const QUESTION_END_MS = 3_200;
const ANSWER_START_MS = 3_500;
const ANSWER_END_MS = 11_500;
const MARKS_START_MS = 12_000;
const PANEL_FADE_MS = 14_500;
const MARK_STAGGER_MS = 420;
const NOTE_DELAY_MS = 1_100;
const CLIP_SECONDS = 8;
const RING_RADIUS = 22;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const WAVE_HEIGHTS = [6, 11, 8, 15, 9, 17, 7, 13, 10, 16, 8, 6];

type ConnectionLike = {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
};

type AnswerWordToken = { text: string; index: number };
type AnswerSegmentToken = {
  text: string;
  mark?: AnswerMark;
  gapNote?: string;
  words: AnswerWordToken[];
};

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

function clipUrl(sceneId: string, kind: ClipKind, extension: "mp4" | "webm") {
  return `${interviewAssetBase}/${sceneId}-${kind}.${extension}`;
}

function stillUrl(sceneId: string) {
  return `${interviewAssetBase}/${sceneId}-still.webp`;
}

function getConnection(): ConnectionLike | undefined {
  if (typeof navigator === "undefined") return undefined;
  return (navigator as Navigator & { connection?: ConnectionLike }).connection;
}

function connectionIsLimited() {
  const connection = getConnection();
  if (!connection) return false;
  if (connection.saveData) return true;
  const effectiveType = connection.effectiveType ?? "";
  if (effectiveType === "slow-2g" || effectiveType === "2g" || effectiveType === "3g") return true;
  return typeof connection.downlink === "number" && connection.downlink > 0 && connection.downlink < 1.5;
}

function prefersReducedMotion() {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function formatClock(ms: number) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, "0")}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function Waveform({ active, tone }: { active: boolean; tone: "interviewer" | "you" }) {
  return (
    <span className="lp-scene-wave" data-active={active} data-tone={tone} aria-hidden="true">
      {WAVE_HEIGHTS.map((height, index) => (
        <i
          key={index}
          style={{ "--wave-h": `${height}px`, "--wave-i": index } as CSSProperties}
        />
      ))}
    </span>
  );
}

function tokenizeAnswer(scene: InterviewScene): AnswerSegmentToken[] {
  let wordIndex = 0;
  return scene.answer.map(segment => ({
    ...segment,
    words: segment.text.trim().split(/\s+/).map(text => ({ text, index: wordIndex++ })),
  }));
}

function SceneConversationSizer({ scene }: { scene: InterviewScene }) {
  const questionWords = scene.question.trim().split(/\s+/);
  const answerSegments = tokenizeAnswer(scene);
  return (
    <div className="lp-scene-conversation lp-scene-sizer" aria-hidden="true">
      <div className="lp-scene-turn">
        <div className="lp-scene-speaker">
          <span className="lp-scene-wave" />
          <span>{interviewDemoCopy.interviewerLabel}</span>
        </div>
        <p className="lp-scene-question">
          {questionWords.map((word, index) => (
            <span key={`${word}-${index}`} className="lp-scene-word" data-visible="true">
              {word}
              {index < questionWords.length - 1 ? " " : ""}
            </span>
          ))}
        </p>
      </div>
      <div className="lp-scene-turn lp-scene-answer-turn" data-visible="true">
        <div className="lp-scene-speaker">
          <span className="lp-scene-wave" />
          <span>{interviewDemoCopy.youLabel}</span>
          <span className="lp-scene-answer-label">{interviewDemoCopy.exampleAnswerLabel}</span>
        </div>
        <p className="lp-scene-answer">
          {answerSegments.map((segment, segmentIndex) => (
            <Fragment key={`${segmentIndex}-${segment.text}`}>
              <span
                className="lp-scene-segment"
                data-mark={segment.mark}
                data-gap={segment.gapNote ? "true" : undefined}
              >
                {segment.words.map((word, wordPosition) => (
                  <Fragment key={word.index}>
                    {wordPosition > 0 ? " " : null}
                    <span className="lp-scene-word" data-visible="true">
                      {word.text}
                    </span>
                  </Fragment>
                ))}
              </span>
              {segmentIndex < answerSegments.length - 1 ? " " : null}
              {segment.gapNote ? (
                <span className="lp-scene-gap-note" data-visible="true">
                  {segment.gapNote}
                </span>
              ) : null}
            </Fragment>
          ))}
        </p>
        <div className="lp-scene-evidence" data-visible="true">
          {interviewMarkLabels.map(({ mark, label }) => (
            <span key={mark} className="lp-scene-evidence-chip" data-mark={mark}>
              <i aria-hidden="true" />
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function InterviewDemo() {
  const figureRef = useRef<HTMLElement>(null);
  const listenVideoRef = useRef<HTMLVideoElement>(null);
  const answerVideoRef = useRef<HTMLVideoElement>(null);
  const elapsedRef = useRef(0);

  const [sceneIndex, setSceneIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [hasEntered, setHasEntered] = useState(false);
  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => (typeof document === "undefined" ? true : !document.hidden));
  const [reduced, setReduced] = useState(prefersReducedMotion);
  const [limitedConnection, setLimitedConnection] = useState(connectionIsLimited);
  const [failedClips, setFailedClips] = useState<Record<string, true>>({});

  const scene = interviewScenes[sceneIndex];
  const nextScene = interviewScenes[(sceneIndex + 1) % interviewScenes.length];
  const staticMode = reduced || limitedConnection;
  const [paused, setPaused] = useState(false);
  const playing = !paused && !staticMode && inView && pageVisible;
  const activePhase: ClipKind = elapsed >= ANSWER_START_MS ? "answer" : "listen";
  const clipWindowActive = activePhase === "listen" || elapsed < ANSWER_END_MS;

  const setListenVideo = useCallback((node: HTMLVideoElement | null) => {
    listenVideoRef.current = node;
    if (!node) return;
    node.defaultMuted = true;
    node.muted = true;
    node.setAttribute("muted", "");
    node.setAttribute("playsinline", "");
  }, []);

  const setAnswerVideo = useCallback((node: HTMLVideoElement | null) => {
    answerVideoRef.current = node;
    if (!node) return;
    node.defaultMuted = true;
    node.muted = true;
    node.setAttribute("muted", "");
    node.setAttribute("playsinline", "");
  }, []);

  const markClipFailed = useCallback((sceneId: string, kind: ClipKind) => {
    const key = `${sceneId}:${kind}`;
    setFailedClips(current => (current[key] ? current : { ...current, [key]: true }));
  }, []);

  const questionWords = useMemo(() => scene.question.trim().split(/\s+/), [scene.question]);
  const answerSegments = useMemo(() => tokenizeAnswer(scene), [scene]);
  const totalAnswerWords = useMemo(
    () => answerSegments.reduce((total, segment) => total + segment.words.length, 0),
    [answerSegments],
  );

  useEffect(() => {
    const element = figureRef.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      setHasEntered(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          setInView(entry.isIntersecting && entry.intersectionRatio >= 0.4);
          if (entry.isIntersecting) setHasEntered(true);
        }
      },
      { threshold: [0, 0.4] },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const syncPreference = () => setReduced(preference.matches);
    syncPreference();
    preference.addEventListener("change", syncPreference);
    // Chromium's media emulation updates `matches` and also dispatches this legacy listener.
    preference.addListener(syncPreference);

    const connection = getConnection();
    const onConnectionChange = () => setLimitedConnection(connectionIsLimited());
    connection?.addEventListener?.("change", onConnectionChange);

    const onVisibilityChange = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      preference.removeEventListener("change", syncPreference);
      preference.removeListener(syncPreference);
      connection?.removeEventListener?.("change", onConnectionChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    elapsedRef.current = elapsed;
  }, [elapsed]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = now - last;
      if (delta >= 64) {
        last = now;
        setElapsed(value => value + delta);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  useEffect(() => {
    if (elapsed < SCENE_MS) return;
    setElapsed(value => Math.max(0, value - SCENE_MS));
    setSceneIndex(index => (index + 1) % interviewScenes.length);
  }, [elapsed]);

  useEffect(() => {
    if (!hasEntered || staticMode) return;
    const link = document.createElement("link");
    link.rel = "prefetch";
    link.href = clipUrl(nextScene.id, "listen", "mp4");
    document.head.appendChild(link);
    return () => {
      link.remove();
    };
  }, [hasEntered, staticMode, nextScene]);

  useEffect(() => {
    const listen = listenVideoRef.current;
    const answer = answerVideoRef.current;
    if (!playing || staticMode || !hasEntered || !clipWindowActive) {
      listen?.pause();
      answer?.pause();
      return;
    }

    const playClip = (video: HTMLVideoElement | null, kind: ClipKind, targetSeconds: number) => {
      if (!video) return;
      try {
        if (Math.abs(video.currentTime - targetSeconds) > 0.35) video.currentTime = targetSeconds;
      } catch {
        // Seeking can fail before metadata is ready; playback still starts from the beginning.
      }
      const promise = video.play();
      if (!promise) return;
      void promise.catch(error => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        markClipFailed(scene.id, kind);
      });
    };

    if (activePhase === "listen") {
      answer?.pause();
      playClip(listen, "listen", Math.min(CLIP_SECONDS, elapsedRef.current / 1000));
    } else {
      listen?.pause();
      playClip(answer, "answer", Math.min(CLIP_SECONDS, (elapsedRef.current - ANSWER_START_MS) / 1000));
    }
  }, [playing, staticMode, hasEntered, clipWindowActive, activePhase, scene.id, markClipFailed]);

  const selectScene = (index: number) => {
    setSceneIndex(index);
    setElapsed(0);
    elapsedRef.current = 0;
  };

  const questionProgress = staticMode
    ? 1
    : clamp((elapsed - QUESTION_START_MS) / (QUESTION_END_MS - QUESTION_START_MS));
  const questionVisibleCount = staticMode
    ? questionWords.length
    : elapsed < QUESTION_START_MS
      ? 0
      : Math.min(questionWords.length, Math.floor(questionProgress * questionWords.length) + 1);

  const answerProgress = staticMode
    ? 1
    : clamp((elapsed - ANSWER_START_MS) / (ANSWER_END_MS - ANSWER_START_MS));
  const answerVisibleCount = staticMode
    ? totalAnswerWords
    : elapsed < ANSWER_START_MS
      ? 0
      : Math.min(totalAnswerWords, Math.floor(answerProgress * totalAnswerWords) + 1);
  const currentWordIndex =
    !staticMode && elapsed >= ANSWER_START_MS && elapsed < ANSWER_END_MS - 60 ? answerVisibleCount - 1 : -1;

  const answerStarted = staticMode || elapsed >= ANSWER_START_MS;
  const marksVisible = staticMode || elapsed >= MARKS_START_MS;
  const noteVisible = staticMode || elapsed >= MARKS_START_MS + NOTE_DELAY_MS;
  const panelLeaving = playing && elapsed >= PANEL_FADE_MS;

  const remainingMs = staticMode ? SCENE_MS : Math.max(0, SCENE_MS - elapsed);
  const clock = formatClock(remainingMs);
  const ringProgress = staticMode ? 1 : clamp(elapsed / SCENE_MS);

  const recordingActive = playing && !staticMode && elapsed < MARKS_START_MS;
  const interviewerWaveActive = playing && !staticMode && elapsed < ANSWER_START_MS;
  const youWaveActive = playing && !staticMode && elapsed >= ANSWER_START_MS && elapsed < ANSWER_END_MS;

  const listenAvailable = !failedClips[`${scene.id}:listen`];
  const answerAvailable = !failedClips[`${scene.id}:answer`];
  const currentClipFailed = Boolean(failedClips[`${scene.id}:${activePhase}`]);
  const placeholderVisible = !staticMode && currentClipFailed;
  const placeholderLabel = interviewDemoCopy.placeholderUnavailable(activePhase);

  const renderFallbackStill = () => (
    <img
      className="lp-scene-frame-img"
      src={stillUrl(scene.id)}
      alt=""
      aria-hidden="true"
      width={540}
      height={840}
      loading="lazy"
      decoding="async"
    />
  );

  return (
    <div className="lp-scene" data-scene-id={scene.id} data-playing={playing ? "true" : "false"}>
      <figure
        ref={figureRef}
        className="lp-scene-card"
        id="interview-example"
        aria-labelledby="interview-example-title"
      >
        <div className="lp-scene-stage">
          <div className="lp-scene-media">
            <div className="lp-scene-media-frame" key={scene.id}>
              {staticMode || !hasEntered ? (
                renderFallbackStill()
              ) : (
                <>
                  <div
                    className="lp-scene-layer"
                    data-visible={activePhase === "listen"}
                    data-still={!listenAvailable}
                  >
                    {listenAvailable ? (
                      <video
                        key={`${scene.id}-listen`}
                        ref={setListenVideo}
                        className="lp-scene-video"
                        poster={stillUrl(scene.id)}
                        muted
                        playsInline
                        preload="metadata"
                        aria-hidden="true"
                        tabIndex={-1}
                        onError={() => markClipFailed(scene.id, "listen")}
                      >
                        <source src={clipUrl(scene.id, "listen", "mp4")} type="video/mp4" />
                        <source src={clipUrl(scene.id, "listen", "webm")} type="video/webm" />
                      </video>
                    ) : (
                      renderFallbackStill()
                    )}
                  </div>
                  <div
                    className="lp-scene-layer"
                    data-visible={activePhase === "answer"}
                    data-still={!answerAvailable}
                  >
                    {answerAvailable ? (
                      <video
                        key={`${scene.id}-answer`}
                        ref={setAnswerVideo}
                        className="lp-scene-video"
                        poster={stillUrl(scene.id)}
                        muted
                        playsInline
                        preload="metadata"
                        aria-hidden="true"
                        tabIndex={-1}
                        onError={() => markClipFailed(scene.id, "answer")}
                      >
                        <source src={clipUrl(scene.id, "answer", "mp4")} type="video/mp4" />
                        <source src={clipUrl(scene.id, "answer", "webm")} type="video/webm" />
                      </video>
                    ) : (
                      renderFallbackStill()
                    )}
                  </div>
                </>
              )}
            </div>
            {placeholderVisible ? (
              <span className="lp-scene-placeholder">{placeholderLabel}</span>
            ) : null}
          </div>

          <div className="lp-scene-panel">
            <div className="lp-scene-panel-inner" data-leaving={panelLeaving}>
              <header className="lp-scene-header">
                <div className="lp-scene-heading">
                  <span className="lp-scene-rec" data-active={recordingActive} aria-hidden="true" />
                  <div className="lp-scene-heading-copy">
                    <h3 id="interview-example-title">{interviewDemoCopy.title}</h3>
                    <p className="lp-scene-role">{scene.role}</p>
                  </div>
                </div>
                <div className="lp-scene-controls">
                  <time
                    className="lp-scene-clock"
                    data-scene-clock
                    dateTime={`PT${Math.ceil(remainingMs / 1000)}S`}
                  >
                    {clock}
                  </time>
                  {!staticMode && (
                    <button
                      type="button"
                      className="demo-control lp-scene-pause"
                      aria-label={paused ? "Resume practice demo" : "Pause practice demo"}
                      onClick={() => setPaused(value => !value)}
                    >
                      {paused ? "Resume" : "Pause"}
                    </button>
                  )}
                </div>
              </header>

              <div className="lp-scene-conversation-stack">
                <div
                  className="lp-scene-conversation"
                  data-phase={staticMode ? "static" : activePhase}
                  data-marks={marksVisible ? "true" : "false"}
                  data-static={staticMode ? "true" : "false"}
                >
                  <div className="lp-scene-turn">
                    <div className="lp-scene-speaker">
                      <Waveform active={interviewerWaveActive} tone="interviewer" />
                      <span>{interviewDemoCopy.interviewerLabel}</span>
                    </div>
                    <p className="lp-scene-question" data-scene-question>
                      {questionWords.map((word, index) => (
                        <span
                          key={`${word}-${index}`}
                          className="lp-scene-word"
                          data-visible={index < questionVisibleCount}
                        >
                          {word}
                          {index < questionWords.length - 1 ? " " : ""}
                        </span>
                      ))}
                    </p>
                  </div>

                  <div className="lp-scene-turn lp-scene-answer-turn" data-visible={answerStarted}>
                    <div className="lp-scene-speaker">
                      <Waveform active={youWaveActive} tone="you" />
                      <span>{interviewDemoCopy.youLabel}</span>
                      <span className="lp-scene-answer-label">{interviewDemoCopy.exampleAnswerLabel}</span>
                    </div>
                    <p className="lp-scene-answer" data-scene-answer>
                      {answerSegments.map((segment, segmentIndex) => {
                        const markOrder = answerSegments
                          .slice(0, segmentIndex)
                          .filter(entry => entry.mark).length;
                        return (
                          <Fragment key={`${segmentIndex}-${segment.text}`}>
                            <span
                              className="lp-scene-segment"
                              data-mark={segment.mark}
                              data-gap={segment.gapNote ? "true" : undefined}
                              style={{ "--mark-delay": `${markOrder * MARK_STAGGER_MS}ms` } as CSSProperties}
                            >
                              {segment.words.map((word, wordPosition) => (
                                <Fragment key={word.index}>
                                  {wordPosition > 0 ? " " : null}
                                  <span
                                    className="lp-scene-word"
                                    data-visible={word.index < answerVisibleCount}
                                    data-current={word.index === currentWordIndex}
                                  >
                                    {word.text}
                                  </span>
                                </Fragment>
                              ))}
                            </span>
                            {segmentIndex < answerSegments.length - 1 ? " " : null}
                            {segment.gapNote ? (
                              <span className="lp-scene-gap-note" data-visible={noteVisible}>
                                {segment.gapNote}
                              </span>
                            ) : null}
                          </Fragment>
                        );
                      })}
                    </p>
                    <div
                      className="lp-scene-evidence"
                      data-visible={marksVisible}
                      role="group"
                      aria-label={interviewDemoCopy.evidenceLabel}
                    >
                      {interviewMarkLabels.map(({ mark, label }) => (
                        <span key={mark} className="lp-scene-evidence-chip" data-mark={mark}>
                          <i aria-hidden="true" />
                          {label}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                {interviewScenes.map(sizerScene => (
                  <SceneConversationSizer key={sizerScene.id} scene={sizerScene} />
                ))}
              </div>
            </div>
          </div>
        </div>
      </figure>

      <div className="lp-scene-picker" role="group" aria-label={interviewDemoCopy.pickerLabel}>
        {interviewScenes.map((candidate, index) => {
          const active = index === sceneIndex;
          return (
            <button
              key={candidate.id}
              type="button"
              className="lp-scene-thumb"
              data-active={active}
              data-candidate={candidate.id}
              aria-pressed={active}
              aria-label={`${candidate.name}, ${candidate.role}`}
              title={`${candidate.name} · ${candidate.role}`}
              onClick={() => selectScene(index)}
            >
              <svg viewBox="0 0 48 48" aria-hidden="true">
                <circle className="lp-scene-thumb-track" cx="24" cy="24" r={RING_RADIUS} />
                {active ? (
                  <circle
                    className="lp-scene-thumb-progress"
                    cx="24"
                    cy="24"
                    r={RING_RADIUS}
                    strokeDasharray={RING_CIRCUMFERENCE}
                    strokeDashoffset={RING_CIRCUMFERENCE * (1 - ringProgress)}
                  />
                ) : null}
              </svg>
              <img
                src={stillUrl(candidate.id)}
                alt=""
                width={36}
                height={36}
                loading="lazy"
                decoding="async"
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
