import { EntryPreview } from "@/shared/ui/entry-preview";
import { useEffect, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { BrandMark } from "@/components/ui/brand-mark";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { createClient } from "@/features/auth/api/client";
import { authMessage, needsEmailVerification, usernameTaken, type AuthOperation } from "@/features/auth/api/messages";
import { APP_AUTH_TIMEOUT_MS, withTimeout } from "@/features/auth/api/timeout";
import { passwordRevealName } from "@/features/auth/password-reveal";
import { authCallbackUrl } from "@/features/auth/public-origin";
import { entryHref, returnDestination, safeRedirectPath } from "@/features/auth/safe-path";
import { getSupabaseWebConfigStatus } from "@/features/auth/supabase";
import { ACCESS_TOKEN_STORAGE_KEY, resolveApiBase } from "@/shared/config";
import { prefetchRoute, warmUpBackend } from "@/shared/route-prefetch";
import { composePhone, isValidPhone, PhoneField, type PhoneValue } from "@/shared/ui/phone-field";
import { Link } from "@/shared/ui/router-link";
import { ThemeToggle } from "@/shared/ui/theme-toggle";
import "../auth.css";

function Shell({ children, wide = false, status = false }: { children: ReactNode; wide?: boolean; status?: boolean }) {
  return (
    <div className="auth-page">
      <header className="auth-header">
        <div className="auth-header-inner">
          <Link className="auth-brand" href="/" aria-label="Career Copilot home">
            <BrandMark currentThemeOnly />
            <span>Career Copilot</span>
          </Link>
          <ThemeToggle compact />
        </div>
      </header>
      <main id="main-content" className="auth-rail entry-layout">
        <EntryPreview />
        <div className={"auth-surface" + (wide ? " auth-surface-wide" : "") + (status ? " auth-status" : "")}>
          {children}
        </div>
      </main>
    </div>
  );
}

function Heading({ title, description, eyebrow, cue }: { title: string; description: string; eyebrow?: string; cue?: string }) {
  const { pathname } = useLocation();
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const previous = document.title;
    const nextTitle = title.replace(/[.…]$/, "") + " | Career Copilot";
    document.title = nextTitle;
    ref.current?.focus({ preventScroll: true });
    return () => { if (document.title === nextTitle) document.title = previous; };
  }, [pathname, title]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <div className="auth-heading">
      {eyebrow && <p className="auth-eyebrow">{eyebrow}</p>}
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
    configurationRequired: params.get("error") === "configuration_required",
  };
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

function Action({ children, busy, disabled, secondary, type = "button", onClick }: {
  children: ReactNode;
  busy?: string | false;
  disabled?: boolean;
  secondary?: boolean;
  type?: "button" | "submit";
  onClick?: () => void;
}) {
  return (
    <button className={"auth-action" + (secondary ? " auth-action-secondary" : "")} type={type} disabled={disabled} onClick={onClick}>
      {busy ? <><Spinner />{busy}</> : children}
    </button>
  );
}

function Feedback({ children, tone = "error" }: { children: ReactNode; tone?: "error" | "success" | "warning" }) {
  if (!children) return null;
  return <p role={tone === "error" ? "alert" : "status"} className={"auth-feedback auth-feedback-" + tone}>{children}</p>;
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string;
  password?: boolean;
  resetReveal?: number;
};

function Field({ id, label, hint, error, password, resetReveal = 0, className, ...props }: FieldProps) {
  const [shownAt, setShownAt] = useState<number | null>(null);
  const shown = shownAt === resetReveal;
  const describedBy = [hint && id + "-hint", error && id + "-error", props["aria-describedby"]].filter(Boolean).join(" ");
  const field = <input {...props} id={id} name={props.name ?? id} className={["auth-input", className].filter(Boolean).join(" ")}
    type={password ? shown ? "text" : "password" : props.type} aria-describedby={describedBy || undefined}
    aria-invalid={error ? true : props["aria-invalid"]} />;
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      {password ? (
        <div className="auth-password">
          {field}
          <button type="button" className="auth-reveal" aria-label={passwordRevealName(shown, label)}
            aria-controls={id} aria-pressed={shown} onClick={() => setShownAt(shown ? null : resetReveal)}>
            <CopilotIcon name={shown ? "hide" : "show"} size={18} />
          </button>
        </div>
      ) : field}
      {hint && <div className="auth-hint" id={id + "-hint"}>{hint}</div>}
      {error && <p className="auth-field-error" id={id + "-error"}>{error}</p>}
    </div>
  );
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

function emailCallback(next: string | null) {
  return authCallbackUrl("/sign-in", { returnTo: next });
}

async function requestVerification(email: string, next: string | null) {
  return withTimeout(createClient().auth.resend({
    type: "signup", email, options: { emailRedirectTo: emailCallback(next) },
  }), "Verification request", APP_AUTH_TIMEOUT_MS);
}

export function AuthRoute() {
  const { pathname } = useLocation();
  useEffect(() => { warmUpBackend(); }, []);
  return pathname === "/sign-up" ? <SignUpScreen /> : <SignInScreen />;
}

function SignInScreen() {
  const { next, verified, configurationRequired } = useEntry();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(() => configurationRequired ? authMessage("signin", { code: "configuration" }) : "");
  const [success, setSuccess] = useState("");
  const [verificationEmail, setVerificationEmail] = useState("");
  const [resetReveal, setResetReveal] = useState(0);
  const { pending, run } = usePending();
  const redirectTimer = useRef<number | null>(null);
  const [redirecting, setRedirecting] = useState(false);
  const googleConfigured = getSupabaseWebConfigStatus().configured;
  const destination = safeRedirectPath(next);
  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      if (redirectTimer.current !== null) window.clearTimeout(redirectTimer.current);
      redirectTimer.current = null;
      setRedirecting(false);
    }
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pageshow", restore);
      if (redirectTimer.current !== null) window.clearTimeout(redirectTimer.current);
    };
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (redirectTimer.current !== null) return;
    void run("signin", async () => {
      setResetReveal(value => value + 1);
      setError("");
      setSuccess("");
      setVerificationEmail("");
      const result = await createClient().auth.signInWithPassword({ identifier: identifier.trim(), password });
      if (result.error) {
        setError(authMessage("signin", result.error));
        if (needsEmailVerification(result.error) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier.trim())) setVerificationEmail(identifier.trim());
        return;
      }
      prefetchRoute(destination);
      navigate(destination);
    }, setError);
  }

  function google() {
    if (redirectTimer.current !== null) return;
    void run("google", async () => {
      setError("");
      const result = await withTimeout(createClient().auth.signInWithOAuth({
        provider: "google", options: { redirectTo: authCallbackUrl(destination) },
      }), "Google initiation", APP_AUTH_TIMEOUT_MS);
      if (result.error || !result.data) {
        setError(authMessage("google", result.error ?? {}));
        return;
      }
      window.location.assign(result.data.url);
      setRedirecting(true);
      redirectTimer.current = window.setTimeout(() => {
        redirectTimer.current = null;
        setRedirecting(false);
        setError(authMessage("google", {}));
      }, APP_AUTH_TIMEOUT_MS);
    }, setError);
  }

  function resend() {
    if (redirectTimer.current !== null) return;
    void run("resend", async () => {
      setError("");
      setSuccess("");
      const result = await requestVerification(verificationEmail, next);
      if (result.error) setError(authMessage("resend", result.error));
      else setSuccess("Verification email requested. Check your inbox and spam folder.");
    }, setError);
  }

  const busy = !!pending || redirecting;
  const connecting = pending === "google" || redirecting;
  return (
    <Shell>
      <Heading title="Welcome back."
        description="Sign in to access your resume, interview practice and saved jobs." cue={intentCopy(next, "Sign in")} />
      <form className="auth-form" onSubmit={submit} aria-busy={busy}>
        <div className="auth-form-fields">
          {verified && <Feedback tone="success">Email verified. Sign in to continue.</Feedback>}
          <Field id="identifier" name="username" label="Email, phone, or username" required autoComplete="username" autoCapitalize="none" spellCheck={false}
            placeholder="Enter your identifier" value={identifier} onChange={event => { setIdentifier(event.target.value); setVerificationEmail(""); }} />
          <Field id="password" label="Password" password resetReveal={resetReveal} required autoComplete="current-password"
            placeholder="Enter your password" value={password} onChange={event => setPassword(event.target.value)} />
          <Feedback>{error}</Feedback>
          <Feedback tone="success">{success}</Feedback>
          {verificationEmail && <Action secondary disabled={busy} busy={pending === "resend" && "Requesting email…"} onClick={resend}>Resend verification email</Action>}
        </div>
        <Action type="submit" disabled={busy} busy={pending === "signin" && "Signing in…"}>Sign in</Action>
      </form>
      {googleConfigured && <>
        <div className="auth-divider" aria-hidden="true">or</div>
        <Action secondary disabled={busy} busy={connecting && "Connecting to Google…"} onClick={google}><GoogleMark />Continue with Google</Action>
      </>}
      <span className="auth-sr" role="status">{connecting ? "Connecting to Google…" : pending === "signin" ? "Signing in…" : pending === "resend" ? "Requesting email…" : ""}</span>
      <p className="auth-switch">New here? <Link href={entryHref("/sign-up", next)}>Create an account</Link></p>
    </Shell>
  );
}

type UsernameCheck = { key: string; state: "checking" | "available" | "unavailable" | "failed"; reason?: string; suggestions?: string[] };
function normalizedUsername(value: string) { return value.trim().toLowerCase().replace(/^@/, ""); }
const usernamePattern = /^[a-z0-9][a-z0-9_]{1,28}[a-z0-9]$/;

function SignUpScreen() {
  const { next } = useEntry();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [check, setCheck] = useState<UsernameCheck>();
  const [phone, setPhone] = useState<PhoneValue>({ iso2: "IN", national: "" });
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [resetReveal, setResetReveal] = useState(0);
  const { pending, run } = usePending();
  const userKey = normalizedUsername(username);
  const usernameValid = usernamePattern.test(userKey);
  const usernameCheck = check?.key === userKey ? check : undefined;
  const suggestion = name.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim().split(/\s+/).filter(Boolean).slice(0, 2).join("_");
  const mismatch = attempted && password !== confirmation ? "Passwords do not match." : undefined;
  const mobileError = attempted && !isValidPhone(phone) ? "Enter a mobile number with 6–15 digits." : undefined;
  const nameError = attempted && name.trim().length < 2 ? "Enter your full name." : undefined;
  const usernameError = (attempted || userKey.length >= 3) && !usernameValid ? "Use 3–30 letters, numbers or underscores. Start and end with a letter or number."
    : usernameCheck?.state === "unavailable" ? usernameCheck.reason ?? "This username is unavailable. Try another." : undefined;

  useEffect(() => {
    if (!usernameValid) return;
    const controller = new AbortController();
    let settled = false;
    const debounce = window.setTimeout(() => {
      setCheck({ key: userKey, state: "checking" });
      void fetch(resolveApiBase() + "/public/username-availability?" + new URLSearchParams({ username: userKey }), { signal: controller.signal })
        .then(async response => {
          if (!response.ok) throw new Error("Availability request failed");
          const result: { available?: boolean; reason?: string; suggestions?: unknown } = await response.json();
          if (controller.signal.aborted) return;
          if (typeof result.available !== "boolean") throw new Error("Availability response incomplete");
          settled = true;
          const suggestions = Array.isArray(result.suggestions) ? result.suggestions.filter((item): item is string => typeof item === "string" && usernamePattern.test(item)) : [];
          const reason = result.reason === "That username is reserved." ? "This username is reserved. Try another."
            : result.reason === "Username is already taken." || suggestions.length ? "This username is already taken. Try another." : undefined;
          setCheck({ key: userKey, state: result.available ? "available" : "unavailable", reason, suggestions });
        })
        .catch(() => {
          settled = true;
          if (!controller.signal.aborted) setCheck({ key: userKey, state: "failed" });
        });
    }, 180);
    const deadline = window.setTimeout(() => {
      if (!settled) {
        controller.abort();
        setCheck({ key: userKey, state: "failed" });
      }
    }, APP_AUTH_TIMEOUT_MS);
    return () => { window.clearTimeout(debounce); window.clearTimeout(deadline); controller.abort(); };
  }, [userKey, usernameValid]);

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
      const result = await createClient().auth.signUp({
        email: address, password,
        options: { data: { full_name: name.trim(), username: userKey }, emailRedirectTo: emailCallback(next), phone: composePhone(phone) },
      });
      if (result.error) {
        if (usernameTaken(result.error)) {
          setCheck({ key: userKey, state: "unavailable", reason: "This username is already taken. Try another." });
          focusField("signup-username");
        } else setError(authMessage("signup", result.error));
        return;
      }
      setPassword("");
      setConfirmation("");
      setSentTo(address);
    }, setError);
  }

  function resend() {
    void run("resend", async () => {
      setError("");
      setSuccess("");
      const result = await requestVerification(sentTo, next);
      if (result.error) setError(authMessage("resend", result.error));
      else setSuccess("Verification email requested. Check your inbox and spam folder.");
    }, setError);
  }

  if (sentTo) {
    return (
      <AuthStatus tone="inbox" title="Check your inbox." description="Open the verification link in your email to activate your account.">
        <p className="auth-status-copy">If you don't see the email, check your spam folder.</p>
        <div className="auth-status-actions">
          <Feedback>{error}</Feedback><Feedback tone="success">{success}</Feedback>
          <Action disabled={!!pending} busy={pending === "resend" && "Requesting email…"} onClick={resend}>Resend verification email</Action>
          <ReturnLink next={next} secondary />
          <span className="auth-sr" role="status">{pending === "resend" ? "Requesting email…" : ""}</span>
        </div>
      </AuthStatus>
    );
  }

  const availability = { checking: "Checking availability…", available: "Username is available.", unavailable: "", failed: "Couldn't check availability. Try again." }[usernameCheck?.state ?? "unavailable"];
  return (
    <Shell wide>
      <Heading title="Create your account."
        description="Start preparing for your next career move." cue={intentCopy(next, "Create an account")} />
      <form className="auth-form" onSubmit={submit} aria-busy={pending !== null}>
        <div className="auth-form-fields">
          <h2 className="auth-step">Your details</h2>
          <div className="auth-row">
            <Field id="full-name" name="name" label="Full name" required minLength={2} autoComplete="name" placeholder="Your full name"
              value={name} error={nameError} onChange={event => setName(event.target.value)} />
            <Field id="signup-email" name="email" label="Email" required type="email" autoComplete="email" placeholder="you@example.com"
              value={email} onChange={event => setEmail(event.target.value)} />
          </div>
          <div>
            <Field id="signup-username" name="username" label="Username" required minLength={3} maxLength={30} autoComplete="username" autoCapitalize="none" spellCheck={false}
              value={username} error={usernameError} aria-describedby="username-availability" placeholder={suggestion || "your_name"}
              onChange={event => {
                const value = event.target.value;
                setUsername(value);
                if (normalizedUsername(value) !== userKey) setCheck(undefined);
              }} />
            <div id="username-availability" className="auth-hint auth-username-status" role="status" data-available={usernameCheck?.state === "available"}>
              {usernameError ? (usernameCheck?.state === "unavailable" ? "Username unavailable." : "") : availability || "Choose a username for your public profile."}
            </div>
            {!!usernameCheck?.suggestions?.length && <div className="auth-suggestions">Try
              {usernameCheck.suggestions.map(item => <button type="button" key={item} onClick={() => { setCheck(undefined); setUsername(item); focusField("signup-username"); }}>{item}</button>)}
            </div>}
          </div>
          <div className="auth-phone">
            <PhoneField id="mobile-number" required value={phone} onChange={setPhone}
              inputAccessibility={{ invalid: !!mobileError, describedBy: mobileError ? "mobile-number-error" : undefined }} />
            {mobileError && <p id="mobile-number-error" className="auth-field-error">{mobileError}</p>}
          </div>
          <h2 className="auth-step">Password</h2>
          <div className="auth-row">
            <Field id="signup-password" label="Password" password resetReveal={resetReveal} required minLength={8} autoComplete="new-password"
              hint="Use at least 8 characters." placeholder="Enter password" value={password} onChange={event => setPassword(event.target.value)} />
            <Field id="signup-confirmation" label="Confirm password" password resetReveal={resetReveal} required autoComplete="new-password"
              placeholder="Repeat password" value={confirmation} error={mismatch} onChange={event => setConfirmation(event.target.value)} />
          </div>
          <Feedback>{error}</Feedback>
        </div>
        <Action type="submit" disabled={!!pending} busy={pending === "signup" && "Creating account…"}>Create account</Action>
      </form>
      <span className="auth-sr" role="status">{pending === "signup" ? "Creating account…" : ""}</span>
      <p className="auth-switch">Already have an account? <Link href={entryHref("/sign-in", next)}>Sign in</Link></p>
    </Shell>
  );
}

export function VerifyEmailScreen() {
  const { next } = useEntry();
  return (
    <AuthStatus tone="inbox" title="Check your inbox." description="Open the verification link in your email to activate your account.">
      <p className="auth-status-copy">If you don't see the email, check your spam folder.</p>
      <ReturnLink next={next} />
    </AuthStatus>
  );
}

export function PasswordScreen({ reset = false }: { reset?: boolean }) {
  const { next } = useEntry();
  if (!reset) {
    return <AuthStatus tone="warning" title="Password recovery" description="Password recovery is currently unavailable.">
      <p className="auth-status-copy">Return to sign in to access your account.</p><ReturnLink next={next} />
    </AuthStatus>;
  }
  if (!window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)) {
    return <AuthStatus tone="info" title="Update your password." description="Sign in to update your password. You'll need your current password.">
      <ReturnLink next="/reset-password" />
    </AuthStatus>;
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
  const currentError = attempted && !current.trim() ? "Enter your current password."
    : currentPasswordRejected ? "The current password is incorrect. Check it and try again." : undefined;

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
        <Action type="submit" disabled={!!pending} busy={pending === "password" && "Updating password…"}>Update password</Action>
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
  const [resendEmail, setResendEmail] = useState("");
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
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
    return <AuthStatus tone="error" title={verification ? "We couldn't verify your email." : "We couldn't complete your sign-in."}
      description={verification ? "The link couldn't be confirmed. Resend a fresh verification email below or return to sign in." : "Something interrupted the process. Return to sign in and try again."}>
      {verification && (
        <form
          className="auth-form"
          style={{ marginBottom: 12 }}
          onSubmit={async (e) => {
            e.preventDefault();
            const trimmed = resendEmail.trim();
            if (!trimmed || resending) return;
            setResending(true);
            setResendStatus(null);
            const { error: resendErr } = await createClient().auth.resend({
              type: "signup",
              email: trimmed,
              options: { emailRedirectTo: authCallbackUrl("/sign-in", { returnTo: next }) },
            });
            setResending(false);
            setResendStatus(resendErr ? resendErr.message : "If an unconfirmed account exists for that email, a fresh verification link has been sent.");
          }}
        >
          <div className="auth-field">
            <label htmlFor="resend-confirm-email">Email address</label>
            <input
              id="resend-confirm-email"
              className="auth-input"
              type="email"
              required
              value={resendEmail}
              onChange={(e) => setResendEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </div>
          <Action type="submit" disabled={resending || !resendEmail.trim()} busy={resending && "Sending verification link…"}>
            Resend verification email
          </Action>
          {resendStatus && <Feedback>{resendStatus}</Feedback>}
        </form>
      )}
      <ReturnLink next={next} />
    </AuthStatus>;
  }
  return <AuthStatus tone="pending" title={verification ? "Verifying your email…" : "Completing your sign-in…"}
    description="Please wait while we finish connecting your account.">
    <span className="auth-sr" role="status">{verification ? "Checking your verification link." : "Connecting your account."}</span>
  </AuthStatus>;
}

function GoogleMark() {
  return (
    <svg
      className="google-mark"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="#4285F4"
        d="M21.35 12.27c0-.72-.06-1.41-.18-2.07H12v3.92h5.24a4.48 4.48 0 0 1-1.94 2.94v2.45h3.15c1.85-1.7 2.9-4.2 2.9-7.24Z"
      />
      <path
        fill="#34A853"
        d="M12 21.72c2.64 0 4.86-.87 6.48-2.36l-3.15-2.45c-.87.58-1.98.92-3.33.92-2.56 0-4.73-1.73-5.51-4.06H3.24v2.53A9.79 9.79 0 0 0 12 21.72Z"
      />
      <path
        fill="#FBBC05"
        d="M6.49 13.77A5.88 5.88 0 0 1 6.18 12c0-.61.11-1.21.31-1.77V7.7H3.24A9.77 9.77 0 0 0 2.2 12c0 1.57.38 3.05 1.04 4.3l3.25-2.53Z"
      />
      <path
        fill="#EA4335"
        d="M12 6.17c1.44 0 2.73.5 3.75 1.48l2.81-2.81C16.86 3.27 14.64 2.28 12 2.28a9.79 9.79 0 0 0-8.76 5.42l3.25 2.53C7.27 7.9 9.44 6.17 12 6.17Z"
      />
    </svg>
  );
}
