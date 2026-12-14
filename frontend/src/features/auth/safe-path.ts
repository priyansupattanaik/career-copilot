const boundary = "https://internal.invalid";

function unsafeCharacters(value: string) {
  return value.includes("\\") || [...value].some(character => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127);
}

export function returnDestination(value: string | null | undefined): string | null {
  if (!value?.startsWith("/") || value.startsWith("//") || unsafeCharacters(value)) return null;
  try {
    const url = new URL(value, boundary);
    if (url.origin !== boundary) return null;
    let path = url.pathname;
    // Validate decoded path delimiters while preserving the original query.
    for (let depth = 0; path.includes("%"); depth++) {
      if (depth === 4) return null;
      path = decodeURIComponent(path);
      if (unsafeCharacters(path) || path.startsWith("//") || /[?#]/.test(path)) return null;
    }
    const normalized = new URL(path, boundary);
    if (normalized.origin !== boundary || /^\/(?:sign-in|sign-up|forgot-password|verify-email|auth)(?:\/|$)/i.test(normalized.pathname)) return null;
    decodeURI(url.search + url.hash);
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

export function safeRedirectPath(value: string | null | undefined, fallback = "/dashboard") {
  return returnDestination(value) ?? fallback;
}

export function entryHref(route: "/sign-in" | "/sign-up", next?: string | null, verified = false) {
  const params = new URLSearchParams();
  const destination = returnDestination(next);
  if (destination) params.set("next", destination);
  if (verified) params.set("verified", "1");
  return params.size ? route + "?" + params : route;
}
