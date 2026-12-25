import { useCallback, useEffect, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { motion, useReducedMotion } from "motion/react";
import { CrossfadeLabel, SPRING_SNAP } from "@/components/ui/motion-system";
import { Link } from "@/shared/ui/router-link";

import { isAbortError } from "@/shared/lib/client";
import {
  SEARCH_MIN_LENGTH,
  SEARCH_PLACEHOLDER,
  describeSearchFailure,
  displayNameFor,
  fetchPublicProfilesPage,
  initialsFor,
  normalizeSearchQuery,
  profileHref,
  safeAvatarUrl,
  sessionFingerprint,
  type PublicProfileResult,
  type SearchFailure,
} from "../community.api";
import "../community.css";

const LAST_QUERY_KEY = "career_copilot_community_query";
const MotionLink = motion.create(Link);

type TapButtonProps = Pick<ComponentProps<"button">, "type" | "className" | "onClick" | "disabled" | "aria-label" | "aria-busy" | "children">;

function TapButton({ children, disabled, ...props }: TapButtonProps) {
  const reduced = useReducedMotion();
  return (
    <motion.button
      disabled={disabled}
      whileTap={reduced || disabled ? undefined : { scale: 0.98 }}
      transition={SPRING_SNAP}
      {...props}
    >
      {children}
    </motion.button>
  );
}

/** Truthful suggestions: every one of these is a target_role or location token. */
const SUGGESTIONS = [
  "AI engineer",
  "Backend engineer",
  "Data engineer",
  "Product designer",
  "Bengaluru",
  "Remote",
] as const;

type Status = "idle" | "loading" | "ready" | "error";

function readLastQuery(): string {
  if (typeof window === "undefined") return "";
  try {
    return normalizeSearchQuery(window.sessionStorage.getItem(LAST_QUERY_KEY) || "");
  } catch {
    return "";
  }
}

function SearchIcon() {
  return (
    <svg className="cc-search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </svg>
  );
}

function CompassMark() {
  return (
    <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M15.2 8.8l-1.9 4.4-4.5 1.9 1.9-4.4z" />
    </svg>
  );
}

function ProfileCard({ person }: { person: PublicProfileResult }) {
  const reduced = useReducedMotion();
  const avatar = safeAvatarUrl(person.avatar_url);
  const currentRole = String(person.current_role || "").trim();
  const targetRole = String(person.target_role || "").trim();
  const location = String(person.location || "").trim();
  // Never repeat the same role under two labels.
  const showCurrent = Boolean(currentRole) && currentRole !== targetRole;
  const showTarget = Boolean(targetRole);

  return (
    <li className="cc-results-item">
      <MotionLink
        className="cc-card"
        href={profileHref(person.username)}
        whileTap={reduced ? undefined : { scale: 0.98 }}
        transition={SPRING_SNAP}
      >
        <span className={avatar ? "cc-avatar has-image" : "cc-avatar"} aria-hidden="true">
          {avatar ? (
            <img
              src={avatar}
              alt=""
              width={44}
              height={44}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={(event) => {
                const image = event.currentTarget;
                image.style.display = "none";
                const fallback = image.nextElementSibling as HTMLElement | null;
                if (fallback) fallback.style.display = "grid";
              }}
            />
          ) : null}
          <span className="cc-avatar-initials" style={avatar ? { display: "none" } : undefined}>
            {initialsFor(person)}
          </span>
        </span>

        <span className="cc-card-body">
          <span className="cc-card-name-row">
            <span className="cc-card-name">{displayNameFor(person)}</span>
            {person.full_name?.trim() && <span className="cc-card-handle">@{person.username}</span>}
          </span>

          {showCurrent || showTarget ? (
            <span className="cc-card-roles">
              {showCurrent ? (
                <span className="cc-role">
                  <span className="cc-role-label">Current role</span>
                  <span className="cc-role-value">{currentRole}</span>
                </span>
              ) : null}
              {showTarget ? (
                <span className="cc-role">
                  <span className="cc-role-label">Target role</span>
                  <span className="cc-role-value">{targetRole}</span>
                </span>
              ) : null}
            </span>
          ) : null}

          {location ? <span className="cc-card-location">{location}</span> : null}
        </span>

        <span className="cc-card-go" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12h13M13 6l6 6-6 6" />
          </svg>
        </span>
      </MotionLink>
    </li>
  );
}

function LoadingRows() {
  return (
    <div className="cc-loading" role="status" aria-live="polite">
      <span className="sr-only">Searching published profiles…</span>
      {[0, 1, 2].map((row) => (
        <div className="cc-skeleton-row" key={row} aria-hidden="true">
          <div className="cc-skeleton cc-skeleton-avatar" />
          <div className="cc-skeleton-lines">
            <div className="cc-skeleton" style={{ width: "38%", height: 14 }} />
            <div className="cc-skeleton" style={{ width: "56%", height: 12 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CommunityProfiles() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = normalizeSearchQuery(searchParams.get("q") || "");
  const [query, setQuery] = useState(() => urlQuery || readLastQuery());
  const [results, setResults] = useState<PublicProfileResult[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [failure, setFailure] = useState<SearchFailure | null>(null);
  const [pageFailure, setPageFailure] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [nonce, setNonce] = useState(0);

  const requestSeq = useRef(0);
  const lastRunNeedle = useRef("");
  const needleRef = useRef("");
  const immediateRef = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const pageRequest = useRef<AbortController | null>(null);

  const needle = normalizeSearchQuery(query);
  const searching = needle.length >= SEARCH_MIN_LENGTH;

  useEffect(() => {
    needleRef.current = needle;
  }, [needle]);

  useEffect(() => {
    const currentParam = normalizeSearchQuery(searchParams.get("q") || "");
    if (needle === currentParam) return;
    const next = new URLSearchParams(searchParams);
    if (needle) {
      next.set("q", needle);
    } else {
      next.delete("q");
    }
    setSearchParams(next, { replace: true });
  }, [needle, searchParams, setSearchParams]);

  useEffect(() => {
    setLoadingMore(false);
    if (!searching) {
      // Invalidate any in-flight response so it cannot land on the idle state.
      requestSeq.current += 1;
      setResults([]);
      setNextCursor(null);
      setHasMore(false);
      setStatus("idle");
      setFailure(null);
      setPageFailure("");
      try {
        window.sessionStorage.removeItem(LAST_QUERY_KEY);
      } catch {
        // storage unavailable
      }
      return;
    }

    const controller = new AbortController();
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    const fingerprint = sessionFingerprint();
    lastRunNeedle.current = needle;
    // Only an explicit submit/retry skips the typing debounce.
    const immediate = immediateRef.current;
    immediateRef.current = false;

    setResults([]);
    setNextCursor(null);
    setHasMore(false);
    setPageFailure("");
    setFailure(null);
    setStatus("loading");

    const timer = window.setTimeout(() => {
      fetchPublicProfilesPage(needle, { signal: controller.signal })
        .then((page) => {
          if (controller.signal.aborted || seq !== requestSeq.current) return;
          if (sessionFingerprint() !== fingerprint) return;
          setResults(page.items);
          setNextCursor(page.next_cursor);
          setHasMore(page.has_more);
          setStatus("ready");
          try {
            window.sessionStorage.setItem(LAST_QUERY_KEY, needle);
          } catch {
            // storage unavailable
          }
        })
        .catch((reason: unknown) => {
          if (isAbortError(reason) || controller.signal.aborted || seq !== requestSeq.current) return;
          if (sessionFingerprint() !== fingerprint) return;
          setResults([]);
          setNextCursor(null);
          setHasMore(false);
          setFailure(describeSearchFailure(reason));
          setStatus("error");
        });
    }, immediate ? 0 : 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
      pageRequest.current?.abort();
      pageRequest.current = null;
    };
  }, [needle, searching, nonce]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!searching) {
      setResults([]);
      setNextCursor(null);
      setHasMore(false);
      setFailure({
        kind: "invalid_query",
        message: `Enter at least ${SEARCH_MIN_LENGTH} characters to search.`,
        retryAfterSeconds: null,
      });
      setStatus("error");
      return;
    }
    // Only force a request when this exact query is not already in flight, so
    // submitting never duplicates the debounced request.
    if (lastRunNeedle.current === needle && status !== "loading") {
      immediateRef.current = true;
      setNonce((value) => value + 1);
    }
  }

  function retrySearch() {
    immediateRef.current = true;
    setNonce((value) => value + 1);
  }

  function applySuggestion(value: string) {
    input.current?.focus();
    setQuery(value);
  }

  function clearSearch() {
    input.current?.focus();
    requestSeq.current += 1;
    setQuery("");
    setResults([]);
    setNextCursor(null);
    setHasMore(false);
    setFailure(null);
    setPageFailure("");
    setStatus("idle");
    try {
      window.sessionStorage.removeItem(LAST_QUERY_KEY);
    } catch {
      // storage unavailable
    }
  }

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore || pageRequest.current) return;
    const forNeedle = needleRef.current;
    if (forNeedle.length < SEARCH_MIN_LENGTH) return;
    const fingerprint = sessionFingerprint();
    const controller = new AbortController();
    pageRequest.current = controller;
    setLoadingMore(true);
    setPageFailure("");
    try {
      const page = await fetchPublicProfilesPage(forNeedle, { cursor: nextCursor, signal: controller.signal });
      // Reject a late page that belongs to a different owner or a superseded query.
      if (sessionFingerprint() !== fingerprint) return;
      if (controller.signal.aborted || needleRef.current !== forNeedle) return;
      setResults((current) => {
        const seen = new Set(current.map((row) => row.username));
        return [...current, ...page.items.filter((row) => !seen.has(row.username))];
      });
      setNextCursor(page.next_cursor);
      setHasMore(page.has_more);
    } catch (reason) {
      if (sessionFingerprint() !== fingerprint) return;
      if (controller.signal.aborted || needleRef.current !== forNeedle) return;
      setPageFailure(describeSearchFailure(reason).message);
    } finally {
      if (pageRequest.current === controller) {
        pageRequest.current = null;
        setLoadingMore(false);
      }
    }
  }, [loadingMore, nextCursor]);

  const summary = (() => {
    if (status !== "ready") return "";
    if (!results.length) return "No profiles found";
    const count = `${results.length} published ${results.length === 1 ? "profile" : "profiles"} shown`;
    return hasMore ? `${count} · more matching profiles available` : count;
  })();

  const showEmptyResult = status === "ready" && results.length === 0;

  return (
    <div className="community-page">
      <section className="cc-search-region" aria-labelledby="cc-search-heading">
        <header className="cc-header">
          <div>
            <h1 id="cc-search-heading">Find a profile</h1>
            <p>Name, username, role, or location.</p>
          </div>
          <svg className="cc-network" aria-hidden="true" viewBox="0 0 300 132" fill="none">
            <g stroke="currentColor" strokeOpacity=".35" strokeDasharray="4 5">
              <path d="M0 99 Q57 -28 153 65 T300 21M0 48 Q85 149 153 65 T300 85" />
              <ellipse cx="153" cy="65" rx="71" ry="58" />
            </g>
            {[[55,47,23],[153,65,35],[244,84,26]].map(([x,y,r], i) =>
              <g key={x} transform={`translate(${x} ${y}) scale(${r / 30})`}>
                <circle r="30" fill={["var(--wb-secondary)","var(--wb-action)","var(--wb-secondary)"][i]} stroke="var(--wb-divider)" strokeWidth="2" />
                <circle cy="-8" r="8" fill={i === 1 ? "var(--wb-action-text)" : "var(--wb-text)"} />
                <path d="M-16 15a16 13 0 0 1 32 0Z" fill={i === 1 ? "var(--wb-action-text)" : "var(--wb-text)"} />
              </g>
            )}
          </svg>
        </header>
        <form className="cc-search-form" role="search" onSubmit={onSubmit} noValidate>
          <label className="sr-only" htmlFor="cc-search-input">
            Search <span className="cc-state-public">published</span> profiles
          </label>
          <div className="cc-search-field">
            <SearchIcon />
            <input
              ref={input}
              id="cc-search-input"
              name="q"
              type="search"
              className="cc-search-input"
              value={query}
              autoComplete="off"
              spellCheck={false}
              maxLength={80}
              placeholder={SEARCH_PLACEHOLDER}
              aria-describedby="cc-search-hint"
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
            <TapButton type="submit" className="cc-button cc-button-primary cc-search-submit">
              Search
            </TapButton>
          </div>
          <p className="cc-search-hint" id="cc-search-hint">
            {query && !searching ? "Enter at least two characters." : "Only published profiles appear in search."}
          </p>
        </form>

      </section>

      {status === "idle" && (
        <section aria-labelledby="cc-suggestions-label">
          <h2 className="cc-section-title" id="cc-suggestions-label">Try a search</h2>
          <ul className="cc-suggestion-list">
            {SUGGESTIONS.map(suggestion => (
              <li key={suggestion}>
                <TapButton type="button" className="cc-chip" onClick={() => applySuggestion(suggestion)}>
                  <SearchIcon />{suggestion}<span aria-hidden="true">↗</span>
                </TapButton>
              </li>
            ))}
          </ul>
        </section>
      )}

      {failure ? (
        <div className="cc-notice cc-notice-error" role="alert">
          <p className="cc-notice-text">{failure.message}</p>
          <div className="cc-notice-actions">
            {failure.kind === "unauthenticated" ? (
              <Link className="cc-button cc-button-primary" href="/sign-in">
                Sign in again
              </Link>
            ) : (
              <TapButton type="button" className="cc-button cc-button-secondary" onClick={retrySearch}>
                Try again
              </TapButton>
            )}
            {failure.kind === "invalid_query" || failure.kind === "rate_limited" ? (
              <TapButton type="button" className="cc-link-button" onClick={clearSearch}>
                Clear search
              </TapButton>
            ) : null}
          </div>
        </div>
      ) : null}

      {status === "loading" ? <LoadingRows /> : null}

      {showEmptyResult ? (
        <div className="cc-notice" role="status">
          <div className="cc-notice-mark" aria-hidden="true">
            <CompassMark />
          </div>
          <h2 className="cc-notice-title">No profiles found</h2>
          <div className="cc-notice-actions">
            <TapButton type="button" className="cc-button cc-button-secondary" onClick={clearSearch}>
              Reset search
            </TapButton>
          </div>
        </div>
      ) : null}

      {results.length ? (
        <section className="cc-results-region" aria-labelledby="cc-results-heading">
          <div className="cc-results-head">
            <h2 className="cc-section-title" id="cc-results-heading">
              Professionals
            </h2>
            <p className="cc-results-summary" role="status" aria-live="polite">
              {summary}
            </p>
          </div>

          <ul className="cc-results">
            {results.map((person) => (
              <ProfileCard person={person} key={person.username} />
            ))}
          </ul>

          {pageFailure ? (
            <div className="cc-inline-error" role="alert">
              <p>{pageFailure}</p>
              <TapButton type="button" className="cc-button cc-button-secondary" onClick={() => void loadMore()}>
                Retry
              </TapButton>
            </div>
          ) : null}

          {hasMore && nextCursor && !pageFailure ? (
            <div className="cc-pagination">
              <TapButton
                type="button"
                className="cc-button cc-button-secondary"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                aria-busy={loadingMore}
              >
                <CrossfadeLabel
                  value={loadingMore ? "Loading more…" : "Load more results"}
                  labels={["Load more results", "Loading more…"]}
                />
              </TapButton>
            </div>
          ) : null}
        </section>
      ) : null}

      <aside className="cc-privacy" aria-labelledby="cc-privacy-heading">
        <div>
          <h2 id="cc-privacy-heading">Your profile visibility</h2>
          <p>Resumes, interviews, saved jobs and learning activity stay out of the directory.</p>
        </div>
        <Link className="cc-link-button" href="/settings/privacy">Manage profile visibility</Link>
      </aside>
    </div>
  );
}
