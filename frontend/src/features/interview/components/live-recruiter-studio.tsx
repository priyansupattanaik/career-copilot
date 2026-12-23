import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode, type Ref } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { CopilotIcon } from "@/components/ui/copilot-icons";
import { CrossfadeLabel, PANEL_SPRING_TRANSITION, SPRING_SNAP } from "@/components/ui/motion-system";
import { StateLabelCrossfade } from "@/shared/ui/state-label-crossfade";
import { apiRequest } from "@/shared/lib/client";
import {
  attachLiveRecruiterResume,
  commitLiveInterviewTranscript,
  requestLiveRecruiterTurn,
  type LiveInterviewStage,
  type LiveRecruiterMessage,
  type LiveRecruiterResumeSummary,
} from "../interview.api";
import type { TranscriptTurn } from "../interview.types";
import { InterviewReportList } from "./interview-report-list";
import { PRIVACY_NOTE } from "../presentation";
import {
  cancelInterviewSpeech,
  isInterviewSpeechBusy,
  prewarmInterviewTts,
  speakInterviewLine,
} from "../interview-tts";
import { useInterviewDevice } from "../use-interview-device";
import "../live-recruiter.css";

type RecruiterPersona = {
  id: string;
  name: string;
  shortName: string;
  role: string;
  vibe: string;
  traits: string[];
  still: string;
  listenMp4: string;
  answerMp4: string;
};

const ELENA_PERSONA: RecruiterPersona = {
  id: "elena",
  name: "Elena Vance",
  shortName: "Elena",
  role: "Principal Technical Recruiter & Bar Raiser",
  vibe: "Sharp, witty, zero fluff — probes real ownership, trade-offs, and metrics",
  traits: ["Direct & witty", "Resume-grounded", "Instant cross-talk"],
  still: "/interview/elena/elena-still.webp",
  listenMp4: "/interview/elena/elena-listen.mp4",
  answerMp4: "/interview/elena/elena-answer.mp4",
};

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

function ControlGlyph({ on, onIcon, offIcon }: { on: boolean; onIcon: ReactNode; offIcon: ReactNode }) {
  return (
    <CrossfadeLabel
      value={on ? "on" : "off"}
      items={[
        { id: "on", label: onIcon },
        { id: "off", label: offIcon },
      ]}
    />
  );
}

function CallControlButton({
  className,
  reduced,
  children,
  onClick,
  disabled,
  buttonRef,
  ariaExpanded,
  ariaControls,
}: {
  className: string;
  reduced: boolean | null;
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  ariaExpanded?: boolean;
  ariaControls?: string;
}) {
  return (
    <motion.button
      ref={buttonRef}
      type="button"
      className={className}
      disabled={disabled}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      onClick={onClick}
      whileTap={reduced ? undefined : { scale: 0.98 }}
      transition={reduced ? { duration: 0 } : SPRING_SNAP}
    >
      {children}
    </motion.button>
  );
}

function newMessageId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createMessage(
  role: LiveRecruiterMessage["role"],
  text: string,
  extra?: Partial<LiveRecruiterMessage>,
): LiveRecruiterMessage {
  return { id: newMessageId(), role, text, created_at: new Date().toISOString(), ...extra };
}

const TRAILING_FILLER_RE = /\b(and|because|so|um|uh|like|but|or|well|then|that|with|about|just|basically|actually)\s*$/i;

function isLikelyEchoOfRecruiter(candidateText: string, recruiterText: string): boolean {
  if (!recruiterText) return false;
  const rWords = new Set(
    recruiterText
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
  if (!rWords.size) return false;
  const cWords = candidateText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  if (!cWords.length) return true;
  const overlap = cWords.filter((w) => rWords.has(w)).length;
  return overlap / cWords.length >= 0.6;
}

export function LiveRecruiterStudio() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const prefersReducedMotion = useReducedMotion();

  // Lobby state
  const [targetRoleInput, setTargetRoleInput] = useState<string>(() =>
    (searchParams.get("target_role") || "").slice(0, 200),
  );
  const [inCall, setInCall] = useState<boolean>(false);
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
  const [speakingVideoVisible, setSpeakingVideoVisible] = useState<boolean>(false);
  const [sttNotice, setSttNotice] = useState<string>("");
  const [sendingSoon, setSendingSoon] = useState<boolean>(false);
  const [micLevel, setMicLevel] = useState<number>(0);

  // Devices
  const camera = useInterviewDevice("video");
  const mic = useInterviewDevice("audio");
  const lobbyVideoRef = useRef<HTMLVideoElement | null>(null);
  const listenVideoRef = useRef<HTMLVideoElement | null>(null);
  const answerVideoRef = useRef<HTMLVideoElement | null>(null);
  const answerPauseTimerRef = useRef<number | null>(null);
  const syncRafRef = useRef<number | null>(null);
  const sttFinalAtRef = useRef<number | null>(null);
  const latestRecruiterTextRef = useRef<string>("");
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatTrigger = useRef<HTMLButtonElement>(null);
  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    chatTrigger.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!inCall || !drawerOpen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) closeDrawer();
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [inCall, drawerOpen, closeDrawer]);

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
  const callStartedAtRef = useRef<string | null>(null);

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

  const persona = ELENA_PERSONA;

  // Load saved resumes and prewarm TTS + video assets on mount. No interview media is stored.
  useEffect(() => {
    let active = true;
    prewarmInterviewTts();
    void apiRequest<SavedResumeOption[]>("/resumes")
      .then((rows) => {
        if (active && Array.isArray(rows)) setSavedResumes(rows);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Preload answer video once in-call so speaking switch has zero buffering stall
  useEffect(() => {
    if (!inCall) return;
    const answerEl = answerVideoRef.current;
    if (answerEl && answerEl.readyState < 3) {
      try {
        answerEl.load();
      } catch {
        /* ignore */
      }
    }
  }, [inCall]);

  // Real Web Audio AnalyserNode mic activity meter (5 live voice bars)
  useEffect(() => {
    if (!inCall || !micEnabled || !mic.stream) {
      setMicLevel(0);
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    let rafId = 0;
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(mic.stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        setMicLevel(Math.min(1, rms * 6));
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    } catch {
      /* ignore Web Audio errors */
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (ctx) void ctx.close().catch(() => undefined);
      setMicLevel(0);
    };
  }, [inCall, micEnabled, mic.stream]);

  // Fade back to listen loop first, then pause answer loop after 220ms fade finishes
  const hideSpeakingVideo = useCallback(() => {
    setSpeakingVideoVisible(false);
    if (answerPauseTimerRef.current) window.clearTimeout(answerPauseTimerRef.current);
    answerPauseTimerRef.current = window.setTimeout(() => {
      try {
        answerVideoRef.current?.pause();
      } catch {
        /* ignore */
      }
      answerPauseTimerRef.current = null;
    }, 220);
  }, []);

  // Hard sync watchdog: never let Elena's lips move when audio isn't actively playing
  useEffect(() => {
    if (!inCall || recruiterState !== "speaking") return;
    const graceStarted = performance.now();
    const watch = () => {
      if (recruiterStateRef.current !== "speaking") return;
      if (performance.now() - graceStarted > 350 && !isInterviewSpeechBusy()) {
        hideSpeakingVideo();
        setRecruiterState("listening");
        return;
      }
      syncRafRef.current = window.requestAnimationFrame(watch);
    };
    syncRafRef.current = window.requestAnimationFrame(watch);
    return () => {
      if (syncRafRef.current) {
        window.cancelAnimationFrame(syncRafRef.current);
        syncRafRef.current = null;
      }
    };
  }, [inCall, recruiterState, hideSpeakingVideo]);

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
      if (answerPauseTimerRef.current) window.clearTimeout(answerPauseTimerRef.current);
      if (syncRafRef.current) window.cancelAnimationFrame(syncRafRef.current);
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
    setSendingSoon(false);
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
    if (!rec) {
      setSttNotice("Live voice recognition isn't supported in this browser — use the text box below.");
      return;
    }
    setSttNotice("");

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

      // Echo-safe barge-in: require >= 3 words and low overlap with Elena's current sentence
      if (recruiterStateRef.current === "speaking") {
        const wordCount = combined.split(/\s+/).length;
        if (wordCount < 3 || isLikelyEchoOfRecruiter(combined, latestRecruiterTextRef.current)) {
          return;
        }
        cancelInterviewSpeech();
        ttsAbortRef.current?.abort();
        hideSpeakingVideo();
        interruptedNextRef.current = true;
        setRecruiterState("listening");
      }

      const hasFinalOnly = Boolean(finalChunk && !interimChunk);
      if (hasFinalOnly) sttFinalAtRef.current = performance.now();

      setUserIsSpeaking(true);
      setInterimTranscript(combined);
      pendingVoiceTextRef.current = combined;
      setSendingSoon(true);

      const isMidThought = TRAILING_FILLER_RE.test(combined);
      const waitMs = isMidThought ? 2200 : hasFinalOnly ? 1300 : 1550;

      if (silenceTimerRef.current) window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = window.setTimeout(() => {
        const toSend = pendingVoiceTextRef.current.trim();
        pendingVoiceTextRef.current = "";
        setInterimTranscript("");
        setUserIsSpeaking(false);
        setSendingSoon(false);
        if (toSend && !sendingTurnRef.current) {
          const sttFinalToSubmitMs = sttFinalAtRef.current
            ? Math.round(performance.now() - sttFinalAtRef.current)
            : 0;
          console.debug("[live-recruiter] timing", { stt_final_to_submit_ms: sttFinalToSubmitMs });
          sttFinalAtRef.current = null;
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
      }, waitMs);
    };

    rec.onerror = (ev) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        setMicEnabled(false);
        setSttNotice("Microphone permission denied — allow mic access or reply using the text box.");
      } else if (ev.error === "audio-capture") {
        setSttNotice("No microphone detected — check your audio input device or type your answer.");
      } else if (ev.error === "network") {
        setSttNotice("Voice recognition hit a network blip — retrying automatically.");
      }
      // Transient "no-speech" / "aborted" silently auto-restart in onend
    };

    rec.onend = () => {
      recognitionRef.current = null;
      setUserIsSpeaking(false);
      setSendingSoon(false);
      // Auto-restart hands-free listening while in call and mic is on
      if (inCallRef.current && micEnabledRef.current && !sendingTurnRef.current) {
        window.setTimeout(() => {
          if (inCallRef.current && micEnabledRef.current && !recognitionRef.current && !sendingTurnRef.current) {
            startVoiceRecognition();
          }
        }, 160);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
    }
  }, [hideSpeakingVideo]);

  const flushVoiceAnswerNow = useCallback(() => {
    const toSend = pendingVoiceTextRef.current.trim();
    if (!toSend || sendingTurnRef.current) return;
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    pendingVoiceTextRef.current = "";
    setInterimTranscript("");
    setUserIsSpeaking(false);
    setSendingSoon(false);
    const wasInterrupted = interruptedNextRef.current;
    interruptedNextRef.current = false;
    try {
      recognitionRef.current?.stop();
    } catch {
      /* ignore */
    }
    recognitionRef.current = null;
    void submitCandidateTurnRef.current(toSend, { interrupted: wasInterrupted });
  }, []);

  const speakRecruiterReply = useCallback(
    async (text: string) => {
      latestRecruiterTextRef.current = text;
      if (!speakerEnabledRef.current) {
        hideSpeakingVideo();
        setRecruiterState("listening");
        startVoiceRecognition();
        return;
      }
      cancelInterviewSpeech();
      ttsAbortRef.current?.abort();
      const ctrl = new AbortController();
      ttsAbortRef.current = ctrl;
      // Keep recruiterState in "thinking" until audio.onplaying actually fires!
      setRecruiterState("thinking");

      // Keep hands-free recognition running during speech for echo-safe barge-in
      if (micEnabledRef.current && !recognitionRef.current) {
        startVoiceRecognition();
      }

      try {
        await speakInterviewLine(text, {
          kind: "question",
          signal: ctrl.signal,
          onTiming: ({ ttsFirstByteMs, provider }) => {
            console.debug("[live-recruiter] timing", { tts_first_byte_ms: ttsFirstByteMs, tts_provider: provider });
          },
          onBuffering: (buffering) => {
            if (ctrl.signal.aborted) return;
            if (buffering) {
              hideSpeakingVideo();
              setRecruiterState("thinking");
            }
          },
          onPause: () => {
            if (ctrl.signal.aborted) return;
            hideSpeakingVideo();
            setRecruiterState("listening");
          },
          onStart: () => {
            if (ctrl.signal.aborted) return;
            const syncStart = performance.now();
            if (answerPauseTimerRef.current) {
              window.clearTimeout(answerPauseTimerRef.current);
              answerPauseTimerRef.current = null;
            }
            const answerEl = answerVideoRef.current;
            if (answerEl) {
              try {
                answerEl.currentTime = 0;
              } catch {
                /* ignore */
              }
              void answerEl
                .play()
                .catch(() => undefined)
                .finally(() => {
                  if (ctrl.signal.aborted) return;
                  setSpeakingVideoVisible(true);
                  setRecruiterState("speaking");
                  console.debug("[live-recruiter] timing", {
                    audio_to_video_sync_ms: Math.round(performance.now() - syncStart),
                  });
                });
            } else {
              setSpeakingVideoVisible(true);
              setRecruiterState("speaking");
            }
          },
        });
      } catch {
        /* fallback silently to captions */
      } finally {
        if (!ctrl.signal.aborted && inCallRef.current) {
          hideSpeakingVideo();
          setRecruiterState("listening");
          if (micEnabledRef.current && !recognitionRef.current) {
            startVoiceRecognition();
          }
        }
      }
    },
    [hideSpeakingVideo, startVoiceRecognition],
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
        const msg = createMessage("candidate", opts.userMessage, {
          interrupted: Boolean(opts.interrupted),
        });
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

        const recruiterMsg = createMessage("recruiter", res.reply);
        setMessages((prev) => [...prev, recruiterMsg]);
        setStage(res.next_stage);
        if (res.detected_role) setDetectedRole(res.detected_role);
        if (res.request_resume_ui && !activeResumeText && !activeSkipped) {
          setShowResumeOverlay(true);
        } else if (activeResumeText || activeSkipped) {
          setShowResumeOverlay(false);
        }

        if (res.llm_turn_ms != null) {
          console.debug("[live-recruiter] timing", { llm_turn_ms: res.llm_turn_ms, provider: res.provider });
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
    callStartedAtRef.current = new Date().toISOString();
    setInCall(true);
    inCallRef.current = true;
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
      document.querySelector('.workbench-main')?.scrollTo({ top: 0, behavior: 'auto' });
      if (window.innerWidth <= 900) setDrawerOpen(false);
    }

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
    hideSpeakingVideo();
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
    // Stop webcam and microphone tracks; only the text transcript is kept.
    camera.stop();
    mic.stop();

    const endedAt = new Date().toISOString();
    const startedAt = callStartedAtRef.current || endedAt;
    const candidateName = (resumeSummaryRef.current?.full_name || "Candidate").trim() || "Candidate";
    const transcript: TranscriptTurn[] = messagesRef.current
      .filter((msg) => msg.text.trim())
      .map((msg, idx) => ({
        id: msg.id || `turn-${idx + 1}`,
        speaker: msg.role,
        speaker_name: msg.role === "recruiter" ? persona.name : candidateName,
        text: msg.text.trim(),
        timestamp: msg.created_at || startedAt,
      }));

    const hasCandidateTurn = transcript.some((turn) => turn.speaker === "candidate");
    if (!hasCandidateTurn) {
      callStartedAtRef.current = null;
      setInCall(false);
      inCallRef.current = false;
      return;
    }

    const computedSeconds = Math.max(
      0,
      Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000),
    );
    const durationSeconds = computedSeconds > 0 ? computedSeconds : callSeconds;

    setSavingReport(true);
    setCallError("");
    try {
      const committed = await commitLiveInterviewTranscript({
        session: {
          mode: "mixed",
          target_role: (detectedRoleRef.current || targetRoleInput || resumeSummaryRef.current?.current_role || "Software Engineer").trim(),
          topic: resumeSummaryRef.current?.filename
            ? `Resume Interview (${resumeSummaryRef.current.filename})`
            : "Live AI Recruiter Call",
          interviewer_name: persona.name,
        },
        started_at: startedAt,
        ended_at: endedAt,
        duration_seconds: durationSeconds,
        transcript,
        resume_summary: resumeSummaryRef.current,
      });
      const sessionId = committed?.session?.id || committed?.id;
      callStartedAtRef.current = null;
      setInCall(false);
      inCallRef.current = false;
      if (sessionId) {
        navigate(`/mock-interview/report/${sessionId}`);
      }
    } catch (err) {
      // Keep the call screen open so the transcript can be retried instead of lost.
      setCallError((err as Error)?.message || "Could not save your transcript and report. Try End Call again.");
    } finally {
      setSavingReport(false);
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
            <h1 className="lrs-title">Live Interview with Elena Vance</h1>
            <p className="lrs-subtitle">
              Hop on a realistic two-way video call. Elena greets you naturally, asks for your resume right in the call, and talks back and forth with real follow-ups and cross-talk.
            </p>
            <p className="lrs-privacy-note" role="note">
              {PRIVACY_NOTE}
            </p>
          </div>
          <div className="lrs-header-actions">
            <Link className="wb-button wb-button-secondary" to="/mock-interview/reports">
              View Interview Reports
            </Link>
            <Link className="wb-button wb-button-secondary" to="/mock-interview">
              Back to Mock Interview
            </Link>
          </div>
        </div>

        <div className="lrs-lobby-grid">
          {/* Left: Elena Vance Spotlight */}
          <div className="lrs-card lrs-spotlight-card">
            <div className="lrs-spotlight-media">
              <video
                autoPlay
                loop
                muted
                playsInline
                preload="auto"
                poster={persona.still}
                className="lrs-spotlight-video"
              >
                <source src={persona.listenMp4} type="video/mp4" />
              </video>
              {/* Preload speaking clip silently in lobby so call starts with zero lag */}
              <video
                preload="auto"
                muted
                playsInline
                aria-hidden="true"
                style={{ position: "absolute", width: 0, height: 0, opacity: 0, pointerEvents: "none" }}
              >
                <source src={persona.answerMp4} type="video/mp4" />
              </video>
              <div className="lrs-spotlight-scrim" />
              <span className="lrs-spotlight-badge">
                <span className="lrs-live-dot" />
                Online • Ready for live call
              </span>
              <div className="lrs-spotlight-caption">
                <div className="lrs-spotlight-name">{persona.name}</div>
                <div className="lrs-spotlight-role">{persona.role}</div>
              </div>
            </div>

            <div className="lrs-spotlight-body">
              <p className="lrs-spotlight-vibe">{persona.vibe}.</p>
              <div className="lrs-trait-row">
                {persona.traits.map((trait) => (
                  <span key={trait} className="lrs-trait-chip">{trait}</span>
                ))}
              </div>
              <div className="lrs-steps-strip">
                <span><strong>1.</strong> Natural intro</span>
                <span><strong>2.</strong> Drop resume live</span>
                <span><strong>3.</strong> Fast back-and-forth</span>
              </div>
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

        {/* Past interview reports preview */}
        <div className="lrs-card">
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>Past Interview Reports</h2>
          <div style={{ marginTop: 12 }}>
            <InterviewReportList limit={3} showViewAll />
          </div>
        </div>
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
          {/* Both Elena loops stay mounted. Opacity (and a 0.985 scale) crossfades; neither unmounts mid-fade. */}
          <video
            ref={listenVideoRef}
            key={`${persona.id}-listen`}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            poster={persona.still}
            className={`lrs-recruiter-video${speakingVideoVisible ? "" : " is-front"}`}
          >
            <source src={persona.listenMp4} type="video/mp4" />
          </video>
          <video
            ref={answerVideoRef}
            key={`${persona.id}-answer`}
            loop
            muted
            playsInline
            preload="auto"
            poster={persona.still}
            className={`lrs-recruiter-video${speakingVideoVisible ? " is-front" : ""}`}
          >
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
              <span className={`lrs-pill ${recruiterState === "speaking" ? "is-speaking-pill" : ""}`}>
                <span className={`lrs-eq${recruiterState === "speaking" ? " is-on" : ""}`} aria-hidden="true">
                  <i /><i /><i />
                </span>
                <StateLabelCrossfade
                  value={recruiterState === "speaking" ? "Speaking" : recruiterState === "thinking" ? "Thinking..." : "Listening"}
                  options={["Speaking", "Thinking...", "Listening"]}
                />
              </span>
              <span className="lrs-pill">{stageLabel}</span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {resumeSummary && (
                <span className="lrs-pill" style={{ borderColor: "rgba(34, 197, 94, 0.45)" }}>
                  Resume: {resumeSummary.filename}
                </span>
              )}
              <span className="lrs-pill lrs-call-time">{formatCallTime(callSeconds)}</span>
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
              You{" "}
              <StateLabelCrossfade
                value={userIsSpeaking ? "• Speaking" : micEnabled ? "• Mic on" : "• Muted"}
                options={["• Speaking", "• Mic on", "• Muted"]}
              />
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
                  transition={prefersReducedMotion ? { duration: 0 } : PANEL_SPRING_TRANSITION}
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

            {sttNotice && (
              <div
                role="status"
                style={{
                  padding: "8px 12px",
                  borderRadius: 10,
                  background: "rgba(30, 41, 59, 0.9)",
                  border: "1px solid rgba(148, 163, 184, 0.35)",
                  color: "#e2e8f0",
                  fontSize: 12,
                }}
              >
                {sttNotice}
              </div>
            )}

            {/* Live Subtitle Caption */}
            {(latestRecruiterMessage || interimTranscript) && (
              <div className="lrs-caption-box">
                {interimTranscript ? (
                  <>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                      <div className="lrs-caption-speaker" style={{ color: "#86efac", display: "flex", alignItems: "center", gap: 8 }}>
                        <span>You (live mic{sendingSoon ? " • Sending in ~1s" : ""})</span>
                        <span className="lrs-mic-meter" aria-hidden="true">
                          {[0.45, 0.75, 1, 0.7, 0.45].map((scale, i) => (
                            <i key={i} style={{ height: `${Math.max(3, Math.round(micLevel * 14 * scale))}px` }} />
                          ))}
                        </span>
                      </div>
                      <CallControlButton className="lrs-send-now-btn" reduced={prefersReducedMotion} onClick={flushVoiceAnswerNow}>
                        Send Answer
                      </CallControlButton>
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
          <aside id="interview-chat" className="lrs-drawer" aria-label="Live interview transcript">
            <div className="lrs-drawer-header">
              <button type="button" className="lrs-drawer-mobile-close" onClick={closeDrawer} aria-label="Close chat">
                &times;
              </button>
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
                aria-label="Interview reply"
                placeholder={`Reply to ${persona.name} (or speak into mic)...`}
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
              />
              <motion.button
                type="submit"
                disabled={!textDraft.trim() || recruiterState === "thinking"}
                className="button button-primary"
                style={{ minHeight: 44, padding: "0 14px", fontSize: 13, touchAction: "manipulation" }}
                whileTap={prefersReducedMotion || !textDraft.trim() || recruiterState === "thinking" ? undefined : { scale: 0.98 }}
                transition={prefersReducedMotion ? { duration: 0 } : SPRING_SNAP}
              >
                Send
              </motion.button>
            </form>
          </aside>
        )}
      </div>

      {/* Bottom Call Control Bar */}
      <div className="lrs-controls">
        <CallControlButton
          className={`lrs-ctrl-btn ${micEnabled ? "is-active" : ""}`}
          reduced={prefersReducedMotion}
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
          <ControlGlyph
            on={micEnabled}
            onIcon={<CopilotIcon name="mic" size={16} active />}
            offIcon={<CopilotIcon name="mic" size={16} />}
          />
          <StateLabelCrossfade value={micEnabled ? "Mic On" : "Mic Muted"} options={["Mic On", "Mic Muted"]} />
        </CallControlButton>

        <CallControlButton
          className={`lrs-ctrl-btn ${camera.stream ? "is-active" : ""}`}
          reduced={prefersReducedMotion}
          onClick={() => {
            if (camera.stream) camera.stop();
            else void camera.enable();
          }}
        >
          <ControlGlyph
            on={Boolean(camera.stream)}
            onIcon={<CopilotIcon name="camera" size={16} active />}
            offIcon={<CopilotIcon name="camera" size={16} />}
          />
          <StateLabelCrossfade value={camera.stream ? "Cam On" : "Cam Off"} options={["Cam On", "Cam Off"]} />
        </CallControlButton>

        <CallControlButton
          className={`lrs-ctrl-btn ${speakerEnabled ? "is-active" : ""}`}
          reduced={prefersReducedMotion}
          onClick={() => {
            const next = !speakerEnabled;
            setSpeakerEnabled(next);
            speakerEnabledRef.current = next;
            if (!next) {
              cancelInterviewSpeech();
              hideSpeakingVideo();
              setRecruiterState("listening");
            }
          }}
        >
          <ControlGlyph
            on={speakerEnabled}
            onIcon={<CopilotIcon name="volume" size={16} active />}
            offIcon={<CopilotIcon name="volume" size={16} />}
          />
          <StateLabelCrossfade value={speakerEnabled ? "Voice On" : "Voice Muted"} options={["Voice On", "Voice Muted"]} />
        </CallControlButton>

        {isRecruiterSpeaking && (
          <CallControlButton className="lrs-ctrl-btn is-interrupt" reduced={prefersReducedMotion} onClick={handleInterruptRecruiter}>
            Interrupt & Speak
          </CallControlButton>
        )}

        <CallControlButton
          className={`lrs-ctrl-btn ${showResumeOverlay ? "is-active" : ""}`}
          reduced={prefersReducedMotion}
          onClick={() => setShowResumeOverlay((v) => !v)}
        >
          <CopilotIcon name="resume" size={16} />
          <StateLabelCrossfade value={resumeSummary ? "Change Resume" : "Share Resume"} options={["Share Resume", "Change Resume"]} />
        </CallControlButton>

        <CallControlButton
          className={`lrs-ctrl-btn ${drawerOpen ? "is-active" : ""}`}
          reduced={prefersReducedMotion}
          buttonRef={chatTrigger}
          ariaExpanded={drawerOpen}
          ariaControls={drawerOpen ? "interview-chat" : undefined}
          onClick={() => setDrawerOpen((v) => !v)}
        >
          <StateLabelCrossfade value={drawerOpen ? "Hide Chat" : "Show Chat"} options={["Show Chat", "Hide Chat"]} />
        </CallControlButton>

        <CallControlButton
          disabled={savingReport}
          className="lrs-ctrl-btn is-danger"
          reduced={prefersReducedMotion}
          onClick={() => void handleEndCallAndDebrief()}
        >
          <StateLabelCrossfade value={savingReport ? "Saving Debrief..." : "End Call & Get Debrief"} options={["End Call & Get Debrief", "Saving Debrief..."]} />
        </CallControlButton>
      </div>
    </div>
  );
}
