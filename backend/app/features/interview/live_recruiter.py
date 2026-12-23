"""Conversational Live AI Recruiter engine for realistic two-way mock interviews.

Supports:
- Warm human-like greeting and light banter ("yapping" naturally in short spoken turns)
- Asking the candidate to share/upload their resume mid-call (or state their target role)
- Grounded back-and-forth follow-up questions strictly anchored in the uploaded resume or target role
- Natural cross-talk / barge-in handling when the candidate interrupts the recruiter mid-sentence
- Graceful deterministic fallback so the live call never stalls if external LLMs are slow or unavailable
"""
from __future__ import annotations

import asyncio
import logging
import re
import time
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.agents.providers.reliable import generate_structured_with_failover
from app.core.config import Settings

logger = logging.getLogger(__name__)

InterviewStage = Literal["greeting", "request_resume", "interviewing", "wrap_up"]


class RecruiterTurnMessage(BaseModel):
    role: Literal["recruiter", "candidate"]
    text: str = Field(..., min_length=1, max_length=4000)
    interrupted: bool = False


class RecruiterResumeSummary(BaseModel):
    filename: str = ""
    full_name: str | None = None
    current_role: str | None = None
    location: str | None = None
    skills: list[str] = Field(default_factory=list)
    experiences: list[str] = Field(default_factory=list)
    projects: list[str] = Field(default_factory=list)
    education: list[str] = Field(default_factory=list)


class RecruiterTurnRequest(BaseModel):
    recruiter_name: str = Field(default="Priya", min_length=1, max_length=60)
    recruiter_role: str = Field(default="Senior Technical Recruiter", min_length=1, max_length=120)
    candidate_name: str | None = Field(default=None, max_length=120)
    target_role: str | None = Field(default=None, max_length=160)
    stage: InterviewStage = "greeting"
    resume_text: str | None = Field(default=None, max_length=24000)
    resume_summary: RecruiterResumeSummary | None = None
    history: list[RecruiterTurnMessage] = Field(default_factory=list, max_length=40)
    user_message: str | None = Field(default=None, max_length=4000)
    interrupted: bool = False
    resume_just_uploaded: bool = False
    resume_skipped: bool = False
    turn_count: int = Field(default=0, ge=0, le=60)


class RecruiterTurnOutput(BaseModel):
    reply: str = Field(..., min_length=1, max_length=600)
    next_stage: InterviewStage = "interviewing"
    request_resume_ui: bool = False
    detected_role: str | None = None
    question_topic: str | None = None
    follow_up_intent: str | None = None
    should_wrap_up: bool = False


class RecruiterTurnResponse(RecruiterTurnOutput):
    provider: str = "deterministic"
    llm_turn_ms: int | None = None


_BANNED_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "have", "were", "what",
    "when", "where", "which", "about", "into", "your", "just", "like", "then",
    "also", "very", "really", "actually", "basically", "worked", "using", "used",
    "build", "built", "made", "make", "team", "project", "role", "time", "some",
    "more", "most", "want", "skip", "resume", "interview", "yeah", "okay", "sure",
    "good", "great", "nice", "thanks", "thank", "hello", "hey", "fine", "well",
    "our", "their", "they", "them", "these", "those", "product", "feature", "system",
    "tracked", "added", "wanted", "pushed", "showed", "dropped", "rolled", "before",
    "after", "under", "week", "launch", "back", "there", "here", "doing", "going",
    "profiling", "because", "while", "during", "through", "between", "without",
}


def _extract_candidate_anchor(text: str | None) -> str | None:
    """Pull a concrete technical or project keyword (never a sentence-start filler word)."""
    if not text:
        return None
    tokens = text.split()
    # Pass 1: ACRONYMS, CamelCase, digits, or dotted/slashed tech tokens (e.g., RAG, FastAPI, pgvector, K8s, React)
    for idx, raw in enumerate(tokens):
        clean = raw.strip(".,!?;:()[]\"'")
        if len(clean) < 2 or clean.lower() in _BANNED_STOPWORDS:
            continue
        is_acronym = clean.isupper() and len(clean) >= 2 and clean.isalpha()
        is_mixed_case = any(c.isupper() for c in clean[1:]) and any(c.islower() for c in clean)
        has_digit = any(c.isdigit() for c in clean)
        is_mid_proper = idx > 0 and clean[0].isupper() and not tokens[idx - 1].endswith((".", "!", "?"))
        if is_acronym or is_mixed_case or has_digit or is_mid_proper:
            return clean
    return None


def _build_system_prompt(req: RecruiterTurnRequest) -> str:
    return (
        f"You are {req.recruiter_name}, a senior hiring manager and bar raiser ({req.recruiter_role}) "
        "on a live video call.\n"
        "Respond ONLY with valid JSON matching output_schema.\n\n"
        "BREVITY & VOICE CONTRACT (CRITICAL FOR LOW-LATENCY SPEECH):\n"
        "- Speak in 1 to 2 crisp, natural sentences (~18 to 35 words total, ideally under 175 characters).\n"
        "- Use natural spoken phrasing and contractions. Zero markdown, bullets, asterisks, or stage directions.\n"
        "- Ask strictly ONE focused question per turn — never double-barrelled questions.\n"
        "- BANNED clichés: 'Great answer!', 'Now let's move on to...', 'Thank you for sharing that', textbook definitions, or repeating any question already in history.\n"
        "- If interrupted=true, acknowledge briefly ('Oh, go ahead—' or 'Jump in—') and address what the candidate just said.\n\n"
        "NATURAL INTERVIEW ARC:\n"
        "1. stage='greeting' (no history): Warm quick opener by name if known, confirm audio works, and invite them to drop their resume or name their target role. Set next_stage='request_resume', request_resume_ui=true if no resume is attached.\n"
        "2. stage='request_resume' (no resume yet): React briefly to their reply. If not skipped, invite them to share their resume or pick a role (request_resume_ui=true). If skipped with a role, move to next_stage='interviewing' with a sharp opening question.\n"
        "3. resume_just_uploaded=true: Mention 1-2 REAL details from resume_text/resume_summary (exact role, company, project, or stack) and ask one concrete deep-dive question. Set next_stage='interviewing', request_resume_ui=false.\n"
        "4. stage='interviewing': React specifically to what the candidate JUST said (reference a concrete detail, decision, or metric). Follow this progression:\n"
        "   - Turn 1-2: Core role technical or execution depth question tied to their resume/role.\n"
        "   - Turn 3-5: Adaptive follow-up probe digging into trade-offs, failure modes, metrics, or 'what would you change?'.\n"
        "   - Turn 6-8: Ownership, ambiguity, or cross-team conflict scenario.\n"
        "   - Turn 9-10+: Wrap up with crisp closing coaching feedback and ask if they have a final question (next_stage='wrap_up', should_wrap_up=true).\n\n"
        "GROUNDING RULE (ZERO HALLUCINATION):\n"
        "- ONLY reference employers, titles, projects, skills, or metrics that literally appear in resume_text, resume_summary, target_role, or history.\n"
        "- Set follow_up_intent to a short tag (e.g., 'tradeoff_probe', 'metrics_check', 'edge_case', 'ownership', 'wrap_up').\n"
        "- Extract detected_role if the candidate mentions a target role."
    )


def _extract_role_from_text(text: str | None) -> str | None:
    if not text:
        return None
    patterns = [
        r"(?:interview(?:ing)?\s+for|applying\s+for|targeting|looking\s+for|aiming\s+for|role\s+(?:of|is|as))\s+(?:a|an|the)?\s*([A-Za-z0-9/+#.\- ]{3,55})",
        r"(?:i(?:'m| am)\s+(?:a|an))\s+([A-Za-z0-9/+#.\- ]{3,45}(?:engineer|developer|designer|manager|analyst|scientist|architect|intern|lead))",
    ]
    for pat in patterns:
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            candidate = re.split(r"[.,!?;]|\b(?:and|at|with|so|because|right now|today)\b", m.group(1), maxsplit=1)[0].strip()
            if 3 <= len(candidate) <= 60:
                return candidate
    return None


def _deterministic_recruiter_turn(req: RecruiterTurnRequest) -> RecruiterTurnOutput:
    """Natural, grounded fallback recruiter turn when LLM providers are unavailable or slow."""
    cand_first = (req.candidate_name or "").strip().split(" ")[0] if req.candidate_name else ""
    hi = f"Hey {cand_first}!" if cand_first else "Hey there!"
    detected_role = _extract_role_from_text(req.user_message) or req.target_role
    summary = req.resume_summary
    has_resume = bool((req.resume_text or "").strip()) or bool(summary and (summary.experiences or summary.projects or summary.skills))

    user_msg = (req.user_message or "").strip()
    wants_end = bool(re.search(r"\b(wrap up|end the interview|end call|finish|that's all|stop here)\b", user_msg, re.I))

    if wants_end:
        return RecruiterTurnOutput(
            reply=(
                "Totally, we can wrap it up right here! Thanks so much for chatting with me today — "
                "I really enjoyed hearing how you think through problems. Go ahead and click End & Get Debrief whenever you're ready to see your breakdown."
            ),
            next_stage="wrap_up",
            request_resume_ui=False,
            detected_role=detected_role,
            question_topic="wrap_up",
            should_wrap_up=True,
        )

    # 1. Opening greeting
    if req.stage == "greeting" and not req.history and not user_msg:
        if has_resume and summary and summary.experiences:
            return RecruiterTurnOutput(
                reply=(
                    f"{hi} I'm {req.recruiter_name}, great to meet you! Can you hear and see me alright? "
                    f"I already have your resume pulled up here — before we jump into {summary.experiences[0]}, "
                    "give me a quick 30-second intro on what you've been focused on lately and what kind of role you're excited about."
                ),
                next_stage="interviewing",
                request_resume_ui=False,
                detected_role=detected_role,
                question_topic="introduction",
                should_wrap_up=False,
            )
        role_note = f" for the {detected_role} role" if detected_role else ""
        return RecruiterTurnOutput(
            reply=(
                f"{hi} I'm {req.recruiter_name} — super glad you could hop on today! Can you hear me okay? "
                f"Before we dive into the interview{role_note}, could you drop your resume right here in the call so I can look it over with you? "
                "Or if you'd rather just wing it for a specific role, let me know!"
            ),
            next_stage="request_resume",
            request_resume_ui=True,
            detected_role=detected_role,
            question_topic="resume_intake",
            should_wrap_up=False,
        )

    # 2. Resume was just uploaded mid-call
    if req.resume_just_uploaded and has_resume:
        exp = summary.experiences[0] if (summary and summary.experiences) else None
        proj = summary.projects[0] if (summary and summary.projects) else None
        skills = (summary.skills[:4] if (summary and summary.skills) else [])
        if exp:
            skill_phrase = f" using {', '.join(skills[:3])}" if skills else ""
            return RecruiterTurnOutput(
                reply=(
                    f"Awesome, got your resume right here — give me two seconds to scan it. "
                    f"Oh nice, I'm looking at your experience as {exp}{skill_phrase}. "
                    "Walk me through the trickiest real-world problem you had to own there and how you solved it."
                ),
                next_stage="interviewing",
                request_resume_ui=False,
                detected_role=detected_role,
                question_topic=exp,
                should_wrap_up=False,
            )
        if proj:
            return RecruiterTurnOutput(
                reply=(
                    f"Got it, thanks for sharing your resume! I'm scanning through it now and your project {proj} caught my eye. "
                    "Tell me a bit about how you architected it and what trade-offs you ran into while building it."
                ),
                next_stage="interviewing",
                request_resume_ui=False,
                detected_role=detected_role,
                question_topic=proj,
                should_wrap_up=False,
            )
        if skills:
            return RecruiterTurnOutput(
                reply=(
                    f"Perfect, I have your resume open now! I see {', '.join(skills[:4])} right at the top. "
                    "Pick a recent project where you leaned heavily on those and walk me through your exact role in it."
                ),
                next_stage="interviewing",
                request_resume_ui=False,
                detected_role=detected_role,
                question_topic=skills[0],
                should_wrap_up=False,
            )
        return RecruiterTurnOutput(
            reply=(
                "Got your resume right here, thanks! Before I ask my technical follow-ups, "
                "which piece of work on here are you proudest of and why?"
            ),
            next_stage="interviewing",
            request_resume_ui=False,
            detected_role=detected_role,
            question_topic="resume_highlight",
            should_wrap_up=False,
        )

    # 3. Still in request_resume stage
    if req.stage == "request_resume" and not has_resume and not req.resume_skipped:
        if detected_role:
            return RecruiterTurnOutput(
                reply=(
                    f"Oh nice, {detected_role} — love that! If you have your resume handy, go ahead and upload it in the box below so I can tailor my questions to your exact background. "
                    "Or if you want to skip the resume and jump straight in, just say the word and I'll start with your first question!"
                ),
                next_stage="request_resume",
                request_resume_ui=True,
                detected_role=detected_role,
                question_topic="resume_intake",
                should_wrap_up=False,
            )
        return RecruiterTurnOutput(
            reply=(
                "Good to hear! Whenever you're ready, drop your resume into the upload box here — or just tell me what role you're targeting and we can jump right in without it."
            ),
            next_stage="request_resume",
            request_resume_ui=True,
            detected_role=detected_role,
            question_topic="resume_intake",
            should_wrap_up=False,
        )

    # 4. Cross-talk / barge-in reaction prefix
    prefix = "Oh go ahead, sorry to talk over you! " if req.interrupted else ""

    # 5. Grounded interviewing follow-ups based on turn_count + resume/role + candidate anchor
    role_label = detected_role or (summary.current_role if summary else None) or "this role"
    role_lower = role_label.lower()
    anchor = _extract_candidate_anchor(user_msg)
    asked_text = " ".join(m.text.lower() for m in req.history if m.role == "recruiter")

    if req.turn_count >= 10:
        return RecruiterTurnOutput(
            reply=(
                f"{prefix}That's clear and grounded. We're at time — what's one final question you have for me about the team?"
            ),
            next_stage="wrap_up",
            request_resume_ui=False,
            detected_role=detected_role,
            question_topic="wrap_up",
            follow_up_intent="wrap_up",
            should_wrap_up=True,
        )

    # Build grounded topic rotation from resume or role (avoiding repeats)
    topics: list[tuple[str, str, str]] = []
    if summary:
        for exp in summary.experiences[1:3]:
            topics.append((
                exp,
                "resume_experience",
                f"On {exp}, what was the single riskiest call you personally owned?",
            ))
        for proj in summary.projects[:2]:
            topics.append((
                proj,
                "scale_probe",
                f"For {proj}, what breaks first at ten times the traffic, and how would you fix it?",
            ))
        if len(summary.skills) >= 2:
            pair = f"{summary.skills[0]} and {summary.skills[1]}"
            topics.append((
                pair,
                "debugging_probe",
                f"Using {pair}, what's the hardest bottleneck you debugged recently?",
            ))

    if any(k in role_lower for k in ("ai", "ml", "machine learning", "llm", "data scientist")):
        role_fallbacks = [
            ("evals_probe", "metrics_check", f"How did you measure quality or catch regressions in {anchor or 'your model pipeline'} before shipping?"),
            ("latency_cost", "tradeoff_probe", f"Where did you trade off latency, cost, and accuracy on {anchor or 'that system'}?"),
            ("failure_mode", "edge_case", f"When {anchor or 'the model'} hallucinated or returned bad output in production, how did you contain it?"),
            ("ownership", "ownership", "Tell me about a time an experiment failed late — how did you pivot the team?"),
        ]
    elif any(k in role_lower for k in ("frontend", "front-end", "ui", "react", "web")):
        role_fallbacks = [
            ("perf_probe", "metrics_check", f"What bottleneck did you hit in {anchor or 'your UI'}, and how did you verify the speedup?"),
            ("state_tradeoff", "tradeoff_probe", f"Why did you pick that state or data-fetching pattern for {anchor or 'that feature'} over a simpler option?"),
            ("edge_case", "edge_case", f"How does {anchor or 'your interface'} behave on flaky networks or small touch screens?"),
            ("ownership", "ownership", "Tell me about a UX trade-off where you pushed back on design or product — what happened?"),
        ]
    elif any(k in role_lower for k in ("product", "pm")):
        role_fallbacks = [
            ("prioritization", "tradeoff_probe", f"What did you intentionally cut to ship {anchor or 'that launch'} on time?"),
            ("metrics_check", "metrics_check", f"Which single metric proved {anchor or 'that bet'} worked — and what surprised you?"),
            ("conflict", "ownership", "Tell me about a time engineering pushed back on scope and how you resolved it."),
            ("reflection", "reflection", "Looking back, what assumption turned out wrong, and how early would you test it now?"),
        ]
    else:
        role_fallbacks = [
            ("tradeoff_probe", "tradeoff_probe", f"On {anchor or 'that work'}, what trade-off hurt the most under deadline?"),
            ("root_cause", "edge_case", f"Walk me through isolating a failure in {anchor or 'production'} before anyone else noticed."),
            ("ownership", "ownership", f"In a {role_label} seat, tell me about pushing back on a teammate's design and how it landed."),
            ("reflection", "reflection", "If you rebuilt that from scratch today, what's the one thing you'd change first?"),
        ]

    all_followups = topics + role_fallbacks
    fresh = [
        item for item in all_followups
        if item[2][-24:].lower() not in asked_text and item[2][:18].lower() not in asked_text
    ]
    pool = fresh if fresh else all_followups
    topic_name, intent, question = pool[req.turn_count % len(pool)]

    if req.resume_skipped and req.turn_count <= 1:
        return RecruiterTurnOutput(
            reply=(
                f"No problem — let's jump right into {role_label}. "
                "Walk me through the hardest problem you shipped recently and the part you personally owned."
            ),
            next_stage="interviewing",
            request_resume_ui=False,
            detected_role=detected_role,
            question_topic="opening_project",
            follow_up_intent="opening_depth",
            should_wrap_up=False,
        )

    return RecruiterTurnOutput(
        reply=f"{prefix}{question}",
        next_stage="interviewing",
        request_resume_ui=False,
        detected_role=detected_role,
        question_topic=topic_name,
        follow_up_intent=intent,
        should_wrap_up=False,
    )


async def generate_recruiter_turn(
    settings: Settings,
    req: RecruiterTurnRequest,
    *,
    injected_llm_call: Any = None,
) -> RecruiterTurnResponse:
    """Generate the next conversational AI recruiter turn with fast failover to deterministic fallback."""
    llm_ready = (
        injected_llm_call is not None
        or (
            getattr(settings, "ai_interview_enabled", True)
            and (getattr(settings, "groq_configured", False) or getattr(settings, "nvidia_configured", False))
        )
    )

    started = time.perf_counter()
    if llm_ready:
        system_prompt = _build_system_prompt(req)
        compact_history = [
            {"role": m.role, "text": m.text[:280], "interrupted": m.interrupted}
            for m in req.history[-6:]
        ]
        user_payload: dict[str, Any] = {
            "stage": req.stage,
            "turn_count": req.turn_count,
            "candidate_name": req.candidate_name,
            "target_role": req.target_role,
            "interrupted": req.interrupted,
            "resume_just_uploaded": req.resume_just_uploaded,
            "resume_skipped": req.resume_skipped,
            "user_message": req.user_message,
            "history": compact_history,
            "resume_summary": req.resume_summary.model_dump() if req.resume_summary else None,
            "resume_excerpt": (req.resume_text or "")[:1000] if (req.resume_text and req.resume_summary) else ((req.resume_text or "")[:1600] if req.resume_text else None),
        }
        try:
            if injected_llm_call is not None:
                parsed, provider = await asyncio.wait_for(
                    injected_llm_call(
                        settings=settings,
                        system_prompt=system_prompt,
                        user_payload=user_payload,
                        schema_model=RecruiterTurnOutput,
                        timeout_seconds=4.5,
                    ),
                    timeout=4.8,
                )
            else:
                parsed, provider = await asyncio.wait_for(
                    generate_structured_with_failover(
                        settings,
                        system_prompt=system_prompt,
                        user_payload=user_payload,
                        schema_model=RecruiterTurnOutput,
                        temperature=0.6,
                        max_output_tokens=220,
                        attempts_per_provider=1,
                        allow_repair=False,
                        timeout_seconds=4.5,
                    ),
                    timeout=5.0,
                )
            if isinstance(parsed, RecruiterTurnOutput) and parsed.reply.strip():
                cleaned_reply = re.sub(r"[*_`#]+", "", parsed.reply).strip()
                elapsed_ms = int((time.perf_counter() - started) * 1000)
                logger.info("live_recruiter_turn_timing provider=%s llm_turn_ms=%d", provider, elapsed_ms)
                return RecruiterTurnResponse(
                    reply=cleaned_reply,
                    next_stage=parsed.next_stage,
                    request_resume_ui=bool(parsed.request_resume_ui and not req.resume_text and not req.resume_skipped),
                    detected_role=parsed.detected_role or _extract_role_from_text(req.user_message) or req.target_role,
                    question_topic=parsed.question_topic,
                    follow_up_intent=parsed.follow_up_intent,
                    should_wrap_up=parsed.should_wrap_up,
                    provider=str(provider),
                    llm_turn_ms=elapsed_ms,
                )
        except Exception as exc:
            logger.warning("live_recruiter_llm_fallback reason=%s elapsed_ms=%d", type(exc).__name__, int((time.perf_counter() - started) * 1000))

    fallback = _deterministic_recruiter_turn(req)
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    return RecruiterTurnResponse(**fallback.model_dump(), provider="deterministic", llm_turn_ms=elapsed_ms)
