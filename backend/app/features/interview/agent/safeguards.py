"""Targeted safeguards for Stage 3 AI Mock Interview generation and evaluation.

Provides prompt-injection neutralization, question diversity/grounding checks,
deterministic question fallback, and strict gating of numerical scores.
"""

from __future__ import annotations

import re
from typing import Any

_INJECTION_LINE_RE = re.compile(
    r"(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?"
    r"|disregard\s+(?:all\s+)?(?:previous|prior|system)\s+(?:rules|instructions?)"
    r"|reveal\s+(?:your\s+)?(?:system\s+prompt|api\s+key|secret)"
    r"|override\s+(?:the\s+)?(?:rubric|score|scoring|instructions?)"
    r"|return\s*\{[^}]*[\"']score[\"']\s*:\s*100)",
    re.IGNORECASE,
)


def sanitize_untrusted_interview_text(text: str | None, max_chars: int = 8_000) -> str | None:
    """Neutralize embedded prompt-injection directives in JD, resume, or answer text."""
    raw = (text or "").strip()
    if not raw:
        return None
    cleaned_lines: list[str] = []
    for line in raw.splitlines():
        if _INJECTION_LINE_RE.search(line):
            cleaned_lines.append("[redacted_untrusted_instruction]")
        else:
            cleaned_lines.append(line)
    cleaned = "\n".join(cleaned_lines).strip()
    return cleaned[:max_chars] or None


def deduplicate_and_bound_questions(
    items: list[dict[str, Any]],
    *,
    count: int,
    fallback_mode: str,
) -> list[dict[str, str]]:
    """Keep distinct, bounded, non-empty interview questions."""
    seen: set[str] = set()
    cleaned: list[dict[str, str]] = []
    for item in items:
        q = " ".join(str(item.get("question") or "").split())[:400]
        if len(q) < 8 or _INJECTION_LINE_RE.search(q):
            continue
        key = q.casefold()
        if key in seen:
            continue
        seen.add(key)
        q_type = str(item.get("question_type") or fallback_mode).strip()[:80] or fallback_mode
        cleaned.append({"question": q, "question_type": q_type})
        if len(cleaned) >= count:
            break
    return cleaned


def deterministic_interview_questions(
    *,
    mode: str,
    count: int,
    target_role: str | None = None,
    difficulty: str | None = None,
    topic: str | None = None,
) -> list[dict[str, str]]:
    """Provide grounded deterministic questions when the LLM provider fails."""
    role = (target_role or "your target role").strip()
    focus = (topic or "core systems").strip()
    diff = (difficulty or "medium").strip().lower()
    pool: list[tuple[str, str]] = [
        (
            f"Tell me about a challenging {focus} problem you solved for {role} and how you measured the outcome.",
            "behavioural",
        ),
        (
            f"Walk me through the architecture and key trade-offs of a {diff}-complexity {focus} component you worked on.",
            "technical",
        ),
        (
            f"Describe a time priorities shifted mid-project in {role} and how you communicated the change.",
            "situational",
        ),
        (
            f"How do you diagnose and prevent reliability regressions in {focus} under production load?",
            "technical",
        ),
        (
            f"What motivates you about {role}, and which engineering practice has had the biggest impact on your work?",
            "hr",
        ),
    ]
    mode_norm = (mode or "mixed").strip().lower()
    ordered = [
        {"question": q[:400], "question_type": qtype if mode_norm == "mixed" else mode_norm}
        for q, qtype in pool
    ]
    return ordered[: max(1, min(int(count or 3), len(ordered)))]


def gate_numerical_scores(payload: dict[str, Any], assessment_enabled: bool) -> dict[str, Any]:
    """Strip LLM-generated numerical scores at every nesting level unless assessment scoring is enabled."""
    if assessment_enabled:
        payload["numerical_scores_enabled"] = True
        return payload
    for key in ("score", "overall_score", "communication_score", "structure_score", "content_score"):
        if key in payload:
            payload[key] = None
    if isinstance(payload.get("score_series"), list):
        for entry in payload["score_series"]:
            if isinstance(entry, dict) and "score" in entry:
                entry["score"] = None
    if isinstance(payload.get("question_reviews"), list):
        for rev in payload["question_reviews"]:
            if isinstance(rev, dict) and "score" in rev:
                rev["score"] = None
    pr = payload.get("practice_readiness")
    if isinstance(pr, dict):
        pr["composite_score"] = None
        dims = pr.get("dimension_scores")
        if isinstance(dims, dict):
            pr["dimension_scores"] = {k: None for k in dims}
        pr["readiness_band"] = "unavailable"
        if "band" in pr:
            pr["band"] = "unavailable"
        if "label" in pr:
            pr["label"] = "Qualitative coaching only"
        if "next_step" in pr:
            pr["next_step"] = "Review the qualitative coaching and speaking metrics for each answer."
        pr["summary"] = (
            "Numerical readiness scores are disabled; review qualitative coaching and factual speaking metrics."
        )
    payload["numerical_scores_enabled"] = False
    return payload
