"""Deterministic structured responses for the isolated release stack.

These fixtures stand in for a paid model. Production parsers and validators
still accept or reject the payload. A synthetic marker in the caller text
selects a failure shape:

- SIM_PROVIDER_FAILURE: the stub returns HTTP 503.
- SIM_MALFORMED: the stub returns text that is not JSON.
- SIM_UNSUPPORTED_SCHEMA: the stub returns an empty object.
"""
import re


def _marker(request):
    blob = str(request)
    if "SIM_UNSUPPORTED_SCHEMA" in blob:
        return {}
    return None


def _topic(payload):
    topic = str(payload.get("topic") or payload.get("target_role") or "the role").strip()
    return topic[:80] or "the role"


def document_response(request):
    forced = _marker(request)
    if forced is not None:
        return forced
    title = (request.get("output_schema") or {}).get("title")
    payload = request.get("input") or {}
    if title == "LlmDocumentSections":
        groups = {"contact": {"kind": "contact", "heading": "", "line_numbers": []}}
        group = groups["contact"]
        for record in str(payload.get("numbered_lines") or "").splitlines():
            index, _, line = record.partition("|")
            if not index.strip().isdigit():
                continue
            heading = line.casefold().rstrip(":")
            if heading in {"summary", "education", "projects", "experience", "skills", "technical skills"}:
                kind = "skills" if heading == "technical skills" else heading
                group = groups.setdefault(kind, {"kind": kind, "heading": line, "line_numbers": []})
            else:
                group["line_numbers"].append(int(index))
        return {"sections": [item for item in groups.values() if item["line_numbers"]], "warnings": []}
    if title == "AtsDomainGateResult":
        return {
            "decision": "ALLOW",
            "resume_domain": "software",
            "job_domain": "software",
            "role_family": "software engineering",
            "reason": "The synthetic resume and opening both describe software development.",
        }
    if title == "AtsImprovementBriefResult":
        return {
            "overall_inference": "Clarify the scope of the documented software work using the resume's own sentences.",
            "focus_areas": ["Python"],
            "priority_actions": ["Describe the documented Python project in a complete sentence."],
            "section_guidance": ["Keep verified SQL evidence visible in the existing experience lines."],
            "do_not_claim": ["Do not add Kubernetes unless the resume already documents it."],
        }
    if title == "ResumeAutofillExtraction":
        source = str(payload.get("resume_text") or "")
        skills = [skill for skill in ("Python", "SQL", "Git") if re.search(r"\b" + skill + r"\b", source, re.I)]
        return {
            "schema_version": "1",
            "full_name": {"value": "Robin Sample", "evidence": "Robin Sample"} if "Robin Sample" in source else None,
            "headline": {"value": "Software engineer", "evidence": "Software engineer"} if "Software engineer" in source else None,
            "skills": skills,
            "experience": [],
            "education": [],
            "projects": [],
            "certifications": [],
            "links": [],
        }
    if title == "ProfileResumeExtractResult":
        source = str(payload.get("resume_text") or payload.get("text") or "")
        return {
            "profile": {"full_name": "Robin Sample" if "Robin Sample" in source else None, "headline": "Software engineer"},
            "skills": [skill for skill in ("Python", "SQL", "Git") if re.search(r"\b" + skill + r"\b", source, re.I)],
            "experiences": [],
            "education": [],
            "projects": [],
            "certifications": [],
            "languages": [],
            "links": [],
            "warnings": [],
        }
    if title == "JobFitBatch":
        skills = {str(item).casefold() for item in (payload.get("candidate") or {}).get("skills", [])}
        evaluations = []
        for job in payload.get("jobs") or []:
            needs = job.get("requirements") or []
            matched = [item for item in needs if str(item).casefold() in skills]
            missing = [item for item in needs if str(item).casefold() not in skills]
            evaluations.append({
                "job_id": job.get("job_id"),
                "score": round(100 * len(matched) / max(len(needs), 1)),
                "verdict": "possible_fit" if matched else "stretch",
                "strengths": matched[:3],
                "gaps": missing[:3],
                "rationale": f"{len(matched)} listed requirements match an explicitly supplied skill.",
            })
        return {"evaluations": evaluations}
    if title == "InterviewQuestionsResult":
        count = int(payload.get("question_count") or 3)
        topic = _topic(payload)
        return {"questions": [
            {"question": f"How would you explain {topic} to a teammate who is new to the service?", "question_type": payload.get("mode") or "technical"},
            {"question": f"Which tradeoff would you name first when changing {topic}?", "question_type": payload.get("mode") or "technical"},
            {"question": f"What would you check before calling a {topic} change complete?", "question_type": payload.get("mode") or "technical"},
        ][: max(1, min(count, 20))]}
    if title == "AnswerEvaluationResult":
        return {
            "verdict": "specific",
            "score": 70,
            "interviewer_feedback": "The answer names a concrete check. Say what you would compare it with.",
            "strengths": ["Names a concrete check"],
            "improvements": ["State the comparison you would use"],
            "better_approach": "Name the baseline and the measurement.",
            "filler_notes": "",
            "spoken_reply": "What baseline would you compare that measurement with?",
            "should_follow_up": False,
            "follow_up_question": None,
        }
    if title == "SessionReportResult":
        return {
            "overall_summary": "The practice answers named concrete checks without inventing results.",
            "overall_score": 70,
            "communication_score": 70,
            "structure_score": 70,
            "content_score": 70,
            "strengths": ["Concrete checks"],
            "improvements": ["Add the comparison baseline"],
            "practice_plan": ["Rehearse one measurement example"],
            "filler_summary": "No filler summary was supplied by the synthetic transcript.",
        }
    if title == "YoutubeLessonPlanResult":
        gaps = payload.get("allowed_gaps") or ["Python"]
        return {"recommendations": [{
            "skill_gap": gap,
            "title": f"Practice {gap}"[:200],
            "objective": f"Read an introduction to {gap} and complete one guided exercise.",
            "youtube_search_query": f"{gap} beginner tutorial"[:200],
            "article_search_query": f"{gap} documentation guide"[:200],
            "estimated_minutes": 45,
            "difficulty": "foundational",
        } for gap in gaps[:12]]}
    if title == "PlanProposal":
        count = int(payload.get("question_count") or 3)
        mode = payload.get("mode") or "technical"
        task = payload.get("task") or "foundation"
        topic = _topic(payload)
        stems = [
            f"How would you benchmark {topic} latency on a small service?",
            f"Which {topic} status code fits a missing resource, and why?",
            f"How can {topic} clients retry an idempotent request safely?",
            f"What would you log before changing a {topic} contract?",
            f"How would you explain a {topic} timeout to a teammate?",
            f"Which {topic} field would you keep stable for existing clients?",
            f"How would you test a {topic} change that must stay idempotent?",
            f"What evidence would you collect after a {topic} rollback?",
        ]
        return {"questions": [{
            "question": stems[index],
            "question_type": mode if mode in {"technical", "behavioural", "hr"} else "technical",
            "task": task if task in {"foundation", "application", "competing_constraints"} else "foundation",
            "topic": topic[:100],
            "source_refs": [],
            "reference_id": None,
        } for index in range(count)]}
    if title == "AssessmentProposal":
        answers = []
        for question_id, item in (payload.get("answers_by_question_id") or {}).items():
            quote = str(item.get("answer") or "")[:400]
            answers.append({
                "question_id": question_id,
                "criteria": [{
                    "criterion_id": criterion_id,
                    "outcome": "satisfied",
                    "quote": quote,
                    "explanation": "The answer states a concrete check.",
                    "improvement": None,
                } for criterion_id in (item.get("criteria") or {})],
            })
        return {"answers": answers}
    if title == "ProviderSuggestionResult":
        suggestions = []
        blocks = (request.get("context") or {}).get("selected_blocks") or []
        for block in blocks[:3]:
            line = str(block.get("text") or "").strip()
            if not line:
                continue
            revised = re.sub(r"^Responsible for building\b", "Built", line, flags=re.I)
            if not revised.endswith("."):
                revised = revised.rstrip(".") + "."
            suggestions.append({
                "section_key": block["section_key"],
                "source_block_id": block["block_id"],
                "source_text": line,
                "proposed_text": revised,
                "reason": "Use a direct verb and a complete sentence.",
                "suggestion_type": "clarity",
                "evidence_references": [block["block_id"]],
            })
        if blocks:
            first = blocks[0]
            suggestions.append({
                "section_key": first["section_key"],
                "source_block_id": first["block_id"],
                "source_text": first["text"],
                "proposed_text": "Led a Kubernetes migration that improved latency by 99 percent at Northwind.",
                "reason": "This claim is not present in the source and must be rejected.",
                "suggestion_type": "job_alignment",
                "evidence_references": [first["block_id"]],
            })
        return {"suggestions": suggestions}
    return None
