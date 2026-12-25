import { useEffect, useMemo, useState, type SyntheticEvent } from "react";

/** URLs that 404'd, stalled, or came back as a tiny placeholder. Never requested again. */
const failedLogoUrls = new Set<string>();
const LOGO_LOAD_TIMEOUT_MS = 3500;

const NON_EMPLOYER_DOMAINS = [
  "benefit-info.com",
  "notion.site",
  "notion.so",
] as const;

const CAREER_SUBDOMAIN_PREFIXES = [
  "careers.",
  "jobs.",
  "apply.",
  "talent.",
  "recruiting.",
  "hiring.",
  "join.",
  "boards.",
] as const;

const SECOND_LEVEL_PUBLIC_LABELS = new Set(["co", "com", "org", "net", "edu", "gov", "ac"]);

const AGGREGATOR_DOMAINS = [
  "freehire.me",
  "linkedin.com",
  "indeed.com",
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "workday.com",
  "myworkdayjobs.com",
  "smartrecruiters.com",
  "breezy.hr",
  "icims.com",
  "jobvite.com",
  "ziprecruiter.com",
  "glassdoor.com",
  "remotive.com",
  "remoteok.com",
  "jobicy.com",
  "himalayas.app",
  "adzuna.co.uk",
  "adzuna.com",
  "adzuna.in",
] as const;

const REGIONAL_AGGREGATOR_RE = /(?:^|\.)(?:glassdoor|indeed|linkedin|adzuna)\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/i;

function hasUnsafeLogoChars(value: string): boolean {
  if (/[\s\\]/.test(value)) return true;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

function isSafeLogoUrl(value: string): boolean {
  if (!value || hasUnsafeLogoChars(value)) return false;
  if (value.startsWith("//")) return false;
  if (value.startsWith("/")) return true;
  if (!/^https:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function isAggregatorHost(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (AGGREGATOR_DOMAINS.some(blocked => name === blocked || name.endsWith(`.${blocked}`))) return true;
  return REGIONAL_AGGREGATOR_RE.test(name);
}

function aggregatorFavicon(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith("duckduckgo.com") && parsed.pathname.includes("/ip3/")) {
      const target = decodeURIComponent(parsed.pathname.split("/ip3/")[1] || "").replace(/\.ico$/i, "");
      return Boolean(target) && isAggregatorHost(target);
    }
    if (host.includes("google.") && parsed.pathname.includes("/s2/favicons")) {
      const domain = parsed.searchParams.get("domain") || "";
      return Boolean(domain) && isAggregatorHost(domain);
    }
  } catch {
    return false;
  }
  return false;
}

function isNonEmployerHost(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (NON_EMPLOYER_DOMAINS.some(blocked => name === blocked || name.endsWith(`.${blocked}`))) return true;
  if (name.startsWith("benefits.") || name.includes(".benefits.")) return true;
  return false;
}

function stripCareerSubdomains(host: string): string {
  let current = host;
  let changed = true;
  while (changed) {
    changed = false;
    if (current.startsWith("www.")) {
      current = current.slice(4);
      changed = true;
      continue;
    }
    for (const prefix of CAREER_SUBDOMAIN_PREFIXES) {
      if (current.startsWith(prefix)) {
        const candidate = current.slice(prefix.length);
        const parts = candidate.split(".");
        // Preserve root domain; don't strip into a bare public suffix like co.uk or com.au.
        if (parts.length >= 2 && !(parts.length === 2 && SECOND_LEVEL_PUBLIC_LABELS.has(parts[0]) && parts[1].length <= 3)) {
          current = candidate;
          changed = true;
          break;
        }
      }
    }
  }
  return current;
}

function employerDomain(value?: string | null): string | null {
  if (!value || /[\s\\/@?#:]/.test(value) || hasUnsafeLogoChars(value)) return null;
  let host = value.toLowerCase().replace(/\.$/, "");
  host = stripCareerSubdomains(host);
  if (
    !/^[a-z0-9.-]+$/.test(host)
    || !host.includes(".")
    || host.startsWith(".")
    || host.endsWith(".")
    || host.includes("..")
    || host === "localhost"
    || host.endsWith(".localhost")
    || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)
  ) return null;
  const labels = host.split(".");
  if (labels.some(label => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-"))) return null;
  if (isAggregatorHost(host) || isNonEmployerHost(host)) return null;
  return host;
}

function logoCandidates(logoUrl?: string | null, domain?: string | null): string[] {
  const urls: string[] = [];
  const add = (url?: string | null) => {
    if (!url || urls.includes(url) || failedLogoUrls.has(url) || !isSafeLogoUrl(url) || aggregatorFavicon(url)) return;
    urls.push(url);
  };
  add(logoUrl);
  const host = employerDomain(domain);
  if (host) {
    add(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
    add(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`);
  }
  return urls;
}

export function CompanyLogo({ company, logoUrl, domain }: {
  company: string;
  logoUrl?: string | null;
  domain?: string | null;
}) {
  return <CompanyLogoMark key={`${logoUrl ?? ""}\n${domain ?? ""}`} company={company} logoUrl={logoUrl} domain={domain} />;
}

function CompanyLogoMark({ company, logoUrl, domain }: {
  company: string;
  logoUrl?: string | null;
  domain?: string | null;
}) {
  const monogram = company.trim().slice(0, 1).toUpperCase() || "–";
  const candidates = useMemo(() => logoCandidates(logoUrl, domain), [logoUrl, domain]);
  const [index, setIndex] = useState(0);
  const [ready, setReady] = useState(false);
  const current = candidates[index];

  useEffect(() => {
    if (!current || ready) return;
    const timer = window.setTimeout(() => {
      failedLogoUrls.add(current);
      setReady(false);
      setIndex(position => (candidates[position] === current ? position + 1 : position));
    }, LOGO_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [current, ready, candidates]);

  function fail(url: string) {
    failedLogoUrls.add(url);
    setReady(false);
    setIndex(position => (candidates[position] === url ? position + 1 : position));
  }

  function onLoad(event: SyntheticEvent<HTMLImageElement>) {
    if (!current) return;
    const image = event.currentTarget;
    if (image.naturalWidth === 0 || (image.naturalWidth <= 16 && image.naturalHeight <= 16)) {
      fail(current);
      return;
    }
    setReady(true);
  }

  return (
    <span className={ready && current ? "jobs-company-mark has-logo" : "jobs-company-mark"} aria-hidden="true">
      <span className="jobs-company-monogram">{monogram}</span>
      {current ? (
        <img
          key={current}
          className={ready ? "jobs-company-logo is-ready" : "jobs-company-logo"}
          src={current}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          width={42}
          height={42}
          draggable={false}
          onError={() => fail(current)}
          onLoad={onLoad}
        />
      ) : null}
    </span>
  );
}
