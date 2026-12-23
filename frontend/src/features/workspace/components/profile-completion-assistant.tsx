import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { completionFromBootstrap, useWorkspaceBootstrap } from "@/features/workspace/bootstrap-context";
import { notifyProfileUpdated } from "@/features/profile/model/profile-completion";
import { apiRequest } from "@/shared/lib/client";
import { isDemoSession } from "@/features/auth/demo-session";

type FieldKey =
  | "full_name"
  | "current_role"
  | "headline"
  | "location"
  | "years_experience"
  | "bio"
  | "skills"
  | "links";

interface MissingStep {
  key: FieldKey;
  prompt: string;
  placeholder: string;
  aiRewriteAllowed: boolean;
  multiline?: boolean;
}

interface ChatMessage {
  id: string;
  sender: "bot" | "user";
  text: string;
}

interface NudgeStorage {
  date: string;
  count: number;
  lastShownAt: number;
  nextDueAt: number;
  dismissedSelf?: boolean;
}

const NUDGE_STORAGE_KEY = "cc-profile-nudge-v1";
const MAX_DAILY_NUDGES = 3;

function todayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function randomIntervalMs(): number {
  // Random interval between 2.5 hours and 4.5 hours (2-3 nudges per day)
  const minMs = 2.5 * 60 * 60 * 1000;
  const maxMs = 4.5 * 60 * 60 * 1000;
  return Math.floor(minMs + Math.random() * (maxMs - minMs));
}

function readNudgeState(): NudgeStorage {
  const today = todayKey();
  try {
    const raw = window.localStorage.getItem(NUDGE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as NudgeStorage;
      if (parsed.date === today) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return { date: today, count: 0, lastShownAt: 0, nextDueAt: 0 };
}

function writeNudgeState(next: NudgeStorage) {
  try {
    window.localStorage.setItem(NUDGE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function polishTextLocally(field: FieldKey, raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) return cleaned;
  const cap = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  if (field === "headline") {
    return cap.endsWith(".") ? cap.slice(0, -1) : cap;
  }
  if (field === "current_role") {
    return cleaned
      .split(" ")
      .map((w) => (w.length <= 2 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(" ");
  }
  // Bio polish: ensure crisp sentence structure without inventing any facts
  const withPeriod = /[.!?]$/.test(cap) ? cap : `${cap}.`;
  return withPeriod.replace(/\bi\b/g, "I");
}

function buildMissingSteps(profile: Record<string, unknown> | null | undefined, missingKeys: Set<string>): MissingStep[] {
  const steps: MissingStep[] = [];
  const p = profile || {};

  const isBlank = (k: string) => !String(p[k] ?? "").trim();

  if (missingKeys.has("full_name") || isBlank("full_name")) {
    steps.push({
      key: "full_name",
      prompt: "What's your full name as you'd like it shown on your profile?",
      placeholder: "e.g., Priya Sharma",
      aiRewriteAllowed: false,
    });
  }
  if (missingKeys.has("current_role") || isBlank("current_role")) {
    steps.push({
      key: "current_role",
      prompt: "What's your current or target role?",
      placeholder: "e.g., Backend Software Engineer",
      aiRewriteAllowed: true,
    });
  }
  if (missingKeys.has("headline") || isBlank("headline")) {
    steps.push({
      key: "headline",
      prompt: "Write a short one-line headline summarizing what you build or focus on.",
      placeholder: "e.g., Full-stack engineer building Python & React web apps",
      aiRewriteAllowed: true,
    });
  }
  if (missingKeys.has("location") || isBlank("location")) {
    steps.push({
      key: "location",
      prompt: "Where are you based? (City, Country or Remote)",
      placeholder: "e.g., Bengaluru, India",
      aiRewriteAllowed: false,
    });
  }
  if (missingKeys.has("years_experience") || p["years_experience"] == null || p["years_experience"] === "") {
    steps.push({
      key: "years_experience",
      prompt: "How many years of work experience do you have? (Enter 0 for entry-level / student)",
      placeholder: "e.g., 2",
      aiRewriteAllowed: false,
    });
  }
  if (missingKeys.has("bio") || isBlank("bio")) {
    steps.push({
      key: "bio",
      prompt: "Add a brief summary about your background and what roles you're aiming for.",
      placeholder: "Write 2-3 sentences about your experience and goals…",
      aiRewriteAllowed: true,
      multiline: true,
    });
  }
  if (missingKeys.has("skills")) {
    steps.push({
      key: "skills",
      prompt: "List a few of your core skills separated by commas.",
      placeholder: "e.g., Python, FastAPI, React, PostgreSQL",
      aiRewriteAllowed: false,
    });
  }
  if (missingKeys.has("links")) {
    steps.push({
      key: "links",
      prompt: "Share a LinkedIn, GitHub, or portfolio link to complete your profile.",
      placeholder: "https://linkedin.com/in/your-handle",
      aiRewriteAllowed: false,
    });
  }

  return steps;
}

export function ProfileCompletionAssistant() {
  const { data: bootstrap, refresh } = useWorkspaceBootstrap();
  const navigate = useNavigate();

  const [toastOpen, setToastOpen] = useState(false);
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : document.getElementById("profile-reminder-slot"),
  );
  const stableCompletion = useRef<number | null>(null);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 861px) and (min-height: 480px)");
    const placeReminder = () => setHeaderSlot(
      desktop.matches ? document.getElementById("profile-reminder-slot") : null,
    );
    placeReminder();
    desktop.addEventListener("change", placeReminder);
    return () => desktop.removeEventListener("change", placeReminder);
  }, []);
  const [chatOpen, setChatOpen] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [draft, setDraft] = useState("");
  const [previousDraft, setPreviousDraft] = useState<string | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [done, setDone] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);

  const profileObj = bootstrap?.profile as Record<string, unknown> | undefined;
  const completionPct = useMemo(() => {
    if (!bootstrap?.profile && !bootstrap?.workspace) return stableCompletion.current;
    const { completion } = completionFromBootstrap(bootstrap);
    stableCompletion.current = completion;
    return completion;
  }, [bootstrap]);

  const missingKeySet = useMemo(() => {
    const keys = new Set<string>();
    const rawMissing =
      (profileObj?.profile_missing as Array<{ key?: string }> | undefined) ??
      ((profileObj?.profile_completion_details as { missing?: Array<{ key?: string }> } | undefined)?.missing) ??
      [];
    for (const item of rawMissing) {
      if (item?.key) keys.add(String(item.key));
    }
    return keys;
  }, [profileObj]);

  const steps = useMemo(
    () => buildMissingSteps(profileObj, missingKeySet),
    [profileObj, missingKeySet],
  );

  const isIncomplete = completionPct !== null && completionPct < 100;

  // Keep the floating reminder clear of touch scrolling and form entry.
  useEffect(() => {
    if (!toastOpen) return;
    const hide = () => setToastOpen(false);
    const onFocus = () => {
      if (document.activeElement?.matches("input, textarea, select, [contenteditable=true]")) hide();
    };
    onFocus();
    document.addEventListener("focusin", onFocus);
    document.addEventListener("touchmove", hide, { passive: true });
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("touchmove", hide);
    };
  }, [toastOpen]);

  // Schedule login toast + 2-3x/day randomized reminder
  useEffect(() => {
    if (completionPct !== null && completionPct >= 100) setToastOpen(false);
    if (!isIncomplete || chatOpen) return;

    const checkAndShow = () => {
      const state = readNudgeState();
      if (state.dismissedSelf || state.count >= MAX_DAILY_NUDGES) return;
      const now = Date.now();
      if (state.count === 0 || now >= state.nextDueAt) {
        setToastOpen(true);
        writeNudgeState({
          date: todayKey(),
          count: state.count + 1,
          lastShownAt: now,
          nextDueAt: now + randomIntervalMs(),
        });
      }
    };

    const initialTimer = window.setTimeout(checkAndShow, 1800);
    const periodicTimer = window.setInterval(checkAndShow, 15 * 60 * 1000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(periodicTimer);
    };
  }, [chatOpen, completionPct, isIncomplete]);

  const location = useLocation();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setChatOpen(false);
  }, [location]);

  useEffect(() => {
    if (!chatOpen) return;
    const trigger = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setChatOpen(false);
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [chatOpen]);

  // Allow opening assistant from anywhere via custom event
  useEffect(() => {
    const onOpen = () => openChat();
    window.addEventListener("career-copilot:open-profile-assistant", onOpen);
    return () => window.removeEventListener("career-copilot:open-profile-assistant", onOpen);
  });

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, chatOpen]);

  function openChat() {
    setToastOpen(false);
    setChatOpen(true);
    setStepIdx(0);
    setDraft("");
    setPreviousDraft(null);
    setErrorText("");
    setDone(steps.length === 0);
    if (steps.length > 0) {
      setMessages([
        {
          id: "intro",
          sender: "bot",
          text: `Your profile is ${completionPct}% complete. Let's fill the remaining ${steps.length} ${steps.length === 1 ? "item" : "items"} together—you can stop anytime.`,
        },
        {
          id: `q-0-${steps[0].key}`,
          sender: "bot",
          text: steps[0].prompt,
        },
      ]);
    } else {
      setMessages([
        {
          id: "done-init",
          sender: "bot",
          text: "Your profile is already looking complete! You can fine-tune anything anytime in Profile settings.",
        },
      ]);
    }
  }

  function dismissToastLater() {
    setToastOpen(false);
  }

  function handleDoItMyself(goToProfile = false) {
    const state = readNudgeState();
    writeNudgeState({ ...state, dismissedSelf: true });
    setChatOpen(false);
    setToastOpen(false);
    if (goToProfile) {
      navigate("/settings/profile");
    }
  }

  const currentStep = steps[stepIdx];

  async function handleRewriteWithAi() {
    if (!currentStep || !currentStep.aiRewriteAllowed || !draft.trim() || rewriting) return;
    setErrorText("");
    setRewriting(true);
    const original = draft;
    try {
      let rewritten = "";
      if (isDemoSession()) {
        rewritten = polishTextLocally(currentStep.key, original);
      } else {
        const res = await apiRequest<{ rewritten?: string }>("/profile/rewrite-field", {
          method: "POST",
          body: JSON.stringify({
            field: currentStep.key,
            text: original,
            context: {
              current_role: profileObj?.current_role || "",
              full_name: profileObj?.full_name || "",
            },
          }),
        });
        rewritten = (res?.rewritten || "").trim() || polishTextLocally(currentStep.key, original);
      }
      setPreviousDraft(original);
      setDraft(rewritten);
    } catch {
      const fallback = polishTextLocally(currentStep.key, original);
      setPreviousDraft(original);
      setDraft(fallback);
    } finally {
      setRewriting(false);
    }
  }

  function handleRollbackRewrite() {
    if (previousDraft === null) return;
    setDraft(previousDraft);
    setPreviousDraft(null);
  }

  function advanceToNext(skipped = false) {
    const nextIdx = stepIdx + 1;
    setDraft("");
    setPreviousDraft(null);
    setErrorText("");
    if (nextIdx >= steps.length) {
      setDone(true);
      setMessages((prev) => [
        ...prev,
        {
          id: `complete-${Date.now()}`,
          sender: "bot",
          text: skipped
            ? "All set! Your saved answers are updated—you can finish anything else anytime in Profile settings."
            : "Nice work! Your profile is updated for better job matches and interviews.",
        },
      ]);
      return;
    }
    setStepIdx(nextIdx);
    setMessages((prev) => [
      ...prev,
      {
        id: `q-${nextIdx}-${steps[nextIdx].key}`,
        sender: "bot",
        text: steps[nextIdx].prompt,
      },
    ]);
  }

  async function handleSaveAnswer() {
    if (!currentStep || saving) return;
    const value = draft.trim();
    if (!value) {
      setErrorText("Enter a response or skip this question.");
      return;
    }

    if (currentStep.key === "years_experience") {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0 || n > 60) {
        setErrorText("Enter a valid number of years (0–60).");
        return;
      }
    }

    setSaving(true);
    setErrorText("");
    try {
      if (!isDemoSession()) {
        if (currentStep.key === "skills") {
          const skillList = value
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 12);
          for (const skillName of skillList) {
            await apiRequest("/profile/skills", {
              method: "POST",
              body: JSON.stringify({ name: skillName }),
            }).catch(() => undefined);
          }
        } else if (currentStep.key === "links") {
          const url = /^https?:\/\//i.test(value) ? value : `https://${value}`;
          const linkType = url.includes("linkedin")
            ? "linkedin"
            : url.includes("github")
              ? "github"
              : "portfolio";
          await apiRequest("/profile/links", {
            method: "POST",
            body: JSON.stringify({ link_type: linkType, url, label: linkType }),
          });
        } else {
          const payload: Record<string, unknown> = {};
          if (currentStep.key === "years_experience") {
            payload.years_experience = Number(value);
          } else {
            payload[currentStep.key] = value;
          }
          await apiRequest("/profile", {
            method: "PATCH",
            body: JSON.stringify(payload),
          });
        }
        notifyProfileUpdated();
        void refresh();
      }

      setMessages((prev) => [
        ...prev,
        { id: `u-${Date.now()}`, sender: "user", text: value },
      ]);
      advanceToNext(false);
    } catch (err) {
      setErrorText((err as Error)?.message || "Could not save that field right now. Try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!toastOpen && !chatOpen) return null;

  const reminder = toastOpen && !chatOpen && isIncomplete ? (
    <aside className="cc-profile-toast" role="status" aria-live="polite" aria-label="Complete your profile reminder">
      <button type="button" className="cc-profile-reminder-action" onClick={openChat}>
        <strong>Profile {completionPct}% complete</strong>
        <span>Quick fill</span>
      </button>
      <button type="button" className="cc-profile-toast-close" onClick={dismissToastLater} aria-label="Dismiss reminder">
        <CopilotIcon name="close" size={15} />
      </button>
    </aside>
  ) : null;

  return (
    <>
      {headerSlot ? createPortal(reminder, headerSlot) : reminder}

      {chatOpen ? (
        <section className="cc-profile-chat" role="dialog" aria-label="Profile completion assistant">
          <header className="cc-profile-chat-head">
            <div className="cc-profile-chat-head-meta">
              <strong>Profile Assistant</strong>
              <small>
                {done
                  ? "Saved to your profile"
                  : `Step ${Math.min(stepIdx + 1, steps.length)} of ${steps.length} · Only missing details`}
              </small>
            </div>
            <button
              type="button"
              className="cc-profile-toast-close"
              onClick={() => setChatOpen(false)}
              ref={closeRef}
              aria-label="Close profile assistant"
            >
              <CopilotIcon name="close" size={16} />
            </button>
          </header>

          <div ref={listRef} className="cc-profile-chat-messages">
            {messages.map((msg) => (
              <div key={msg.id} className={`cc-chat-bubble ${msg.sender === "user" ? "is-user" : "is-bot"}`}>
                {msg.text}
              </div>
            ))}
          </div>

          <div className="cc-profile-chat-composer">
            {!done && currentStep ? (
              <>
                {currentStep.aiRewriteAllowed ? (
                  <div className="cc-profile-chat-ai-row">
                    <button
                      type="button"
                      className="cc-chat-ai-btn"
                      onClick={() => void handleRewriteWithAi()}
                      disabled={rewriting || !draft.trim()}
                    >
                      {rewriting ? "Rewriting…" : "✦ Rewrite with AI"}
                    </button>
                    {previousDraft !== null ? (
                      <button
                        type="button"
                        className="cc-chat-rollback-btn"
                        onClick={handleRollbackRewrite}
                      >
                        ↩ Roll back
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {errorText ? (
                  <p role="alert" style={{ margin: 0, fontSize: "12px", color: "#f87171" }}>
                    {errorText}
                  </p>
                ) : null}

                <div className="cc-chat-input-row">
                  <textarea
                    className="cc-chat-textarea"
                    rows={currentStep.multiline ? 3 : 1}
                    placeholder={currentStep.placeholder}
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (errorText) setErrorText("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !currentStep.multiline) {
                        e.preventDefault();
                        void handleSaveAnswer();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="cc-chat-send-btn"
                    onClick={() => void handleSaveAnswer()}
                    disabled={saving || !draft.trim()}
                  >
                    {saving ? "Saving…" : "Save"}
                  </button>
                </div>

                <div className="cc-profile-chat-footer">
                  <button
                    type="button"
                    className="cc-chat-self-btn"
                    onClick={() => handleDoItMyself(false)}
                  >
                    I&apos;ll do it myself
                  </button>
                  <button
                    type="button"
                    className="cc-chat-self-btn"
                    onClick={() => advanceToNext(true)}
                  >
                    Skip this
                  </button>
                </div>
              </>
            ) : (
              <div className="cc-profile-chat-actions" style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="cc-profile-toast-later"
                  onClick={() => handleDoItMyself(true)}
                >
                  Open Profile page
                </button>
                <button
                  type="button"
                  className="cc-profile-toast-cta"
                  onClick={() => setChatOpen(false)}
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </section>
      ) : null}
    </>
  );
}
