import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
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
} from "../api";
import "../community.css";

const LAST_QUERY_KEY = "career_copilot_community_query";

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
  const avatar = safeAvatarUrl(person.avatar_url);
  const currentRole = String(person.current_role || "").trim();
  const targetRole = String(person.target_role || "").trim();
  const location = String(person.location || "").trim();
  // Never repeat the same role under two labels.
  const showCurrent = Boolean(currentRole) && currentRole !== targetRole;
  const showTarget = Boolean(targetRole);

  return (
    <li className="cc-results-item">
      <Link className="cc-card" href={profileHref(person.username)}>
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
            <span className="cc-card-handle">@{person.username}</span>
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
      </Link>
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
  const [query, setQuery] = useState("");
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
  const restored = useRef(false);

  const needle = normalizeSearchQuery(query);
  const searching = needle.length >= SEARCH_MIN_LENGTH;

  useEffect(() => {
    needleRef.current = needle;
  }, [needle]);

  // Restore the last query for Back/Forward, then re-validate it against the API.
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const previous = readLastQuery();
    if (previous) setQuery(previous);
  }, []);

  useEffect(() => {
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
    setFailure(null);
    setQuery(value);
  }

  function clearSearch() {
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
    if (!nextCursor || loadingMore) return;
    const forNeedle = needleRef.current;
    if (forNeedle.length < SEARCH_MIN_LENGTH) return;
    const fingerprint = sessionFingerprint();
    setLoadingMore(true);
    setPageFailure("");
    try {
      const page = await fetchPublicProfilesPage(forNeedle, { cursor: nextCursor });
      // Reject a late page that belongs to a different owner or a superseded query.
      if (sessionFingerprint() !== fingerprint) return;
      if (needleRef.current !== forNeedle) return;
      setResults((current) => {
        const seen = new Set(current.map((row) => row.username));
        return [...current, ...page.items.filter((row) => !seen.has(row.username))];
      });
      setNextCursor(page.next_cursor);
      setHasMore(page.has_more);
    } catch (reason) {
      if (sessionFingerprint() !== fingerprint) return;
      if (needleRef.current !== forNeedle) return;
      setPageFailure(describeSearchFailure(reason).message);
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, nextCursor]);

  const summary = (() => {
    if (status !== "ready") return "";
    if (!results.length) return "No published profiles matched that search.";
    const count = `${results.length} published ${results.length === 1 ? "profile" : "profiles"} shown`;
    return hasMore ? `${count} · more matching profiles available` : count;
  })();

  const showEmptyResult = status === "ready" && results.length === 0;

  return (
    <div className="community-page">
      <header className="cc-header">
        <p className="cc-eyebrow">The Career Commons</p>
        <h1 className="cc-title">
          Careers grow better <em>together</em>.
        </h1>
        <p className="cc-lede">
          Discover professionals through the information they choose to share.
        </p>
        <div className="cc-header-actions">
          <Link className="cc-button cc-button-quiet" href="/settings/privacy">
            Manage profile visibility
          </Link>
        </div>
      </header>

      <section className="cc-search-region" aria-labelledby="cc-search-heading">
        <h2 className="cc-section-title" id="cc-search-heading">
          Search the directory
        </h2>
        <form className="cc-search-form" role="search" onSubmit={onSubmit} noValidate>
          <label className="cc-search-label" htmlFor="cc-search-input">
            Search published profiles
          </label>
          <div className="cc-search-field">
            <SearchIcon />
            <input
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
                setFailure(null);
                setQuery(event.target.value);
              }}
            />
            <button type="submit" className="cc-button cc-button-primary cc-search-submit">
              Search
            </button>
          </div>
          <p className="cc-search-hint" id="cc-search-hint">
            Matches name, username, target role and location. Private and limited profiles are never
            included.
          </p>
        </form>

        <div className="cc-suggestions">
          <span className="cc-suggestions-label" id="cc-suggestions-label">
            Try
          </span>
          <ul className="cc-suggestion-list" aria-labelledby="cc-suggestions-label">
            {SUGGESTIONS.map((suggestion) => (
              <li key={suggestion}>
                <button
                  type="button"
                  className="cc-chip"
                  onClick={() => applySuggestion(suggestion)}
                >
                  {suggestion}
                </button>
              </li>
            ))}
          </ul>
          {query ? (
            <button
              type="button"
              className="cc-link-button"
              onClick={clearSearch}
              aria-label="Clear search and results"
            >
              Clear search
            </button>
          ) : null}
        </div>
      </section>

      {failure ? (
        <div className="cc-notice cc-notice-error" role="alert">
          <p className="cc-notice-text">{failure.message}</p>
          <div className="cc-notice-actions">
            {failure.kind === "unauthenticated" ? (
              <Link className="cc-button cc-button-primary" href="/sign-in">
                Sign in again
              </Link>
            ) : (
              <button type="button" className="cc-button cc-button-secondary" onClick={retrySearch}>
                Try again
              </button>
            )}
            {failure.kind === "invalid_query" || failure.kind === "rate_limited" ? (
              <button type="button" className="cc-link-button" onClick={clearSearch}>
                Clear search
              </button>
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
          <h2 className="cc-notice-title">No published profiles matched that search.</h2>
          <p className="cc-notice-text">
            Try a different spelling, a broader role, or a location. Only profiles their owner has
            explicitly published can appear here.
          </p>
          <div className="cc-notice-actions">
            <button type="button" className="cc-button cc-button-secondary" onClick={clearSearch}>
              Clear search
            </button>
            <Link className="cc-link-button" href="/settings/privacy">
              Manage profile visibility
            </Link>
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
              <button type="button" className="cc-button cc-button-secondary" onClick={() => void loadMore()}>
                Retry
              </button>
            </div>
          ) : null}

          {hasMore && nextCursor && !pageFailure ? (
            <div className="cc-pagination">
              <button
                type="button"
                className="cc-button cc-button-secondary"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                aria-busy={loadingMore}
              >
                {loadingMore ? "Loading more…" : "Load more results"}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {status === "idle" ? (
        <section className="cc-idle" aria-labelledby="cc-idle-heading">
          <div className="cc-idle-mark" aria-hidden="true">
            <CompassMark />
          </div>
          <h2 className="cc-idle-title" id="cc-idle-heading">
            Start with a name, a role or a place.
          </h2>
          <ul className="cc-idle-list">
            <li>
              <strong>Name or username</strong> — full or partial, with or without an @.
            </li>
            <li>
              <strong>Target role</strong> — the role a professional is working towards.
            </li>
            <li>
              <strong>Location</strong> — a city or region as published.
            </li>
          </ul>
          <p className="cc-idle-note">
            Those are the only searchable fields. Skills, career level and goals are published
            information but are not searchable.
          </p>
        </section>
      ) : null}

      <aside className="cc-privacy" aria-labelledby="cc-privacy-heading">
        <h2 className="cc-privacy-title" id="cc-privacy-heading">
          Your profile, your choice.
        </h2>
        <p className="cc-privacy-text">
          Only explicitly published profiles are discoverable. Your private career-preparation
          information — resumes, interview practice, saved jobs and learning activity — is not
          included in the directory.
        </p>
        <Link className="cc-link-button" href="/settings/privacy">
          Manage profile visibility
        </Link>
      </aside>
    </div>
  );
}
