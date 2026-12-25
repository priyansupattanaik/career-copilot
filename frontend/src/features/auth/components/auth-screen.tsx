import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { AtSign, Check, CircleAlert, LockKeyhole, Mail, UserRound } from "lucide-react";
import { SignInLightBend } from "./signin-light-bend";
import { supabaseAuthClient } from "@/features/auth/supabase";
import { authCallbackUrl } from "@/features/auth/public-origin";
import { EntryPreview } from "@/shared/ui/entry-preview";
import { useEffect, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { BrandMark } from "@/components/ui/brand-mark";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { createClient } from "@/features/auth/api/client";
import { authMessage, usernameTaken, type AuthOperation } from "@/features/auth/api/messages";
import { APP_AUTH_TIMEOUT_MS, withTimeout } from "@/features/auth/api/timeout";
import { passwordRevealName } from "@/features/auth/password-reveal";
import { entryHref, returnDestination, safeRedirectPath } from "@/features/auth/safe-path";
import { CrossfadeLabel, SPRING_EXIT, SPRING_PANEL, SPRING_SNAP } from "@/components/ui/motion-system";
import { useUsernameAvailability } from "@/features/auth/hooks/use-username-availability";
import { ACCESS_TOKEN_STORAGE_KEY, supabaseUrl, supabasePublishableKey } from "@/shared/config";
import { prefetchRoute, warmUpBackend } from "@/shared/route-prefetch";
import { composePhone, isValidPhone, PhoneField, type PhoneValue } from "@/shared/ui/phone-field";
import { Link } from "@/shared/ui/router-link";
import { ThemeToggle } from "@/shared/ui/theme-toggle";
import "../auth.css";

type Mode = "signin" | "signup";

function Shell({ children, mode, status }: { children: ReactNode; mode?: Mode; status?: boolean }) {
  const { next } = useEntry();
  const reduced = useReducedMotion();
  return (
    <MotionConfig reducedMotion="user">
      <div className="auth-page">
        <header className="auth-header">
          <div className="auth-header-inner">
            <Link className="auth-brand" href="/" aria-label="Career Copilot home">
              <BrandMark compact currentThemeOnly />
              <span>Career Copilot</span>
            </Link>
            <div className="auth-header-right">
              <Link className="auth-home-link" href="/">Back to home</Link>
              <ThemeToggle compact />
            </div>
          </div>
        </header>
        <main id="main-content" className="auth-stage">
          <EntryPreview background={<SignInLightBend ambient />} />
          <section className="auth-panel" aria-label="Authentication">
            <motion.div layout="position" transition={reduced ? { duration: 0 } : SPRING_PANEL} className={"auth-surface" + (status ? " auth-status" : "")} data-mode={mode}>
              <motion.div layout transition={reduced ? { duration: 0 } : SPRING_PANEL} className="auth-paper" aria-hidden="true" style={{ borderRadius: 20 }} />
              {mode && <AuthModeTabs mode={mode} next={next} />}
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={mode ?? "status"}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: reduced ? { duration: 0 } : SPRING_EXIT }}
                  transition={reduced ? { duration: 0 } : { duration: 0.22, ease: [0.16, 1, 0.3, 1] }}>
                  {children}
                </motion.div>
              </AnimatePresence>
            </motion.div>
          </section>
        </main>
      </div>
    </MotionConfig>
  );
}

function Heading({ title, description, cue }: { title: string; description: string; cue?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const previous = document.title;
    const nextTitle = title.replace(/[.…]$/, "") + " | Career Copilot";
    document.title = nextTitle;
    ref.current?.focus({ preventScroll: true });
    return () => { if (document.title === nextTitle) document.title = previous; };
  }, [title]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  return (
    <div className="auth-heading">
      <h1 ref={ref} tabIndex={-1}>{title}</h1>
      <p className="auth-description">{description}</p>
      {cue && <p className="auth-return">{cue}</p>}
    </div>
  );
}

function useEntry() {
  const { search, state } = useLocation();
  const params = new URLSearchParams(search);
  return {
    next: returnDestination(params.get("next")),
    verified: params.get("verified") === "1" && state?.emailConfirmed === true,
    revocationFailed: params.get("error") === "revocation_failed",
    signedOut: params.get("signedOut") === "1",
    prefillEmail: typeof state?.email === "string" ? state.email : "",
    configurationRequired: params.get("error") === "configuration_required",
  };
}

function AuthModeTabs({ mode, next }: { mode: Mode; next: string | null }) {
  const pill = <motion.span className="auth-mode-pill" layoutId="auth-mode-pill"
    transition={SPRING_SNAP} />;
  return (
    <nav className="auth-mode-tabs" aria-label="Authentication mode">
      <Link
        className={`auth-mode-tab${mode === "signin" ? " is-active" : ""}`}
        href={entryHref("/sign-in", next)}
        aria-current={mode === "signin" ? "page" : undefined}
      >
        {mode === "signin" && pill}<span>Sign in</span>
      </Link>
      <Link
        className={`auth-mode-tab${mode === "signup" ? " is-active" : ""}`}
        href={entryHref("/sign-up", next)}
        aria-current={mode === "signup" ? "page" : undefined}
      >
        {mode === "signup" && pill}<span>Create account</span>
      </Link>
    </nav>
  );
}

function intentCopy(next: string | null, action: string) {
  const path = next?.split(/[?#]/, 1)[0];
  if (path === "/resume-analysis") return action + " to continue with your resume.";
  if (path === "/mock-interview/preparation") return action + " to continue your interview preparation.";
  return undefined;
}

function usePending() {
  const lock = useRef<AuthOperation | null>(null);
  const [pending, setPending] = useState<AuthOperation | null>(null);
  async function run(operation: AuthOperation, action: () => Promise<void>, fail: (message: string) => void) {
    if (lock.current) return;
    lock.current = operation;
    setPending(operation);
    try {
      await action();
    } catch (error) {
      fail(authMessage(operation, { message: error instanceof Error ? error.message : undefined }));
    } finally {
      lock.current = null;
      setPending(null);
    }
  }
  return { pending, run };
}

function Spinner() {
  return <span className="auth-spinner" aria-hidden="true" />;
}

function Action({ label, busyLabel, busy = false, icon, disabled, secondary, type = "button", onClick }: {
  label: string;
  busyLabel: string;
  busy?: boolean;
  icon?: ReactNode;
  disabled?: boolean;
  secondary?: boolean;
  type?: "button" | "submit";
  onClick?: () => void;
}) {
  return (
    <motion.button
      whileTap={disabled || busy ? undefined : { scale: 0.98 }}
      transition={SPRING_SNAP}
      className={"auth-action" + (secondary ? " auth-action-secondary" : "")}
      type={type}
      disabled={disabled}
      onClick={onClick}
    >
      {busy ? <Spinner /> : icon}
      <CrossfadeLabel value={busy ? busyLabel : label} labels={[label, busyLabel]} />
    </motion.button>
  );
}

function Feedback({ children, tone = "error" }: { children: ReactNode; tone?: "error" | "success" | "warning" }) {
  return (
    <AnimatePresence>
      {children && (
        <motion.p role={tone === "error" ? "alert" : "status"} className={"auth-feedback auth-feedback-" + tone}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12, ease: [0.4, 0, 1, 1] } }} transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}>
          {tone === "success" ? <Check size={16} /> : <CircleAlert size={16} />}
          <span>{children}</span>
        </motion.p>
      )}
    </AnimatePresence>
  );
}

function GoogleEntry({ next, disabled }: { next: string | null; disabled: boolean }) {
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (disabled) request.current?.abort();
  }, [disabled]);
  const [error, setError] = useState("");

  async function connect() {
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), APP_AUTH_TIMEOUT_MS);
    setLoading(true);
    setError("");
    try {
      if (!supabaseUrl || !supabasePublishableKey) throw new Error("Missing configuration");
      const response = await fetch(`${supabaseUrl}/auth/v1/settings`, {
        headers: { apikey: supabasePublishableKey }, signal: controller.signal,
      });
      if (!response.ok || !(await response.json()).external?.google) throw new Error("Unavailable");
      const client = await supabaseAuthClient();
      controller.signal.throwIfAborted();
      const result = await client.auth.signInWithOAuth({
        provider: "google", options: { redirectTo: authCallbackUrl(safeRedirectPath(next)) },
      });
      if (result.error) throw result.error;
    } catch {
      setError("Google sign-in is unavailable. Continue with email instead.");
    } finally {
      window.clearTimeout(timer);
      request.current = null;
      setLoading(false);
    }
  }

  return (
    <>
      <Action
        secondary
        disabled={disabled || loading}
        busy={loading}
        label="Continue with Google"
        busyLabel="Connecting…"
        onClick={() => void connect()}
        icon={
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.4a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.6-5.1 3.6-8.8Z" />
            <path fill="#34A853" d="M12 24c3.3 0 6-1.1 7.9-2.9l-3.9-3a7.3 7.3 0 0 1-10.8-3.9h-4v3.1A12 12 0 0 0 12 24Z" />
            <path fill="#FBBC05" d="M5.2 14.2a7.2 7.2 0 0 1 0-4.4V6.7h-4a12 12 0 0 0 0 10.6Z" />
            <path fill="#EA4335" d="M12 4.7c1.8 0 3.4.6 4.6 1.8L20 3.1A11.5 11.5 0 0 0 12 0 12 12 0 0 0 1.2 6.7l4 3.1A7.2 7.2 0 0 1 12 4.7Z" />
          </svg>
        }
      />
      <Feedback>{error}</Feedback>
      <div className="auth-divider">or continue with your account</div>
    </>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
  labelAction?: ReactNode;
  hint?: ReactNode;
  error?: string;
  password?: boolean;
  resetReveal?: number;
};

function Field({ id, label, labelAction, hint, error, password, resetReveal = 0, className, ...props }: FieldProps) {
  const [shownAt, setShownAt] = useState<number | null>(null);
  const shown = shownAt === resetReveal;
  const describedBy = [hint && id + "-hint", error && id + "-error", props["aria-describedby"]].filter(Boolean).join(" ");
  const Icon = password ? LockKeyhole : id === "signup-username" ? AtSign : id === "full-name" ? UserRound : Mail;
  const field = (
    <input
      {...props}
      id={id}
      name={props.name ?? id}
      className={["auth-input", className].filter(Boolean).join(" ")}
      type={password ? (shown ? "text" : "password") : props.type}
      aria-describedby={describedBy || undefined}
      aria-invalid={error ? true : props["aria-invalid"]}
    />
  );
  return (
    <div className="auth-field">
      {labelAction ? (
        <div className="auth-label-row">
          <label htmlFor={id}>{label}</label>
          {labelAction}
        </div>
      ) : (
        <label htmlFor={id}>{label}</label>
      )}
      <div className={password ? "auth-control auth-password" : "auth-control"}>
        <Icon className="auth-field-icon" size={16} aria-hidden="true" />
        {field}
        {password && (
          <button
            type="button"
            className="auth-reveal"
            aria-label={passwordRevealName(shown, label)}
            aria-controls={id}
            aria-pressed={shown}
            onClick={() => setShownAt(shown ? null : resetReveal)}
          >
            <CopilotIcon name={shown ? "hide" : "show"} size={18} />
          </button>
        )}
      </div>
      {hint && <div className="auth-hint" id={id + "-hint"}>{hint}</div>}
      {error && <p className="auth-field-error" id={id + "-error"}>{error}</p>}
    </div>
  );
}

function passwordStrength(value: string): { score: number; label: string } {
  if (!value) return { score: 0, label: "" };
  let score = 0;
  if (value.length >= 8) score += 1;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score += 1;
  if (/\d/.test(value)) score += 1;
  if (/[^A-Za-z0-9]/.test(value) || value.length >= 12) score += 1;
  const labels = ["", "Weak", "Fair", "Good", "Strong"];
  score = Math.max(1, score);
  return { score, label: labels[score] };
}

function focusField(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

function AuthStatus({ title, description, tone, children }: {
  title: string;
  description: string;
  tone: "info" | "inbox" | "warning" | "error" | "pending";
  children?: ReactNode;
}) {
  return (
    <Shell status>
      <div className="auth-status-icon" data-tone={tone} aria-hidden="true">
        {tone === "pending" ? <Spinner /> : <CopilotIcon name={tone === "inbox" ? "mail" : tone === "info" ? "account" : "alert"} size={20} />}
      </div>
      <Heading title={title} description={description} />
      {children}
    </Shell>
  );
}

function ReturnLink({ next, secondary = false }: { next?: string | null; secondary?: boolean }) {
  return <Link className={"auth-action" + (secondary ? " auth-action-secondary" : "")} href={entryHref("/sign-in", next)}>Back to sign in</Link>;
}

export function AuthRoute() {
  const { pathname } = useLocation();
  useEffect(() => { warmUpBackend(); }, []);
  const signup = /^\/sign-?up\/?$/i.test(pathname);
  return <Shell mode={signup ? "signup" : "signin"}>{signup ? <SignUpScreen /> : <SignInScreen />}</Shell>;
}

function SignInScreen() {
  const { next, verified, signedOut, revocationFailed, prefillEmail, configurationRequired } = useEntry();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState(prefillEmail);
  const [password, setPassword] = useState("");
  const [error, setError] = useState(() => configurationRequired ? authMessage("signin", { code: "configuration" }) : "");
  const [resetReveal, setResetReveal] = useState(0);
  const { pending, run } = usePending();
  const destination = safeRedirectPath(next);
  const created = useLocation().state?.accountCreated === true;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("signin", async () => {
      setResetReveal(value => value + 1);
      setError("");
      const result = await createClient().auth.signInWithPassword({ identifier: identifier.trim(), password });
      if (result.error) {
        setError(authMessage("signin", result.error));
        return;
      }
      prefetchRoute(destination);
      navigate(destination, { replace: true });
    }, setError);
  }

  const busy = !!pending;
  return (
    <>
      <Heading
        title={signedOut ? "You're signed out." : "Welcome back."}
        description={
          signedOut
            ? "Your session closed cleanly. Sign back in whenever you're ready to pick up where you left off."
            : "Sign in to continue to your workspace."
        }
        cue={intentCopy(next, "Sign in")}
      />
      <GoogleEntry next={next} disabled={!!pending} />
      <form className="auth-form" onSubmit={submit} aria-busy={busy}>
        <div className="auth-form-fields">
          {revocationFailed && <Feedback tone="warning">Signed out on this device. We could not confirm that the server ended your session.</Feedback>}
          {signedOut && <Feedback tone="success">Signed out successfully. Enter your credentials to sign back in.</Feedback>}
          {created && <Feedback tone="success">Account ready. Sign in with your credentials to continue.</Feedback>}
          {verified && <Feedback tone="success">Email verified. Sign in to continue.</Feedback>}
          <Field
            id="identifier"
            name="username"
            label="Email, phone, or username"
            required
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="you@example.com or @username"
            value={identifier}
            onChange={event => setIdentifier(event.target.value)}
          />
          <Field
            id="password"
            label="Password"
            labelAction={
              <Link className="auth-forgot" href={next ? "/forgot-password?" + new URLSearchParams({ next }).toString() : "/forgot-password"}>
                Forgot password?
              </Link>
            }
            password
            resetReveal={resetReveal}
            required
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={event => setPassword(event.target.value)}
          />
          <Feedback>{error}</Feedback>
        </div>
        <Action
          type="submit"
          disabled={busy}
          busy={pending === "signin"}
          label="Sign in"
          busyLabel="Signing in…"
          icon={<span className="auth-action-arrow" aria-hidden="true">→</span>}
        />
      </form>
      <span className="auth-sr" role="status">{busy ? "Signing in…" : ""}</span>
      <p className="auth-switch">
        New to Career Copilot? <Link href={entryHref("/sign-up", next)}>Create an account</Link>
      </p>
    </>
  );
}

function normalizedUsername(value: string) { return value.trim().toLowerCase().replace(/^@/, ""); }
const usernamePattern = /^[a-z0-9][a-z0-9_]{1,28}[a-z0-9]$/;

function SignUpScreen() {
  const navigate = useNavigate();
  const { next } = useEntry();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState<PhoneValue>({ iso2: "IN", national: "" });
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState("");
  const [resetReveal, setResetReveal] = useState(0);
  const { pending, run } = usePending();
  const userKey = normalizedUsername(username);
  const usernameValid = usernamePattern.test(userKey);
  const { check: usernameCheck, setCheck } = useUsernameAvailability(userKey, usernameValid, usernamePattern);
  const suggestion = name.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim().split(/\s+/).filter(Boolean).slice(0, 2).join("_");
  const mismatch = attempted && password !== confirmation ? "Passwords do not match." : undefined;
  const mobileError = attempted && !isValidPhone(phone) ? "Enter a mobile number with 6–15 digits." : undefined;
  const nameError = attempted && name.trim().length < 2 ? "Enter your full name." : undefined;
  const usernameError = (attempted || userKey.length >= 3) && !usernameValid
    ? "Use 3–30 letters, numbers or underscores. Start and end with a letter or number."
    : usernameCheck?.state === "unavailable"
      ? usernameCheck.reason ?? "This username is unavailable. Try another."
      : undefined;
  const strength = passwordStrength(password);
  const destination = safeRedirectPath(next);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    if (name.trim().length < 2) return focusField("full-name");
    if (!usernameValid || usernameCheck?.state === "unavailable") return focusField("signup-username");
    if (!isValidPhone(phone)) return focusField("mobile-number");
    if (password !== confirmation) return focusField("signup-confirmation");
    void run("signup", async () => {
      setResetReveal(value => value + 1);
      setError("");
      const address = email.trim();
      const client = createClient();
      const result = await client.auth.signUp({
        email: address,
        password,
        options: { data: { full_name: name.trim(), username: userKey }, phone: composePhone(phone) },
      });
      if (result.error) {
        if (usernameTaken(result.error)) {
          setCheck({ key: userKey, state: "unavailable", reason: "This username is already taken. Try another." });
          focusField("signup-username");
        } else {
          setError(authMessage("signup", result.error));
        }
        return;
      }
      setPassword("");
      setConfirmation("");
      prefetchRoute(destination);
      navigate(destination, { replace: true });
    }, setError);
  }

  const availability = {
    checking: "Checking availability…",
    available: "Available",
    unavailable: "",
    failed: "Couldn't check availability. Try again.",
  }[usernameCheck?.state ?? "unavailable"];

  return (
    <>
      <Heading
        title="Create your account."
        description="Set up your personal career workspace."
        cue={intentCopy(next, "Create an account")}
      />
      <GoogleEntry next={next} disabled={!!pending} />
      <form className="auth-form" onSubmit={submit} aria-busy={pending !== null}>
        <div className="auth-form-fields">
          <div className="auth-row auth-row-2">
            <Field
              id="full-name"
              name="name"
              label="Full name"
              required
              minLength={2}
              autoComplete="name"
              placeholder="Your full name"
              value={name}
              error={nameError}
              onChange={event => setName(event.target.value)}
            />
            <Field
              id="signup-email"
              name="email"
              label="Email"
              required
              type="email"
              autoComplete="email"
              placeholder="you@work.com"
              value={email}
              onChange={event => setEmail(event.target.value)}
            />
          </div>

          <div>
            <Field
              id="signup-username"
              name="username"
              label="Username"
              required
              minLength={3}
              maxLength={30}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              error={usernameError}
              aria-describedby="username-availability"
              placeholder={suggestion || "your_name"}
              onChange={event => {
                const value = event.target.value;
                setUsername(value);
                if (normalizedUsername(value) !== userKey) setCheck(undefined);
              }}
            />
            <div id="username-availability" className="auth-hint auth-username-status" role="status" data-available={usernameCheck?.state === "available"}>
              {!usernameError && usernameCheck?.state === "checking" && <Spinner />}
              {!usernameError && usernameCheck?.state === "available" && <Check size={13} />}
              {!usernameError && (availability || "Your public profile handle.")}
            </div>
            {!!usernameCheck?.suggestions?.length && (
              <div className="auth-suggestions">
                <span>Try</span>
                {usernameCheck.suggestions.map(item => (
                  <button
                    type="button"
                    key={item}
                    onClick={() => {
                      setCheck(undefined);
                      setUsername(item);
                      focusField("signup-username");
                    }}
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="auth-phone">
            <PhoneField
              id="mobile-number"
              required
              value={phone}
              onChange={setPhone}
              inputAccessibility={{ invalid: !!mobileError, describedBy: mobileError ? "mobile-number-error" : undefined }}
            />
            {mobileError && <p id="mobile-number-error" className="auth-field-error">{mobileError}</p>}
          </div>

          <div className="auth-row auth-row-2">
            <div>
              <Field
                id="signup-password"
                label="Password"
                password
                resetReveal={resetReveal}
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="8+ chars"
                aria-description="Use at least 8 characters."
                value={password}
                onChange={event => setPassword(event.target.value)}
              />
              {password.length > 0 && (
                <div className="auth-strength" data-level={strength.score} aria-live="polite">
                  <div className="auth-strength-bars" aria-hidden="true">
                    <span /><span /><span /><span />
                  </div>
                  <span className="auth-strength-label">{strength.label}</span>
                </div>
              )}
            </div>
            <Field
              id="signup-confirmation"
              label="Confirm password"
              password
              resetReveal={resetReveal}
              required
              autoComplete="new-password"
              placeholder="Repeat"
              value={confirmation}
              error={mismatch}
              onChange={event => setConfirmation(event.target.value)}
            />
          </div>
          <Feedback>{error}</Feedback>
        </div>
        <Action
          type="submit"
          disabled={!!pending}
          busy={pending === "signup"}
          label="Create account"
          busyLabel="Creating…"
          icon={<span className="auth-action-arrow" aria-hidden="true">→</span>}
        />
      </form>
      <span className="auth-sr" role="status">{pending === "signup" ? "Creating…" : ""}</span>
      <p className="auth-switch">
        Already have an account? <Link href={entryHref("/sign-in", next)}>Sign in instead</Link>
      </p>
    </>
  );
}

export function VerifyEmailScreen() {
  const { next } = useEntry();
  return <Navigate to={entryHref("/sign-in", next)} replace />;
}

export function PasswordScreen({ reset = false }: { reset?: boolean }) {
  const { next } = useEntry();
  if (!reset) {
    return (
      <AuthStatus tone="warning" title="Password recovery" description="Password recovery is currently unavailable.">
        <p className="auth-status-copy">Return to sign in to access your account.</p>
        <ReturnLink next={next} />
      </AuthStatus>
    );
  }
  if (!window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)) {
    return (
      <AuthStatus tone="info" title="Update your password." description="Sign in to update your password. You'll need your current password.">
        <ReturnLink next="/reset-password" />
      </AuthStatus>
    );
  }
  return <PasswordUpdate next={next} />;
}

function PasswordUpdate({ next }: { next: string | null }) {
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState("");
  const [currentPasswordRejected, setCurrentPasswordRejected] = useState(false);
  const [resetReveal, setResetReveal] = useState(0);
  const { pending, run } = usePending();
  const mismatch = attempted && password !== confirmation ? "Passwords do not match." : undefined;
  const currentError = attempted && !current.trim()
    ? "Enter your current password."
    : currentPasswordRejected
      ? "The current password is incorrect. Check it and try again."
      : undefined;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    if (!current.trim()) return focusField("current-password");
    if (password !== confirmation) return focusField("update-confirmation");
    void run("password", async () => {
      setResetReveal(value => value + 1);
      setError("");
      setCurrentPasswordRejected(false);
      const { data } = await createClient().auth.getSession();
      if (!data.session) {
        navigate(entryHref("/sign-in", "/reset-password"), { replace: true });
        return;
      }
      const result = await withTimeout(createClient().auth.updateUser({ current_password: current, password }), "Password update", APP_AUTH_TIMEOUT_MS);
      if (result.error?.code === "invalid_current_password") {
        setCurrentPasswordRejected(true);
        focusField("current-password");
      } else if (result.error) setError(authMessage("password", result.error));
      else navigate(next === "/reset-password" ? "/dashboard" : safeRedirectPath(next));
    }, setError);
  }

  return (
    <Shell>
      <Heading title="Update your password." description="Enter your current password and choose a new one." />
      <form className="auth-form" onSubmit={submit} aria-busy={!!pending}>
        <div className="auth-form-fields">
          <Field id="current-password" label="Current password" password resetReveal={resetReveal} required autoComplete="current-password"
            value={current} error={currentError} onChange={event => { setCurrent(event.target.value); setCurrentPasswordRejected(false); }} />
          <Field id="new-password" label="New password" password resetReveal={resetReveal} required minLength={8} autoComplete="new-password"
            hint="Use at least 8 characters." value={password} onChange={event => setPassword(event.target.value)} />
          <Field id="update-confirmation" label="Confirm new password" password resetReveal={resetReveal} required autoComplete="new-password"
            value={confirmation} error={mismatch} onChange={event => setConfirmation(event.target.value)} />
          <Feedback>{error}</Feedback>
        </div>
        <Action type="submit" disabled={!!pending} busy={pending === "password"} label="Update password" busyLabel="Updating password…" />
      </form>
      <span className="auth-sr" role="status">{pending ? "Updating password…" : ""}</span>
    </Shell>
  );
}

export function AuthRedirectRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const operation = useRef<{ key: string; result: ReturnType<ReturnType<typeof createClient>["auth"]["completeAuthRedirect"]> } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const params = new URLSearchParams(location.search);
  const verification = location.pathname === "/auth/confirm" || params.get("next") === "/sign-in" ||
    /^(signup|email|email_change)$/.test(params.get("type") ?? new URLSearchParams(location.hash.slice(1)).get("type") ?? "");
  const next = returnDestination((verification ? params.get("returnTo") : null) ?? params.get("next"));

  useEffect(() => {
    let active = true;
    const key = location.key;
    if (operation.current?.key !== key) {
      const url = new URL(location.pathname + location.search + location.hash, window.location.origin);
      operation.current = { key, result: createClient().auth.completeAuthRedirect(url, verification) };
    }
    void operation.current.result.then(result => {
      if (!active) return;
      if (result.error) {
        setFailure(key);
      } else if (result.emailConfirmed) {
        navigate(entryHref("/sign-in", next, true), { replace: true, state: { emailConfirmed: true } });
      } else if (result.data?.session) {
        const destination = safeRedirectPath(next);
        prefetchRoute(destination);
        navigate(destination, { replace: true });
      } else {
        setFailure(key);
      }
    }).catch(() => { if (active) setFailure(key); });
    return () => { active = false; };
  }, [location.key, location.pathname, location.search, location.hash, navigate, next, verification]);

  if (failure === location.key) {
    return (
      <AuthStatus
        tone="error"
        title={verification ? "We couldn't verify your email." : "We couldn't complete your sign-in."}
        description={verification ? "The link couldn't be confirmed. Return to sign in." : "Something interrupted the process. Return to sign in and try again."}
      >
        <ReturnLink next={next} />
      </AuthStatus>
    );
  }
  return (
    <AuthStatus
      tone="pending"
      title={verification ? "Verifying your email…" : "Completing your sign-in…"}
      description="Please wait while we finish connecting your account."
    >
      <span className="auth-sr" role="status">{verification ? "Checking your verification link." : "Connecting your account."}</span>
    </AuthStatus>
  );
}
