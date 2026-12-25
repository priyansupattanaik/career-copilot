import { MotionConfig } from "motion/react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { PageMotion } from "@/shared/ui/page-motion";
import { PullToRefresh } from "@/shared/pwa/PullToRefresh";
import { PwaInstallPrompt } from "@/shared/pwa/PwaInstallPrompt";
import { LandingPage } from "@/features/marketing/components/landing";
import {
  createClient,
  isDefinitiveSessionRejection,
} from "@/features/auth/api/client";
import { isDemoSession } from "@/features/auth/demo-session";
import { returnDestination } from "@/features/auth/safe-path";
import { ACCESS_TOKEN_STORAGE_KEY } from "@/shared/config";
import { isPublicProfileUsername } from "@/features/profile/model/public-profile-username";
import { useTheme } from "@/shared/theme";
import {
  ErrorBoundary,
  SystemErrorPanel,
} from "@/components/ui/error-boundary";

const WorkspaceShell = lazy(() =>
  import("@/features/workspace/components/workspace-shell").then((m) => ({ default: m.WorkspaceShell })),
);

const WorkspaceBootstrapProvider = lazy(() =>
  import("@/features/workspace/bootstrap-context").then((m) => ({ default: m.WorkspaceBootstrapProvider })),
);

const PublicProfile = lazy(() =>
  import("@/features/profile/components/public-profile").then((m) => ({ default: m.PublicProfile })),
);

const CommunityProfiles = lazy(() =>
  import("@/features/community/components/community-profiles").then((m) => ({ default: m.CommunityProfiles })),
);

function ThemeFavicon() {
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon) {
      icon.href = `/brand/career-copilot-${resolvedTheme}.png`;
    }
  }, [resolvedTheme]);

  return null;
}

const AuthRedirectRoute = lazy(() =>
  import("@/features/auth/components/auth-screen").then((m) => ({
    default: m.AuthRedirectRoute,
  })),
);
const AuthScreens = lazy(() =>
  import("@/features/auth/components/auth-screen").then((m) => ({
    default: m.AuthRoute,
  })),
);
const PasswordScreen = lazy(() =>
  import("@/features/auth/components/auth-screen").then((m) => ({
    default: m.PasswordScreen,
  })),
);
const Onboarding = lazy(() =>
  import("@/features/onboarding/components/onboarding").then((m) => ({
    default: m.Onboarding,
  })),
);
const Dashboard = lazy(() =>
  import("@/features/dashboard/components/dashboard").then((m) => ({
    default: m.Dashboard,
  })),
);
const JobsHome = lazy(() =>
  import("@/features/jobs/components/jobs").then((m) => ({
    default: m.JobsHome,
  })),
);
const TeamsPage = lazy(() =>
  import("@/features/marketing/components/teams").then((m) => ({
    default: m.TeamsPage,
  })),
);
const PrivacyPolicyPage = lazy(() =>
  import("@/features/marketing/components/legal-pages").then((m) => ({
    default: m.PrivacyPolicyPage,
  })),
);
const TermsOfServicePage = lazy(() =>
  import("@/features/marketing/components/legal-pages").then((m) => ({
    default: m.TermsOfServicePage,
  })),
);
const JobDetail = lazy(() =>
  import("@/features/jobs/components/jobs").then((m) => ({
    default: m.JobDetail,
  })),
);
const LearningHome = lazy(() =>
  import("@/features/learning/components/learning").then((m) => ({
    default: m.LearningHome,
  })),
);
const LearningPath = lazy(() =>
  import("@/features/learning/components/learning").then((m) => ({
    default: m.LearningPath,
  })),
);
const InterviewHome = lazy(() =>
  import("@/features/interview/components/interview-flow").then((m) => ({
    default: m.InterviewHome,
  })),
);
const InterviewReports = lazy(() =>
  import("@/features/interview/components/interview-flow").then((m) => ({
    default: m.InterviewReports,
  })),
);
const InterviewLive = lazy(() =>
  import("@/features/interview/components/interview-flow").then((m) => ({
    default: m.InterviewLive,
  })),
);
const InterviewReport = lazy(() =>
  import("@/features/interview/components/interview-flow").then((m) => ({
    default: m.InterviewReport,
  })),
);
const InterviewPreparationHome = lazy(() =>
  import("@/features/interview/components/interview-preparation").then((m) => ({
    default: m.InterviewPreparationHome,
  })),
);
const AnalysisHistory = lazy(() =>
  import("@/features/resume/components/resume-flow").then((m) => ({
    default: m.AnalysisHistory,
  })),
);
const AtsReport = lazy(() =>
  import("@/features/resume/components/resume-flow").then((m) => ({
    default: m.AtsReport,
  })),
);
const NewAnalysis = lazy(() =>
  import("@/features/resume/components/resume-flow").then((m) => ({
    default: m.NewAnalysis,
  })),
);
const ResumeImprovement = lazy(() =>
  import("@/features/resume/components/resume-improvement").then((m) => ({
    default: m.ResumeImprovement,
  })),
);
const SettingsWorkspace = lazy(() =>
  import("@/features/settings/components/settings").then((m) => ({
    default: m.SettingsWorkspace,
  })),
);

function RouteFallback({ label = "Loading…" }: { label?: string }) {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label={label}
      style={{
        minHeight: "100dvh",
        padding: "24px",
        background: "var(--canvas, #ffffff)",
        boxSizing: "border-box",
      }}
    >
      <div style={{ maxWidth: "960px", margin: "0 auto", display: "grid", gap: "16px" }}>
        <div
          style={{
            height: "32px",
            width: "min(240px, 60%)",
            borderRadius: "10px",
            background: "var(--sheet, #f3f5f9)",
            border: "1px solid var(--hairline, rgba(15, 23, 42, 0.08))",
          }}
        />
        <div
          style={{
            height: "120px",
            width: "100%",
            borderRadius: "16px",
            background: "var(--sheet, #f3f5f9)",
            border: "1px solid var(--hairline, rgba(15, 23, 42, 0.08))",
          }}
        />
        <div
          style={{
            height: "84px",
            width: "100%",
            borderRadius: "16px",
            background: "var(--sheet, #f3f5f9)",
            border: "1px solid var(--hairline, rgba(15, 23, 42, 0.08))",
          }}
        />
      </div>
    </main>
  );
}

function WorkspacePageFallback() {
  return (
    <div className="workbench-route-loading" data-workspace-loading role="status">
      Loading page…
    </div>
  );
}

/** Isolate lazy-route Suspense so siblings (shell) stay mounted. */
function LazyBoundary({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return (
    <Suspense fallback={fallback ?? <RouteFallback />}>
      {children}
      <PageMotion />
    </Suspense>
  );
}

function initialAuthState(): "loading" | "ok" | "no" {
  if (typeof window === "undefined") return "loading";
  if (isDemoSession()) return "ok";
  const token = window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)?.trim();
  if (!token || token === "null" || token === "undefined") return "no";
  // Validate token before mounting workspace shell so stale/revoked tokens redirect cleanly.
  return "loading";
}

function ProtectedRoute() {
  const location = useLocation();
  const [state, setState] = useState<"loading" | "ok" | "no">(initialAuthState);

  // Validate session once per mount — not on every pathname change.
  useEffect(() => {
    let active = true;
    if (isDemoSession()) {
      setState("ok");
      return () => {
        active = false;
      };
    }
    const token = window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)?.trim();
    if (!token || token === "null" || token === "undefined") {
      window.localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
      setState("no");
      return () => {
        active = false;
      };
    }
    void (async () => {
      try {
        const client = createClient();
        const { data, error } = await client.auth.getUser();
        if (!active) return;
        if (!error && data?.user) {
          setState("ok");
          return;
        }
        // Log out only on definitive rejections. Transient server failures
        // (5xx) and unreachable backends keep the session; later
        // API 401s still fire career-copilot:auth-expired.
        if (!error || isDefinitiveSessionRejection(error)) {
          window.localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
          setState("no");
        } else {
          setState("ok");
        }
      } catch {
        // Transient network failure: do not boot the user out when a token is present.
        // Subsequent API 401s still fire career-copilot:auth-expired.
        if (!active) return;
        setState("ok");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onAuthExpired = (event: Event) => {
      // Explicit logout owns its redirect. Only an expired session needs a return path.
      if (event instanceof CustomEvent && event.detail?.signedOut) return;
      setState("no");
    };
    window.addEventListener("career-copilot:auth-expired", onAuthExpired);
    return () =>
      window.removeEventListener("career-copilot:auth-expired", onAuthExpired);
  }, []);

  if (state === "loading") {
    return <RouteFallback label="Checking your session…" />;
  }
  if (state === "no") {
    return (
      <Navigate
        to={`/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`}
        replace
      />
    );
  }
  return <Outlet />;
}

function WorkspaceRoute() {
  const location = useLocation();
  return (
    <WorkspaceBootstrapProvider>
      <WorkspaceShell>
        <ErrorBoundary workspace resetKeys={[location.pathname.startsWith("/settings") ? "/settings" : location.pathname]}>
          <Suspense fallback={<WorkspacePageFallback />}>
            <Outlet key={location.pathname.startsWith("/settings/") ? "/settings" : location.pathname} />
            <PageMotion workspace />
          </Suspense>
        </ErrorBoundary>
      </WorkspaceShell>
    </WorkspaceBootstrapProvider>
  );
}

function CaptureEmailConfirmationRedirect() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (location.pathname === "/auth/callback" || location.pathname === "/auth/confirm") {
      return;
    }
    const hash = location.hash.startsWith("#") ? location.hash.slice(1) : "";
    const hashParams = new URLSearchParams(hash);
    const searchParams = new URLSearchParams(location.search);
    const type = (hashParams.get("type") || searchParams.get("type") || "").toLowerCase();
    const hasAuth =
      hashParams.has("access_token") ||
      hashParams.has("refresh_token") ||
      searchParams.has("code") ||
      type === "signup" ||
      type === "email";
    if (!hasAuth) return;
    const next =
      type === "recovery"
        ? "/reset-password"
        : type === "signup" ||
            type === "email" ||
            type === "email_change" ||
            location.pathname === "/"
          ? "/sign-in"
          : "/dashboard";
    const params = new URLSearchParams(location.search);
    if (next === "/sign-in") {
      const destination = returnDestination(params.get("returnTo") ?? params.get("next"));
      if (destination) params.set("returnTo", destination);
      else params.delete("returnTo");
    }
    params.set("next", next);
    navigate(
      {
        pathname: "/auth/callback",
        search: `?${params.toString()}`,
        hash: location.hash,
      },
      { replace: true },
    );
  }, [location.hash, location.pathname, location.search, navigate]);

  return null;
}

function JobDetailRoute() {
  const { jobId } = useParams<{ jobId: string }>();
  return <JobDetail jobId={jobId || ""} />;
}

function LearningPathRoute() {
  const { pathId } = useParams<{ pathId: string }>();
  return <LearningPath pathId={pathId || ""} />;
}

function NotFoundPage() {
  return (
    <SystemErrorPanel
      code="404"
      eyebrow=""
      title="Page not found"
      description="That Career Copilot page does not exist or may have been moved."
      buttonLabel="Return home"
      buttonHref="/"
      secondaryLabel="Go to Dashboard"
      secondaryHref="/dashboard"
    />
  );
}

function LegacyPublicProfileRedirect() {
  const { username } = useParams<{ username: string }>();
  return <Navigate to={`/${username || ""}`} replace />;
}

function PublicProfileRoute() {
  const { username } = useParams<{ username: string }>();
  if (!isPublicProfileUsername(username)) return <NotFoundPage />;
  return <PublicProfile username={username || ""} />;
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
    <ErrorBoundary>
      <ThemeFavicon />
      <CaptureEmailConfirmationRedirect />
      <PwaInstallPrompt />
      <PullToRefresh>
      <Routes>
        <Route path="/" element={<LazyBoundary><LandingPage /></LazyBoundary>} />
        <Route
          path="/teams"
          element={
            <LazyBoundary fallback={<RouteFallback label="Loading team…" />}>
              <TeamsPage />
            </LazyBoundary>
          }
        />
        <Route
          path="/privacy"
          element={
            <LazyBoundary fallback={<RouteFallback label="Loading privacy policy…" />}>
              <PrivacyPolicyPage />
            </LazyBoundary>
          }
        />
        <Route
          path="/terms"
          element={
            <LazyBoundary fallback={<RouteFallback label="Loading terms of service…" />}>
              <TermsOfServicePage />
            </LazyBoundary>
          }
        />
        <Route
          element={
            <LazyBoundary fallback={<RouteFallback label="Loading sign-in…" />}>
              <AuthScreens />
            </LazyBoundary>
          }
        >
          <Route path="/sign-in" element={null} />
          <Route path="/sign-up" element={null} />
          <Route path="/signin" element={null} />
          <Route path="/signup" element={null} />
        </Route>
        <Route
          path="/forgot-password"
          element={
            <LazyBoundary>
              <PasswordScreen />
            </LazyBoundary>
          }
        />
        <Route
          path="/reset-password"
          element={
            <LazyBoundary>
              <PasswordScreen reset />
            </LazyBoundary>
          }
        />
        <Route path="/verify-email" element={<Navigate to="/sign-in" replace />} />
        <Route path="/auth/callback" element={<LazyBoundary fallback={<RouteFallback label="Connecting your account…" />}><AuthRedirectRoute /></LazyBoundary>} />
        <Route path="/auth/confirm" element={<LazyBoundary fallback={<RouteFallback label="Connecting your account…" />}><AuthRedirectRoute /></LazyBoundary>} />
        <Route element={<ProtectedRoute />}>
          <Route
            path="/onboarding"
            element={
              <LazyBoundary>
                <Onboarding />
              </LazyBoundary>
            }
          />
          <Route element={<Suspense fallback={<RouteFallback />}><WorkspaceRoute /></Suspense>}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/jobs" element={<JobsHome />} />
            <Route path="/jobs/saved" element={<JobsHome savedOnly />} />
            <Route path="/jobs/:jobId" element={<JobDetailRoute />} />
            <Route path="/community" element={<CommunityProfiles />} />
            <Route path="/learning" element={<LearningHome />} />
            <Route path="/learning/:pathId" element={<LearningPathRoute />} />
            <Route
              path="/learning/topic/:topicId"
              element={<Navigate to="/learning" replace />}
            />
            <Route path="/mock-interview" element={<InterviewHome />} />
            <Route path="/mock-interview/live" element={<InterviewLive />} />
            <Route path="/mock-interview/reports" element={<InterviewReports />} />
            <Route
              path="/mock-interview/preparation"
              element={<InterviewPreparationHome />}
            />
            <Route
              path="/mock-interview/report/:sessionId"
              element={<InterviewReport />}
            />
            <Route
              path="/mock-interview/practice"
              element={<Navigate to="/mock-interview/reports" replace />}
            />
            <Route
              path="/mock-interview/setup"
              element={<Navigate to="/mock-interview/live" replace />}
            />
            <Route
              path="/mock-interview/session/:sessionId"
              element={<Navigate to="/mock-interview" replace />}
            />
            <Route path="/resume-analysis" element={<AnalysisHistory />} />
            <Route path="/resume-analysis/new" element={<NewAnalysis />} />
            <Route
              path="/resume-analysis/report/:reportId/improve"
              element={<ResumeImprovement />}
            />
            <Route
              path="/resume-analysis/report/:reportId"
              element={<AtsReport />}
            />
            <Route
              path="/resume-studio"
              element={<Navigate to="/resume-analysis" replace />}
            />
            <Route
              path="/resume-analysis/review"
              element={<Navigate to="/resume-analysis?tab=upload" replace />}
            />
            <Route path="/settings" element={<SettingsWorkspace />}>
              <Route index element={<Navigate to="/settings/profile" replace />} />
              <Route path="profile" element={null} />
              <Route path="account" element={null} />
              <Route path="preferences" element={null} />
              <Route path="privacy" element={null} />
            </Route>
          </Route>
        </Route>
        <Route path="/u/:username" element={<LegacyPublicProfileRedirect />} />
        <Route path="/:username" element={<LazyBoundary><PublicProfileRoute /></LazyBoundary>} />
        <Route path="*" element={<LazyBoundary><NotFoundPage /></LazyBoundary>} />
      </Routes>
      </PullToRefresh>
    </ErrorBoundary>
    </MotionConfig>
  );
}
