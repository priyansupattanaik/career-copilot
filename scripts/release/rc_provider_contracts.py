"""Exercise real provider clients against the loopback stub only.

The stub is selected by the disposable manifest. This process never reads or
prints provider credentials from the environment.
"""
import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from pydantic import ValidationError

from app.agents.providers.groq_client import GroqClient
from app.api.schemas import ProviderSuggestion, ProviderSuggestionResult
from app.core.config import Settings
from app.core.errors import ApiError
from app.features.ats.agents.improvement_brief import AtsImprovementBriefResult
from app.features.document_parsing.parsing.llm_sections import LlmDocumentSections
from app.features.interview.intelligence import AssessmentProposal, PlanProposal
from app.features.resume_management.evidence import ResumeBlock
from app.features.resume_management.validation import validate_suggestion


def settings(manifest):
    return Settings(
        app_env="development",
        auth_secret="synthetic-release-contract-secret-not-a-credential",
        supabase_url=manifest["supabase"],
        supabase_service_role_key="local",
        groq_api_key="local-disposable-stub",
        groq_model="local-stub",
        groq_base_url=manifest["llm"],
        llm_allow_repair=False,
        ai_document_section_extract_enabled=True,
        ai_resume_improvement_enabled=True,
    )


async def one(client, model, payload, marker=""):
    try:
        value = await client.generate_structured(
            system_prompt="Synthetic contract " + marker,
            user_payload={**payload, "marker": marker} if marker else payload,
            schema_model=model,
            temperature=0,
            allow_repair=False,
            timeout_seconds=10,
            max_retries=0,
        )
        return "valid", value
    except (ApiError, ValidationError, ValueError) as exc:
        return "rejected", type(exc).__name__


async def main():
    manifest = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    if not str(manifest["llm"]).startswith("http://127.0.0.1:"):
        raise SystemExit("loopback stub required")
    client = GroqClient(settings(manifest))
    rows = []
    status, plan = await one(client, PlanProposal, {
        "question_count": 3, "mode": "technical", "task": "foundation", "topic": "REST APIs",
    })
    rows.append({"contract": "PlanProposal", "case": "valid", "status": status,
                 "benchmark": status == "valid" and "benchmark" in plan.questions[0].question.casefold()})
    status, sections = await one(client, LlmDocumentSections, {"numbered_lines": "1|Robin Sample\n2|Summary\n3|Builds Python services."})
    rows.append({"contract": "LlmDocumentSections", "case": "valid", "status": status,
                 "sections": len(sections.sections) if status == "valid" else 0})
    status, brief = await one(client, AtsImprovementBriefResult, {})
    rows.append({"contract": "AtsImprovementBriefResult", "case": "valid", "status": status,
                 "grounded": status == "valid" and len(brief.overall_inference) >= 20})
    for marker, model in (
        ("SIM_MALFORMED", PlanProposal),
        ("SIM_UNSUPPORTED_SCHEMA", PlanProposal),
        ("SIM_PROVIDER_FAILURE", PlanProposal),
    ):
        status, detail = await one(client, model, {"question_count": 3, "topic": "REST APIs"}, marker)
        rows.append({"contract": "PlanProposal", "case": marker, "status": status, "detail": detail})
    suggestion = await client.generate({
        "selected_blocks": [{"block_id": "experience-1", "section_key": "experience",
                             "text": "Responsible for building Python services for inventory reporting."}],
    })
    block = ResumeBlock(block_id="experience-1", section_key="experience",
                        text="Responsible for building Python services for inventory reporting.", source_hash="unused")
    checked = [validate_suggestion(item, {block.block_id: block}, {"experience"}) for item in suggestion.suggestions]
    rows.append({
        "contract": "ProviderSuggestionResult",
        "case": "valid-and-unsupported",
        "received": len(suggestion.suggestions),
        "passed": sum(item.status != "blocked" for item in checked),
        "blocked": sum(item.status == "blocked" for item in checked),
        "blocked_issues": [item.issues for item in checked if item.status == "blocked"],
    })
    # Production model still rejects a suggestion that invents an employer.
    invented = ProviderSuggestionResult.model_validate({"suggestions": [{
        "section_key": "experience", "source_block_id": "experience-1",
        "source_text": block.text,
        "proposed_text": "Led a Kubernetes migration that improved latency by 99 percent at Northwind.",
        "reason": "Unsupported claim.", "suggestion_type": "job_alignment",
        "evidence_references": ["experience-1"],
    }]})
    verdict = validate_suggestion(invented.suggestions[0], {block.block_id: block}, {"experience"})
    rows.append({"contract": "validate_suggestion", "case": "unsupported-claim", "status": verdict.status, "issues": verdict.issues})
    print(json.dumps(rows, indent=2))
    expected = (
        rows[0]["benchmark"] and rows[1]["status"] == "valid" and rows[2]["status"] == "valid"
        and all(row["status"] == "rejected" for row in rows[3:6])
        and rows[6]["blocked"] >= 1 and rows[6]["passed"] >= 1
        and rows[7]["status"] == "blocked"
    )
    if not expected:
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
