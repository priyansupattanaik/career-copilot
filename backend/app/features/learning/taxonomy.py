"""Bounded, versioned skill taxonomy for Learning Path Phase 3 (Intelligent Learning)."""

from __future__ import annotations

import re
from dataclasses import dataclass

TAXONOMY_VERSION = "lp-taxonomy-v1"


@dataclass(frozen=True)
class SkillSpec:
    skill_id: str
    canonical_name: str
    domain: str
    aliases: tuple[str, ...]
    description: str
    foundations: tuple[str, ...]
    objectives: tuple[str, ...]


SKILLS: dict[str, SkillSpec] = {
    "python-core": SkillSpec(
        skill_id="python-core",
        canonical_name="Python",
        domain="python_development",
        aliases=("python", "python 3", "python3", "py"),
        description="Core Python syntax, data structures, typing, and virtual environments.",
        foundations=(),
        objectives=("Write typed Python functions and modules with clean error handling.",),
    ),
    "pytest": SkillSpec(
        skill_id="pytest",
        canonical_name="Pytest",
        domain="python_development",
        aliases=("pytest", "python testing", "unit testing in python"),
        description="Automated unit and fixture-based testing in Python.",
        foundations=("python-core",),
        objectives=("Write parameterized pytest tests with fixtures and assertions.",),
    ),
    "rest-apis": SkillSpec(
        skill_id="rest-apis",
        canonical_name="REST APIs",
        domain="backend_engineering",
        aliases=("rest", "rest api", "rest apis", "http apis"),
        description="HTTP methods, status codes, resource modeling, and JSON contracts.",
        foundations=("python-core",),
        objectives=("Design RESTful HTTP endpoints with predictable status codes and payloads.",),
    ),
    "fastapi": SkillSpec(
        skill_id="fastapi",
        canonical_name="FastAPI",
        domain="backend_engineering",
        aliases=("fastapi",),
        description="Typed Python web APIs with Pydantic validation and dependency injection.",
        foundations=("python-core", "rest-apis"),
        objectives=("Implement a FastAPI endpoint with Pydantic request validation and error handling.",),
    ),
    "postgresql": SkillSpec(
        skill_id="postgresql",
        canonical_name="PostgreSQL",
        domain="backend_engineering",
        aliases=("postgresql", "postgres", "psql"),
        description="Relational schema design, SQL queries, indexing, and transactions.",
        foundations=("sql-analytics",),
        objectives=("Model normalized PostgreSQL tables, indexes, and transactional queries.",),
    ),
    "docker": SkillSpec(
        skill_id="docker",
        canonical_name="Docker",
        domain="backend_engineering",
        aliases=("docker", "containers", "dockerfile"),
        description="Container images, multi-stage builds, and local service composition.",
        foundations=("rest-apis",),
        objectives=("Package a web service in a reproducible multi-stage Dockerfile.",),
    ),
    "kubernetes": SkillSpec(
        skill_id="kubernetes",
        canonical_name="Kubernetes",
        domain="backend_engineering",
        aliases=("kubernetes", "k8s"),
        description="Container orchestration, deployments, services, and cluster operations.",
        foundations=("docker",),
        objectives=("Deploy and scale containerized workloads using Kubernetes manifests.",),
    ),
    "terraform": SkillSpec(
        skill_id="terraform",
        canonical_name="Terraform",
        domain="backend_engineering",
        aliases=("terraform", "tf", "iac"),
        description="Declarative infrastructure-as-code provisioning and state management.",
        foundations=("docker",),
        objectives=("Provision reproducible cloud resources using Terraform modules and state.",),
    ),
    "redis": SkillSpec(
        skill_id="redis",
        canonical_name="Redis",
        domain="backend_engineering",
        aliases=("redis",),
        description="In-memory key-value caching, TTLs, and rate limiting patterns.",
        foundations=("rest-apis",),
        objectives=("Apply cache-aside and TTL expiration patterns using Redis.",),
    ),
    "llm-prompting": SkillSpec(
        skill_id="llm-prompting",
        canonical_name="LLM Prompting",
        domain="generative_ai_engineering",
        aliases=("llm prompting", "prompt engineering", "llm"),
        description="System/user prompt boundaries, context minimization, and failure modes.",
        foundations=("python-core",),
        objectives=("Design bounded prompts with explicit untrusted-input separation.",),
    ),
    "structured-outputs": SkillSpec(
        skill_id="structured-outputs",
        canonical_name="Structured LLM Outputs",
        domain="generative_ai_engineering",
        aliases=("structured outputs", "json schema llm", "pydantic llm"),
        description="Schema-validated model responses and deterministic fallback handling.",
        foundations=("python-core", "llm-prompting"),
        objectives=("Validate LLM JSON outputs against a strict Pydantic schema with fallback.",),
    ),
    "rag-pipelines": SkillSpec(
        skill_id="rag-pipelines",
        canonical_name="RAG Pipelines",
        domain="generative_ai_engineering",
        aliases=("rag", "retrieval augmented generation", "rag pipelines"),
        description="Document chunking, retrieval grounding, and citation verification.",
        foundations=("llm-prompting", "structured-outputs"),
        objectives=("Build a small grounded retrieval pipeline that cites source chunks.",),
    ),
    "ml-foundations": SkillSpec(
        skill_id="ml-foundations",
        canonical_name="Machine Learning Foundations",
        domain="machine_learning",
        aliases=("machine learning", "scikit-learn", "sklearn"),
        description="Train/validation/test splits, baselines, and overfitting prevention.",
        foundations=("python-core",),
        objectives=("Split datasets cleanly and evaluate a baseline classifier without leakage.",),
    ),
    "pytorch": SkillSpec(
        skill_id="pytorch",
        canonical_name="PyTorch",
        domain="machine_learning",
        aliases=("pytorch", "torch"),
        description="Tensors, autograd, datasets, and training loops in PyTorch.",
        foundations=("python-core", "ml-foundations"),
        objectives=("Implement a PyTorch Dataset, DataLoader, and single-epoch training loop.",),
    ),
    "model-evaluation": SkillSpec(
        skill_id="model-evaluation",
        canonical_name="Model Evaluation",
        domain="machine_learning",
        aliases=("model evaluation", "precision recall", "ml evaluation"),
        description="Precision, recall, calibration, and holdout error analysis.",
        foundations=("ml-foundations",),
        objectives=("Compare two model runs using precision, recall, and holdout error slices.",),
    ),
    "typescript": SkillSpec(
        skill_id="typescript",
        canonical_name="TypeScript",
        domain="frontend_engineering",
        aliases=("typescript", "ts"),
        description="Static types, discriminated unions, and strict compiler checks.",
        foundations=(),
        objectives=("Model API payloads and component props with strict TypeScript types.",),
    ),
    "react": SkillSpec(
        skill_id="react",
        canonical_name="React",
        domain="frontend_engineering",
        aliases=("react", "reactjs", "react.js"),
        description="Component state, effects cleanup, and accessible UI composition.",
        foundations=("typescript",),
        objectives=("Build a stateful React component with race-safe async effect cleanup.",),
    ),
    "web-accessibility": SkillSpec(
        skill_id="web-accessibility",
        canonical_name="Web Accessibility (WCAG)",
        domain="frontend_engineering",
        aliases=("accessibility", "wcag", "a11y", "aria"),
        description="Semantic HTML, keyboard navigation, focus management, and contrast.",
        foundations=("react",),
        objectives=("Audit and fix keyboard focus, landmark semantics, and 4.5:1 contrast.",),
    ),
    "sql-analytics": SkillSpec(
        skill_id="sql-analytics",
        canonical_name="SQL",
        domain="data_engineering",
        aliases=("sql", "sql queries", "window functions"),
        description="SELECT filtering, joins, aggregations, and window functions.",
        foundations=(),
        objectives=("Write multi-table SQL joins and aggregations with GROUP BY and HAVING.",),
    ),
    "data-modeling": SkillSpec(
        skill_id="data-modeling",
        canonical_name="Data Modeling",
        domain="data_engineering",
        aliases=("data modeling", "dimensional modeling", "schema design"),
        description="Normalization, primary/foreign keys, and fact/dimension schemas.",
        foundations=("sql-analytics",),
        objectives=("Design a normalized entity-relationship schema with explicit foreign keys.",),
    ),
    "etl-pipelines": SkillSpec(
        skill_id="etl-pipelines",
        canonical_name="ETL Pipelines",
        domain="data_engineering",
        aliases=("etl", "data pipelines", "elt"),
        description="Idempotent ingestion, schema validation, and batch error handling.",
        foundations=("python-core", "sql-analytics", "data-modeling"),
        objectives=("Implement an idempotent extract-validate-load script with row-count checks.",),
    ),
}

# Build exact alias lookup (strictly bounded: Java != JavaScript, SQL != NoSQL, C != C++).
_ALIAS_TO_SKILL_ID: dict[str, str] = {}
for _sid, _spec in SKILLS.items():
    _ALIAS_TO_SKILL_ID[_sid.lower()] = _sid
    _ALIAS_TO_SKILL_ID[_spec.canonical_name.lower()] = _sid
    for _alias in _spec.aliases:
        _ALIAS_TO_SKILL_ID[_alias.lower()] = _sid


def normalize_skill_term(term: str | None) -> str:
    cleaned = re.sub(r"\s+", " ", str(term or "").strip()).lower()
    return cleaned


def resolve_skill(term: str | None) -> SkillSpec | None:
    """Resolve an exact canonical skill or reviewed alias. Never fuzzy-guesses unknown skills."""
    key = normalize_skill_term(term)
    if not key:
        return None
    skill_id = _ALIAS_TO_SKILL_ID.get(key)
    return SKILLS.get(skill_id) if skill_id else None


def list_supported_skills() -> list[dict[str, object]]:
    return [
        {
            "skill_id": s.skill_id,
            "canonical_name": s.canonical_name,
            "domain": s.domain,
            "description": s.description,
            "foundations": list(s.foundations),
            "taxonomy_version": TAXONOMY_VERSION,
        }
        for s in SKILLS.values()
    ]
