"""Bounded, versioned curated resource reference catalog for Learning Path Phase 3."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from urllib.parse import urlparse

from app.features.learning.article_catalog import build_reading_resources, is_allowed_article_url
from app.features.learning.youtube_catalog import (
    ALGORITHM_VERSION,
    build_search_fallback_resource,
    is_allowed_youtube_url,
)

RESOURCE_CATALOG_VERSION = "lp-resources-v1"

_CURATED_HOSTS = {
    "docs.python.org",
    "docs.pytest.org",
    "fastapi.tiangolo.com",
    "www.postgresql.org",
    "docs.docker.com",
    "redis.io",
    "pytorch.org",
    "scikit-learn.org",
    "www.typescriptlang.org",
    "react.dev",
    "developer.mozilla.org",
}


@dataclass(frozen=True)
class CuratedReference:
    resource_id: str
    skill_id: str
    title: str
    publisher: str
    url: str
    reason_recommended: str


CURATED_REFERENCES: dict[str, list[CuratedReference]] = {
    "python-core": [
        CuratedReference(
            resource_id="cur-python-tutorial",
            skill_id="python-core",
            title="The Python Tutorial — Official Python 3 Documentation",
            publisher="Python Software Foundation",
            url="https://docs.python.org/3/tutorial/index.html",
            reason_recommended="Official Python 3 language tutorial covering data structures, modules, and typing.",
        ),
    ],
    "pytest": [
        CuratedReference(
            resource_id="cur-pytest-get-started",
            skill_id="pytest",
            title="Pytest Documentation — Get Started & Fixtures",
            publisher="pytest-dev",
            url="https://docs.pytest.org/en/stable/getting-started.html",
            reason_recommended="Official pytest guide for writing assertions, fixtures, and parameterized tests.",
        ),
    ],
    "rest-apis": [
        CuratedReference(
            resource_id="cur-mdn-http",
            skill_id="rest-apis",
            title="MDN Web Docs — An Overview of HTTP",
            publisher="MDN Web Docs",
            url="https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview",
            reason_recommended="Official HTTP protocol reference covering methods, status codes, and headers.",
        ),
    ],
    "fastapi": [
        CuratedReference(
            resource_id="cur-fastapi-tutorial",
            skill_id="fastapi",
            title="FastAPI Official Tutorial — User Guide",
            publisher="FastAPI",
            url="https://fastapi.tiangolo.com/tutorial/",
            reason_recommended="Official FastAPI guide for path operations, Pydantic models, and validation.",
        ),
    ],
    "postgresql": [
        CuratedReference(
            resource_id="cur-postgres-sql",
            skill_id="postgresql",
            title="PostgreSQL Official Documentation — The SQL Language",
            publisher="PostgreSQL Global Development Group",
            url="https://www.postgresql.org/docs/current/sql.html",
            reason_recommended="Official PostgreSQL reference for tables, joins, constraints, and transactions.",
        ),
    ],
    "docker": [
        CuratedReference(
            resource_id="cur-docker-get-started",
            skill_id="docker",
            title="Docker Docs — Overview & Container Guides",
            publisher="Docker",
            url="https://docs.docker.com/get-started/",
            reason_recommended="Official Docker documentation for images, Dockerfiles, and containers.",
        ),
    ],
    "redis": [
        CuratedReference(
            resource_id="cur-redis-docs",
            skill_id="redis",
            title="Redis Official Documentation — Data Types & Caching",
            publisher="Redis",
            url="https://redis.io/docs/latest/",
            reason_recommended="Official Redis documentation for key-value structures, TTLs, and caching.",
        ),
    ],
    "ml-foundations": [
        CuratedReference(
            resource_id="cur-sklearn-guide",
            skill_id="ml-foundations",
            title="scikit-learn User Guide — Supervised Learning & Model Selection",
            publisher="scikit-learn",
            url="https://scikit-learn.org/stable/user_guide.html",
            reason_recommended="Official guide for train/test splits, cross-validation, and baseline models.",
        ),
    ],
    "pytorch": [
        CuratedReference(
            resource_id="cur-pytorch-basics",
            skill_id="pytorch",
            title="PyTorch Tutorials — Learn the Basics",
            publisher="PyTorch",
            url="https://pytorch.org/tutorials/beginner/basics/intro.html",
            reason_recommended="Official PyTorch tutorial covering tensors, Datasets, DataLoaders, and training.",
        ),
    ],
    "typescript": [
        CuratedReference(
            resource_id="cur-ts-handbook",
            skill_id="typescript",
            title="The TypeScript Handbook — Official Documentation",
            publisher="TypeScript",
            url="https://www.typescriptlang.org/docs/handbook/intro.html",
            reason_recommended="Official TypeScript handbook for static types, unions, and interfaces.",
        ),
    ],
    "react": [
        CuratedReference(
            resource_id="cur-react-learn",
            skill_id="react",
            title="React Official Docs — Describing the UI & Managing State",
            publisher="React",
            url="https://react.dev/learn",
            reason_recommended="Official React documentation for components, state, and effects.",
        ),
    ],
    "web-accessibility": [
        CuratedReference(
            resource_id="cur-mdn-a11y",
            skill_id="web-accessibility",
            title="MDN Web Docs — Accessibility (ARIA, Keyboard & Contrast)",
            publisher="MDN Web Docs",
            url="https://developer.mozilla.org/en-US/docs/Web/Accessibility",
            reason_recommended="Official MDN reference for semantic HTML, keyboard focus, and WCAG contrast.",
        ),
    ],
}


def is_allowed_curated_url(url: str) -> bool:
    text = (url or "").strip()
    if not text.startswith("https://"):
        return False
    try:
        parsed = urlparse(text)
    except Exception:
        return False
    if parsed.username or parsed.password:
        return False
    host = (parsed.hostname or "").lower()
    if host not in _CURATED_HOSTS or (parsed.netloc or "").lower() != host:
        return False
    return bool(parsed.path and parsed.path != "/")


def is_safe_learning_resource_url(url: str) -> bool:
    return is_allowed_curated_url(url) or is_allowed_youtube_url(url) or is_allowed_article_url(url)


def resources_for_skill(
    *,
    skill_id: str | None,
    canonical_name: str,
    preferred_resource_type: str = "mixed",
) -> list[dict[str, Any]]:
    """Return curated official references (when cataloged) plus truthful suggested searches."""
    resources: list[dict[str, Any]] = []
    curated = CURATED_REFERENCES.get(skill_id or "", [])
    if preferred_resource_type in {"mixed", "curated_reference", "reading"}:
        for ref in curated:
            if not is_allowed_curated_url(ref.url):
                continue
            resources.append({
                "title": ref.title,
                "resource_type": "curated_reference",
                "resource_classification": "curated_reference",
                "provider": ref.publisher,
                "url": ref.url,
                "reason_recommended": ref.reason_recommended,
                "metadata": {
                    "resource_id": ref.resource_id,
                    "skill_id": ref.skill_id,
                    "source": "curated_reference_catalog",
                    "catalog_version": RESOURCE_CATALOG_VERSION,
                    "algorithm_version": ALGORITHM_VERSION,
                    "verification_status": "cataloged_unverified_live",
                    "access_info": "Official documentation; access conditions may vary.",
                },
            })

    if preferred_resource_type in {"mixed", "video"}:
        resources.append(
            build_search_fallback_resource(
                gap=canonical_name,
                search_query=f"{canonical_name} tutorial",
                reason="curated_plus_suggested_search",
            )
        )

    if not resources or preferred_resource_type in {"reading", "suggested_search"}:
        for r in build_reading_resources(gap=canonical_name, article_search_query=f"{canonical_name} guide"):
            resources.append(r)

    # Deduplicate by URL and enforce strict URL allowlist
    seen: set[str] = set()
    out: list[dict[str, Any]] = []
    for res in resources:
        url = str(res.get("url") or "")
        if not url or url in seen or not is_safe_learning_resource_url(url):
            continue
        seen.add(url)
        out.append(res)
    return out[:3]
