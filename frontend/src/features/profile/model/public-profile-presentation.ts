/** Presentation helpers for the public portfolio. They do not fetch remote URLs. */

const UNSAFE_SCHEMES = ["javascript:", "data:", "file:", "vbscript:"];

export type LinkKind = "github" | "linkedin" | "website" | "portfolio" | "other";

export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > 500) return null;
  if (hasForbiddenUrlChars(text)) return null;
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    return null;
  }
  if (hasForbiddenUrlChars(decoded)) return null;
  const compact = decoded.replace(/\s+/g, "").toLowerCase();
  if (UNSAFE_SCHEMES.some((scheme) => compact.startsWith(scheme))) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) return null;
  if (url.username || url.password) return null;
  return text;
}

export function safeAvatarUrl(value: unknown): string | null {
  const url = safeHttpUrl(value);
  if (!url) return null;
  const lowered = url.toLowerCase();
  if (lowered.includes("token=")) return null;
  if (lowered.includes("/storage/v1/object/") || lowered.includes("/object/sign/")) return null;
  return url;
}

export function linkPresentation(label: unknown): { kind: LinkKind; name: string } {
  const raw = typeof label === "string" ? label.trim() : "";
  const key = raw.toLowerCase();
  if (key === "github") return { kind: "github", name: "GitHub" };
  if (key === "linkedin") return { kind: "linkedin", name: "LinkedIn" };
  if (key === "website") return { kind: "website", name: "Website" };
  if (key === "portfolio") return { kind: "portfolio", name: "Portfolio" };
  if (key === "other" || !raw) return { kind: "other", name: "Link" };
  return { kind: "other", name: raw };
}

export function projectLinkName(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === "github.com" || host.endsWith(".github.com")) return "GitHub";
  } catch {
    return "Project link";
  }
  return "Project link";
}

export function readableHost(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}${parsed.pathname === "/" ? "" : parsed.pathname}`.replace(/\/$/, "");
  } catch {
    return url;
  }
}

export function textItems(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? "").trim()).filter(Boolean);
  }
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

export function knownDate(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  return text.slice(0, 10);
}

export function yearsLabel(value: unknown): string {
  if (value == null || value === "") return "";
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return "";
  const shown = Number.isInteger(amount) ? String(amount) : String(amount);
  return amount === 1 ? "1 year of experience" : `${shown} years of experience`;
}

function hasForbiddenUrlChars(value: string): boolean {
  return Array.from(value).some((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127 || /\s/.test(char);
  });
}
