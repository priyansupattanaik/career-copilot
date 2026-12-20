import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";

import { CopilotIcon } from "@/components/ui/copilot-icons";
import { apiRequest } from "@/shared/lib/client";
import { routes } from "@/shared/routes";
import {
  attachLiveRecruiterResume,
  commitLiveRecruiterSession,
  deleteInterview,
  listInterviewSessions,
  type InterviewHistoryItem,
  requestLiveRecruiterTurn,
  type LiveInterviewStage,
  type LiveRecruiterMessage,
  type LiveRecruiterResumeSummary,
} from "../interview.api";
import { cancelInterviewSpeech, speakInterviewLine } from "../interview-tts";
import { useInterviewDevice } from "../use-interview-device";
import "../live-recruiter.css";

type RecruiterPersona = {
  id: string;
  name: string;
  role: string;
  vibe: string;
  still: string;
  listenWebm: string;
  listenMp4: string;
  answerWebm: string;
  answerMp4: string;
};

const RECRUITER_PERSONAS: RecruiterPersona[] = [
  {
    id: "priya",
    name: "Priya",
    role: "Senior Technical Recruiter",
    vibe: "Warm, conversational, probes real impact",
    still: "/landing/interview/priya-still.webp",
    listenWebm: "/landing/interview/priya-listen.webm",
    listenMp4: "/landing/interview/priya-listen.mp4",
    answerWebm: "/landing/interview/priya-answer.webm",
    answerMp4: "/landing/interview/priya-answer.mp4",
  },
  {
    id: "arjun",
    name: "Arjun",
    role: "Engineering Hiring Manager",
    vibe: "Direct, sharp on architecture & debugging",
    still: "/landing/interview/arjun-still.webp",
    listenWebm: "/landing/interview/arjun-listen.webm",
    listenMp4: "/landing/interview/arjun-listen.mp4",
    answerWebm: "/landing/interview/arjun-answer.webm",
    answerMp4: "/landing/interview/arjun-answer.mp4",
  },
  {
    id: "amara",
    name: "Amara",
    role: "Staff Product Recruiter",
    vibe: "Friendly, high-energy, cross-functional focus",
    still: "/landing/interview/amara-still.webp",
    listenWebm: "/landing/interview/amara-listen.webm",
    listenMp4: "/landing/interview/amara-listen.mp4",
    answerWebm: "/landing/interview/amara-answer.webm",
    answerMp4: "/landing/interview/amara-answer.mp4",
  },
  {
    id: "mateo",
    name: "Mateo",
    role: "Full-Stack Tech Lead",
    vibe: "Casual banter, deep-dives on code & trade-offs",
    still: "/landing/interview/mateo-still.webp",
    listenWebm: "/landing/interview/mateo-listen.webm",
    listenMp4: "/landing/interview/mateo-listen.mp4",
    answerWebm: "/landing/interview/mateo-answer.webm",
    answerMp4: "/landing/interview/mateo-answer.mp4",
  },
  {
    id: "mei",
    name: "Mei",
    role: "AI / ML Talent Partner",
    vibe: "Thoughtful, explores ML & data rigor",
    still: "/landing/interview/mei-still.webp",
    listenWebm: "/landing/interview/mei-listen.webm",
    listenMp4: "/landing/interview/mei-listen.mp4",
    answerWebm: "/landing/interview/mei-answer.webm",
    answerMp4: "/landing/interview/mei-answer.mp4",
  },
  {
    id: "omar",
    name: "Omar",
    role: "Principal Systems Architect",
    vibe: "Calm, probing on scale and reliability",
    still: "/landing/interview/omar-still.webp",
    listenWebm: "/landing/interview/omar-listen.webm",
    listenMp4: "/landing/interview/omar-listen.mp4",
    answerWebm: "/landing/interview/omar-answer.webm",
    answerMp4: "/landing/interview/omar-answer.mp4",
  },
];

type SavedResumeOption = {
  id: string;
  title?: string | null;
  filename?: string | null;
  original_filename?: string | null;
};

type BrowserSpeechRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function createSpeechRecognition(): BrowserSpeechRecognition | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function formatCallTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function LiveRecruiterStudio() {
  const navigate = useNavigate();

  // Lobby state
  const [selectedPersonaId, setSelectedPersonaId] = useState<string>("priya");
  const [targetRoleInput, setTargetRoleInput] = useState<string>("");
  const [inCall, setInCall] = useState<boolean>(false);
  const [pastSessions, setPastSessions] = useState<InterviewHistoryItem[]>([]);
  const [savedResumes, setSavedResumes] = useState<SavedResumeOption[]>([]);

  // Active call state
  const [stage, setStage] = useState<LiveInterviewStage>("greeting");
  const [messages, setMessages] = useState<LiveRecruiterMessage[]>([]);
  const [detectedRole, setDetectedRole] = useState<string>("");
  const [resumeText, setResumeText] = useState<string | null>(null);
  const [resumeSummary, setResumeSummary] = useState<LiveRecruiterResumeSummary | null>(null);
  const [resumeSkipped, setResumeSkipped] = useState<boolean>(false);
  const [showResumeOverlay, setShowResumeOverlay] = useState<boolean>(false);
  const [uploadingResume, setUploadingResume] = useState<boolean>(false);

  // Recruiter speaking/thinking & voice state
  const [recruiterState, setRecruiterState] = useState<"idle" | "thinking" | "speaking" | "listening">("idle");
  const [speakerEnabled, setSpeakerEnabled] = useState<boolean>(true);
  const [micEnabled, setMicEnabled] = useState<boolean>(true);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(true);
  const [interimTranscript, setInterimTranscript] = useState<string>("");
  const [textDraft, setTextDraft] = useState<string>("");
  const [callSeconds, setCallSeconds] = useState<number>(0);
  const [callError, setCallError] = useState<string>("");
  const [savingReport, setSavingReport] = useState<boolean>(false);
  const [userIsSpeaking, setUserIsSpeaking] = useState<boolean>(false);

  // Devices
  const camera = useInterviewDevice("video");
  const mic = useInterviewDevice("audio");
  const lobbyVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const drawerEndRef = useRef<HTMLDivElement | null>(null);

  // Refs for async callbacks & barge-in
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const pendingVoiceTextRef = useRef<string>("");
  const turnAbortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const recruiterStateRef = useRef(recruiterState);
  const inCallRef = useRef(inCall);
  const micEnabledRef = useRef(micEnabled);
  const speakerEnabledRef = useRef(speakerEnabled);
  const messagesRef = useRef(messages);
  const stageRef = useRef(stage);
  const resumeTextRef = useRef(resumeText);
  const resumeSummaryRef = useRef(resumeSummary);
  const resumeSkippedRef = useRef(resumeSkipped);
  const detectedRoleRef = useRef(detectedRole);
  const interruptedNextRef = useRef<boolean>(false);
  const sendingTurnRef = useRef<boolean>(false);

  recruiterStateRef.current = recruiterState;
  inCallRef.current = inCall;
  micEnabledRef.current = micEnabled;
  speakerEnabledRef.current = speakerEnabled;
  messagesRef.current = messages;
  stageRef.current = stage;
  resumeTextRef.current = resumeText;
  resumeSummaryRef.current = resumeSummary;
  resumeSkippedRef.current = resumeSkipped;
  detectedRoleRef.current = detectedRole;

  const persona = useMemo(
    () => RECRUITER_PERSONAS.find((p) => p.id === selectedPersonaId) || RECRUITER_PERSONAS[0],
    [selectedPersonaId],
  );

  // Load past interviews and saved resumes on mount
  useEffect(() => {
    let active = true;
    void listInterviewSessions()
      .then((rows) => {
        if (active && Array.isArray(rows)) setPastSessions(rows.slice(0, 6));
      })
      .catch(() => undefined);
    void apiRequest<SavedResumeOption[]>("/resumes")
      .then((rows) => {
        if (active && Array.isArray(rows)) setSavedResumes(rows);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Attach webcam stream to active video element
  useEffect(() => {
    const el = inCall ? pipVideoRef.current : lobbyVideoRef.current;
    if (el) {
      el.srcObject = camera.stream;
    }
  }, [camera.stream, inCall]);

  // Scroll transcript to bottom on new messages
  useEffect(() => {
    drawerEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, interimTranscript]);

  // Call duration timer
  useEffect(() => {
    if (!inCall) return;
    const id = window.setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [inCall]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      cancelInterviewSpeech();
      ttsAbortRef.current?.abort();
      turnAbortRef.current?.abort();
      if (silenceTimerRef.current) window.clearTimeout(silenceTimerRef.current);
      try {
        recognitionRef.current?.abort();
      } catch {
        /* ignore */
      }
    };
  }, []);

  const stopVoiceRecognition = useCallback(() => {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      /* ignore */
    }
    recognitionRef.current = null;
    setUserIsSpeaking(false);
    setInterimTranscript("");
  }, []);

  // Forward declaration via ref so speech recognition can submit turns cleanly
  const submitCandidateTurnRef = useRef<
    (text: string, opts?: { interrupted?: boolean; resumeJustUploaded?: boolean; resumeSkipped?: boolean; nextResumeText?: string | null; nextResumeSummary?: LiveRecruiterResumeSummary | null }) => Promise<void>
  >(async () => {});

  const startVoiceRecognition = useCallback(() => {
    if (!inCallRef.current || !micEnabledRef.current) return;
    if (recognitionRef.current) return;
    const rec = createSpeechRecognition();
    if (!rec) return;

    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";

    rec.onresult = (event) => {
      if (!inCallRef.current || !micEnabledRef.current) return;
      let finalChunk = "";
      let interimChunk = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const transcript = (res[0]?.transcript || "").trim();
        if (!transcript) continue;
        if (res.isFinal) {
          finalChunk += (finalChunk ? " " : "") + transcript;
        } else {
          interimChunk += (interimChunk ? " " : "") + transcript;
        }
      }

      const combined = [finalChunk, interimChunk].filter(Boolean).join(" ").trim();
      if (!combined) return;

      // Cross-talk / Barge-in: if recruiter is currently talking and user speaks >= 2 words, interrupt naturally!
      if (recruiterStateRef.current === "speaking" && combined.split(/\s+/).length >= 2) {
        cancelInterviewSpeech();
        ttsAbortRef.current?.abort();
        interruptedNextRef.current = true;
        setRecruiterState("listening");
      }

      setUserIsSpeaking(true);
      setInterimTranscript(combined);
      pendingVoiceTextRef.current = combined;

      if (silenceTimerRef.current) window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = window.setTimeout(() => {
        const toSend = pendingVoiceTextRef.current.trim();
        pendingVoiceTextRef.current = "";
        setInterimTranscript("");
        setUserIsSpeaking(false);
        if (toSend && !sendingTurnRef.current) {
          const wasInterrupted = interruptedNextRef.current;
          interruptedNextRef.current = false;
          try {
            rec.stop();
          } catch {
            /* ignore */
          }
          recognitionRef.current = null;
          void submitCandidateTurnRef.current(toSend, { interrupted: wasInterrupted });
        }
      }, 1550);
    };

    rec.onerror = (ev) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        setMicEnabled(false);
      }
    };

    rec.onend = () => {
      recognitionRef.current = null;
      setUserIsSpeaking(false);
      // Auto-restart hands-free listening while in call and mic is on
      if (inCallRef.current && micEnabledRef.current && !sendingTurnRef.current) {
        window.setTimeout(() => {
          if (inCallRef.current && micEnabledRef.current && !recognitionRef.current && !sendingTurnRef.current) {
            startVoiceRecognition();
          }
        }, 350);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
    }
  }, []);

  const speakRecruiterReply = useCallback(
    async (text: string) => {
      if (!speakerEnabledRef.current) {
        setRecruiterState("listening");
        startVoiceRecognition();
        return;
      }
      cancelInterviewSpeech();
      ttsAbortRef.current?.abort();
      const ctrl = new AbortController();
      ttsAbortRef.current = ctrl;
      setRecruiterState("speaking");

      // Keep hands-free recognition running during speech so the candidate can barge-in / cross-talk!
      if (micEnabledRef.current && !recognitionRef.current) {
        startVoiceRecognition();
      }

      try {
        await speakInterviewLine(text, {
          kind: "question",
          signal: ctrl.signal,
          onStart: () => {
            if (!ctrl.signal.aborted) setRecruiterState("speaking");
          },
        });
      } catch {
        /* fallback silently to captions */
      } finally {
        if (!ctrl.signal.aborted && inCallRef.current) {
          setRecruiterState("listening");
          if (micEnabledRef.current && !recognitionRef.current) {
            startVoiceRecognition();
          }
        }
      }
    },
    [startVoiceRecognition],
  );

  const runRecruiterTurn = useCallback(
    async (opts: {
      userMessage?: string;
      interrupted?: boolean;
      resumeJustUploaded?: boolean;
      resumeSkipped?: boolean;
      nextResumeText?: string | null;
      nextResumeSummary?: LiveRecruiterResumeSummary | null;
      isOpening?: boolean;
    }) => {
      if (sendingTurnRef.current) return;
      sendingTurnRef.current = true;
      setCallError("");
      cancelInterviewSpeech();
      ttsAbortRef.current?.abort();
      turnAbortRef.current?.abort();
      const ctrl = new AbortController();
      turnAbortRef.current = ctrl;

      const nextHistory = [...messagesRef.current];
      if (opts.userMessage) {
        const msg: LiveRecruiterMessage = {
          role: "candidate",
          text: opts.userMessage,
          interrupted: Boolean(opts.interrupted),
        };
        nextHistory.push(msg);
        setMessages(nextHistory);
      }

      setRecruiterState("thinking");

      const activeResumeText = opts.nextResumeText !== undefined ? opts.nextResumeText : resumeTextRef.current;
      const activeResumeSummary = opts.nextResumeSummary !== undefined ? opts.nextResumeSummary : resumeSummaryRef.current;
      const activeSkipped = opts.resumeSkipped !== undefined ? opts.resumeSkipped : resumeSkippedRef.current;
      const candidateTurns = nextHistory.filter((m) => m.role === "candidate").length;

      try {
        const res = await requestLiveRecruiterTurn(
          {
            recruiter_name: persona.name,
            recruiter_role: persona.role,
            target_role: (detectedRoleRef.current || targetRoleInput).trim() || null,
            stage: opts.isOpening ? "greeting" : stageRef.current,
            resume_text: activeResumeText,
            resume_summary: activeResumeSummary,
            history: nextHistory,
            user_message: opts.userMessage || null,
            interrupted: Boolean(opts.interrupted),
            resume_just_uploaded: Boolean(opts.resumeJustUploaded),
            resume_skipped: activeSkipped,
            turn_count: candidateTurns,
          },
          ctrl.signal,
        );

        if (ctrl.signal.aborted || !inCallRef.current) return;

        const recruiterMsg: LiveRecruiterMessage = { role: "recruiter", text: res.reply };
        setMessages((prev) => [...prev, recruiterMsg]);
        setStage(res.next_stage);
        if (res.detected_role) setDetectedRole(res.detected_role);
        if (res.request_resume_ui && !activeResumeText && !activeSkipped) {
          setShowResumeOverlay(true);
        } else if (activeResumeText || activeSkipped) {
          setShowResumeOverlay(false);
        }

        sendingTurnRef.current = false;
        await speakRecruiterReply(res.reply);
      } catch (err) {
        sendingTurnRef.current = false;
        if (!ctrl.signal.aborted) {
          setCallError((err as Error)?.message || "Could not reach the AI recruiter. Try speaking or sending again.");
          setRecruiterState("listening");
          startVoiceRecognition();
        }
      }
    },
    [persona.name, persona.role, speakRecruiterReply, startVoiceRecognition, targetRoleInput],
  );

  submitCandidateTurnRef.current = async (text, opts) => {
    await runRecruiterTurn({
      userMessage: text,
      interrupted: opts?.interrupted,
      resumeJustUploaded: opts?.resumeJustUploaded,
      resumeSkipped: opts?.resumeSkipped,
      nextResumeText: opts?.nextResumeText,
      nextResumeSummary: opts?.nextResumeSummary,
    });
  };

  async function handleJoinCall() {
    setCallError("");
    setMessages([]);
    setStage("greeting");
    setCallSeconds(0);
    setResumeText(null);
    setResumeSummary(null);
    setResumeSkipped(false);
    setShowResumeOverlay(false);
    setDetectedRole(targetRoleInput.trim());
    setInCall(true);
    inCallRef.current = true;

    // Request camera & mic smoothly if not already active
    if (camera.state === "disabled" || camera.state === "stopped") {
      void camera.enable();
    }
    if (micEnabled && (mic.state === "disabled" || mic.state === "stopped")) {
      void mic.enable();
    }

    await runRecruiterTurn({ isOpening: true });
  }

  function handleInterruptRecruiter() {
    cancelInterviewSpeech();
    ttsAbortRef.current?.abort();
    interruptedNextRef.current = true;
    setRecruiterState("listening");
    if (micEnabled && !recognitionRef.current) {
      startVoiceRecognition();
    }
  }

  async function handleSendText(e: FormEvent) {
    e.preventDefault();
    const trimmed = textDraft.trim();
    if (!trimmed || sendingTurnRef.current) return;
    const wasInterrupted = recruiterState === "speaking" || interruptedNextRef.current;
    interruptedNextRef.current = false;
    setTextDraft("");
    stopVoiceRecognition();
    await runRecruiterTurn({ userMessage: trimmed, interrupted: wasInterrupted });
  }

  async function handleResumeFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = "";
    if (!file) return;
    await attachResume({ file });
  }

  async function attachResume(params: { file?: File; resumeId?: string }) {
    setUploadingResume(true);
    setCallError("");
    try {
      const res = await attachLiveRecruiterResume(params);
      setResumeText(res.plain_text);
      setResumeSummary(res.summary);
      setShowResumeOverlay(false);
      setResumeSkipped(false);
      stopVoiceRecognition();
      await runRecruiterTurn({
        userMessage: `I just shared my resume (${res.filename}).`,
        resumeJustUploaded: true,
        nextResumeText: res.plain_text,
        nextResumeSummary: res.summary,
      });
    } catch (err) {
      setCallError((err as Error)?.message || "Could not read that resume file. Try a text-based PDF or DOCX.");
    } finally {
      setUploadingResume(false);
    }
  }

  async function handleSkipResume() {
    setResumeSkipped(true);
    setShowResumeOverlay(false);
    stopVoiceRecognition();
    const rolePrompt = (detectedRole || targetRoleInput).trim();
    await runRecruiterTurn({
      userMessage: rolePrompt
        ? `Let's skip the resume — let's interview for the ${rolePrompt} role.`
        : "Let's skip the resume and jump right into the interview!",
      resumeSkipped: true,
    });
  }

  async function handleEndCallAndDebrief() {
    cancelInterviewSpeech();
    ttsAbortRef.current?.abort();
    turnAbortRef.current?.abort();
    stopVoiceRecognition();
    camera.stop();
    mic.stop();

    // Build Q&A pairs from the live conversation so we generate a real saved report
    const pairs: Array<{ question: string; answer: string }> = [];
    let currentQ: string | null = null;
    for (const msg of messagesRef.current) {
      if (msg.role === "recruiter") {
        currentQ = msg.text;
      } else if (msg.role === "candidate" && currentQ) {
        pairs.push({ question: currentQ, answer: msg.text });
        currentQ = null;
      }
    }

    if (pairs.length === 0) {
      setInCall(false);
      inCallRef.current = false;
      return;
    }

    setSavingReport(true);
    try {
      const committed = await commitLiveRecruiterSession({
        session: {
          mode: "mixed",
          target_role: (detectedRole || targetRoleInput || resumeSummary?.current_role || "Software Engineer").trim(),
          topic: resumeSummary?.filename ? `Resume Interview (${resumeSummary.filename})` : "Live AI Recruiter Call",
        },
        questions: pairs.map((p, idx) => ({
          position: idx + 1,
          question: p.question.slice(0, 780),
          question_type: "mixed",
        })),
        responses: pairs.map((p, idx) => ({
          position: idx + 1,
          transcript: p.answer,
          typed_response: p.answer,
          duration_seconds: Math.max(5, Math.round(callSeconds / Math.max(1, pairs.length))),
        })),
      });
      const sessionId = committed?.session?.id || committed?.id;
      setInCall(false);
      inCallRef.current = false;
      if (sessionId) {
        navigate(`/mock-interview/${sessionId}/report`);
        return;
      }
    } catch (err) {
      setCallError((err as Error)?.message || "Could not save your debrief report.");
    } finally {
      setSavingReport(false);
    }
    setInCall(false);
    inCallRef.current = false;
  }

  async function handleDeletePastSession(id: string) {
    try {
      await deleteInterview(id);
      setPastSessions((prev) => prev.filter((s) => s.id !== id));
    } catch {
      /* ignore */
    }
  }

  const latestRecruiterMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "recruiter") return messages[i].text;
    }
    return "";
  }, [messages]);

  const stageLabel =
    stage === "greeting"
      ? "Connecting"
      : stage === "request_resume"
      ? "Resume Check"
      : stage === "wrap_up"
      ? "Wrapping Up"
      : "Live Interview";

  // ── PRE-CALL LOBBY ──────────────────────────────────────────────────────────
  if (!inCall) {
    return (
      <div className="lrs-shell">
        <div className="lrs-header">
          <div>
            <h1 className="lrs-title">Live AI Recruiter Interview</h1>
            <p className="lrs-subtitle">
              Hop on a realistic two-way video call. Your recruiter greets you naturally, asks for your resume right in the call, and talks back and forth with real follow-ups and cross-talk.
            </p>
          </div>
        </div>

        <div className="lrs-lobby-grid">
          {/* Left: Pick Recruiter Persona */}
          <div className="lrs-card">
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>Choose your recruiter</h2>
            <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--ink-2)" }}>
              Pick who you want to interview with today. You can interrupt them mid-sentence just like a real call.
            </p>
            <div className="lrs-persona-grid">
              {RECRUITER_PERSONAS.map((item) => {
                const selected = item.id === selectedPersonaId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`lrs-persona-card ${selected ? "is-selected" : ""}`}
                    onClick={() => setSelectedPersonaId(item.id)}
                  >
                    <img src={item.still} alt={item.name} className="lrs-persona-thumb" />
                    <span className="lrs-persona-name">{item.name}</span>
                    <span className="lrs-persona-role">{item.role}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Camera check + Target role + Join Call */}
          <div className="lrs-card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>Camera & call check</h2>
              <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--ink-2)" }}>
                Sitting with {persona.name} ({persona.role}) — {persona.vibe}.
              </p>
            </div>

            <div className="lrs-cam-preview">
              {camera.stream ? (
                <video ref={lobbyVideoRef} autoPlay playsInline muted className="lrs-cam-video" />
              ) : (
                <div className="lrs-cam-placeholder">
                  <CopilotIcon name="camera" size={26} />
                  <span>
                    {camera.state === "denied"
                      ? "Camera permission denied — you can still join with voice or chat."
                      : "Turn on your camera to sit face-to-face on the call."}
                  </span>
                  <button
                    type="button"
                    className="button button-secondary"
                    style={{ minHeight: 34, padding: "6px 14px", fontSize: 12 }}
                    onClick={() => void camera.enable()}
                  >
                    Enable Camera Preview
                  </button>
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="lrs-target-role"
                style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--ink-2)", marginBottom: 6 }}
              >
                Target role (optional — you can also tell {persona.name} live)
              </label>
              <input
                id="lrs-target-role"
                type="text"
                className="lrs-input"
                placeholder="e.g. Full Stack Engineer, ML Intern, Product Manager..."
                value={targetRoleInput}
                onChange={(e) => setTargetRoleInput(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                className="button button-primary"
                style={{ flex: 1, minHeight: 46, fontSize: 15, fontWeight: 650 }}
                onClick={() => void handleJoinCall()}
              >
                Join Live Call with {persona.name}
              </button>
            </div>
          </div>
        </div>

        {/* Past Interviews */}
        {pastSessions.length > 0 && (
          <div className="lrs-card">
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>Past Interview Debriefs</h2>
            <div className="lrs-history-list">
              {pastSessions.map((session) => (
                <div key={session.id} className="lrs-history-item">
                  <div style={{ fontWeight: 650, fontSize: 14, color: "var(--ink)" }}>
                    {session.target_role || session.topic || "Mock Interview"}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-2)" }}>
                    {session.created_at ? new Date(session.created_at).toLocaleDateString() : "Recent session"}
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                    <button
                      type="button"
                      className="button button-secondary"
                      style={{ minHeight: 32, padding: "4px 12px", fontSize: 12 }}
                      onClick={() => navigate(`/mock-interview/${session.id}/report`)}
                    >
                      View Report
                    </button>
                    <button
                      type="button"
                      className="button button-secondary"
                      style={{ minHeight: 32, padding: "4px 10px", fontSize: 12 }}
                      onClick={() => void handleDeletePastSession(session.id)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── ACTIVE LIVE VIDEO CALL ──────────────────────────────────────────────────
  const isRecruiterSpeaking = recruiterState === "speaking";

  return (
    <div className="lrs-shell">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        style={{ display: "none" }}
        onChange={(e) => void handleResumeFileChange(e)}
      />

      <div className={`lrs-call-grid ${drawerOpen ? "" : "is-drawer-closed"}`}>
        {/* Main Video Stage */}
        <div className="lrs-stage">
          {/* Dual crossfading recruiter videos: Listen loop vs Speaking loop */}
          <video
            key={`${persona.id}-listen`}
            autoPlay
            loop
            muted
            playsInline
            poster={persona.still}
            className="lrs-recruiter-video"
            style={{ opacity: isRecruiterSpeaking ? 0 : 1 }}
          >
            <source src={persona.listenWebm} type="video/webm" />
            <source src={persona.listenMp4} type="video/mp4" />
          </video>
          <video
            key={`${persona.id}-answer`}
            autoPlay
            loop
            muted
            playsInline
            poster={persona.still}
            className="lrs-recruiter-video"
            style={{ opacity: isRecruiterSpeaking ? 1 : 0 }}
          >
            <source src={persona.answerWebm} type="video/webm" />
            <source src={persona.answerMp4} type="video/mp4" />
          </video>

          <div className="lrs-stage-scrim-top" />
          <div className="lrs-stage-scrim-bottom" />

          {/* Top Call Status Bar */}
          <div className="lrs-stage-topbar">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="lrs-pill">
                <span
                  className={`lrs-live-dot ${
                    recruiterState === "speaking"
                      ? "is-speaking"
                      : recruiterState === "thinking"
                      ? "is-thinking"
                      : ""
                  }`}
                />
                {persona.name} • {persona.role}
              </span>
              <span className="lrs-pill">
                {recruiterState === "speaking"
                  ? "Speaking"
                  : recruiterState === "thinking"
                  ? "Thinking..."
                  : "Listening"}
              </span>
              <span className="lrs-pill">{stageLabel}</span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {resumeSummary && (
                <span className="lrs-pill" style={{ borderColor: "rgba(34, 197, 94, 0.45)" }}>
                  Resume: {resumeSummary.filename}
                </span>
              )}
              <span className="lrs-pill">{formatCallTime(callSeconds)}</span>
            </div>
          </div>

          {/* Floating Candidate Webcam PiP */}
          <div className={`lrs-pip ${userIsSpeaking ? "is-user-speaking" : ""}`}>
            {camera.stream ? (
              <video ref={pipVideoRef} autoPlay playsInline muted className="lrs-cam-video" />
            ) : (
              <div style={{ color: "#94a3b8", fontSize: 12, textAlign: "center", padding: 10 }}>
                Camera off
              </div>
            )}
            <span className="lrs-pip-label">
              You {userIsSpeaking ? "• Speaking" : micEnabled ? "• Mic on" : "• Muted"}
            </span>
          </div>

          {/* Bottom Stage Overlay: In-Call Resume Prompt + Live Captions */}
          <div className="lrs-stage-footer">
            <AnimatePresence>
              {showResumeOverlay && (
                <motion.div
                  key="resume-drop"
                  className="lrs-resume-overlay"
                  initial={{ opacity: 0, y: 14, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.98 }}
                  transition={{ duration: 0.22 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                    <div>
                      <div style={{ fontWeight: 650, fontSize: 14 }}>
                        Share your resume with {persona.name}
                      </div>
                      <div style={{ fontSize: 12, color: "#cbd5e1" }}>
                        Upload a PDF/DOCX right here or pick one from your library — {persona.name} will read it live and tailor questions to it.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowResumeOverlay(false)}
                      style={{ background: "none", border: "none", color: "#cbd5e1", cursor: "pointer", fontSize: 18 }}
                      aria-label="Close resume panel"
                    >
                      ×
                    </button>
                  </div>

                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <button
                      type="button"
                      disabled={uploadingResume}
                      className="button button-primary"
                      style={{ minHeight: 36, padding: "6px 14px", fontSize: 13 }}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {uploadingResume ? "Reading resume..." : "Upload PDF / DOCX"}
                    </button>

                    {savedResumes.slice(0, 2).map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        disabled={uploadingResume}
                        className="button button-secondary"
                        style={{ minHeight: 36, padding: "6px 12px", fontSize: 12 }}
                        onClick={() => void attachResume({ resumeId: r.id })}
                      >
                        Use: {r.title || r.filename || r.original_filename || "Saved resume"}
                      </button>
                    ))}

                    <button
                      type="button"
                      disabled={uploadingResume}
                      className="button button-secondary"
                      style={{ minHeight: 36, padding: "6px 12px", fontSize: 12 }}
                      onClick={() => void handleSkipResume()}
                    >
                      Skip — interview by role
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {callError && (
              <div
                role="alert"
                style={{
                  padding: "10px 14px",
                  borderRadius: 12,
                  background: "rgba(220, 38, 38, 0.88)",
                  color: "#fff",
                  fontSize: 13,
                }}
              >
                {callError}
              </div>
            )}

            {/* Live Subtitle Caption */}
            {(latestRecruiterMessage || interimTranscript) && (
              <div className="lrs-caption-box">
                {interimTranscript ? (
                  <>
                    <div className="lrs-caption-speaker" style={{ color: "#86efac" }}>
                      You (live mic)
                    </div>
                    <div>{interimTranscript}</div>
                  </>
                ) : (
                  <>
                    <div className="lrs-caption-speaker">{persona.name}</div>
                    <div>{latestRecruiterMessage}</div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Collapsible Live Conversation & Text Composer Drawer */}
        {drawerOpen && (
          <aside className="lrs-drawer" aria-label="Live interview transcript">
            <div className="lrs-drawer-header">
              <div>
                <div style={{ fontWeight: 650, fontSize: 14 }}>Live Conversation</div>
                <div style={{ fontSize: 12, color: "var(--ink-2)" }}>
                  Speak naturally or type anytime
                </div>
              </div>
              {detectedRole && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    padding: "3px 8px",
                    borderRadius: 999,
                    background: "var(--surface-2)",
                    border: "1px solid var(--border)",
                    color: "var(--ink-2)",
                  }}
                >
                  {detectedRole}
                </span>
              )}
            </div>

            <div className="lrs-drawer-messages">
              {messages.map((m, idx) => (
                <div
                  key={`${m.role}-${idx}`}
                  className={`lrs-msg ${m.role === "recruiter" ? "is-recruiter" : "is-candidate"}`}
                >
                  <div style={{ fontSize: 10, fontWeight: 700, opacity: 0.78, marginBottom: 3 }}>
                    {m.role === "recruiter" ? persona.name : m.interrupted ? "You (interrupted)" : "You"}
                  </div>
                  <div>{m.text}</div>
                </div>
              ))}
              {recruiterState === "thinking" && (
                <div className="lrs-msg is-recruiter" style={{ opacity: 0.75 }}>
                  {persona.name} is thinking…
                </div>
              )}
              <div ref={drawerEndRef} />
            </div>

            <form className="lrs-drawer-composer" onSubmit={(e) => void handleSendText(e)}>
              <input
                type="text"
                className="lrs-input"
                style={{ minHeight: 38, fontSize: 13 }}
                placeholder={`Reply to ${persona.name} (or speak into mic)...`}
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
              />
              <button
                type="submit"
                disabled={!textDraft.trim() || recruiterState === "thinking"}
                className="button button-primary"
                style={{ minHeight: 38, padding: "0 14px", fontSize: 13 }}
              >
                Send
              </button>
            </form>
          </aside>
        )}
      </div>

      {/* Bottom Call Control Bar */}
      <div className="lrs-controls">
        <button
          type="button"
          className={`lrs-ctrl-btn ${micEnabled ? "is-active" : ""}`}
          onClick={() => {
            const next = !micEnabled;
            setMicEnabled(next);
            micEnabledRef.current = next;
            if (next) {
              if (mic.state !== "active") void mic.enable();
              startVoiceRecognition();
            } else {
              stopVoiceRecognition();
            }
          }}
        >
          <CopilotIcon name="mic" size={16} />
          {micEnabled ? "Mic On" : "Mic Muted"}
        </button>

        <button
          type="button"
          className={`lrs-ctrl-btn ${camera.stream ? "is-active" : ""}`}
          onClick={() => {
            if (camera.stream) camera.stop();
            else void camera.enable();
          }}
        >
          <CopilotIcon name="camera" size={16} />
          {camera.stream ? "Cam On" : "Cam Off"}
        </button>

        <button
          type="button"
          className={`lrs-ctrl-btn ${speakerEnabled ? "is-active" : ""}`}
          onClick={() => {
            const next = !speakerEnabled;
            setSpeakerEnabled(next);
            speakerEnabledRef.current = next;
            if (!next) {
              cancelInterviewSpeech();
              setRecruiterState("listening");
            }
          }}
        >
          <CopilotIcon name="volume" size={16} />
          {speakerEnabled ? "Voice On" : "Voice Muted"}
        </button>

        {isRecruiterSpeaking && (
          <button
            type="button"
            className="lrs-ctrl-btn is-interrupt"
            onClick={handleInterruptRecruiter}
          >
            Interrupt & Speak
          </button>
        )}

        <button
          type="button"
          className={`lrs-ctrl-btn ${showResumeOverlay ? "is-active" : ""}`}
          onClick={() => setShowResumeOverlay((v) => !v)}
        >
          <CopilotIcon name="resume" size={16} />
          {resumeSummary ? "Change Resume" : "Share Resume"}
        </button>

        <button
          type="button"
          className={`lrs-ctrl-btn ${drawerOpen ? "is-active" : ""}`}
          onClick={() => setDrawerOpen((v) => !v)}
        >
          {drawerOpen ? "Hide Chat" : "Show Chat"}
        </button>

        <button
          type="button"
          disabled={savingReport}
          className="lrs-ctrl-btn is-danger"
          onClick={() => void handleEndCallAndDebrief()}
        >
          {savingReport ? "Saving Debrief..." : "End Call & Get Debrief"}
        </button>
      </div>
    </div>
  );
}
