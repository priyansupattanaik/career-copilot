import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const verifyOtpMock = vi.fn();
const exchangeCodeForSessionMock = vi.fn();
const setSessionMock = vi.fn();
const getSessionMock = vi.fn();
const signOutMock = vi.fn();
const signupMock = vi.fn();
const signInWithPasswordMock = vi.fn();

vi.mock("@/features/auth/supabase", () => ({
  SupabaseWebConfigError: class SupabaseWebConfigError extends Error {
    code = "supabase/web-config-missing";
  },
  getSupabaseWebConfigStatus: () => ({ configured: true, missing: [] }),
  signupClient: async () => ({ auth: { signUp: signupMock, signOut: signOutMock } }),
  supabaseAuthClient: async () => ({
    auth: {
      verifyOtp: verifyOtpMock,
      exchangeCodeForSession: exchangeCodeForSessionMock,
      setSession: setSessionMock,
      getSession: getSessionMock,
      signOut: signOutMock,

      signInWithPassword: signInWithPasswordMock,
    },
  }),
}));

import { createClient } from "../api/client";
import { returnDestination, safeRedirectPath } from "../safe-path";

describe("auth callback and confirmation flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      location: { origin: "https://careercopilotai.vercel.app", href: "https://careercopilotai.vercel.app/auth/callback" },
      history: { state: null, replaceState: vi.fn() },
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
        get length() { return store.size; },
        key: (i: number) => Array.from(store.keys())[i] ?? null,
      },
      sessionStorage: { length: 0, key: () => null, removeItem: () => undefined },
    });
    vi.stubGlobal("document", { cookie: "" });
    signOutMock.mockResolvedValue({ error: null });
    getSessionMock.mockResolvedValue({ data: { session: null } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/auth/confirm-email")) {
          return new Response(JSON.stringify({ confirmed: true }), { status: 200 });
        }
        if (url.endsWith("/auth/supabase")) {
          return new Response(
            JSON.stringify({ access_token: "app-jwt-123", user: { id: "u1", email: "a@example.com" } }),
            { status: 200 },
          );
        }
        if (url.endsWith("/auth/reset-password")) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (url.endsWith("/auth/sign-in")) {
          return new Response(
            JSON.stringify({ error: { code: "email_not_confirmed", message: "Your email is not verified yet." } }),
            { status: 403 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("1. confirms valid implicit access_token + refresh_token callback and clears provider session", async () => {
    setSessionMock.mockResolvedValue({ data: { session: { access_token: "sb-tok-1" } }, error: null });
    const url = new URL("https://careercopilotai.vercel.app/auth/callback?next=%2Fsign-in#access_token=sb-tok-1&refresh_token=ref-1&type=signup");
    const res = await createClient().auth.completeAuthRedirect(url, true);
    expect(res.error).toBeNull();
    expect(res.emailConfirmed).toBe(true);
    expect(setSessionMock).toHaveBeenCalledWith({ access_token: "sb-tok-1", refresh_token: "ref-1" });
    expect(signOutMock).toHaveBeenCalled();
  });

  it("2. rejects invalid confirmation token", async () => {
    verifyOtpMock.mockResolvedValue({ data: { session: null }, error: { message: "Token has expired or is invalid", status: 403 } });
    const url = new URL("https://careercopilotai.vercel.app/auth/confirm?token_hash=badhash&type=signup");
    const res = await createClient().auth.completeAuthRedirect(url, true);
    expect(res.emailConfirmed).toBe(false);
    expect(res.error?.message).toContain("expired or is invalid");
  });

  it("3. rejects expired confirmation token", async () => {
    const url = new URL("https://careercopilotai.vercel.app/auth/callback?error=access_denied&error_code=otp_expired");
    const res = await createClient().auth.completeAuthRedirect(url, true);
    expect(res.emailConfirmed).toBe(false);
    expect(res.error?.code).toBe("callback_interrupted");
  });

  it("4. handles previously consumed confirmation link error", async () => {
    exchangeCodeForSessionMock.mockResolvedValue({ data: { session: null }, error: { message: "Code already used", status: 400 } });
    const url = new URL("https://careercopilotai.vercel.app/auth/callback?code=used-code-123&next=%2Fsign-in");
    const res = await createClient().auth.completeAuthRedirect(url, true);
    expect(res.emailConfirmed).toBe(false);
    expect(res.error?.message).toBe("Code already used");
  });

  it("5. rejects missing callback parameters", async () => {
    const url = new URL("https://careercopilotai.vercel.app/auth/callback?next=%2Fsign-in");
    const res = await createClient().auth.completeAuthRedirect(url, true);
    expect(res.emailConfirmed).toBe(false);
    expect(res.error?.code).toBe("callback_missing");
  });

  it("6. supports token_hash verification flow via verifyOtp", async () => {
    verifyOtpMock.mockResolvedValue({ data: { session: { access_token: "otp-access-1" } }, error: null });
    const url = new URL("https://careercopilotai.vercel.app/auth/confirm?token_hash=th-valid-123&type=signup");
    const res = await createClient().auth.completeAuthRedirect(url, true);
    expect(res.error).toBeNull();
    expect(res.emailConfirmed).toBe(true);
    expect(verifyOtpMock).toHaveBeenCalledWith({ token_hash: "th-valid-123", type: "signup" });
  });

  it("7. supports authorization-code PKCE confirmation flow", async () => {
    exchangeCodeForSessionMock.mockResolvedValue({ data: { session: { access_token: "pkce-access-1" } }, error: null });
    const url = new URL("https://careercopilotai.vercel.app/auth/callback?code=pkce-code-1&next=%2Fsign-in");
    const res = await createClient().auth.completeAuthRedirect(url, true);
    expect(res.error).toBeNull();
    expect(res.emailConfirmed).toBe(true);
    expect(exchangeCodeForSessionMock).toHaveBeenCalledWith("pkce-code-1");
  });

  it("8. supports non-confirmation OAuth access_token callback", async () => {
    setSessionMock.mockResolvedValue({ data: { session: { access_token: "oauth-tok-1" } }, error: null });
    const url = new URL("https://careercopilotai.vercel.app/auth/callback?next=%2Fdashboard#access_token=oauth-tok-1&refresh_token=oauth-ref-1");
    const res = await createClient().auth.completeAuthRedirect(url, false);
    expect(res.error).toBeNull();
    expect(res.emailConfirmed).toBe(false);
    expect(res.data.session?.access_token).toBe("app-jwt-123");
  });

  it("9. deduplicates duplicate callback execution for the same URL", async () => {
    exchangeCodeForSessionMock.mockResolvedValue({ data: { session: { access_token: "dedup-tok-1" } }, error: null });
    const url = new URL("https://careercopilotai.vercel.app/auth/callback?code=dedup-code-1&next=%2Fsign-in");
    const c = createClient();
    const [r1, r2] = await Promise.all([c.auth.completeAuthRedirect(url, true), c.auth.completeAuthRedirect(url, true)]);
    expect(r1.emailConfirmed).toBe(true);
    expect(r2.emailConfirmed).toBe(true);
    expect(exchangeCodeForSessionMock).toHaveBeenCalledTimes(1);
  });

  it("10. ignores unrelated stored browser session during callback", async () => {
    getSessionMock.mockResolvedValue({ data: { session: { access_token: "unrelated-other-user-tok" } } });
    const url = new URL("https://careercopilotai.vercel.app/auth/callback?next=%2Fsign-in");
    const res = await createClient().auth.completeAuthRedirect(url, true);
    expect(res.emailConfirmed).toBe(false);
    expect(res.error?.code).toBe("callback_missing");
  });

  const signup = () => createClient().auth.signUp({email:"sample@example.invalid", password:"fixture-only"});
  const user = { id: "uid", identities: [{ provider: "email" }] };
  const session = { user, access_token: "temporary" };

  it("creates the app account before clearing both sessions", async () => {
    signupMock.mockResolvedValueOnce({ data: { user, session } });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({user, email_confirmation_required:false}, {status:201}));
    expect((await signup()).error).toBeNull();
    expect(signOutMock).toHaveBeenCalledWith({scope:"local"});
    expect(vi.mocked(fetch).mock.invocationCallOrder[0]).toBeLessThan(signOutMock.mock.invocationCallOrder[0]);
    expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/auth\/sign-out$/), expect.anything());
    expect((await createClient().auth.getSession()).data.session).toBeNull();
  });

  it("allows immediate signup when provider returns no session and still rejects duplicates", async () => {
    signupMock.mockResolvedValueOnce({data:{user, session:null}});
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({user, email_confirmation_required:false}, {status:201}));
    expect((await signup()).error).toBeNull();
    vi.mocked(fetch).mockClear();
    signupMock.mockResolvedValueOnce({error:{code:"user_already_exists",message:"Duplicate"}});
    expect((await signup()).error?.code).toBe("user_already_exists");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([409,500])("does not swallow app failure %s and signs out", async status => {
    signupMock.mockResolvedValueOnce({data:{user,session}});
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, {status}));
    expect((await signup()).error?.status).toBe(status);
    expect(signOutMock).toHaveBeenCalledWith({scope:"local"});
  });

  it("completes signup cleanly even if local provider logout reports an error", async () => {
    signupMock.mockResolvedValueOnce({data:{user,session}});
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({user,email_confirmation_required:false}));
    signOutMock.mockResolvedValueOnce({error:{message:"Logout unavailable",status:503}});
    expect((await signup()).error).toBeNull();
  });

  it("12. synchronizes confirmed account with /auth/confirm-email", async () => {
    verifyOtpMock.mockResolvedValue({ data: { session: { access_token: "sync-tok-1" } }, error: null });
    const url = new URL("https://careercopilotai.vercel.app/auth/confirm?token_hash=sync-hash-1&type=email");
    const res = await createClient().auth.completeAuthRedirect(url, true);
    expect(res.emailConfirmed).toBe(true);
    const fetchMock = vi.mocked(fetch);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/auth\/confirm-email$/),
      expect.objectContaining({ method: "POST", body: JSON.stringify({ access_token: "sync-tok-1" }) }),
    );
  });

  it("13. validates safe redirect destinations", () => {
    expect(safeRedirectPath("/dashboard")).toBe("/dashboard");
    expect(safeRedirectPath("https://evil.example.com")).toBe("/dashboard");
    expect(safeRedirectPath("//evil.example.com")).toBe("/dashboard");
    expect(returnDestination("/jobs")).toBe("/jobs");
    expect(returnDestination("https://evil.example.com")).toBeNull();
  });

  it("14. handles password recovery regression", async () => {
    const res = await createClient().auth.resetPasswordForEmail("syn@example.com");
    expect(res.error).toBeNull();
  });

  it("15. rejects unconfirmed login with 403 email_not_confirmed", async () => {
    const res = await createClient().auth.signInWithPassword({ identifier: "unconfirmed@example.com", password: "Password123!" });
    expect(res.data.session).toBeNull();
    expect(res.error?.status).toBe(403);
    expect(res.error?.code).toBe("email_not_confirmed");
  });
});
