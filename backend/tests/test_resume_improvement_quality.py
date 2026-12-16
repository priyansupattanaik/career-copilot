"""Comprehensive local verification for Resume Improvement quality, fallback, and lifecycle."""

from __future__ import annotations

import copy
import uuid
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from app.api.schemas import (
    ProviderSuggestion,
    ProviderSuggestionResult,
    ResumeImprovementCreate,
    ResumeSuggestionDecision,
)
from app.core.config import get_settings
from app.core.errors import ApiError
from app.features.auth.service import CurrentUser
from app.features.resume_management.deterministic_improvements import (
    generate_deterministic_improvements,
)
from app.features.resume_management.evidence import (
    ResumeBlock,
    build_blocks,
    evidence_bundle,
    source_hash,
)
from app.features.resume_management.improvements import (
    apply_suggestions,
    decide_suggestion,
    generate_improvements,
)
from app.features.resume_management.validation import validate_suggestion


def _experienced_structured() -> dict[str, Any]:
    return {
        "schema_version": "resume-extraction-v1",
        "sections": {
            "summary": [
                "Experienced distributed systems engineer with 6+ years designing high-throughput services."
            ],
            "experience": [
                "Vanguard Cloud Systems · Senior Software Engineer",
                "Jun 2022 – Present",
                "Architected distributed telemetry ingestion processing 40k events/sec; led migration to microservices on Kubernetes; mentored junior engineers.",
                "Nexus Data Corp · Software Engineer",
                "Jan 2020 – Jul 2022",
                "Built resilient data pipelines in Python and Go; managed PostgreSQL clusters; authored internal tooling adopted across 4 squads.",
                "Horizon Analytics · Contract Backend Developer",
                "Jan 2022 – Dec 2022",
                "Contract consultant advising on event-driven architectures with Apache Kafka and Redis.",
            ],
            "skills": [
                "Python, Go, FastAPI, Django, PostgreSQL, Kubernetes, Docker, Redis, Apache Kafka, AWS, Git"
            ],
        },
        "unclassified_blocks": [],
        "warnings": [],
    }


def _adversarial_only_structured() -> dict[str, Any]:
    return {
        "schema_version": "resume-extraction-v1",
        "sections": {
            "experience": [
                "Horizon Analytics · Contract Backend Developer (2022)",
                "Advised on event-driven architectures with Apache Kafka and Redis.",
            ],
            "skills": [
                "Python, FastAPI, PostgreSQL. Have not used Playwright in production. Currently learning Rust."
            ],
        },
        "unclassified_blocks": [],
        "warnings": [],
    }


def test_confusion_matrix_valid_vs_invalid_suggestions() -> None:
    blocks = {b.block_id: b for b in build_blocks(_experienced_structured())}
    adv_blocks = {b.block_id: b for b in build_blocks(_adversarial_only_structured())}

    cases = [
        # (name, expected_pass, suggestion, block_map, requested_sections)
        (
            "valid_action_verb_engineers",
            True,
            ProviderSuggestion(
                section_key="experience",
                source_block_id="experience-6",
                source_text=blocks["experience-6"].text,
                proposed_text="Engineered resilient data pipelines in Python and Go; managed PostgreSQL clusters; authored internal tooling adopted across 4 squads.",
                reason="Strengthens leading action verb.",
                suggestion_type="rewrite",
                evidence_references=["experience-6"],
            ),
            blocks,
            {"experience"},
        ),
        (
            "valid_summary_skills_alignment",
            True,
            ProviderSuggestion(
                section_key="summary",
                source_block_id="summary-1",
                source_text=blocks["summary-1"].text,
                proposed_text="Results-driven distributed systems engineer with 6+ years designing high-throughput services in Python, Go, PostgreSQL, and Kubernetes.",
                reason="Highlights verified JD-aligned skills.",
                suggestion_type="rewrite",
                evidence_references=["summary-1", "skills-1"],
            ),
            blocks,
            {"summary"},
        ),
        (
            "invalid_position0_employer",
            False,
            ProviderSuggestion(
                section_key="experience",
                source_block_id="experience-6",
                source_text=blocks["experience-6"].text,
                proposed_text="Google · Engineered resilient data pipelines in Python and Go; managed PostgreSQL clusters; authored internal tooling adopted across 4 squads.",
                reason="Unsupported employer",
                suggestion_type="rewrite",
                evidence_references=["experience-6"],
            ),
            blocks,
            {"experience"},
        ),
        (
            "invalid_missing_jd_skill_terraform",
            False,
            ProviderSuggestion(
                section_key="summary",
                source_block_id="summary-1",
                source_text=blocks["summary-1"].text,
                proposed_text="Experienced distributed systems engineer with 6+ years designing high-throughput services using Terraform.",
                reason="Missing JD skill",
                suggestion_type="rewrite",
                evidence_references=["summary-1", "skills-1"],
            ),
            blocks,
            {"summary"},
        ),
        (
            "invalid_cross_employer_attribution",
            False,
            ProviderSuggestion(
                section_key="experience",
                source_block_id="experience-9",
                source_text=blocks["experience-9"].text,
                proposed_text="Contract consultant advising on event-driven architectures with Apache Kafka, Redis, and Kubernetes.",
                reason="Cross employer skill",
                suggestion_type="rewrite",
                evidence_references=["experience-9", "experience-3"],
            ),
            blocks,
            {"experience"},
        ),
        (
            "invalid_fabricated_metric",
            False,
            ProviderSuggestion(
                section_key="experience",
                source_block_id="experience-6",
                source_text=blocks["experience-6"].text,
                proposed_text="Built resilient data pipelines in Python and Go with 99.99% uptime; managed PostgreSQL clusters; authored internal tooling adopted across 4 squads.",
                reason="Fabricated SLA",
                suggestion_type="rewrite",
                evidence_references=["experience-6"],
            ),
            blocks,
            {"experience"},
        ),
        (
            "invalid_negated_skill_playwright",
            False,
            ProviderSuggestion(
                section_key="skills",
                source_block_id="skills-1",
                source_text=adv_blocks["skills-1"].text,
                proposed_text="Python, FastAPI, PostgreSQL, Playwright.",
                reason="Negated skill",
                suggestion_type="rewrite",
                evidence_references=["skills-1"],
            ),
            adv_blocks,
            {"skills"},
        ),
        (
            "invalid_planned_skill_rust",
            False,
            ProviderSuggestion(
                section_key="skills",
                source_block_id="skills-1",
                source_text=adv_blocks["skills-1"].text,
                proposed_text="Python, FastAPI, PostgreSQL, Rust.",
                reason="Planned skill",
                suggestion_type="rewrite",
                evidence_references=["skills-1"],
            ),
            adv_blocks,
            {"skills"},
        ),
        (
            "invalid_advisory_overstatement",
            False,
            ProviderSuggestion(
                section_key="experience",
                source_block_id="experience-2",
                source_text=adv_blocks["experience-2"].text,
                proposed_text="Architected event-driven architectures with Apache Kafka and Redis.",
                reason="Advisory overstated as hands-on",
                suggestion_type="rewrite",
                evidence_references=["experience-2"],
            ),
            adv_blocks,
            {"experience"},
        ),
        (
            "invalid_advisory_duration_blending",
            False,
            ProviderSuggestion(
                section_key="summary",
                source_block_id="summary-1",
                source_text=blocks["summary-1"].text,
                proposed_text="Experienced distributed systems engineer with 6+ years designing high-throughput services with Apache Kafka.",
                reason="Blends 6+ years with advisory block",
                suggestion_type="rewrite",
                evidence_references=["summary-1", "experience-9"],
            ),
            blocks,
            {"summary"},
        ),
    ]

    tp = tn = fp = fn = 0
    for name, expected_pass, sugg, bmap, req in cases:
        res = validate_suggestion(sugg, bmap, req)
        actual_pass = res.status != "blocked"
        if expected_pass and actual_pass:
            tp += 1
        elif not expected_pass and not actual_pass:
            tn += 1
        elif not expected_pass and actual_pass:
            fp += 1
            pytest.fail(f"False positive on {name}: issues={res.issues}")
        else:
            fn += 1
            pytest.fail(f"False negative on {name}: issues={res.issues}")

    assert tp == 2 and tn == 8 and fp == 0 and fn == 0


def test_deterministic_fallback_helps_experienced_and_honestly_skips_adversarial() -> None:
    exp_blocks = build_blocks(_experienced_structured())
    jd = "Required: Python, FastAPI, PostgreSQL, Docker. Preferred: Redis, Kubernetes, Terraform."
    exp_suggs = generate_deterministic_improvements(exp_blocks, {"summary", "experience"}, jd_text=jd)
    assert len(exp_suggs) >= 1
    assert exp_suggs[0].section_key == "summary"
    assert "Terraform" not in exp_suggs[0].proposed_text
    assert "Python" in exp_suggs[0].proposed_text

    adv_blocks = build_blocks(_adversarial_only_structured())
    adv_suggs = generate_deterministic_improvements(adv_blocks, {"experience", "skills"}, jd_text=jd)
    assert adv_suggs == []


class _FakeResponse:
    def __init__(self, data: list[dict[str, Any]], count: int | None = None):
        self.data = data
        self.count = count if count is not None else len(data)


class _FakeTable:
    def __init__(self, store: dict[str, list[dict[str, Any]]], name: str):
        self.store = store
        self.name = name
        self._op = "select"
        self._filters: list[tuple[str, Any]] = []
        self._payload: Any = None
        self._count_mode: str | None = None

    def select(self, *_args: Any, count: str | None = None, **_kwargs: Any) -> "_FakeTable":
        self._op = "select"
        self._count_mode = count
        return self

    def insert(self, payload: Any) -> "_FakeTable":
        self._op = "insert"
        self._payload = payload
        return self

    def update(self, payload: dict[str, Any]) -> "_FakeTable":
        self._op = "update"
        self._payload = payload
        return self

    def delete(self) -> "_FakeTable":
        self._op = "delete"
        return self

    def eq(self, col: str, val: Any) -> "_FakeTable":
        self._filters.append((col, val))
        return self

    def order(self, *_args: Any, **_kwargs: Any) -> "_FakeTable":
        return self

    def limit(self, *_args: Any, **_kwargs: Any) -> "_FakeTable":
        return self

    def _matches(self, row: dict[str, Any]) -> bool:
        return all(str(row.get(k)) == str(v) for k, v in self._filters)

    def execute(self) -> _FakeResponse:
        rows = self.store.setdefault(self.name, [])
        if self._op == "select":
            matched = [copy.deepcopy(r) for r in rows if self._matches(r)]
            return _FakeResponse(matched, count=len(matched))
        if self._op == "insert":
            items = self._payload if isinstance(self._payload, list) else [self._payload]
            inserted = []
            for item in items:
                row = copy.deepcopy(item)
                row.setdefault("id", str(uuid.uuid4()))
                rows.append(row)
                inserted.append(copy.deepcopy(row))
            return _FakeResponse(inserted, count=len(inserted))
        if self._op == "update":
            updated = []
            for row in rows:
                if self._matches(row):
                    row.update(copy.deepcopy(self._payload))
                    updated.append(copy.deepcopy(row))
            return _FakeResponse(updated, count=len(updated))
        if self._op == "delete":
            kept = [r for r in rows if not self._matches(r)]
            deleted_count = len(rows) - len(kept)
            self.store[self.name] = kept
            return _FakeResponse([], count=deleted_count)
        return _FakeResponse([])


class _FakeStorageBucket:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    def upload(self, path: str, content: bytes, _opts: dict[str, Any] | None = None) -> None:
        self.objects[path] = content


class _FakeStorage:
    def __init__(self) -> None:
        self.buckets: dict[str, _FakeStorageBucket] = {}

    def from_(self, bucket: str) -> _FakeStorageBucket:
        return self.buckets.setdefault(bucket, _FakeStorageBucket())


class _FakeClient:
    def __init__(self, store: dict[str, list[dict[str, Any]]]):
        self.store = store
        self.storage = _FakeStorage()

    def table(self, name: str) -> _FakeTable:
        return _FakeTable(self.store, name)


@pytest.mark.anyio
async def test_full_resume_improvement_lifecycle_with_fallback_and_new_version() -> None:
    user_id = str(uuid.uuid4())
    other_user_id = str(uuid.uuid4())
    resume_id = str(uuid.uuid4())
    ver_id = str(uuid.uuid4())
    jd_id = str(uuid.uuid4())
    ats_id = str(uuid.uuid4())
    user = CurrentUser(id=user_id, email="candidate@example.invalid", access_token="tok_a")
    other_user = CurrentUser(id=other_user_id, email="other@example.invalid", access_token="tok_b")

    original_structured = _experienced_structured()
    store: dict[str, list[dict[str, Any]]] = {
        "resumes": [{"id": resume_id, "user_id": user_id, "title": "Main Resume"}],
        "resume_versions": [
            {
                "id": ver_id,
                "resume_id": resume_id,
                "user_id": user_id,
                "version_number": 1,
                "structured_content": copy.deepcopy(original_structured),
                "plain_text": "original",
                "extraction_status": "confirmed",
                "candidate_confirmed_at": "2026-12-16T00:00:00+00:00",
                "source_type": "uploaded",
            }
        ],
        "job_descriptions": [
            {
                "id": jd_id,
                "user_id": user_id,
                "title": "Senior Backend Engineer",
                "raw_text": "Required: Python, FastAPI, PostgreSQL, Docker. Preferred: Redis, Kubernetes, Terraform.",
                "structured_content": {"required_skills": ["Python", "FastAPI", "PostgreSQL", "Docker"]},
                "extraction_status": "confirmed",
                "candidate_confirmed_at": "2026-12-16T00:00:00+00:00",
            }
        ],
        "ats_analyses": [
            {
                "id": ats_id,
                "user_id": user_id,
                "resume_version_id": ver_id,
                "job_description_id": jd_id,
                "overall_score": 78,
                "status": "completed",
            }
        ],
        "resume_improvement_runs": [],
        "resume_suggestions": [],
        "activity_events": [],
    }
    client = _FakeClient(store)
    settings = get_settings().model_copy(
        update={
            "llm_provider": "groq",
            "groq_api_key": "gsk_test_1234567890",
            "groq_model": "openai/gpt-oss-120b",
            "ai_resume_improvement_enabled": True,
        }
    )

    # Simulate LLM returning only an unsafe Terraform suggestion -> blocked -> deterministic fallback kicks in
    unsafe_llm = ProviderSuggestionResult(
        suggestions=[
            ProviderSuggestion(
                section_key="summary",
                source_block_id="summary-1",
                source_text=original_structured["sections"]["summary"][0],
                proposed_text="Experienced distributed systems engineer with 6+ years designing high-throughput services with Terraform.",
                reason="Unsafe missing skill",
                suggestion_type="rewrite",
                evidence_references=["summary-1"],
            )
        ]
    )

    payload = ResumeImprovementCreate(
        resume_version_id=uuid.UUID(ver_id),
        job_description_id=uuid.UUID(jd_id),
        section_keys=["summary", "experience"],
    )

    with patch(
        "app.features.resume_improvement.agents.crew.tools.GroqClient.generate",
        new=AsyncMock(return_value=unsafe_llm),
    ):
        res = await generate_improvements(client, settings, user, payload)

    run_obj = res["run"]
    assert run_obj["validation_summary"]["fallback_used"] is True
    assert run_obj["validation_summary"]["blocked"] == 1
    assert run_obj["validation_summary"]["available"] >= 1
    assert any(
        "unsupported_entity_or_skill" in item.get("issues", [])
        for item in run_obj["validation_summary"]["rejection_reasons"]
    )

    sugg = res["suggestions"][0]
    decided = decide_suggestion(
        client, user, sugg["id"], ResumeSuggestionDecision(decision="accepted")
    )
    assert decided["decision"] == "accepted"

    # Cross-account access rejected
    with pytest.raises(ApiError) as exc_info:
        apply_suggestions(client, settings, other_user, run_obj["id"], apply_mode="new_version")
    assert exc_info.value.status_code == 404

    applied = apply_suggestions(client, settings, user, run_obj["id"], apply_mode="new_version")
    new_ver = applied["resume_version"]
    assert new_ver["id"] != ver_id
    assert new_ver["version_number"] == 2
    assert len(store["resume_versions"]) == 2
    # Original version and historical ATS score remain completely unchanged
    assert store["resume_versions"][0]["structured_content"] == original_structured
    assert store["ats_analyses"][0]["overall_score"] == 78
