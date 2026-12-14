"""Phase 3 core-correction tests: source-gone mapping and ownership-consistent plan deletion."""
from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.api.routers import ats, interviews
from app.core.errors import ApiError
from app.features.ats.ats_score import score_resume

USER = SimpleNamespace(id="11111111-1111-1111-1111-111111111111")


class _Query:
    def __init__(self, rows):
        self._rows = rows

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def is_(self, *_args, **_kwargs):
        return self

    def delete(self):
        return self

    def execute(self):
        return SimpleNamespace(data=list(self._rows))


class _Client:
    def __init__(self, table_rows, failing=()):
        self._table_rows = table_rows
        self._failing = set(failing)
        self.deleted = []

    def table(self, name):
        if name in self._failing:
            raise ApiError(503, "database_unavailable", "Supabase database could not be reached.")
        return _Query(self._table_rows.get(name, []))


def test_missing_source_names_the_deleted_record():
    client = _Client({"resume_versions": [], "job_descriptions": [{"id": "jd"}]})
    assert ats._missing_source(client, USER, "rv", "jd") == "resume_version"


def test_missing_source_returns_none_for_database_outage():
    client = _Client({}, failing={"resume_versions"})
    assert ats._missing_source(client, USER, "rv", "jd") is None


def test_postgres_code_reads_wrapped_message():
    exc = ApiError(
        503,
        "database_unavailable",
        'Supabase query failed: HTTP 409 ({"code":"23503","message":"violates foreign key constraint"})',
    )
    assert ats._postgres_code(exc) == "23503"
    assert ats._postgres_code(ApiError(503, "database_unavailable", "no code here")) == ""


def test_source_deleted_is_a_structured_conflict():
    error = ats._source_deleted("job_description")
    assert error.status_code == 409
    assert error.code == "ats_source_deleted"
    assert error.details == {"source": "job_description"}


def test_discard_processing_removes_only_processing_rows():
    client = _Client({"ats_analyses": []})
    ats._discard_processing(client, USER, "analysis")
    assert client._table_rows == {"ats_analyses": []}


def test_discard_processing_never_raises_on_database_failure():
    client = _Client({}, failing={"ats_analyses"})
    ats._discard_processing(client, USER, "analysis")


@pytest.fixture
def plan_client(monkeypatch):
    rows = {}

    def factory(_settings, _user):
        return _Client(rows)

    monkeypatch.setattr(interviews, "client_for", factory)
    return rows


def test_foreign_or_unknown_plan_answers_404(plan_client):
    with pytest.raises(ApiError) as caught:
        interviews.discard_interview_plan("22222222-2222-2222-2222-222222222222", USER, None)
    assert caught.value.status_code == 404
    assert caught.value.code == "interview_plan_not_found"


def test_owned_unstarted_plan_is_discarded(plan_client):
    plan_client["interview_plans"] = [{"id": "p", "session_id": None}]
    assert interviews.discard_interview_plan("p", USER, None) is None


def test_attached_plan_keeps_session_questions(plan_client):
    plan_client["interview_plans"] = [{"id": "p", "session_id": "session"}]
    assert interviews.discard_interview_plan("p", USER, None) is None


def test_negated_skill_is_not_evidence():
    resume = "Skills:\n- Python, Docker. No experience with Kubernetes.\n"
    jd = "Requirements:\n- Python\n- Kubernetes\n"
    score = score_resume(resume, jd)
    outcomes = {item.requirement: item.match_strength for item in score.evidence}
    assert outcomes["kubernetes"] == "missing"
    # v8: a bare list entry is self-reported, so it earns partial credit.
    assert outcomes["python"] == "partial"


def test_planned_skill_is_not_evidence():
    resume = "Skills:\n- Python. Planning to learn Terraform this year.\n"
    jd = "Requirements:\n- Python\n- Terraform\n"
    score = score_resume(resume, jd)
    outcomes = {item.requirement: item.match_strength for item in score.evidence}
    assert outcomes["terraform"] == "missing"


def test_ambiguous_familiarity_is_at_most_partial():
    resume = "Skills:\n- Python\n- Familiar with Kubernetes\n"
    jd = "Requirements:\n- Python\n- Kubernetes\n"
    score = score_resume(resume, jd)
    outcomes = {item.requirement: item.match_strength for item in score.evidence}
    assert outcomes["kubernetes"] == "partial"
