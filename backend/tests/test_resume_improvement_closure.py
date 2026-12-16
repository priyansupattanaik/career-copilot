"""Closure tests for evidence-linked Resume Improvement without summary dependency."""

from __future__ import annotations

import asyncio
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
from app.features.resume_management.evidence import build_blocks
from app.features.resume_management.improvements import (
    apply_suggestions,
    decide_suggestion,
    generate_improvements,
)
from app.features.resume_management.validation import validate_suggestion


class _FakeQuery:
    def __init__(self, tables: dict[str, list[dict[str, Any]]], name: str) -> None:
        self._tables = tables
        self._name = name
        self._op = "select"
        self._filters: list[tuple[str, Any]] = []
        self._payload: Any = None

    def select(self, *_a, **_kw):
        self._op = "select"
        return self

    def insert(self, payload):
        self._op = "insert"
        self._payload = payload
        return self

    def update(self, payload):
        self._op = "update"
        self._payload = payload
        return self

    def eq(self, col, val):
        self._filters.append((col, val))
        return self

    def order(self, *_a, **_kw):
        return self

    def limit(self, *_a, **_kw):
        return self

    def _matches(self, row: dict[str, Any]) -> bool:
        return all(str(row.get(c)) == str(v) for c, v in self._filters)

    def execute(self):
        rows = self._tables.setdefault(self._name, [])
        if self._op == "select":
            matched = [copy.deepcopy(r) for r in rows if self._matches(r)]
            return type("Res", (), {"data": matched, "count": len(matched)})()
        if self._op == "insert":
            items = self._payload if isinstance(self._payload, list) else [self._payload]
            inserted = []
            for it in items:
                row = copy.deepcopy(it)
                row.setdefault("id", str(uuid.uuid4()))
                rows.append(row)
                inserted.append(copy.deepcopy(row))
            return type("Res", (), {"data": inserted})()
        if self._op == "update":
            updated = []
            for r in rows:
                if self._matches(r):
                    r.update(copy.deepcopy(self._payload))
                    updated.append(copy.deepcopy(r))
            return type("Res", (), {"data": updated})()
        return type("Res", (), {"data": []})()


class _FakeBucket:
    def upload(self, *_a, **_kw):
        return {}

    def remove(self, *_a, **_kw):
        return {}


class _FakeStorage:
    def from_(self, _bucket: str) -> _FakeBucket:
        return _FakeBucket()


class _FakeClient:
    def __init__(self, tables: dict[str, list[dict[str, Any]]]) -> None:
        self.tables = tables
        self.storage = _FakeStorage()

    def table(self, name: str) -> _FakeQuery:
        return _FakeQuery(self.tables, name)


def test_immutable_block_id_and_no_summary_deterministic_improvements() -> None:
    structured = {
        "schema_version": "resume-extraction-v1",
        "sections": {
            "experience": [
                "Acme Labs · Backend Engineer",
                "Responsible for building FastAPI microservices with PostgreSQL.",
            ],
            "projects": [
                "Telemetry Collector",
                "Worked on distributed queue ingestion using Redis and Docker.",
            ],
            "skills": [
                "Git, Python, Docker, FastAPI, Python"
            ],
        },
        "unclassified_blocks": [],
        "warnings": [],
    }
    blocks = build_blocks(structured)
    block_map = {b.block_id: b for b in blocks}
    exp_block = block_map["experience-2"]
    assert exp_block.immutable_id.startswith("experience:")
    assert exp_block.line_index == 1

    # Validation accepts immutable_id reference
    s = ProviderSuggestion(
        section_key="experience",
        source_block_id=exp_block.immutable_id,
        source_text=exp_block.text,
        proposed_text="Built FastAPI microservices with PostgreSQL.",
        reason="Removes passive filler.",
        suggestion_type="rewrite",
        evidence_references=[exp_block.immutable_id],
    )
    res = validate_suggestion(s, block_map, {"experience", "projects", "skills"})
    assert res.status == "passed"

    # Deterministic fallback generates improvements for experience, projects, and skills without summary
    det = generate_deterministic_improvements(
        blocks,
        {"experience", "projects", "skills"},
        jd_text="Need FastAPI, Docker, and Python experience.",
    )
    sections_improved = {item.section_key for item in det}
    assert sections_improved == {"experience", "projects", "skills"}
    skills_prop = next(item for item in det if item.section_key == "skills")
    assert skills_prop.proposed_text.startswith("Python, Docker, FastAPI")
    assert "Git" in skills_prop.proposed_text
    assert skills_prop.proposed_text.count("Python") == 1


def test_resume_improvement_lifecycle_preserves_original_and_ats_and_isolates_accounts() -> None:
    asyncio.run(_run_lifecycle_test())


async def _run_lifecycle_test() -> None:
    uid_a = str(uuid.uuid4())
    uid_b = str(uuid.uuid4())
    resume_id = str(uuid.uuid4())
    ver_id = str(uuid.uuid4())
    ats_id = str(uuid.uuid4())
    user_a = CurrentUser(id=uid_a, email="a@example.invalid", access_token="tok-a")
    user_b = CurrentUser(id=uid_b, email="b@example.invalid", access_token="tok-b")

    original_structured = {
        "schema_version": "resume-extraction-v1",
        "sections": {
            "experience": [
                "Responsible for building FastAPI services with PostgreSQL.",
            ],
            "skills": ["Git, Python, FastAPI"],
        },
        "unclassified_blocks": [],
        "warnings": [],
    }

    tables: dict[str, list[dict[str, Any]]] = {
        "resumes": [{"id": resume_id, "user_id": uid_a, "title": "Main Resume"}],
        "resume_versions": [
            {
                "id": ver_id,
                "resume_id": resume_id,
                "user_id": uid_a,
                "version_number": 1,
                "structured_content": copy.deepcopy(original_structured),
                "plain_text": "Responsible for building FastAPI services with PostgreSQL.\nGit, Python, FastAPI",
                "extraction_status": "confirmed",
                "candidate_confirmed_at": "2026-12-16T00:00:00Z",
                "storage_path": f"{uid_a}/r.docx",
            }
        ],
        "ats_analyses": [
            {
                "id": ats_id,
                "user_id": uid_a,
                "resume_version_id": ver_id,
                "overall_score": 74,
                "status": "completed",
            }
        ],
        "ats_evidence": [],
        "resume_improvement_runs": [],
        "resume_suggestions": [],
        "activity_events": [],
    }
    client = _FakeClient(tables)
    settings = get_settings().model_copy(
        update={
            "ai_resume_improvement_enabled": True,
            "groq_api_key": "gsk_test_fake",
            "llm_provider": "groq",
        }
    )

    mock_result = ProviderSuggestionResult(
        suggestions=[
            ProviderSuggestion(
                section_key="experience",
                source_block_id="experience-1",
                source_text="Responsible for building FastAPI services with PostgreSQL.",
                proposed_text="Built FastAPI services with PostgreSQL.",
                reason="Active voice.",
                suggestion_type="rewrite",
                evidence_references=["experience-1"],
            ),
            ProviderSuggestion(
                section_key="experience",
                source_block_id="experience-1",
                source_text="Responsible for building FastAPI services with PostgreSQL.",
                proposed_text="Built Kubernetes and Terraform clusters with PostgreSQL.",
                reason="Unsupported claim.",
                suggestion_type="rewrite",
                evidence_references=["experience-1"],
            ),
        ]
    )

    with patch(
        "app.features.resume_improvement.agents.crew.orchestrator.tool_generate_resume_suggestions",
        new=AsyncMock(return_value=mock_result),
    ):
        gen = await generate_improvements(
            client,
            settings,
            user_a,
            ResumeImprovementCreate(resume_version_id=ver_id, section_keys=["experience", "skills"]),
        )

    assert len(gen["suggestions"]) == 1
    sug_id = gen["suggestions"][0]["id"]
    assert gen["run"]["validation_summary"]["blocked"] == 1

    # Cross-account isolation: user_b cannot decide user_a's suggestion
    with pytest.raises(ApiError) as exc_info:
        decide_suggestion(client, user_b, sug_id, ResumeSuggestionDecision(decision="accepted"))
    assert exc_info.value.code == "record_not_found"

    # Explicit acceptance by owner and new version creation
    decide_suggestion(client, user_a, sug_id, ResumeSuggestionDecision(decision="accepted"))
    applied = apply_suggestions(client, settings, user_a, gen["run"]["id"], apply_mode="new_version")
    new_ver = applied["resume_version"]
    assert new_ver["id"] != ver_id
    assert new_ver["version_number"] == 2
    assert "Built FastAPI services with PostgreSQL." in new_ver["plain_text"]

    # Original version & historical ATS score preserved untouched
    orig = next(v for v in tables["resume_versions"] if v["id"] == ver_id)
    assert orig["structured_content"] == original_structured
    assert tables["ats_analyses"][0]["overall_score"] == 74
