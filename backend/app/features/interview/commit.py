from __future__ import annotations

import hashlib
import json
import logging
import re
from typing import Any
from uuid import UUID, uuid4

from app.core.errors import ApiError

logger = logging.getLogger(__name__)
EVIDENCE_REPORT_VERSION = "interview-evidence-v1"


def _text(value: str | None) -> str | None:
    return value if value and value.strip() else None


def commit_live_interview(
    client,
    user: Any,
    *,
    operation_id: UUID | None,
    session_fields: dict[str, Any],
    questions_in: list[dict[str, Any]],
    responses_in: list[dict[str, Any]],
    now: str,
    plan_id: UUID | None = None,
) -> dict[str, Any]:
    """Validate the whole practice round before calling the atomic database function."""
    questions = sorted(questions_in, key=lambda item: item["position"])
    if [row["position"] for row in questions] != list(range(1, len(questions) + 1)):
        raise ApiError(422, "invalid_interview_questions", "Question positions must be consecutive and unique.")
    stable_identity = operation_id is not None
    if stable_identity and len(questions) != session_fields["question_count"]:
        raise ApiError(422, "invalid_interview_questions", "The submitted questions do not match the planned count.")

    by_key = {}
    for row in questions:
        key = row.get("question_key") if stable_identity else str(row["position"])
        if not key or key in by_key or not row["question"].strip():
            raise ApiError(422, "invalid_interview_questions", "Each question needs distinct identity and text.")
        by_key[key] = {
            "question_key": key,
            "position": row["position"],
            "question": row["question"],
            "question_type": row.get("question_type"),
        }

    answers = {}
    for row in responses_in:
        key = row.get("question_key") if stable_identity else str(row["position"])
        question = by_key.get(key)
        if not question or row["position"] != question["position"] or key in answers:
            raise ApiError(422, "invalid_interview_answers", "Each answer must match a distinct question.")
        typed, transcript = _text(row.get("typed_response")), _text(row.get("transcript"))
        if not (typed or transcript):
            raise ApiError(422, "empty_interview_answer", "Enter an answer before saving.")
        answers[key] = {"typed_response": typed, "transcript": transcript}

    if not answers:
        raise ApiError(422, "empty_interview_session", "Complete at least one answered question before saving.")

    # Generic practice does not use resume/JD context, timings, device settings or appearance.
    session = {
        "mode": session_fields["mode"],
        "target_role": session_fields.get("target_role"),
        "question_count": len(questions),
    }
    question_rows = []
    response_rows = []
    reviews = []
    for key, question in by_key.items():
        question_id = str(uuid4())
        question_rows.append({**question, "id": question_id})
        response = answers.get(key)
        answer = None
        if response:
            response_rows.append({**response, "id": str(uuid4()), "question_id": question_id})
            answer = response["typed_response"] or response["transcript"]
        reviews.append({
            **question,
            "question_id": question_id,
            "answer": answer,
            "word_count": len(re.findall(r"[^\W_]+(?:[’'][^\W_]+)*", answer)) if answer else None,
            "answer_status": "answered" if answer else "not_answered",
        })

    request_content = {"session": session, "questions": list(by_key.values()), "answers": answers}
    fingerprint = hashlib.sha256(
        json.dumps(request_content, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()
    report = {
        "report_version": EVIDENCE_REPORT_VERSION,
        "generation_status": "evidence_only",
        "assessment_status": "unavailable",
        "planned_count": len(questions),
        "answered_count": len(answers),
        "question_reviews": reviews,
    }

    try:
        result = client.rpc("commit_interview_plan" if plan_id else "commit_interview_evidence", {
            "p_owner": str(user.id),
            "p_operation": str(operation_id or uuid4()),
            "p_fingerprint": fingerprint,
            "p_time": now,
            "p_session": session,
            "p_questions": question_rows,
            "p_answers": response_rows,
            "p_report": report,
        })
    except ApiError as exc:
        if exc.code == "operation_retired" or "operation_retired" in str(exc.message).lower():
            raise ApiError(
                409,
                "operation_retired",
                "This operation was deleted and cannot be replayed.",
            ) from exc
        logger.warning("interview_commit_failed status=%s", exc.status_code)
        raise ApiError(503, "interview_save_unavailable", "Could not save the session. Your local draft can be retried.") from exc
    if result.get("plan_missing"):
        raise ApiError(404, "interview_plan_missing", "This plan is no longer available.")
    if result.get("conflict"):
        raise ApiError(409, "interview_operation_conflict", "This round was already saved with different answers.")
    return {**result, "message": "Session saved. Review your answers."}
