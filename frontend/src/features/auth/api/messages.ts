export type AuthOperation = "signin" | "signup" | "callback" | "password";
export type AuthFailure = { message?: string; status?: number; code?: string };

export function needsEmailVerification(error: AuthFailure) {
  return /^(email_not_confirmed|email_not_verified)$/.test(error.code ?? "") ||
    /email (?:is )?not (?:confirmed|verified)|verify your email/i.test(error.message ?? "");
}

export function usernameTaken(error: AuthFailure) {
  return error.code === "username_taken" || /username is already taken|\[username_taken\]/i.test(error.message ?? "");
}

export function authMessage(operation: AuthOperation, error: AuthFailure): string {
  const detail = error.message ?? "";
  const code = error.code ?? "";
  if (operation === "signin" && needsEmailVerification(error)) {
    return "Your email hasn't been verified yet. Open the verification link in your inbox before signing in.";
  }
  if (error.status === 429 || /rate.limit|too many requests/i.test(code + " " + detail)) {
    if (operation === "signin") return "Too many sign-in attempts. Wait a moment and try again.";
    return "Too many requests. Wait a moment and try again.";
  }
  if (code === "network" || (typeof navigator !== "undefined" && navigator.onLine === false)) {
    return "We couldn't connect. Check your internet connection and try again.";
  }
  if (code === "timeout" || /timed out|taking too long/i.test(detail)) {
    return "This is taking longer than expected. Please try again shortly.";
  }
  if (operation === "signin" && (error.status === 401 || code === "invalid_credentials" || /invalid login credentials|password is incorrect/i.test(detail))) {
    return "The sign-in details are incorrect. Check them and try again.";
  }
  if (operation === "signup" && code === "phone_taken") return "That phone number is already taken.";
  if (operation === "signup" && code === "user_already_exists") return "An account with this email already exists.";
  if (operation === "signup" && error.status === 409 && !usernameTaken(error)) {
    return "We couldn't create an account with these details. Check them or try signing in.";
  }
  if (operation === "password" && code === "invalid_current_password") {
    return "The current password is incorrect. Check it and try again.";
  }
  if (operation === "password" && code === "invalid_password") return "Use at least 8 characters for your new password.";
  if (operation === "password" && (error.status === 401 || error.status === 403)) {
    return "Sign in again and check your current password before retrying.";
  }
  if ((error.status && error.status >= 500) || code === "configuration" || /not configured|server is unavailable/i.test(detail)) {
    if (operation === "signin") return "Sign-in is temporarily unavailable. Please try again shortly.";
    if (operation === "signup") return "Account creation is temporarily unavailable. Please try again shortly.";
  }
  return "Something went wrong. Please try again.";
}
