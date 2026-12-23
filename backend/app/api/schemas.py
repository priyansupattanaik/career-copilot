from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator, model_validator


class ProfilePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: str | None = Field(default=None, max_length=120)
    headline: str | None = Field(default=None, max_length=240)
    bio: str | None = Field(default=None, max_length=4000)
    phone: str | None = Field(default=None, max_length=40)
    location: str | None = Field(default=None, max_length=160)
    current_role: str | None = Field(default=None, max_length=160)
    target_role: str | None = Field(default=None, max_length=160)
    years_experience: float | None = Field(default=None, ge=0, le=80)
    career_level: str | None = Field(default=None, max_length=80)
    career_goal: str | None = Field(default=None, max_length=2000)
    username: str | None = Field(default=None, max_length=30)


class UsernameChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=3, max_length=30)


class ProfileFromResumePreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resume_version_id: UUID | None = None


class ProfileAutofillParseRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    resume_id: UUID
    only_fill_empty: bool = True
    force: bool = False


class ProfileAutofillApplyRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    resume_id: UUID
    changes: dict[str, Any] = Field(default_factory=dict)

class LlmProfileCore(BaseModel):
    model_config = ConfigDict(extra="ignore")
    full_name: str | None = Field(default=None, max_length=120)
    headline: str | None = Field(default=None, max_length=240)
    bio: str | None = Field(default=None, max_length=4000)
    phone: str | None = Field(default=None, max_length=40)
    location: str | None = Field(default=None, max_length=160)
    current_role: str | None = Field(default=None, max_length=160)
    years_experience: float | None = Field(default=None, ge=0, le=80)
    career_level: str | None = Field(default=None, max_length=80)
class LlmExperienceItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    company_name: str = Field(min_length=1, max_length=200)
    role_title: str = Field(min_length=1, max_length=200)
    location: str | None = Field(default=None, max_length=160)
    employment_type: str | None = Field(default=None, max_length=80)
    start_date: str | None = Field(default=None, max_length=40)
    end_date: str | None = Field(default=None, max_length=40)
    summary: str | None = Field(default=None, max_length=4000)
    is_current: bool = False
class LlmEducationItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    institution: str = Field(min_length=1, max_length=200)
    degree: str | None = Field(default=None, max_length=160)
    field_of_study: str | None = Field(default=None, max_length=160)
    grade: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, max_length=2000)
class LlmProjectItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    title: str = Field(min_length=1, max_length=200)
    role: str | None = Field(default=None, max_length=160)
    description: str | None = Field(default=None, max_length=4000)
    github_url: HttpUrl | str | None = Field(default=None, max_length=500)
    live_url: HttpUrl | str | None = Field(default=None, max_length=500)
class LlmCertificationItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str = Field(min_length=1, max_length=200)
    issuer: str | None = Field(default=None, max_length=160)
    credential_url: HttpUrl | str | None = Field(default=None, max_length=500)
class LlmLanguageItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    language: str = Field(min_length=1, max_length=80)
    proficiency: str | None = Field(default=None, max_length=80)
class LlmLinkItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    link_type: Literal["linkedin", "github", "portfolio", "website", "other"] = "other"
    url: str = Field(min_length=3, max_length=500)
    label: str | None = Field(default=None, max_length=120)
class ProfileResumeExtractResult(BaseModel):
    model_config = ConfigDict(extra="ignore")
    profile: LlmProfileCore = Field(default_factory=LlmProfileCore)
    skills: list[str] = Field(default_factory=list, max_length=60)
    experiences: list[LlmExperienceItem] = Field(default_factory=list, max_length=25)
    education: list[LlmEducationItem] = Field(default_factory=list, max_length=15)
    projects: list[LlmProjectItem] = Field(default_factory=list, max_length=20)
    certifications: list[LlmCertificationItem] = Field(default_factory=list, max_length=20)
    languages: list[LlmLanguageItem] = Field(default_factory=list, max_length=15)
    links: list[LlmLinkItem] = Field(default_factory=list, max_length=15)
    warnings: list[str] = Field(default_factory=list, max_length=20)
class PreferencesUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_roles: list[str] = []
    preferred_industries: list[str] = []
    preferred_locations: list[str] = []
    work_modes: list[str] = []
    employment_types: list[str] = []
    notice_period_days: int | None = Field(default=None, ge=0)
    willing_to_relocate: bool = False
    work_authorization: str | None = Field(default=None, max_length=160)
    salary_min: float | None = Field(default=None, ge=0)
    # Legacy ceiling. Omitted keeps the stored value; an explicit null clears it.
    salary_max: float | None = Field(default=None, ge=0)
    salary_currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
class JobDescriptionTextCreate(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    company: str | None = Field(default=None, max_length=200)
    role_title: str | None = Field(default=None, max_length=200)
    raw_text: str = Field(min_length=20, max_length=200_000)
class JobDescriptionMetadataPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, max_length=200)
    company: str | None = Field(default=None, max_length=200)
    role_title: str | None = Field(default=None, max_length=200)
class ExtractionPatch(BaseModel):
    structured_content: dict[str, Any]


class AtsSourceConfirmation(BaseModel):
    review_input_hash: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class AtsAnalysisCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resume_version_id: UUID
    job_description_id: UUID
    resume_source_revision_id: UUID | None = None
    job_source_revision_id: UUID | None = None
class InterviewCreate(BaseModel):
    mode: Literal[
        "resume", "resume_and_jd", "role", "topic", "company", "behavioural", "technical", "hr", "mixed"
    ]
    resume_version_id: UUID | None = None
    job_description_id: UUID | None = None
    # Optional pasted JD text for this practice session (not persisted as a job_descriptions row).
    job_description_text: str | None = Field(default=None, max_length=20_000)
    target_role: str | None = Field(default=None, max_length=200)
    target_company: str | None = Field(default=None, max_length=200)
    topic: str | None = Field(default=None, max_length=200)
    difficulty: str | None = Field(default=None, max_length=40)
    question_count: int = Field(default=5, ge=1, le=20)
    duration_minutes: int = Field(default=20, ge=5, le=180)
    camera_enabled: bool = False
    microphone_enabled: bool = False
    recording_consent: bool = False
class InterviewResponseCreate(BaseModel):
    question_id: UUID
    typed_response: str | None = Field(default=None, max_length=20_000)
    transcript: str | None = Field(default=None, max_length=50_000)
    duration_seconds: int | None = Field(default=None, ge=0, le=3600)
    # Client-measured speaking metrics (pace / live fillers) — never invent values server-side.
    speech_metrics: dict[str, Any] | None = None
    # Client-measured camera presence / eye-contact samples — never invent server-side.
    gaze_metrics: dict[str, Any] | None = None


class InterviewCommitQuestion(BaseModel):
    question_key: str | None = Field(default=None, min_length=1, max_length=80)
    position: int = Field(ge=1, le=40)
    question: str = Field(min_length=8, max_length=800)
    question_type: str | None = Field(default=None, max_length=80)
    source_context: dict[str, Any] | None = None


class InterviewCommitAnswer(BaseModel):
    question_key: str | None = Field(default=None, min_length=1, max_length=80)
    position: int = Field(ge=1, le=40)
    typed_response: str | None = Field(default=None, max_length=20_000)
    transcript: str | None = Field(default=None, max_length=50_000)
    duration_seconds: int | None = Field(default=None, ge=0, le=3600)
    speech_metrics: dict[str, Any] | None = None
    gaze_metrics: dict[str, Any] | None = None


class InterviewCommit(BaseModel):
    """Finished live interview: persist session, questions, answers, and report together."""

    model_config = ConfigDict(extra="forbid")
    operation_id: UUID | None = None
    plan_id: UUID | None = None
    session: InterviewCreate
    questions: list[InterviewCommitQuestion] = Field(min_length=1, max_length=40)
    responses: list[InterviewCommitAnswer] = Field(min_length=1, max_length=40)


class InterviewTranscriptTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=100)
    speaker: Literal["recruiter", "candidate"]
    speaker_name: str = Field(min_length=1, max_length=120)
    text: str = Field(min_length=1, max_length=8000)
    timestamp: datetime


class LiveInterviewSessionMeta(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["mixed", "behavioral", "behavioural", "technical", "hr"] = "mixed"
    target_role: str | None = Field(default=None, max_length=200)
    topic: str | None = Field(default=None, max_length=200)
    interviewer_name: str = Field(default="Elena Vance", min_length=1, max_length=80)


class LiveInterviewCommit(BaseModel):
    """Transcript-only completed live interview (no video or audio fields)."""

    model_config = ConfigDict(extra="forbid")
    session: LiveInterviewSessionMeta
    started_at: datetime
    ended_at: datetime
    duration_seconds: int = Field(default=0, ge=0, le=86400)
    transcript: list[InterviewTranscriptTurn] = Field(min_length=1, max_length=400)
    resume_summary: dict[str, Any] | None = None


class InterviewTtsRequest(BaseModel):
    """Spoken interviewer line for mock interview (Groq Orpheus, server-proxied)."""

    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=1200)
    # Optional: question | feedback | bridge — reserved for future prosody tuning.
    kind: Literal["question", "feedback", "bridge", "general"] = "general"


class InterviewPreparationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resume_version_id: UUID
    job_description_id: UUID
class LearningPathCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    target_skill: str | None = Field(default=None, max_length=200)
    source_type: Literal["candidate_selected"] = "candidate_selected"
class LearningPathGenerate(BaseModel):
    source_analysis_id: UUID | None = None
    idempotency_key: str | None = Field(default=None, max_length=128)
class LearningPlanPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["learn_skill", "prepare_role", "ats_report", "job_handoff"]
    starting_level: Literal["beginner", "intermediate", "experienced"] = "beginner"
    skill_query: str | None = Field(default=None, max_length=120)
    role_id: str | None = Field(default=None, max_length=120)
    source_analysis_id: UUID | None = None
    job_id: UUID | None = None
    known_skills: list[str] = Field(default_factory=list, max_length=25)
    selected_topics: list[str] | None = Field(default=None, max_length=20)
    preferred_resource_type: Literal["mixed", "curated_reference", "video", "reading"] = "mixed"
    weekly_hours: int | None = Field(default=None, ge=1, le=60)
class LearningPlanCommitRequest(LearningPlanPreviewRequest):
    idempotency_key: str | None = Field(default=None, max_length=128)
    expected_proposal_fingerprint: str | None = Field(default=None, max_length=128)
class LearningItemProgressPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["pending", "in_progress", "completed"] | None = None
    practice_completed: bool | None = None
    self_check_completed: bool | None = None
    is_skipped: bool | None = None
    familiarity_reported: bool | None = None
class LearningResourceProgressPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    position_seconds: float | None = Field(default=None, ge=0, le=86400)
    duration_seconds: float | None = Field(default=None, ge=0, le=86400)
    watched_ranges: list[list[float]] | None = Field(default=None, max_length=200)
    status: Literal["not_started", "in_progress", "completed"] | None = None
    opened: bool | None = None
    progress_generation: int | None = Field(default=None, ge=0)

    @field_validator("watched_ranges")
    @classmethod
    def _ranges_are_pairs(cls, value: list[list[float]] | None) -> list[list[float]] | None:
        if value is None:
            return value
        cleaned: list[list[float]] = []
        for pair in value:
            if not isinstance(pair, (list, tuple)) or len(pair) < 2:
                continue
            start, end = float(pair[0]), float(pair[1])
            if end <= start:
                continue
            cleaned.append([start, end])
        return cleaned
class JobRecommendationGenerate(BaseModel):
    resume_version_id: UUID | None = None
    algorithm_version: Literal["evidence-keyword-match-v1", "evidence-aware-relevance-v2"] = "evidence-keyword-match-v1"
    limit: int = Field(default=20, ge=1, le=50)
    offset: int = Field(default=0, ge=0, le=500)
    location: str | None = Field(default=None, max_length=200)
    work_mode: str | None = Field(default=None, max_length=80)
    q: str = Field(default="", max_length=160)
    employment: str = Field(default="", max_length=24)
    experience: str = Field(default="", max_length=16)
    sponsorship: str = Field(default="", max_length=16)
    availability: str = Field(default="", max_length=16)
    posted_days: int | None = Field(default=None, ge=1, le=365)
    sort: Literal["relevance", "published", "retrieved"] = "relevance"
    salary_min: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    salary_currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    salary_period: Literal["hour", "day", "week", "month", "year"] | None = None


class JobFitDecision(BaseModel):
    model_config = ConfigDict(extra="ignore")
    job_id: str = Field(min_length=1, max_length=120)
    score: float = Field(ge=0, le=100)
    verdict: Literal["strong_fit", "possible_fit", "stretch", "not_a_fit"]
    strengths: list[str] = Field(default_factory=list, max_length=3)
    gaps: list[str] = Field(default_factory=list, max_length=3)
    rationale: str = Field(default="", max_length=800)


class JobFitBatch(BaseModel):
    model_config = ConfigDict(extra="ignore")
    evaluations: list[JobFitDecision] = Field(default_factory=list, max_length=50)
class SavedJobPatch(BaseModel):
    status: Literal[
        "saved", "applied", "interviewing", "offer", "rejected", "withdrawn", "dismissed"
    ] = "saved"
    notes: str | None = Field(default=None, max_length=4000)
class NotificationSettings(BaseModel):

    model_config = ConfigDict(extra="forbid")
    email_alerts: bool | None = None
    job_recommendations: bool | None = None
    job_alerts: bool = False
    learning_reminders: bool = False
    interview_reminders: bool = True
    product_updates: bool = False
    email_frequency: Literal["never", "daily", "weekly"] = "weekly"
class PrivacySettings(BaseModel):
    camera_permission: Literal["ask", "allowed", "disabled"] = "ask"
    microphone_permission: Literal["ask", "allowed", "disabled"] = "ask"
    recording_retention_days: int = Field(default=0, ge=0, le=365)
    resume_processing_consent: bool = False
    job_recommendation_consent: bool = False
    # Stored consent flag. No analytics pipeline currently reads it.
    analytics_sharing: bool | None = None
    public_profile: bool | None = None
    profile_visibility: Literal["private", "limited", "public"] = "private"
class AccountDeleteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmation: str = Field(min_length=1, max_length=80)
    email: str = Field(min_length=3, max_length=320)
ResumeSection = Literal[
    "summary", "skills", "experience", "projects", "education", "certifications", "languages"
]
SuggestionType = Literal[
    "rewrite", "clarity", "conciseness", "action_verb", "structure", "job_alignment", "formatting"
]
class ResumeImprovementCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resume_version_id: UUID
    job_description_id: UUID | None = None
    ats_analysis_id: UUID | None = None
    section_keys: list[ResumeSection] = Field(min_length=1, max_length=4)
    @field_validator("section_keys")
    @classmethod
    def unique_sections(cls, value: list[ResumeSection]) -> list[ResumeSection]:
        if len(value) != len(set(value)):
            raise ValueError("section_keys must be unique")
        return value
class ProviderSuggestion(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    section_key: ResumeSection
    source_block_id: str = Field(min_length=1, max_length=160)
    source_text: str = Field(min_length=1, max_length=8_000)
    proposed_text: str = Field(min_length=1, max_length=8_000)
    reason: str = Field(min_length=1, max_length=1_000)
    suggestion_type: SuggestionType
    evidence_references: list[str] = Field(min_length=1, max_length=20)
class ProviderSuggestionResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    suggestions: list[ProviderSuggestion] = Field(max_length=40)
class ResumeSuggestionDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    decision: Literal["accepted", "edited", "rejected", "pending"]
    candidate_text: str | None = Field(default=None, max_length=8_000)
    candidate_confirmed: bool = False
    @model_validator(mode="after")
    def validate_candidate_edit(self) -> "ResumeSuggestionDecision":
        if self.decision == "edited" and (not self.candidate_text or not self.candidate_confirmed):
            raise ValueError("Edited text requires candidate confirmation")
        if self.decision != "edited" and self.candidate_text is not None:
            raise ValueError("candidate_text is allowed only for edited decisions")
        return self
class ResumeExportCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format: Literal["pdf", "docx"]
class ApplyImprovementBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    apply_mode: Literal["in_place", "new_version"] = "in_place"
class JobSearchProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    titles: list[str] = Field(default_factory=list, max_length=3)
    skills: list[str] = Field(default_factory=list, max_length=12)
    experience_level: Literal["entry", "mid", "senior"] = "entry"
    country: str = Field(default="", max_length=80)
    city: str = Field(default="", max_length=80)
    remote_only: bool = False
    @field_validator("titles", "skills")
    @classmethod
    def clean_profile_list(cls, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        for item in value:
            text = " ".join(item.split())[:100]
            if text and text not in cleaned:
                cleaned.append(text)
        return cleaned
