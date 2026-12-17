"""Synthetic provider contracts for isolated release tests only."""

import io
import json
import math
import struct
import wave


def workflow_response(prompt, payload):
    """Return a structured fixture for recognized job and learning requests."""
    if "Career Copilot job-fit agent" in prompt:
        skills = {str(s).casefold() for s in payload["candidate"].get("skills", [])}
        evaluations = []
        for job in payload["jobs"]:
            needs = job.get("requirements", [])
            matched = [s for s in needs if s.casefold() in skills]
            missing = [s for s in needs if s.casefold() not in skills]
            evaluations.append({
                "job_id": job["job_id"], "score": round(100 * len(matched) / max(len(needs), 1)),
                "verdict": "possible_fit" if matched else "stretch",
                "strengths": matched[:3], "gaps": missing[:3],
                "rationale": f"{len(matched)} listed requirements match an explicitly supplied skill.",
            })
        return {"evaluations": evaluations}
    if "Learning Path Planner" in prompt:
        return {"recommendations": [{
            "skill_gap": gap, "title": f"Practice {gap}"[:200],
            "objective": f"Read an introduction to {gap} and complete one guided exercise.",
            "youtube_search_query": f"{gap} beginner tutorial"[:200],
            "article_search_query": f"{gap} documentation guide"[:200],
            "estimated_minutes": 45, "difficulty": "foundational",
        } for gap in payload["allowed_gaps"][:12]]}
    return None


def audio_response(path, content_type, request):
    """Return HTTP status, MIME type and response bytes for the audio endpoints."""
    if path.endswith("/audio/transcriptions"):
        if "multipart/form-data" not in content_type or b'name="file"' not in request:
            return 400, "application/json", b'{"error":"missing audio file"}'
        return 200, "application/json", b'{"text":"I compared baseline latency with the measured result."}'
    if path.endswith("/audio/speech"):
        body = json.loads(request)
        if not body.get("input") or body.get("response_format") != "wav":
            return 400, "application/json", b'{"error":"expected input and WAV format"}'
        output = io.BytesIO()
        with wave.open(output, "wb") as audio:
            audio.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
            audio.writeframes(b"".join(struct.pack("<h", round(3000 * math.sin(i * math.tau * 440 / 16000)))
                                       for i in range(8000)))
        return 200, "audio/wav", output.getvalue()
    return None
