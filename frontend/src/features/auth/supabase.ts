import type { SupabaseClient } from "@supabase/supabase-js";
import { supabasePublishableKey, supabaseUrl } from "@/shared/config";

export class SupabaseWebConfigError extends Error {
  public readonly code = "supabase/web-config-missing";

  public constructor(public readonly missing: string[]) {
    super(`Supabase authentication is not configured in the browser. Missing: ${missing.join(", ")}.`);
    this.name = "SupabaseWebConfigError";
  }
}
export function getSupabaseWebConfigStatus() {
  const missing = [
    !supabaseUrl ? "VITE_SUPABASE_URL" : "",
    !supabasePublishableKey ? "VITE_SUPABASE_PUBLISHABLE_KEY" : "",
  ].filter(Boolean);
  return { configured: missing.length === 0, missing };
}

let client: Promise<SupabaseClient> | null = null;

export async function supabaseAuthClient(): Promise<SupabaseClient> {
  const status = getSupabaseWebConfigStatus();
  if (!status.configured) throw new SupabaseWebConfigError(status.missing);
  client ??= import("@supabase/supabase-js").then(({ createClient }) => createClient(supabaseUrl!, supabasePublishableKey!, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // AuthRedirectRoute handles callback parameters explicitly via completeAuthRedirect().
      // Leaving detectSessionInUrl enabled races with React mount and double-consumes codes/tokens.
      detectSessionInUrl: false,
    },
  })).catch(error => {
    client = null;
    throw error;
  });
  return client;
}

// Signup must never persist a provider session or notify the main auth client.
export async function signupClient() {
  const status = getSupabaseWebConfigStatus();
  if (!status.configured) throw new SupabaseWebConfigError(status.missing);
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(supabaseUrl!, supabasePublishableKey!, {
    auth: {
      storageKey: "career-copilot-signup",
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
