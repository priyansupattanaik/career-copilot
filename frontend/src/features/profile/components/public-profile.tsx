import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Link } from "@/shared/ui/router-link";
import { ACCESS_TOKEN_STORAGE_KEY, resolveApiBase } from "@/shared/config";
import { demoApiRequest, isDemoSession } from "@/features/auth/demo-session";
import { isAbortError } from "@/shared/api/client";
import { BrandMark } from "@/components/ui/brand-mark";
import { ThemeToggle } from "@/shared/ui/theme-toggle";
import { copyTextToClipboard } from "@/shared/utils/clipboard";
import { isProfileOwner, normalizePublicProfileUsername } from "@/features/profile/model/public-profile-username";
import { publicProfileUrl } from "@/features/auth/public-origin";
import {
  knownDate,
  linkPresentation,
  projectLinkName,
  readableHost,
  safeAvatarUrl,
  safeHttpUrl,
  textItems,
  yearsLabel,
  type LinkKind,
} from "@/features/profile/model/public-profile-presentation";
import "../public-profile.css";

const GENERIC_TITLE = "Career Copilot";
const GENERIC_DESCRIPTION =
  "Career Copilot — private resume analysis, mock interviews, and job matching in one workspace.";
const UNAVAILABLE_COPY = "This profile is unavailable.";
const FAILURE_COPY = "We couldn't load this profile. Please try again.";

type Status = "loading" | "ready" | "unavailable" | "failure";

type PublicProfilePayload = {
  profile: Record<string, unknown>;
  sections: {
    links?: Array<{ url?: string; label?: string }>;
    projects?: Array<Record<string, unknown>>;
    skills?: Array<Record<string, unknown>>;
    experiences?: Array<Record<string, unknown>>;
    education?: Array<Record<string, unknown>>;
    certifications?: Array<Record<string, unknown>>;
    languages?: Array<Record<string, unknown>>;
  };
};

type ViewState = {
  username: string;
  status: Status;
  data: PublicProfilePayload | null;
};

function initialsFor(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0]?.toUpperCase() || "");
  return letters.join("") || "?";
}

function paragraphs(value: unknown): string[] {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function LinkGlyph({ kind }: { kind: LinkKind }) {
  if (kind === "github") {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2.4a9.6 9.6 0 0 0-3.03 18.72c.48.09.66-.2.66-.45v-1.62c-2.68.59-3.25-1.13-3.25-1.13-.44-1.12-1.08-1.42-1.08-1.42-.88-.6.07-.59.07-.59 1 .07 1.52 1.03 1.52 1.03.87 1.5 2.29 1.07 2.84.82.09-.63.34-1.07.61-1.31-2.14-.25-4.39-1.07-4.39-4.78 0-1.05.38-1.92 1-2.59-.1-.25-.43-1.24.1-2.58 0 0 .81-.26 2.65.99A9.2 9.2 0 0 1 12 7.1a9.2 9.2 0 0 1 2.42.33c1.84-1.25 2.65-.99 2.65-.99.54 1.34.2 2.33.1 2.58.62.67 1 1.54 1 2.59 0 3.72-2.25 4.52-4.4 4.77.35.3.66.9.66 1.81v2.69c0 .25.18.55.66.45A9.6 9.6 0 0 0 12 2.4Z" />
      </svg>
    );
  }
  if (kind === "linkedin") {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <path d="M5.8 8.2h3.1v9.4H5.8zM7.35 6.6a1.8 1.8 0 1 1 0-3.6 1.8 1.8 0 0 1 0 3.6Z" />
        <path d="M11.2 8.2h3v1.3h.04c.42-.8 1.45-1.64 2.99-1.64 3.2 0 3.79 2.1 3.79 4.83v4.91h-3.1v-4.36c0-1.04-.02-2.38-1.45-2.38-1.45 0-1.67 1.14-1.67 2.31v4.43h-3.1V8.2Z" />
      </svg>
    );
  }
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 4 9 14 14 0 0 1-4 9 14 14 0 0 1-4-9 14 14 0 0 1 4-9Z" />
    </svg>
  );
}

function ExternalLink({ href, name }: { href: string; name: string }) {
  return (
    <a className="pp-link" href={href} target="_blank" rel="noopener noreferrer">
      <span>{name}</span>
      <small>{readableHost(href)}</small>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function PageChrome({
  isLoggedIn,
  onShare,
  copied,
}: {
  isLoggedIn: boolean;
  onShare?: () => void;
  copied?: boolean;
}) {
  return (
    <header className="pp-nav" aria-label="Page navigation">
      <Link href={isLoggedIn ? "/dashboard" : "/"} className="pp-brand">
        <BrandMark compact />
        <span>Career Copilot</span>
      </Link>
      <div className="pp-nav-actions">
        <ThemeToggle compact />
        {onShare ? (
          <button type="button" className="pp-button" onClick={onShare} aria-label={copied ? "Profile link copied" : "Share profile"}>
            {copied ? "Link copied" : "Share profile"}
          </button>
        ) : null}
        {isLoggedIn ? (
          <Link className="pp-text-link" href="/dashboard">
            Dashboard
          </Link>
        ) : (
          <Link className="pp-text-link" href="/sign-in">
            Sign in
          </Link>
        )}
      </div>
    </header>
  );
}

export function PublicProfile({ username }: { username: string }) {
  const requested = normalizePublicProfileUsername(username);
  const [view, setView] = useState<ViewState>({ username: "", status: "loading", data: null });
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  const [sessionUsername, setSessionUsername] = useState<string | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const generation = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(false);
  const active = view.username === requested ? view : { username: requested, status: "loading" as const, data: null };

  useEffect(() => {
    const demo = isDemoSession();
    const hasToken = Boolean(window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY));
    setIsLoggedIn(demo || hasToken);
    if (!hasToken || demo) return;
    let ignore = false;
    const token = window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY);
    if (!token) return;
    fetch(`${resolveApiBase()}/profile`, { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (!ignore && payload?.profile?.username) setSessionUsername(String(payload.profile.username));
      })
      .catch(() => undefined);
    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    const requestId = ++generation.current;
    const path = `/public/profiles/${encodeURIComponent(requested)}`;
    const load = isDemoSession()
      ? demoApiRequest<PublicProfilePayload>(path)
      : fetch(`${resolveApiBase()}${path}`, { cache: "no-store" }).then(async (response) => {
          if (response.status === 404) throw Object.assign(new Error("unavailable"), { status: 404 });
          if (!response.ok) throw Object.assign(new Error("failure"), { status: response.status });
          return response.json() as Promise<PublicProfilePayload>;
        });
    load
      .then((payload) => {
        if (requestId !== generation.current) return;
        const returned = normalizePublicProfileUsername(String(payload?.profile?.username || ""));
        if (!returned || returned !== requested) {
          setView({ username: requested, status: "unavailable", data: null });
          return;
        }
        setView({ username: requested, status: "ready", data: payload });
      })
      .catch((reason: unknown) => {
        if (requestId !== generation.current || isAbortError(reason)) return;
        const status = typeof reason === "object" && reason && "status" in reason ? Number((reason as { status?: number }).status) : 0;
        setView({
          username: requested,
          status: status === 404 ? "unavailable" : "failure",
          data: null,
        });
      });
    return () => {
      // A response that already succeeded must not paint after the username changes.
      generation.current += 1;
    };
  }, [requested, attempt]);

  useEffect(() => {
    if (!restoreFocus.current) return;
    if (active.status === "loading") return;
    restoreFocus.current = false;
    headingRef.current?.focus();
  }, [active.status, active.username]);

  useEffect(() => {
    const description = document.querySelector('meta[name="description"]');
    const previousTitle = document.title;
    const previousDescription = description?.getAttribute("content") ?? GENERIC_DESCRIPTION;
    const profile = active.status === "ready" ? active.data?.profile : null;
    const name = String(profile?.full_name || profile?.username || "").trim();
    if (profile && name) {
      document.title = `${name} · Career Copilot`;
      const bio = String(profile.bio || "").replace(/\s+/g, " ").trim();
      description?.setAttribute("content", bio ? bio.slice(0, 180) : `${name} on Career Copilot.`);
    } else {
      document.title = GENERIC_TITLE;
      description?.setAttribute("content", GENERIC_DESCRIPTION);
    }
    return () => {
      document.title = previousTitle || GENERIC_TITLE;
      description?.setAttribute("content", previousDescription);
    };
  }, [active.status, active.data, active.username]);

  const isOwner = useMemo(() => isProfileOwner(sessionUsername, requested), [sessionUsername, requested]);

  function share() {
    const url = publicProfileUrl(requested);
    void copyTextToClipboard(url).then((success) => {
      if (!success) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    });
  }

  function retry() {
    restoreFocus.current = true;
    setView({ username: requested, status: "loading", data: null });
    setAttempt((value) => value + 1);
  }

  const profile = active.data?.profile;
  const sections = active.data?.sections;
  const showShare = active.status === "ready";

  return (
    <div className="pp-page">
      <a className="pp-skip" href="#profile-content">
        Skip to profile
      </a>
      <div className="pp-rail">
        <PageChrome isLoggedIn={isLoggedIn} onShare={showShare ? share : undefined} copied={copied} />
        <main id="profile-content" aria-busy={active.status === "loading" ? true : undefined}>
          {active.status === "loading" ? (
            <section className="pp-status" role="status" aria-live="polite">
              <h1 ref={headingRef} tabIndex={-1}>
                Loading profile
              </h1>
              <div className="pp-loading-line" style={{ width: "46%" }} />
              <div className="pp-loading-line" style={{ width: "72%" }} />
            </section>
          ) : null}

          {active.status === "unavailable" ? (
            <section className="pp-status" role="status">
              <h1 ref={headingRef} tabIndex={-1}>
                {UNAVAILABLE_COPY}
              </h1>
              {isOwner ? (
                <>
                  <p>Publication settings control whether this page is available. This page does not preview private profile details.</p>
                  <Link className="pp-button" href="/settings/privacy">
                    Publication settings
                  </Link>
                </>
              ) : (
                <p>The page has no public professional record to show.</p>
              )}
            </section>
          ) : null}

          {active.status === "failure" ? (
            <section className="pp-status" role="alert">
              <h1 ref={headingRef} tabIndex={-1}>
                {FAILURE_COPY}
              </h1>
              <button type="button" className="pp-button" onClick={retry}>
                Retry
              </button>
            </section>
          ) : null}

          {active.status === "ready" && profile ? (
            <Portfolio
              profile={profile}
              sections={sections || {}}
              isOwner={isOwner}
              headingRef={headingRef}
            />
          ) : null}
        </main>
        <p className="sr-only" aria-live="polite">
          {copied ? "Profile link copied." : ""}
        </p>
      </div>
    </div>
  );
}

function Portfolio({
  profile,
  sections,
  isOwner,
  headingRef,
}: {
  profile: Record<string, unknown>;
  sections: NonNullable<PublicProfilePayload["sections"]>;
  isOwner: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  const name = String(profile.full_name || profile.username || "Career profile");
  const handle = String(profile.username || "");
  const occupation = String(profile.current_role || "").trim();
  const target = String(profile.target_role || "").trim();
  const location = String(profile.location || "").trim();
  const years = yearsLabel(profile.years_experience);
  const avatar = avatarFailed ? null : safeAvatarUrl(profile.avatar_url);
  const about = paragraphs(profile.bio);
  const links = (sections.links || [])
    .map((row) => {
      const href = safeHttpUrl(row.url);
      if (!href) return null;
      const presentation = linkPresentation(row.label);
      return { href, ...presentation };
    })
    .filter((row): row is { href: string; kind: LinkKind; name: string } => Boolean(row));
  const experiences = sections.experiences || [];
  const projects = sections.projects || [];
  const education = sections.education || [];
  const certifications = sections.certifications || [];
  const skills = sections.skills || [];
  const languages = sections.languages || [];
  const hasSide = skills.length > 0 || languages.length > 0;

  return (
    <>
      <header className="pp-identity">
        <div className="pp-avatar" aria-hidden={avatar ? undefined : true}>
          {avatar ? (
            <img
              src={avatar}
              alt=""
              width={104}
              height={104}
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <span aria-label={`${name} initials`}>{initialsFor(name)}</span>
          )}
        </div>
        <div>
          <h1 className="pp-name" ref={headingRef} tabIndex={-1}>
            {name}
          </h1>
          {handle ? <p className="pp-handle">@{handle}</p> : null}
          {occupation ? (
            <p className="pp-occupation">
              <span className="pp-kicker">Current occupation</span>
              {occupation}
            </p>
          ) : null}
          {target ? (
            <p className="pp-target">
              <span>Target role. </span>
              {target}
            </p>
          ) : null}
          {location || years ? (
            <p className="pp-meta">
              {location ? <span>{location}</span> : null}
              {years ? <span>{years}</span> : null}
            </p>
          ) : null}
          {links.length > 0 ? (
            <div className="pp-links">
              {links.map((row) => (
                <a key={row.href} className="pp-link" href={row.href} target="_blank" rel="noopener noreferrer">
                  <LinkGlyph kind={row.kind} />
                  <span>
                    {row.name}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </span>
                </a>
              ))}
            </div>
          ) : null}
          {isOwner ? (
            <div className="pp-edit">
              <Link className="pp-button pp-button-quiet" href="/settings/profile">
                Edit profile
              </Link>
            </div>
          ) : null}
        </div>
      </header>

      <div className={hasSide ? "pp-columns has-side" : "pp-columns"}>
        <div className="pp-primary">
          {about.length > 0 ? (
            <section className="pp-section" aria-labelledby="profile-about">
              <h2 id="profile-about">About</h2>
              {about.map((paragraph) => (
                <p className="pp-body" key={paragraph}>
                  {paragraph}
                </p>
              ))}
            </section>
          ) : null}
          {experiences.length > 0 ? (
            <section className="pp-section" aria-labelledby="profile-experience">
              <h2 id="profile-experience">Experience</h2>
              {experiences.map((row, index) => {
                const role = String(row.role || "Experience");
                const company = String(row.company || "").trim();
                const start = knownDate(row.start_date);
                const end = knownDate(row.end_date);
                const current = row.is_current === true;
                const dates = [start, current ? "Present" : end].filter(Boolean).join(" – ");
                const highlights = textItems(row.highlights);
                return (
                  <article className="pp-record" key={`${role}-${index}`}>
                    <h3>
                      {role}
                      {current ? <span className="pp-current">Current</span> : null}
                    </h3>
                    {company ? <p>{company}</p> : null}
                    {dates ? <p>{dates}</p> : null}
                    {paragraphs(row.description).map((paragraph) => (
                      <p className="pp-body" key={paragraph}>
                        {paragraph}
                      </p>
                    ))}
                    {highlights.length > 0 ? (
                      <ul className="pp-highlights">
                        {highlights.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    ) : null}
                  </article>
                );
              })}
            </section>
          ) : null}
          {projects.length > 0 ? (
            <section className="pp-section" aria-labelledby="profile-projects">
              <h2 id="profile-projects">Projects</h2>
              {projects.map((row, index) => {
                const title = String(row.name || "Project");
                const href = safeHttpUrl(row.url);
                const technologies = textItems(row.technologies);
                return (
                  <article className="pp-record" key={`${title}-${index}`}>
                    <h3>{title}</h3>
                    {String(row.role || "").trim() ? <p>{String(row.role)}</p> : null}
                    {paragraphs(row.description).map((paragraph) => (
                      <p className="pp-body" key={paragraph}>
                        {paragraph}
                      </p>
                    ))}
                    {technologies.length > 0 ? (
                      <div className="pp-chips">
                        {technologies.map((item) => (
                          <span className="pp-chip" key={item}>
                            {item}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {href ? <ExternalLink href={href} name={projectLinkName(href)} /> : null}
                  </article>
                );
              })}
            </section>
          ) : null}
          {education.length > 0 ? (
            <section className="pp-section" aria-labelledby="profile-education">
              <h2 id="profile-education">Education</h2>
              {education.map((row, index) => {
                const start = knownDate(row.start_date);
                const end = knownDate(row.end_date);
                const dates = [start, end].filter(Boolean).join(" – ");
                const detail = [row.degree, row.field_of_study].map((item) => String(item || "").trim()).filter(Boolean).join(", ");
                return (
                  <article className="pp-record" key={`${String(row.institution)}-${index}`}>
                    <h3>{String(row.institution || "Education")}</h3>
                    {detail ? <p>{detail}</p> : null}
                    {dates ? <p>{dates}</p> : null}
                  </article>
                );
              })}
            </section>
          ) : null}
          {certifications.length > 0 ? (
            <section className="pp-section" aria-labelledby="profile-certifications">
              <h2 id="profile-certifications">Certifications</h2>
              {certifications.map((row, index) => {
                const issued = knownDate(row.issue_date);
                const expires = knownDate(row.expiry_date);
                const href = safeHttpUrl(row.credential_url);
                return (
                  <article className="pp-record" key={`${String(row.name)}-${index}`}>
                    <h3>{String(row.name || "Certification")}</h3>
                    {String(row.issuer || "").trim() ? <p>{String(row.issuer)}</p> : null}
                    {issued ? <p>Issued {issued}</p> : null}
                    {expires ? <p>Expires {expires}</p> : null}
                    {href ? <ExternalLink href={href} name="Credential link" /> : null}
                  </article>
                );
              })}
            </section>
          ) : null}
        </div>
        {hasSide ? (
          <aside className="pp-secondary">
            {skills.length > 0 ? (
              <section className="pp-section" aria-labelledby="profile-skills">
                <h2 id="profile-skills">Skills</h2>
                <div className="pp-chips">
                  {skills.map((row, index) => {
                    const skill = String(row.name || "").trim();
                    if (!skill) return null;
                    const category = String(row.category || "").trim();
                    const level = String(row.level || "").trim();
                    return (
                      <span className="pp-chip" key={`${skill}-${index}`}>
                        {skill}
                        {category ? <span>{category}</span> : null}
                        {level ? <span>Stated level {level}</span> : null}
                      </span>
                    );
                  })}
                </div>
              </section>
            ) : null}
            {languages.length > 0 ? (
              <section className="pp-section" aria-labelledby="profile-languages">
                <h2 id="profile-languages">Languages</h2>
                <div className="pp-chips">
                  {languages.map((row, index) => (
                    <span className="pp-chip" key={`${String(row.language)}-${index}`}>
                      {String(row.language || "")}
                      {String(row.proficiency || "").trim() ? <span>{String(row.proficiency)}</span> : null}
                    </span>
                  ))}
                </div>
              </section>
            ) : null}
          </aside>
        ) : null}
      </div>
    </>
  );
}
