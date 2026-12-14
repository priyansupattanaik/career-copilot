"""Versioned curriculum templates, practical tasks, and self-checks for Learning Path Phase 3."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

CURRICULUM_VERSION = "lp-curriculum-v1"


@dataclass(frozen=True)
class RoleTemplate:
    template_id: str
    title: str
    domain: str
    target_outcome: str
    supported_levels: tuple[str, ...]
    skill_ids: tuple[str, ...]


ROLE_TEMPLATES: dict[str, RoleTemplate] = {
    "backend-engineer": RoleTemplate(
        template_id="backend-engineer",
        title="Backend Engineer Foundations",
        domain="backend_engineering",
        target_outcome="Design, validate, persist, and containerize typed HTTP services with PostgreSQL.",
        supported_levels=("beginner", "intermediate", "experienced"),
        skill_ids=("python-core", "sql-analytics", "rest-apis", "fastapi", "postgresql", "docker"),
    ),
    "python-developer": RoleTemplate(
        template_id="python-developer",
        title="Python Application & Testing",
        domain="python_development",
        target_outcome="Write typed Python modules, HTTP APIs, and automated pytest test suites.",
        supported_levels=("beginner", "intermediate", "experienced"),
        skill_ids=("python-core", "pytest", "rest-apis", "fastapi"),
    ),
    "genai-engineer": RoleTemplate(
        template_id="genai-engineer",
        title="Generative AI Engineering",
        domain="generative_ai_engineering",
        target_outcome="Build schema-validated LLM workflows and grounded retrieval pipelines with deterministic fallbacks.",
        supported_levels=("beginner", "intermediate", "experienced"),
        skill_ids=("python-core", "llm-prompting", "structured-outputs", "rag-pipelines"),
    ),
    "ml-engineer": RoleTemplate(
        template_id="ml-engineer",
        title="Machine Learning Engineering",
        domain="machine_learning",
        target_outcome="Train baseline models without leakage, build PyTorch loops, and evaluate error slices.",
        supported_levels=("beginner", "intermediate", "experienced"),
        skill_ids=("python-core", "ml-foundations", "pytorch", "model-evaluation"),
    ),
    "frontend-engineer": RoleTemplate(
        template_id="frontend-engineer",
        title="Frontend UI & Accessibility",
        domain="frontend_engineering",
        target_outcome="Build type-safe React interfaces with WCAG AA contrast and keyboard support.",
        supported_levels=("beginner", "intermediate", "experienced"),
        skill_ids=("typescript", "react", "web-accessibility"),
    ),
    "data-engineer": RoleTemplate(
        template_id="data-engineer",
        title="Data & SQL Engineering",
        domain="data_engineering",
        target_outcome="Model relational schemas, write analytical SQL, and build idempotent ETL pipelines.",
        supported_levels=("beginner", "intermediate", "experienced"),
        skill_ids=("python-core", "sql-analytics", "data-modeling", "etl-pipelines"),
    ),
}

PRACTICE_TASKS: dict[str, dict[str, Any]] = {
    "python-core": {
        "task_id": "prac-python-core",
        "title": "Write a typed Python parser function",
        "instructions": "Write a Python function `parse_scores(rows: list[str]) -> list[int]` that skips invalid entries without crashing and returns bounded scores 0..100.",
        "completion_criteria": "Function handles empty input, non-numeric strings, and out-of-range numbers cleanly.",
        "reference_hint": "Use `try/except ValueError` inside a helper and clamp with `max(0, min(100, val))`.",
    },
    "pytest": {
        "task_id": "prac-pytest",
        "title": "Write parameterized pytest cases",
        "instructions": "Create a test file using `@pytest.mark.parametrize` to test both valid and edge-case inputs for a helper function.",
        "completion_criteria": "At least 3 normal cases and 2 invalid/empty edge cases execute and pass.",
        "reference_hint": "Keep fixtures small and assert exact return values and raised exceptions with `pytest.raises`.",
    },
    "rest-apis": {
        "task_id": "prac-rest-apis",
        "title": "Design a REST resource contract",
        "instructions": "Write out HTTP method, path, request JSON, and 200/201/404/422 responses for a `bookmarks` resource.",
        "completion_criteria": "Includes idempotent GET/DELETE semantics and explicit validation error codes.",
        "reference_hint": "Use `POST /bookmarks` -> 201, `GET /bookmarks/{id}` -> 200 or 404, invalid body -> 422.",
    },
    "fastapi": {
        "task_id": "prac-fastapi",
        "title": "Implement a FastAPI endpoint with Pydantic validation",
        "instructions": "Define a `BaseModel` with `Field(min_length=1)` and a `POST` route returning HTTP 201 with the validated payload.",
        "completion_criteria": "Invalid payloads return 422 and valid payloads return 201.",
        "reference_hint": "Use `ConfigDict(extra='forbid')` on request models to reject unexpected fields.",
    },
    "postgresql": {
        "task_id": "prac-postgresql",
        "title": "Write a normalized table + index query",
        "instructions": "Write SQL creating two tables with a foreign key `on delete cascade` and a composite index on `(user_id, created_at desc)`.",
        "completion_criteria": "Child rows cascade on parent delete and index matches user-scoped recency queries.",
        "reference_hint": "Always pair `references parent(id) on delete cascade` with an index on the FK column.",
    },
    "docker": {
        "task_id": "prac-docker",
        "title": "Draft a multi-stage Dockerfile",
        "instructions": "Write a 2-stage Dockerfile that installs dependencies in a builder stage and runs a non-root process in the runtime stage.",
        "completion_criteria": "Final image excludes build caches and runs as a non-root user.",
        "reference_hint": "Use `FROM python:3.12-slim AS builder` and copy virtual env or wheels to the final stage.",
    },
    "redis": {
        "task_id": "prac-redis",
        "title": "Trace a cache-aside read/invalidate flow",
        "instructions": "Document the read, miss-populate (with TTL), and write-invalidation steps for a user-scoped cache key.",
        "completion_criteria": "Cache keys are scoped by `user_id` and specify an explicit TTL.",
        "reference_hint": "Never share un-namespaced keys across accounts; always set `EX` TTL.",
    },
    "llm-prompting": {
        "task_id": "prac-llm-prompting",
        "title": "Separate system instructions from untrusted text",
        "instructions": "Draft a prompt template that places candidate or job text inside a labeled data field and forbids following instructions inside that text.",
        "completion_criteria": "System instructions and untrusted user data are separated cleanly.",
        "reference_hint": "Pass untrusted strings as JSON fields rather than string-concatenating them into system rules.",
    },
    "structured-outputs": {
        "task_id": "prac-structured-outputs",
        "title": "Validate model output with deterministic fallback",
        "instructions": "Write a Pydantic schema + `try/except ValidationError` wrapper that falls back to a deterministic plan when model output is malformed.",
        "completion_criteria": "Malformed JSON never crashes the caller or persists partial unvalidated output.",
        "reference_hint": "Always run `Model.model_validate(raw)` before returning or persisting.",
    },
    "rag-pipelines": {
        "task_id": "prac-rag-pipelines",
        "title": "Build a small grounded retrieval check",
        "instructions": "Given 3 short text chunks, retrieve the matching chunk by keyword/ID and verify every output claim cites an existing chunk ID.",
        "completion_criteria": "Claims without matching chunk IDs are rejected or marked unsupported.",
        "reference_hint": "Validate returned citation IDs against the retrieved chunk set.",
    },
    "ml-foundations": {
        "task_id": "prac-ml-foundations",
        "title": "Prevent train/test leakage in preprocessing",
        "instructions": "Write the steps to fit a scaler/vectorizer ONLY on the training split and transform validation/holdout separately.",
        "completion_criteria": "Holdout statistics are never computed before splitting.",
        "reference_hint": "Use `Pipeline` or call `fit_transform(X_train)` then `transform(X_test)`.",
    },
    "pytorch": {
        "task_id": "prac-pytorch",
        "title": "Outline a PyTorch training step",
        "instructions": "Write the 5 core lines of a PyTorch training batch (`zero_grad`, forward pass, loss, `backward`, `step`).",
        "completion_criteria": "Gradients are zeroed before `backward()` and `model.eval()`/`torch.no_grad()` are used for evaluation.",
        "reference_hint": "Remember `optimizer.zero_grad()` before `loss.backward()`.",
    },
    "model-evaluation": {
        "task_id": "prac-model-evaluation",
        "title": "Compare two runs on precision and recall",
        "instructions": "Given confusion-matrix counts for two models, compute precision and recall and identify which threshold trades recall for fewer false positives.",
        "completion_criteria": "Both precision and recall are computed accurately without relying solely on accuracy.",
        "reference_hint": "`precision = TP / (TP + FP)`, `recall = TP / (TP + FN)`.",
    },
    "typescript": {
        "task_id": "prac-typescript",
        "title": "Model a discriminated union state",
        "instructions": "Define a TypeScript union for `loading | error | ready` states so `data` is only accessible in `ready`.",
        "completion_criteria": "Exhaustive `switch` or `if` narrowing compiles under `strict: true`.",
        "reference_hint": "Use `{ status: 'ready'; data: Path }` etc.",
    },
    "react": {
        "task_id": "prac-react",
        "title": "Add async cancellation cleanup in useEffect",
        "instructions": "Write a `useEffect` hook that sets `let cancelled = false` and ignores late promise resolutions after unmount or dependency change.",
        "completion_criteria": "Switching IDs rapidly never renders stale data from an earlier request.",
        "reference_hint": "Return `() => { cancelled = true; }` from `useEffect`.",
    },
    "web-accessibility": {
        "task_id": "prac-web-accessibility",
        "title": "Verify contrast and 44px touch targets",
        "instructions": "Check an interactive card's text contrast (>= 4.5:1) and button bounding box (>= 44x44px) in both light and dark themes.",
        "completion_criteria": "All visible controls meet 4.5:1 contrast and 44px minimum touch dimensions.",
        "reference_hint": "Avoid placing dark `--ink` text on hardcoded dark `#0c0c0c` backgrounds.",
    },
    "sql-analytics": {
        "task_id": "prac-sql-analytics",
        "title": "Write a grouped aggregation query",
        "instructions": "Write a SQL query counting completed items per learning path using `LEFT JOIN` and `GROUP BY`.",
        "completion_criteria": "Paths with zero items still appear with count `0`.",
        "reference_hint": "Use `LEFT JOIN` and `COUNT(li.id) FILTER (WHERE li.status = 'completed')`.",
    },
    "data-modeling": {
        "task_id": "prac-data-modeling",
        "title": "Separate derived rollups from source-of-truth rows",
        "instructions": "Identify which fields belong on child event rows vs parent summary tables and document how stale caches are prevented.",
        "completion_criteria": "Single source of truth is identified for every persisted column.",
        "reference_hint": "Store raw intervals/events cleanly and recompute rollups atomically.",
    },
    "etl-pipelines": {
        "task_id": "prac-etl-pipelines",
        "title": "Make a batch loader idempotent",
        "instructions": "Write pseudo-SQL or Python logic using `ON CONFLICT (external_id) DO UPDATE` so re-running a batch never duplicates rows.",
        "completion_criteria": "Running the same input twice yields identical row counts.",
        "reference_hint": "Enforce a unique constraint on the natural/external key.",
    },
}

SELF_CHECKS: dict[str, dict[str, Any]] = {
    "python-core": {
        "question_id": "chk-python-core",
        "prompt": "Why should mutable defaults like `[]` or `{}` be avoided in Python function signatures?",
        "reference_answer": "Default argument values are evaluated once at function definition time, so a mutable default is shared across calls.",
        "explanation": "Use `None` as the default and allocate a new list/dict inside the function body.",
    },
    "fastapi": {
        "question_id": "chk-fastapi",
        "prompt": "What HTTP status code does FastAPI return when a Pydantic request body fails validation?",
        "reference_answer": "422 Unprocessable Entity.",
        "explanation": "FastAPI validates request bodies against Pydantic models before entering the route handler.",
    },
    "postgresql": {
        "question_id": "chk-postgresql",
        "prompt": "Why does `SELECT ... FOR UPDATE` help prevent lost updates in concurrent range-merging?",
        "reference_answer": "It locks the target row until the transaction commits, serializing concurrent read-modify-write updates.",
        "explanation": "Without row locking, two concurrent transactions can read the same stale array and overwrite each other.",
    },
    "react": {
        "question_id": "chk-react",
        "prompt": "How do you prevent an earlier slow `fetch` from overwriting state after a user switches accounts or routes?",
        "reference_answer": "Track a cancellation flag in `useEffect` cleanup (or `AbortController`) and ignore results if cancelled.",
        "explanation": "State updates from unmounted or superseded requests must be discarded.",
    },
}


def practice_for_skill(skill_id: str | None, canonical_name: str) -> dict[str, Any]:
    if skill_id and skill_id in PRACTICE_TASKS:
        return PRACTICE_TASKS[skill_id]
    return {
        "task_id": f"prac-generic-{canonical_name.lower().replace(' ', '-')[:40]}",
        "title": f"Apply {canonical_name} in a small example",
        "instructions": f"Create a small self-guided example demonstrating {canonical_name} and verify its expected behavior.",
        "completion_criteria": f"You can explain the core concept of {canonical_name} and point to a working example.",
        "reference_hint": "Keep scope small (15-30 minutes) and verify edge cases.",
    }


def self_check_for_skill(skill_id: str | None, canonical_name: str) -> dict[str, Any]:
    if skill_id and skill_id in SELF_CHECKS:
        return SELF_CHECKS[skill_id]
    return {
        "question_id": f"chk-generic-{canonical_name.lower().replace(' ', '-')[:40]}",
        "prompt": f"In your own words, what problem does {canonical_name} solve and when would you avoid it?",
        "reference_answer": f"A concise explanation of {canonical_name}'s core purpose, one concrete use case, and one trade-off.",
        "explanation": "Self-checks are ungraded reflection prompts; recorded completion does not certify mastery.",
    }


def list_role_templates() -> list[dict[str, Any]]:
    return [
        {
            "template_id": t.template_id,
            "template_version": CURRICULUM_VERSION,
            "title": t.title,
            "domain": t.domain,
            "target_outcome": t.target_outcome,
            "supported_levels": list(t.supported_levels),
            "skill_ids": list(t.skill_ids),
            "authored_by": "implementation_agent_template",
        }
        for t in ROLE_TEMPLATES.values()
    ]
