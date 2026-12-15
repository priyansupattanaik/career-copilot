import {
  ACCESS_TOKEN_STORAGE_KEY,
  resolveApiBase,
  isDemoCookiePresent,
} from "@/shared/config";
import { supabaseAuthClient, SupabaseWebConfigError } from "@/features/auth/supabase";
import { authCallbackUrl } from "@/features/auth/public-origin";
import type { AuthFailure } from "@/features/auth/api/messages";
import { APP_AUTH_TIMEOUT_MS, isTimeoutError, withTimeout } from "@/features/auth/api/timeout";

type AuthError = (AuthFailure & { message: string }) | null;
const inflightRedirects = new Map<string, Promise<{
  data: { session: { access_token: string } | null; user: AuthUser | null };
  error?: AuthError;
  emailConfirmed: boolean;
}>>();

function stripCallbackParamsFromLocation(url: URL) {
  if (typeof window === "undefined") return;
  try {
    const clean = new URL(window.location.href);
    for (const key of ["code", "token_hash", "type", "error", "error_code", "error_description"]) {
      clean.searchParams.delete(key);
    }
    clean.hash = "";
    if (clean.href !== window.location.href && clean.origin === url.origin) {
      window.history.replaceState(window.history.state, "", clean.pathname + clean.search);
    }
  } catch {
    // Best-effort URL cleanup only.
  }
}
type AuthUser = {
  id: string;
  email: string;
  auth_provider?: "email" | "google" | "unknown";
  user_metadata?: { full_name?: string };
};

function token() {
  return typeof window === "undefined" ? "" : window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) || "";
}

function saveToken(value: string) {
  window.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, value);
  // Real sign-in must never stay trapped in demo mode (empty in-memory API).
  document.cookie = `career_copilot_demo=; Max-Age=0; Path=/; SameSite=Lax`;
}

function clearAccountClientState() {
  if (typeof window === "undefined") return;
  const keep = new Set(["career-copilot-theme", "career-copilot-motion-paused"]);
  for (const store of [window.localStorage, window.sessionStorage]) {
    const keys: string[] = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (!key || keep.has(key)) continue;
      if (key.startsWith("career_copilot") || key.startsWith("career-copilot")) {
        keys.push(key);
      }
    }
    keys.forEach((key) => store.removeItem(key));
  }
  document.cookie = `career_copilot_session=; Max-Age=0; Path=/; SameSite=Lax`;
}

function authFailure(error: unknown): NonNullable<AuthError> {
  const failure = error as AuthFailure | undefined;
  return {
    message: failure?.message ?? "Authentication request failed.",
    status: failure?.status,
    code: failure?.code ?? (isTimeoutError(error) ? "timeout" : error instanceof SupabaseWebConfigError ? "configuration" : undefined),
  };
}

async function request(path: string, body?: unknown) {
  const accessToken = token();
  const endpoint = `${resolveApiBase()}${path}`;
  const deadline = AbortSignal.timeout(APP_AUTH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      signal: deadline,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error("Authentication request could not connect."), { code: deadline.aborted ? "timeout" : "network" });
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || payload?.detail || `Authentication request failed (${response.status}).`;
    throw Object.assign(new Error(typeof message === "string" ? message : "Authentication request failed."), {
      status: response.status, code: payload?.error?.code,
    });
  }
  if (
    path !== "/auth/resend" &&
    path !== "/auth/reset-password" &&
    path !== "/auth/sign-out" &&
    path !== "/auth/sign-up" &&
    path !== "/auth/confirm-email" &&
    path !== "/auth/session" &&
    !payload?.access_token
  ) {
    throw new Error("Authentication server returned an incomplete session. Please try again.");
  }
  return payload;
}

export function createClient() {
  async function signInWithSupabaseAccessToken(accessToken: string) {
    try {
      const payload = await request("/auth/supabase", { access_token: accessToken });
      saveToken(payload.access_token);
      return {
        data: { session: { access_token: payload.access_token }, user: payload.user },
        error: null as AuthError,
        emailConfirmed: false,
      };
    } catch (error) {
      return {
        data: { session: null, user: null },
        error: authFailure(error),
        emailConfirmed: false,
      };
    }
  }

  return {
    auth: {
      async signInWithPassword({ identifier, email, password }: { identifier?: string; email?: string; password: string }) {
        const trimmed = (identifier ?? email ?? "").trim();
        try {
          const payload = await request("/auth/sign-in", { identifier: trimmed, password });
          saveToken(payload.access_token);
          return { data: { session: { access_token: payload.access_token }, user: payload.user }, error: null as AuthError };
        } catch (error) {
          const failure = authFailure(error);
          // Keep the alternate Supabase email path for canonical credential rejections.
          if (failure.status !== 401 || !trimmed.includes("@")) {
            return { data: { session: null, user: null }, error: failure };
          }
          try {
            const result = await withTimeout(
              supabaseAuthClient().then(client => client.auth.signInWithPassword({ email: trimmed, password })),
              "Supabase sign-in", APP_AUTH_TIMEOUT_MS,
            );
            if (!result.error && result.data.session?.access_token) {
              return await signInWithSupabaseAccessToken(result.data.session.access_token);
            }
            if (result.error) {
              return { data: { session: null, user: null }, error: authFailure(result.error) };
            }
          } catch (providerError) {
            if (!(providerError instanceof SupabaseWebConfigError)) {
              return { data: { session: null, user: null }, error: authFailure(providerError) };
            }
          }
          return { data: { session: null, user: null }, error: failure };
        }
      },
      async signUp({
        email,
        password,
        options,
      }: {
        email: string;
        password: string;
        options?: { data?: Record<string, unknown>; emailRedirectTo?: string; phone?: string };
      }) {
        const trimmed = email.trim();
        const phone = String(options?.phone || "").trim();
        const appBody = {
          email: trimmed,
          password,
          full_name: String(options?.data?.full_name || ""),
          ...(options?.data?.username ? { username: String(options.data.username) } : {}),
          ...(phone ? { phone } : {}),
        };

        const confirmationRedirect = options?.emailRedirectTo || authCallbackUrl("/sign-in");
        const inboxResult = {
          data: { session: null, user: null },
          error: null as AuthError,
          emailConfirmationSent: true,
        };

        try {
          const result = await withTimeout(
            supabaseAuthClient().then(client => client.auth.signUp({
              email: trimmed,
              password,
              options: {
                data: {
                  full_name: String(options?.data?.full_name || ""),
                  ...(options?.data?.username ? { username: String(options.data.username) } : {}),
                  ...(phone ? { phone } : {}),
                },
                emailRedirectTo: confirmationRedirect,
              },
            })),
            "Supabase sign-up",
            APP_AUTH_TIMEOUT_MS,
          );
          if (result.error) {
            const message = result.error.message || "Sign-up failed.";
            const already = /already registered|already exists|already been registered/i.test(message);
            if (!already) {
              return {
                data: { session: null, user: null },
                error: authFailure(result.error),
                emailConfirmationSent: false,
              };
            }
          }
          const supabaseUser = result.data.user;
          const identities = (supabaseUser as { identities?: unknown[] } | null)?.identities;
          if (Array.isArray(identities) && identities.length === 0) {
            return {
              data: { session: null, user: null },
              error: {
                message: "An account with this email already exists. Sign in instead.",
                status: 409,
              },
              emailConfirmationSent: false,
            };
          }
          try {
            await withTimeout(
              request("/auth/sign-up", {
                ...appBody,
                ...(supabaseUser?.id ? { supabase_uid: supabaseUser.id } : {}),
              }),
              "App sign-up",
              APP_AUTH_TIMEOUT_MS,
            );
          } catch (error) {
            const status = (error as Error & { status?: number }).status;
            const message = error instanceof Error ? error.message : "Sign-up failed.";
            if (authFailure(error).code === "username_taken" || /username is already taken/i.test(message)) {
              return {
                data: { session: null, user: null },
                error: { message: "That username is already taken.", code: "username_taken", status: 409 },
                emailConfirmationSent: false,
              };
            }
            if (status !== 409) {
              return {
                data: { session: null, user: null },
                error: authFailure(error),
                emailConfirmationSent: false,
              };
            }
          }
          if (result.data.session?.access_token) {
            try {
              await (await supabaseAuthClient()).auth.signOut();
            } catch {
              // Confirmation is still required before sign-in.
            }
          }
          return inboxResult;
        } catch (error) {
          return {
            data: { session: null, user: null },
            error: authFailure(error),
            emailConfirmationSent: false,
          };
        }
      },
      async resend({
        email,
        options,
      }: {
        type: string;
        email: string;
        options?: { emailRedirectTo?: string };
      }) {
        try {
          const result = await (await supabaseAuthClient()).auth.resend({
            type: "signup",
            email,
            options: options?.emailRedirectTo ? { emailRedirectTo: options.emailRedirectTo } : undefined,
          });
          return result.error ? { error: authFailure(result.error) } : { error: null as AuthError };
        } catch (error) {
          return { error: authFailure(error) };
        }
      },
      async signInWithOAuth({ provider, options }: { provider: string; options?: { redirectTo?: string } }) {
        if (provider !== "google") {
          return { data: null, error: { message: "Only Google sign-in is configured for authentication." } };
        }
        try {
          const redirectTo = options?.redirectTo
            ? new URL(options.redirectTo, window.location.origin).toString()
            : authCallbackUrl("/onboarding");
          const { data, error } = await (await supabaseAuthClient()).auth.signInWithOAuth({
            provider: "google",
            options: {
              redirectTo,
              skipBrowserRedirect: true,
            },
          });
          if (error) throw error;
          if (!data.url) return { data: null, error: { message: "Google sign-in did not return a redirect." } };
          return { data: { url: data.url }, error: null as AuthError };
        } catch (error) {
          return { data: null, error: authFailure(error) };
        }
      },
      async getSession() {
        const value = token();
        return {
          data: { session: value ? { access_token: value } : null },
          error: null as AuthError,
        };
      },
      async getUser() {
        if (isDemoCookiePresent()) {
          return {
            data: { user: { id: "demo-user", email: "demo@example.com", user_metadata: { full_name: "Demo Candidate" } } as AuthUser },
            error: null as AuthError,
          };
        }
        try {
          const payload = await request("/auth/session");
          return { data: { user: payload.user as AuthUser }, error: null as AuthError };
        } catch (error) {
          const status = (error as { status?: number }).status;
          return { data: { user: null }, error: { message: (error as Error).message, status } };
        }
      },
      async updateUser({
        password,
        current_password,
      }: {
        password: string;
        current_password?: string;
      }) {
        return request("/auth/update-password", {
          password,
          ...(current_password ? { current_password } : {}),
        })
          .then((payload) => {
            if (payload?.access_token) saveToken(String(payload.access_token));
            return { error: null as AuthError };
          })
          .catch((error) => ({ error: authFailure(error) }));
      },
      async resetPasswordForEmail(email: string, options?: unknown) {
        void options;
        return request("/auth/reset-password", { email })
          .then(() => ({ error: null as AuthError }))
          .catch((error) => ({ error: { message: (error as Error).message } }));
      },
      async completeAuthRedirect(url = new URL(window.location.href), confirmation = false) {
        const cacheKey = url.href;
        const existing = inflightRedirects.get(cacheKey);
        if (existing) return existing;

        const run = (async () => {
          const empty = { data: { session: null, user: null }, emailConfirmed: false };
          try {
            const hash = new URLSearchParams(url.hash.slice(1));
            const type = (hash.get("type") || url.searchParams.get("type") || "").toLowerCase();
            const code = url.searchParams.get("code");
            const tokenHash = url.searchParams.get("token_hash") || hash.get("token_hash");
            const accessToken = hash.get("access_token");
            const refreshToken = hash.get("refresh_token");
            if (url.searchParams.has("error") || url.searchParams.has("error_code") || hash.has("error") || hash.has("error_code")) {
              stripCallbackParamsFromLocation(url);
              return { ...empty, error: { message: "The authentication request did not complete.", code: "callback_interrupted" } };
            }
            if (!code && !tokenHash && !(accessToken && refreshToken)) {
              return { ...empty, error: { message: "No valid authentication response was received.", code: "callback_missing" } };
            }

            const client = await supabaseAuthClient();
            let sessionAccessToken = "";
            if (tokenHash) {
              const otpType = (type || "signup") as "signup" | "email" | "email_change" | "recovery" | "magiclink";
              const verified = await withTimeout(
                client.auth.verifyOtp({ token_hash: tokenHash, type: otpType }),
                "Provider verification",
                APP_AUTH_TIMEOUT_MS,
              );
              if (verified.error) throw verified.error;
              sessionAccessToken = verified.data.session?.access_token ?? "";
            } else if (code) {
              const exchanged = await withTimeout(client.auth.exchangeCodeForSession(code), "Provider exchange", APP_AUTH_TIMEOUT_MS);
              if (exchanged.error) throw exchanged.error;
              sessionAccessToken = exchanged.data.session?.access_token ?? "";
            } else if (accessToken && refreshToken) {
              const applied = await withTimeout(
                client.auth.setSession({ access_token: accessToken, refresh_token: refreshToken }),
                "Apply provider session",
                APP_AUTH_TIMEOUT_MS,
              );
              if (applied.error) throw applied.error;
              sessionAccessToken = applied.data.session?.access_token ?? "";
            }
            stripCallbackParamsFromLocation(url);
            if (!sessionAccessToken) {
              return { ...empty, error: { message: "No valid authentication response was received.", code: "callback_missing" } };
            }

            if (confirmation || /^(signup|email|email_change)$/.test(type) || url.searchParams.get("next") === "/sign-in") {
              try {
                await request("/auth/confirm-email", { access_token: sessionAccessToken });
              } finally {
                await withTimeout(client.auth.signOut(), "Verification sign-out").catch(() => undefined);
                window.localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
              }
              return { ...empty, error: null as AuthError, emailConfirmed: true };
            }
            return signInWithSupabaseAccessToken(sessionAccessToken);
          } catch (error) {
            stripCallbackParamsFromLocation(url);
            return { ...empty, error: authFailure(error) };
          } finally {
            setTimeout(() => inflightRedirects.delete(cacheKey), 5000);
          }
        })();

        inflightRedirects.set(cacheKey, run);
        return run;
      },
      async signOut() {
        window.localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
        clearAccountClientState();
        try {
          await (await supabaseAuthClient()).auth.signOut();
        } catch {
          // Supabase sign-out is best-effort if offline
        }
        if (isDemoCookiePresent()) return { error: null as AuthError };
        await request("/auth/sign-out").catch(() => undefined);
        return { error: null as AuthError };
      },
    },
  };
}

export function isDefinitiveSessionRejection(error: { status?: number } | null | undefined): boolean {
  return error?.status === 401 || error?.status === 403;
}
