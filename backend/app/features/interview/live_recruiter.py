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
    reply: str = Field(..., min_length=1, max_length=1200)
    next_stage: InterviewStage = "interviewing"
    request_resume_ui: bool = False
    detected_role: str | None = None
    question_topic: str | None = None
    should_wrap_up: bool = False


class RecruiterTurnResponse(RecruiterTurnOutput):
    provider: str = "deterministic"


def _build_system_prompt(req: RecruiterTurnRequest) -> str:
    return (
        f"You are {req.recruiter_name}, a real human {req.recruiter_role} conducting a live video-call interview.\n"
        "You must respond ONLY with valid JSON matching the provided output_schema.\n\n"
        "CONVERSATIONAL STYLE (CRITICAL):\n"
        "- Talk like a genuine, warm, sharp human recruiter on a real video call — NOT a stiff robot or Q&A form.\n"
        "- Use natural spoken phrasing, contractions, brief reactions, and light human banter (e.g., 'Oh nice!', 'Gotcha, that makes sense', 'Wait, tell me a bit more about that', 'Haha fair enough').\n"
        "- Keep each spoken reply concise and punchy (2 to 4 natural sentences, ~35 to 75 words) so the call flows back and forth smoothly with voice playback. Never output markdown bullets, numbered lists, asterisks, or stage directions.\n"
        "- If interrupted=true, react naturally like a real human who just got cut off mid-sentence (e.g., 'Oh sorry, go ahead—' or 'Yeah totally, jump in!') and respond directly to what the candidate just said.\n\n"
        "INTERVIEW FLOW:\n"
        "1. stage='greeting' (start of call, no history yet): Greet the candidate warmly by name if known, check that audio/video is good, do a quick friendly opener, and ask how they're doing and what role they're interviewing for today (or invite them to share their resume). Set next_stage='request_resume' and request_resume_ui=true if no resume is attached yet.\n"
        "2. stage='request_resume' (candidate replied without uploading a resume yet): React naturally to what they said. If they didn't skip and no resume is attached, casually ask 'Could you drop your resume right here in the call so I can look it over with you? Or if you'd rather skip it, just tell me the role you want to target!' and set request_resume_ui=true. If they already named a role and skipped resume, transition to next_stage='interviewing' and ask your first grounded role question.\n"
        "3. resume_just_uploaded=true: Acknowledge seeing their resume right now in a natural way, mention 1-2 SPECIFIC real details from resume_text/resume_summary (exact role, company, project, or skill — NEVER invent anything not in the resume!), and ask an engaging first deep-dive question about it. Set next_stage='interviewing', request_resume_ui=false.\n"
        "4. stage='interviewing': React genuinely to the candidate's previous answer (probe weak spots, ask concrete 'how did you handle X?' or trade-off follow-ups, or transition smoothly to the next topic from their resume or target_role). Ask ONE clear question at a time.\n"
        "5. Wrap-up: If turn_count >= 10 or the candidate asks to wrap up/end, give a warm closing, ask if they have any quick final thoughts, and set next_stage='wrap_up', should_wrap_up=true.\n\n"
        "GROUNDING RULE (ZERO HALLUCINATION):\n"
        "- ONLY reference companies, job titles, projects, degrees, dates, or technologies that literally appear in resume_text, resume_summary, target_role, or history.\n"
        "- Never invent metrics, employers, or past answers.\n"
        "- Extract detected_role if the candidate mentions a target role in their message."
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

    # 5. Grounded interviewing follow-ups based on turn_count + resume/role
    role_label = detected_role or (summary.current_role if summary else None) or "this role"
    if req.turn_count >= 10:
        return RecruiterTurnOutput(
            reply=(
                f"{prefix}That's a really thoughtful breakdown, I appreciate how clear you were. "
                "We're coming up on time — before we wrap up, do you have any final questions for me about the team or the role?"
            ),
            next_stage="wrap_up",
            request_resume_ui=False,
            detected_role=detected_role,
            question_topic="wrap_up",
            should_wrap_up=True,
        )

    # Build grounded topic rotation from resume or role
    topics: list[tuple[str, str]] = []
    if summary:
        for exp in summary.experiences[1:3]:
            topics.append((exp, f"Speaking of your background, I also saw {exp} on your resume — how did that experience shape how you work today?"))
        for proj in summary.projects[:2]:
            topics.append((proj, f"I wanted to ask about {proj} from your resume too. If you had to scale it to ten times the users tomorrow, what would break first?"))
        if len(summary.skills) >= 2:
            pair = f"{summary.skills[0]} and {summary.skills[1]}"
            topics.append((pair, f"Looking at your stack — specifically {pair} — tell me about a nasty bug or performance bottleneck you debugged recently."))

    role_fallbacks = [
        ("architecture_tradeoff", f"Makes sense! Shifting gears a bit for {role_label} — tell me about a technical or product decision where you had to make a tough trade-off under a tight deadline."),
        ("debugging_deep_dive", "Gotcha, that's super helpful context. Walk me through a time something broke unexpectedly in production or right before a demo — how did you isolate the root cause?"),
        ("collaboration", f"Nice, I like how you approached that. In a {role_label} seat, you're constantly working across teammates — tell me about a time you disagreed with a teammate's approach and how you resolved it."),
        ("impact_reflection", "That's a solid example. Looking back on it now, what's one thing you'd design or handle differently if you were starting from scratch today?"),
    ]
    all_followups = topics + role_fallbacks
    topic_name, question = all_followups[req.turn_count % len(all_followups)]

    if req.resume_skipped and req.turn_count <= 1:
        return RecruiterTurnOutput(
            reply=(
                f"No worries at all, we don't need the resume! Let's jump right into {role_label}. "
                "Give me a quick walkthrough of the most challenging project you've worked on recently and what your specific impact was."
            ),
            next_stage="interviewing",
            request_resume_ui=False,
            detected_role=detected_role,
            question_topic="opening_project",
            should_wrap_up=False,
        )

    return RecruiterTurnOutput(
        reply=f"{prefix}{question}",
        next_stage="interviewing",
        request_resume_ui=False,
        detected_role=detected_role,
        question_topic=topic_name,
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

    if llm_ready:
        system_prompt = _build_system_prompt(req)
        compact_history = [
            {"role": m.role, "text": m.text[:350], "interrupted": m.interrupted}
            for m in req.history[-8:]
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
            "resume_excerpt": (req.resume_text or "")[:1200] if (req.resume_text and req.resume_summary) else ((req.resume_text or "")[:2000] if req.resume_text else None),
        }
        try:
            if injected_llm_call is not None:
                parsed, provider = await asyncio.wait_for(
                    injected_llm_call(
                        settings=settings,
                        system_prompt=system_prompt,
                        user_payload=user_payload,
                        schema_model=RecruiterTurnOutput,
                        timeout_seconds=12.0,
                    ),
                    timeout=6.5,
                )
            else:
                parsed, provider = await asyncio.wait_for(
                    generate_structured_with_failover(
                        settings,
                        system_prompt=system_prompt,
                        user_payload=user_payload,
                        schema_model=RecruiterTurnOutput,
                                                temperature=0.65,
                        max_output_tokens=500,
                        attempts_per_provider=1,
                        allow_repair=False,
                        timeout_seconds=11.0,
                    ),
                    timeout=12.0,
                )
            if isinstance(parsed, RecruiterTurnOutput) and parsed.reply.strip():
                cleaned_reply = re.sub(r"[*_`#]+", "", parsed.reply).strip()
                return RecruiterTurnResponse(
                    reply=cleaned_reply,
                    next_stage=parsed.next_stage,
                    request_resume_ui=bool(parsed.request_resume_ui and not req.resume_text and not req.resume_skipped),
                    detected_role=parsed.detected_role or _extract_role_from_text(req.user_message) or req.target_role,
                    question_topic=parsed.question_topic,
                    should_wrap_up=parsed.should_wrap_up,
                    provider=str(provider),
                )
        except Exception as exc:
            logger.warning("live_recruiter_llm_fallback reason=%s", type(exc).__name__)

    fallback = _deterministic_recruiter_turn(req)
    return RecruiterTurnResponse(**fallback.model_dump(), provider="deterministic")
