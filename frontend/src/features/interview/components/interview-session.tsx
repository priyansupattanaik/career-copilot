import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Link } from "@/shared/ui/router-link";
import { apiRequest } from "@/shared/api/client";
import { Button, PageHeader } from "@/shared/ui/workbench";
import {
  acceptLiveAnswer, clearLiveInterview, isLiveSessionId, loadLiveInterview, saveLiveInterview,
  LIVE_SESSION_PREFIX, MAX_ANSWER_LENGTH, type LiveInterview,
} from "@/features/interview/live-store";
import { speakInterviewLine } from "@/features/interview/interview-tts";
import { interviewAuthentication, useInterviewOwner } from "@/features/interview/use-interview-owner";
import type { PreparedQuestion, Session } from "@/features/interview/types";
import { InterviewDeviceCheck } from "./interview-device-check";
import { countWords, difficultyLabel, modeLabel, progressPercent, questionTypeLabel } from "../presentation";
import "@/features/interview/interview-phase-four.css";

type Recognition = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  abort(): void;
};
type RecognitionConstructor = new () => Recognition;

const speechErrors: Record<string, string> = {
  "not-allowed": "Microphone permission was denied. You can type or try speech input again.",
  "service-not-allowed": "The browser blocked speech recognition. You can type your answer.",
  "audio-capture": "No microphone is available. You can type your answer.",
  "no-speech": "No speech was detected. Try again or type your answer.",
  network: "Speech recognition lost its connection. You can type or try again.",
  aborted: "Speech input was interrupted. You can edit your answer.",
};

function LocalSession({ initial, auth }: { initial: LiveInterview; auth: string }) {
  const navigate = useNavigate();
  const [live, setLive] = useState(initial);
  const current = useRef(initial);
  const [answer, setAnswer] = useState(initial.answerDraft);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [playback, setPlayback] = useState<"idle" | "loading" | "playing">("idle");
  const [listening, setListening] = useState<"idle" | "requesting" | "active">("idle");
  const [interim, setInterim] = useState("");
  const audio = useRef<AbortController | null>(null);
  const commit = useRef<AbortController | null>(null);
  const clarification = useRef<AbortController | null>(null);
  const speech = useRef<Recognition | null>(null);
  const leave = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const question = live.questions[live.responses.length];
  const total = live.questions.length;
  const answered = live.responses.length;
  const answerLength = Array.from(answer).length;
  const interimAnswer = interim;

  const stopSpeech = useCallback(() => {
    const instance = speech.current;
    speech.current = null;
    if (!instance) return;
    instance.onresult = instance.onstart = instance.onend = instance.onerror = null;
    try { instance.abort(); } catch { /* Recognition may already have ended. */ }
  }, []);

  useEffect(() => {
    const stop = () => {
      stopSpeech();
      audio.current?.abort();
      commit.current?.abort();
      clarification.current?.abort();
    };
    const hide = () => {
      stop();
      setListening("idle");
      setPlayback("idle");
      setSaving(false);
      setInterim("");
    };
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("pagehide", hide);
      stop();
    };
  }, [stopSpeech]);

  function updateDraft(value: string) {
    if (auth !== interviewAuthentication()) return;
    setAnswer(value);
    const next = { ...current.current, answerDraft: value };
    current.current = next;
    try {
      saveLiveInterview(next);
    } catch {
      setError("This tab could not save your draft. Keep the page open to keep editing.");
    }
  }

  async function playQuestion() {
    if (!question || auth !== interviewAuthentication()) return;
    audio.current?.abort();
    const controller = new AbortController();
    audio.current = controller;
    setPlayback("loading");
    setNotice("");
    try {
      await speakInterviewLine(question.question, {
        kind: "question",
        signal: controller.signal,
        onStart: () => { if (!controller.signal.aborted) setPlayback("playing"); },
      });
    } catch {
      if (!controller.signal.aborted) setNotice("Question audio could not play. Read the question or select Play question to retry.");
    } finally {
      if (audio.current === controller) {
        audio.current = null;
        setPlayback("idle");
      }
    }
  }

  function startSpeech() {
    if (speech.current || auth !== interviewAuthentication()) return;
    const browser = window as Window & {
      SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor;
    };
    const Constructor = browser.SpeechRecognition || browser.webkitSpeechRecognition;
    setNotice("");
    if (!Constructor) {
      setNotice("This browser does not support speech recognition. You can type your answer.");
      return;
    }
    const base = current.current.answerDraft;
    const instance = new Constructor();
    speech.current = instance;
    instance.lang = "en-US";
    instance.interimResults = true;
    instance.onstart = () => setListening("active");
    instance.onresult = (event) => {
      if (speech.current !== instance) return;
      const results = Array.from(event.results);
      const finalized = results.filter((result) => result.isFinal).map((result) => result[0].transcript.trim()).filter(Boolean);
      if (finalized.length) updateDraft([base, ...finalized].filter(Boolean).join(" "));
      setInterim(results.filter((result) => !result.isFinal).map((result) => result[0].transcript).join(" "));
    };
    function ended() {
      stopSpeech();
      setInterim("");
      setListening("idle");
    }
    instance.onend = ended;
    instance.onerror = ({ error }) => {
      ended();
      setNotice(speechErrors[error] || "Speech recognition failed. You can type or try again.");
    };
    setListening("requesting");
    try {
      instance.start();
    } catch {
      ended();
      setNotice("Speech input could not start. You can type your answer.");
    }
  }

  function acceptAnswer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question || auth !== interviewAuthentication()) return;
    try {
      const next = acceptLiveAnswer(current.current, question.id, current.current.answerDraft);
      saveLiveInterview(next);
      current.current = next;
      setLive(next);
      setAnswer("");
      setError("");
      setNotice("Answer saved in this tab.");
      audio.current?.abort();
      requestAnimationFrame(() => heading.current?.focus());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save this answer.");
    }
  }

  async function selectClarification() {
    const draft = current.current;
    if (!draft.planId || clarification.current || draft.answerDraft || draft.responses.length !== draft.questions.length - 1 ||
        auth !== interviewAuthentication()) return;
    const controller = new AbortController();
    clarification.current = controller;
    try {
      const waiting = { ...draft, followUp: "pending" as const };
      saveLiveInterview(waiting);
      current.current = waiting;
      setLive(waiting);
      setError("");
      const parent = draft.responses.at(-1);
      const result = await apiRequest<PreparedQuestion>("/interviews/plans/" + draft.planId + "/follow-up", {
        method: "POST", signal: controller.signal, body: JSON.stringify({ parent_question_id: parent?.questionId }),
      });
      if (controller.signal.aborted) return;
      const { question_key, ...prepared } = result;
      const next = { ...waiting, followUp: "selected" as const,
        questions: [...waiting.questions.slice(0, -1), { ...prepared, id: question_key }] };
      saveLiveInterview(next);
      current.current = next;
      setLive(next);
      setNotice("Clarification question ready.");
      requestAnimationFrame(() => heading.current?.focus());
    } catch {
      if (!controller.signal.aborted) setError("The clarification could not be confirmed. Retry to continue.");
    } finally {
      clarification.current = null;
    }
  }

  async function saveRound() {
    if (current.current.responses.length !== initial.questions.length || commit.current || auth !== interviewAuthentication()) return;
    const controller = new AbortController();
    commit.current = controller;
    setSaving(true);
    setError("");
    try {
      const result = await apiRequest<{ session: Session }>("/interviews/commit", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({
          operation_id: initial.id.slice(LIVE_SESSION_PREFIX.length),
          ...(initial.planId ? { plan_id: initial.planId } : {}),
          session: initial.setup,
          questions: current.current.questions.map((item) => ({
            question_key: item.id, position: item.position, question: item.question, question_type: item.question_type,
          })),
          responses: current.current.responses.map((item, index) => ({
            question_key: item.questionId, position: index + 1, typed_response: item.text,
          })),
        }),
      });
      if (controller.signal.aborted || auth !== interviewAuthentication()) return;
      if (!result.session?.id) throw new Error("Could not confirm that the round was saved. Try again.");
      clearLiveInterview(initial.ownerId, initial.id);
      navigate("/mock-interview/report/" + result.session.id, { replace: true });
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not save. Try again.");
    } finally {
      if (commit.current === controller) {
        commit.current = null;
        if (!controller.signal.aborted) setSaving(false);
      }
    }
  }

  return (
    <div className="mi-page mi-room">
      <div className="mi-room-bar">
        <div className="mi-room-identity">
          <p className="mi-overline">Mock interview</p>
          <span className="mi-fine">
            {modeLabel(live.setup.mode)}{live.setup.target_role ? " · " + live.setup.target_role : ""}
          </span>
        </div>
        <div className="mi-room-status">
          {question ? <span className="mi-step-counter">Question {question.position} of {total}</span> : <span className="mi-step-counter">All questions answered</span>}
          <span className="mi-chip" data-tone={question ? "accent" : "success"}>
            <span className="mi-dot" aria-hidden="true" />
            {saving ? "Saving" : question ? "In progress" : "Ready to save"}
          </span>
        </div>
        <Button variant="secondary" onClick={() => leave.current?.showModal()} disabled={saving}>Leave round</Button>
      </div>

      <div className="mi-room-grid">
        <div className="mi-room-main">
          <div className="mi-progress">
            <ol className="mi-progress-rail" aria-label="Question progress">
              {live.questions.map((item, index) => (
                <li
                  key={item.id}
                  data-state={index < answered ? "done" : item.id === question?.id ? "current" : "upcoming"}
                  aria-current={item.id === question?.id ? "step" : undefined}
                  aria-label={"Question " + item.position + (index < answered ? ", answered" : item.id === question?.id ? ", current" : ", upcoming")}
                />
              ))}
            </ol>
            <div className="mi-progress-caption">
              <span>{answered} of {total} answered</span>
              <span>{progressPercent(answered, total)}% complete</span>
            </div>
          </div>

          {question ? (
            <section className="mi-card mi-question-card" aria-labelledby="mi-question-heading">
              <div className="mi-question-meta">
                <span className="mi-chip" data-tone="accent">Question {question.position}</span>
                <span className="mi-question-type">
                  {questionTypeLabel(question.question_type)}
                  {live.difficulty ? " · " + difficultyLabel(live.difficulty) : ""}
                </span>
              </div>
              <h1 id="mi-question-heading" className="mi-question" tabIndex={-1} ref={heading}>{question.question}</h1>

              <div className="mi-question-tools">
                <Button variant="secondary" disabled={listening !== "idle"} onClick={() => {
                  if (audio.current) audio.current.abort();
                  else void playQuestion();
                }}>{playback === "playing" ? "Stop playback" : playback === "loading" ? "Cancel loading audio" : "Play question"}</Button>
                {playback !== "idle" ? <span className="mi-tool-status" role="status">{playback === "playing" ? "Playing question" : "Loading question audio…"}</span> : null}
                {live.planId && question.position === total && live.followUp !== "selected" && !answer ? (
                  <Button variant="ghost" disabled={listening !== "idle" || playback !== "idle"} onClick={() => void selectClarification()}>
                    {live.followUp === "pending" ? "Retry clarification" : "Use a clarification question"}
                  </Button>
                ) : null}
              </div>

              <form className="mi-answer-form" onSubmit={acceptAnswer}>
                <label className="mi-answer-field">
                  <span className="mi-field-label">
                    Your answer
                    <span className="mi-answer-count" aria-live="polite">{answerLength.toLocaleString()} / {MAX_ANSWER_LENGTH.toLocaleString()}</span>
                  </span>
                  <textarea
                    className="mi-textarea"
                    aria-label="Your answer"
                    rows={9}
                    value={answer}
                    readOnly={listening !== "idle" || live.followUp === "pending"}
                    placeholder="Write the answer you would actually give, in your own words."
                    onChange={(event) => updateDraft(event.target.value)}
                  />
                </label>
                <p id="interview-speech-disclosure" className="mi-fine">
                  Optional English speech input. Your browser may send speech to its recognition service. Typing always works.
                </p>
                <div className="mi-answer-actions">
                  <Button type="button" variant="secondary" aria-describedby="interview-speech-disclosure" disabled={playback !== "idle" || live.followUp === "pending"} onClick={() => {
                    if (listening === "idle") startSpeech();
                    else {
                      stopSpeech();
                      setListening("idle");
                      setInterim("");
                    }
                  }}>{listening === "idle" ? "Use speech input" : "Stop speech input"}</Button>
                  {listening !== "idle" ? <span role="status" className="mi-tool-status">{listening === "active" ? "Listening" : "Starting speech input…"}</span> : null}
                  <span className="mi-tool-status">{countWords(answer)} {countWords(answer) === 1 ? "word" : "words"} in this answer</span>
                  <Button className="mi-submit" type="submit" variant="primary" disabled={listening !== "idle" || live.followUp === "pending"}>
                    {question.position === total ? "Accept final answer" : "Accept answer and continue"}
                  </Button>
                </div>
                {interimAnswer ? <p className="mi-interim">{interimAnswer}</p> : null}
              </form>

              {notice ? <p className="mi-notice" role="status">{notice}</p> : null}
              {error ? <p className="mi-notice" data-tone="danger" role="alert">{error}</p> : null}
            </section>
          ) : (
            <section className="mi-card mi-complete" aria-labelledby="mi-question-heading">
              <p className="mi-overline">Round complete</p>
              <h1 id="mi-question-heading" className="mi-question" tabIndex={-1} ref={heading}>Save your practice round</h1>
              <p className="mi-muted">
                All {total} answers are held in this tab. Saving creates your session and an evidence-only report;
                it does not score you.
              </p>
              <dl className="mi-facts">
                <div><dt>Questions</dt><dd>{total}</dd></div>
                <div><dt>Answered</dt><dd>{answered}</dd></div>
                <div><dt>Report</dt><dd>Evidence only</dd></div>
              </dl>
              <Button type="button" variant="primary" onClick={() => void saveRound()} disabled={saving}>
                {saving ? "Saving session…" : "Save and review answers"}
              </Button>
              {notice ? <p className="mi-notice" role="status">{notice}</p> : null}
              {error ? <p className="mi-notice" data-tone="danger" role="alert">{error}</p> : null}
            </section>
          )}

          {live.responses.length > 0 ? (
            <details className="mi-card mi-accepted">
              <summary>Answers accepted ({live.responses.length})</summary>
              <div className="mi-accepted-body">
                {live.responses.map((item, index) => (
                  <div className="mi-accepted-item" key={item.questionId}>
                    <strong>{live.questions[index]?.question}</strong>
                    <p>{item.text}</p>
                  </div>
                ))}
              </div>
            </details>
          ) : null}
        </div>

        <aside className="mi-room-side">
          <section className="mi-card mi-round-card" aria-labelledby="mi-round-info-title">
            <p className="mi-overline">This round</p>
            <h2 id="mi-round-info-title" style={{ fontFamily: "var(--font-display)", fontSize: 22 }}>Fixed, saved in this tab</h2>
            <dl className="mi-facts">
              <div><dt>Focus</dt><dd>{modeLabel(live.setup.mode)}</dd></div>
              <div><dt>Questions</dt><dd>{answered} answered · {total} planned</dd></div>
              {live.difficulty ? <div><dt>Difficulty</dt><dd>{difficultyLabel(live.difficulty)}</dd></div> : null}
              {live.setup.target_role ? <div><dt>Target role</dt><dd>{live.setup.target_role}</dd></div> : null}
              <div><dt>Draft</dt><dd>Kept in this browser tab</dd></div>
            </dl>
          </section>

          {question ? <InterviewDeviceCheck cameraOnly /> : null}

          <section className="mi-card" aria-labelledby="mi-privacy-title">
            <p className="mi-overline">How this round works</p>
            <h2 id="mi-privacy-title" style={{ fontFamily: "var(--font-display)", fontSize: 22 }}>No performance score</h2>
            <ul className="mi-privacy-list">
              <li>Questions stay in the order you were given.</li>
              <li>Typed answers are saved in this tab until you finish.</li>
              <li>The saved report is evidence only. Technical correctness is unassessed unless a reviewed reference exists.</li>
            </ul>
          </section>
        </aside>
      </div>

      <dialog ref={leave} aria-labelledby="interview-leave-title" className="mi-dialog">
        <h2 id="interview-leave-title">Leave this round?</h2>
        <p>Your draft stays in this browser tab, so you can resume it later or discard it permanently.</p>
        <div className="mi-dialog-actions">
          <Button variant="primary" onClick={() => leave.current?.close()}>Continue interview</Button>
          <Button variant="secondary" onClick={() => navigate("/mock-interview")}>Leave and keep draft</Button>
          <Button variant="secondary" onClick={async () => {
            if (auth !== interviewAuthentication()) return;
            try {
              if (initial.planId) await apiRequest("/interviews/plans/" + initial.planId, { method: "DELETE" });
            } catch {
              leave.current?.close();
              setError("The round could not be discarded. Try again.");
              return;
            }
            clearLiveInterview(initial.ownerId, initial.id);
            navigate("/mock-interview", { replace: true });
          }}>Discard round</Button>
        </div>
      </dialog>
    </div>
  );
}

function SavedSession({ sessionId }: { sessionId: string }) {
  const [result, setResult] = useState<{ session?: Session; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<{ session: Session }>("/interviews/" + sessionId, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setResult(data); },
      () => { if (!controller.signal.aborted) setResult({ error: "This saved session could not be opened." }); },
    );
    return () => controller.abort();
  }, [sessionId]);
  const session = result?.session;
  return (
    <div className="mi-page mi-room">
      <PageHeader overline="Mock interview" title="Saved practice session" description="A saved session can be opened after it has been completed." />
      {!result ? (
        <div className="mi-skeleton" role="status" aria-label="Loading session">
          <span style={{ width: "40%" }} /><span style={{ width: "72%" }} /><span style={{ width: "58%" }} />
        </div>
      ) : null}
      {result?.error ? <p className="mi-notice" data-tone="danger" role="alert">{result.error}</p> : null}
      {session ? (
        <section className="mi-card">
          <dl className="mi-facts">
            <div><dt>Focus</dt><dd>{modeLabel(session.mode)}</dd></div>
            <div><dt>Status</dt><dd>{(session.status || "unavailable").replaceAll("_", " ")}</dd></div>
            {session.question_count != null ? <div><dt>Questions</dt><dd>{session.question_count}</dd></div> : null}
          </dl>
          <div className="mi-card-actions">
            {session.status === "completed" ? <Link className="wb-button wb-button-primary" href={"/mock-interview/report/" + session.id}>Open report</Link> : null}
            <Link className="wb-button wb-button-secondary" href="/mock-interview">Back to practice</Link>
          </div>
          {session.status !== "completed" ? (
            <p className="mi-muted">This older session has a saved status of {(session.status || "unavailable").replaceAll("_", " ")}. You can start a generic round from Mock Interview.</p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export function InterviewSession() {
  const { sessionId = "" } = useParams();
  const { ownerId, auth, loading } = useInterviewOwner();
  if (!isLiveSessionId(sessionId)) return <SavedSession key={sessionId + auth} sessionId={sessionId} />;
  const draft = ownerId ? loadLiveInterview(ownerId) : null;
  if (draft?.id === sessionId) return <LocalSession key={draft.id} initial={draft} auth={auth} />;
  return (
    <div className="mi-page mi-room">
      <PageHeader overline="Mock interview" title={loading ? "Opening practice round" : "Practice draft unavailable"} />
      {!loading ? (
        <section className="mi-card">
          <p className="mi-muted">Drafts can be opened in the original browser tab by their owner.</p>
          <div className="mi-card-actions"><Link className="wb-button wb-button-secondary" href="/mock-interview">Back to practice</Link></div>
        </section>
      ) : null}
    </div>
  );
}
