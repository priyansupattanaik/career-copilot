import json
import re
from pathlib import Path
from typing import Annotated
from urllib.parse import urlparse

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

# Documented production frontend (deployment/vercel.frontend.env.example).
PRODUCTION_FRONTEND_ORIGIN = "https://careercopilotai.vercel.app"
PRODUCTION_FRONTEND_ORIGINS = (
    "https://careercopilotai.vercel.app",
    "https://career-copilot-neon.vercel.app",
)
PRODUCTION_FRONTEND_ORIGIN_REGEX = (
    r"^https://(?:careercopilotai|career-copilot-neon)(?:-[a-z0-9-]+)?\.vercel\.app$"
)

ROOT_DIR = Path(__file__).resolve().parents[3]
ROOT_ENV_FILE = ROOT_DIR / ".env"


def _normalize_origin(value: object) -> str:
    text = str(value or "").strip().strip("\"'")
    return text.rstrip("/")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT_ENV_FILE, env_file_encoding="utf-8", extra="ignore")
    app_name: str
    app_env: str
    api_v1_prefix: str
    public_api_base_url: str
    log_level: str
    sentry_dsn: str = ""
    daily_ats_limit: int = Field(default=10, ge=0, le=500)
    daily_interview_limit: int = Field(default=5, ge=0, le=500)
    daily_learning_limit: int = Field(default=5, ge=0, le=500)
    frontend_origins: Annotated[list[str], NoDecode]
    # Supabase is the sole provider for database, authentication, and object storage.
    supabase_url: str = ""
    supabase_publishable_key: str = ""
    supabase_secret_key: str = ""
    supabase_service_role_key: str = ""
    supabase_storage_bucket: str = "career-copilot-files"
    supabase_jwks_url: str = ""
    auth_secret: str
    jwt_ttl_seconds: int = Field(default=60 * 60 * 24 * 7, ge=60, le=60 * 60 * 24 * 30)
    llm_allow_repair: bool = True
    document_max_bytes: int = 10 * 1024 * 1024
    ats_confirmed_sources_enabled: bool = False
    interview_personalization_enabled: bool = False
    interview_assessment_enabled: bool = False
    # Feature-level AI activation controls (safe disabled defaults).
    # Enabling GROQ_API_KEY / NVIDIA_API_KEY must never silently activate held features.
    ai_document_section_extract_enabled: bool = True
    ai_profile_autofill_enabled: bool = True
    ai_ats_improvement_brief_enabled: bool = True
    ai_resume_improvement_enabled: bool = True
    ai_interview_enabled: bool = True
    ai_learning_planner_enabled: bool = True
    ai_job_matching_enabled: bool = True
    ai_voice_tts_enabled: bool = True
    ai_voice_stt_enabled: bool = True
    # Optional comma-separated user UUID allowlist for Stage 1 canary isolation.
    # When non-empty, only listed user IDs can invoke Stage 1 AI features.
    ai_canary_allowed_user_ids: str = ""
    # Feature-specific Stage 2 canary allowlist (does not interrupt Stage 1 users).
    ai_stage2_canary_allowed_user_ids: str = ""
    ai_stage3_canary_allowed_user_ids: str = ""
    ai_canary_budget_enabled: bool = False
    ai_canary_epoch: str = ""
    ai_canary_max_requests: int = 5
    ai_canary_max_tokens: int = 20_000
    ai_canary_max_usd: float = 0.015
    ai_canary_max_tts_chars: int = 1_200
    ai_canary_max_stt_seconds: int = 120
    ai_canary_max_youtube_quota_units: int = 500
    strict_cors_origins: bool = False
    # Explicit PDF extractor policy. "auto" keeps the historic PyMuPDF → pdfplumber
    # → pypdf order; naming a backend pins it so a dependency cannot silently
    # change which extractor produced the scored text.
    pdf_extractor: str = "auto"
    # Reviewed (confirmed-source) extraction backend: pypdf keeps Phase 3 output.
    pdf_review_extractor: str = "pypdf"
    avatar_max_bytes: int = 3 * 1024 * 1024
    # Decoded-dimension ceilings. A 3 MB file can still decode to gigapixels, so
    # the avatar endpoint verifies the real pixel grid, not only the byte size.
    avatar_max_dimension: int = Field(default=4096, ge=256, le=16384)
    avatar_max_pixels: int = Field(default=16_000_000, ge=65_536, le=64_000_000)
    interview_media_max_bytes: int = 0
    # Logical prefixes inside the single Supabase Storage bucket.
    document_bucket: str
    avatar_bucket: str
    nvidia_api_key: str = ""
    nvidia_base_url: str
    nvidia_model: str
    nvidia_timeout_seconds: float = Field(default=90, gt=0, le=180)
    nvidia_max_retries: int = Field(default=2, ge=0, le=2)
    nvidia_max_output_tokens: int = Field(default=4096, ge=256, le=8192)
    nvidia_temperature: float = Field(default=0.2, ge=0, le=1)
    nvidia_prompt_version: str
    nvidia_tts_url: str = (
        "https://877104f7-e885-42b9-8de8-f6e4c6303969.invocation.api.nvcf.nvidia.com"
        "/v1/audio/synthesize"
    )
    nvidia_tts_voice: str = "Magpie-Multilingual.EN-US.Jason.Calm"
    nvidia_tts_language: str = "en-US"
    groq_api_key: str = ""
    groq_base_url: str
    groq_model: str
    groq_timeout_seconds: float = Field(default=45, gt=0, le=180)
    groq_max_retries: int = Field(default=2, ge=0, le=2)
    groq_max_output_tokens: int = Field(default=2048, ge=256, le=8192)
    groq_temperature: float = Field(default=0.4, ge=0, le=1)
    groq_resume_parser_enabled: bool = True
    groq_resume_parser_model: str = "llama-3.3-70b-versatile"
    groq_resume_parser_fallback_model: str = "openai/gpt-oss-120b"
    groq_resume_parser_timeout_seconds: float = Field(default=60.0, gt=0, le=180)
    groq_tts_model: str = "canopylabs/orpheus-v1-english"
    groq_tts_voice: str = "austin"
    groq_resume_parser_max_retries: int = Field(default=2, ge=0, le=5)
    groq_resume_parser_max_input_tokens: int = Field(default=110000, ge=1000, le=200000)
    groq_resume_parser_temperature: float = Field(default=0.0, ge=0.0, le=1.0)
    llm_provider: str
    improvement_max_sections: int = Field(default=4, ge=1, le=8)
    improvement_max_source_chars: int = Field(default=30_000, ge=1_000, le=100_000)
    improvement_max_jd_chars: int = Field(default=12_000, ge=1_000, le=50_000)
    export_signed_url_seconds: int = Field(default=300, ge=30, le=3600)
    avatar_token_ttl_seconds: int = Field(default=86400, ge=300, le=604800)
    youtube_api_key: str = ""
    youtube_api_base_url: str = "https://www.googleapis.com/youtube/v3"
    youtube_search_max_results: int = Field(default=3, ge=1, le=5)
    youtube_timeout_seconds: float = Field(default=20.0, gt=0, le=60)
    llm_rpm_limit: float = Field(default=40.0, ge=1.0, le=600.0)
    ai_daily_request_limit: int = Field(default=500, ge=1, le=50_000)
    ai_daily_token_limit: int = Field(default=1_500_000, ge=1_000, le=50_000_000)
    ai_daily_tts_chars_limit: int = Field(default=10_000, ge=1, le=500_000)
    ai_daily_stt_seconds_limit: int = Field(default=1_800, ge=10, le=86_400)
    ai_daily_youtube_quota_limit: int = Field(default=2_000, ge=100, le=10_000)
    ai_daily_usd_limit: float = Field(default=1.00, gt=0.0, le=100.0)
    ai_per_user_daily_request_limit: int = Field(default=60, ge=1, le=5_000)
    ai_per_user_daily_tts_chars_limit: int = Field(default=3_000, ge=1, le=100_000)
    ai_per_user_daily_stt_seconds_limit: int = Field(default=600, ge=10, le=10_000)
    ai_max_concurrent_requests: int = Field(default=5, ge=1, le=50)
    freehire_enabled: bool = True
    freehire_api_url: str = "https://freehire.me"
    freehire_timeout_seconds: float = Field(default=15.0, gt=0, le=60)
    freehire_results_per_page: int = Field(default=25, ge=1, le=50)
    freehire_max_days_old: int | None = Field(default=7, ge=1, le=365)
    # Job fetching v2: free public sources with per-source enable flags.
    jobs_default_max_days_old: int = Field(default=7, ge=1, le=30)
    job_source_timeout_seconds: float = Field(default=12.0, gt=0, le=60)
    # Company board tokens (JSON file). Empty path uses app/features/job_boards.json.
    job_boards_path: str = ""
    greenhouse_enabled: bool = True
    lever_enabled: bool = True
    ashby_enabled: bool = True
    remotive_enabled: bool = True
    remoteok_enabled: bool = True
    jobicy_enabled: bool = True
    himalayas_enabled: bool = True
    # JobSpy is optional and heavy (~70 MB RSS on import). Disabled by default.
    jobspy_enabled: bool = False
    jobspy_sites: str = "linkedin,indeed,naukri"
    jobspy_results_wanted: int = Field(default=10, ge=1, le=50)
    # Profile AI resume parser settings
    resume_parse_total_timeout_seconds: float = Field(default=65.0, gt=0, le=300)
    resume_parse_max_output_tokens: int = Field(default=8000, ge=512, le=16384)
    resume_parse_max_text_chars: int = Field(default=40000, ge=1000, le=100000)
    resume_parse_max_per_hour_per_user: int = Field(default=20, ge=1, le=100)
    # Legacy Fish Audio fields. Interviewer voice now uses Groq Orpheus.
    fish_audio_api_key: str = ""
    fish_audio_base_url: str = "https://api.fish.audio"
    fish_audio_model: str = "s2.1-pro-free"
    fish_audio_reference_id: str = "bf322df2096a46f18c579d0baa36f41d"
    fish_audio_timeout_seconds: float = Field(default=45.0, gt=5, le=120)
    @field_validator("frontend_origins", mode="before")
    @classmethod
    def parse_origins(cls, value: object) -> object:
        if isinstance(value, str):
            text = value.strip()
            if text.startswith("["):
                try:
                    parsed = json.loads(text)
                except json.JSONDecodeError:
                    parsed = None
                if isinstance(parsed, list):
                    return [_normalize_origin(item) for item in parsed if _normalize_origin(item)]
            return [_normalize_origin(item) for item in text.split(",") if _normalize_origin(item)]
        if isinstance(value, list):
            return [_normalize_origin(item) for item in value if _normalize_origin(item)]
        return value
    @field_validator("nvidia_base_url", "groq_base_url", "fish_audio_base_url", "nvidia_tts_url")
    @classmethod
    def validate_server_url(cls, value: str) -> str:
        if not value:
            return value
        parsed = urlparse(value)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError("must be an absolute HTTP or HTTPS URL")
        return value.rstrip("/")
    @field_validator("frontend_origins")
    @classmethod
    def validate_origins(cls, value: list[str]) -> list[str]:
        if not value:
            raise ValueError("must contain at least one frontend origin")
        for origin in value:
            parsed = urlparse(origin)
            if parsed.scheme not in {"http", "https"} or not parsed.netloc:
                raise ValueError("contains an invalid frontend origin")
        return value
    @model_validator(mode="after")
    def validate_provider_pair(self) -> "Settings":
        if self.nvidia_api_key and not self.nvidia_model:
            raise ValueError("NVIDIA_MODEL is required when NVIDIA_API_KEY is configured")
        if self.groq_api_key and not self.groq_model:
            raise ValueError("GROQ_MODEL is required when GROQ_API_KEY is configured")
        if self.groq_resume_parser_enabled and self.groq_api_key:
            if not self.groq_resume_parser_model:
                raise ValueError("GROQ_RESUME_PARSER_MODEL is required when Groq resume parser is enabled")
            if not self.groq_resume_parser_fallback_model:
                raise ValueError("GROQ_RESUME_PARSER_FALLBACK_MODEL is required when Groq resume parser is enabled")
        return self
    @property
    def database_configured(self) -> bool:
        return self.supabase_configured

    @property
    def supabase_configured(self) -> bool:
        return bool(self.resolved_supabase_url and self.supabase_server_key)

    @property
    def supabase_project_ref(self) -> str:
        try:
            host = urlparse(self.resolved_supabase_url).hostname or ""
            return host.split(".")[0] if host else ""
        except Exception:
            return ""

    @property
    def resolved_supabase_url(self) -> str:
        value = (self.supabase_url or "").strip().rstrip("/")
        if value.endswith("/rest/v1"):
            return value[: -len("/rest/v1")]
        return value

    @property
    def supabase_storage_configured(self) -> bool:
        return bool(
            self.resolved_supabase_url
            and self.supabase_server_key
            and self.supabase_storage_bucket
        )

    @property
    def supabase_server_key(self) -> str:
        """Prefer the legacy name while accepting Supabase's new secret-key name."""
        return (self.supabase_service_role_key or self.supabase_secret_key or "").strip()

    @property
    def storage_configured(self) -> bool:
        return self.supabase_storage_configured
    @property
    def nvidia_configured(self) -> bool:
        return bool(self.nvidia_api_key and self.nvidia_model and self.nvidia_base_url)
    @property
    def groq_configured(self) -> bool:
        return bool(self.groq_api_key and self.groq_model and self.groq_base_url)

    @property
    def groq_resume_parser_configured(self) -> bool:
        return bool(
            self.groq_api_key
            and self.groq_resume_parser_enabled
            and self.groq_resume_parser_model
            and self.groq_base_url
        )
    @property
    def youtube_configured(self) -> bool:
        return bool(self.youtube_api_key and self.youtube_api_base_url)

    def is_user_allowed_for_ai(self, user_id: str | None) -> bool:
        raw = (self.ai_canary_allowed_user_ids or "").strip()
        if not raw:
            return True
        if not user_id:
            return False
        allowed = {part.strip() for part in raw.split(",") if part.strip()}
        return str(user_id).strip() in allowed

    def is_user_allowed_for_stage2(self, user_id: str | None) -> bool:
        raw = (self.ai_stage2_canary_allowed_user_ids or "").strip()
        if not raw:
            return True
        if not user_id:
            return False
        allowed = {part.strip() for part in raw.split(",") if part.strip()}
        return str(user_id).strip() in allowed

    def is_user_allowed_for_stage3(self, user_id: str | None) -> bool:
        raw = (self.ai_stage3_canary_allowed_user_ids or "").strip()
        if not raw:
            return True
        if not user_id:
            return False
        allowed = {part.strip() for part in raw.split(",") if part.strip()}
        return str(user_id).strip() in allowed

    @property
    def cors_allow_origins(self) -> list[str]:
        origins: list[str] = []
        seen: set[str] = set()
        extras = (
            list(PRODUCTION_FRONTEND_ORIGINS)
            if str(self.app_env).lower() == "production" and not self.strict_cors_origins
            else []
        )
        for raw in [*self.frontend_origins, *extras]:
            origin = _normalize_origin(raw)
            if origin and origin not in seen:
                seen.add(origin)
                origins.append(origin)
        return origins

    @property
    def cors_allow_origin_regex(self) -> str | None:
        if self.strict_cors_origins:
            return None
        if str(self.app_env).lower() == "production":
            return PRODUCTION_FRONTEND_ORIGIN_REGEX
        hosts = []
        for origin in self.cors_allow_origins:
            host = urlparse(origin).hostname or ""
            if host.endswith(".vercel.app"):
                name = host.split(".")[0]
                hosts.append(rf"https://{re.escape(name)}(?:-[a-z0-9-]+)?\.vercel\.app")
        if not hosts:
            return None
        return "^(" + "|".join(hosts) + ")$"

    @property
    def groq_tts_configured(self) -> bool:
        return bool((self.groq_api_key or "").strip() and (self.groq_base_url or "").strip())

    @property
    def nvidia_tts_configured(self) -> bool:
        return bool((self.nvidia_api_key or "").strip())

    @property
    def fish_audio_configured(self) -> bool:
        return bool((self.fish_audio_api_key or "").strip())

    @property
    def interviewer_tts_configured(self) -> bool:
        return self.groq_tts_configured or self.nvidia_tts_configured or self.fish_audio_configured

    @property
    def is_production(self) -> bool:
        return self.app_env.strip().lower() in {"production", "prod"}

    def production_problems(self) -> list[str]:
        """Fail-closed list for a production process. Empty means ready."""
        if not self.is_production:
            return []
        problems: list[str] = []
        secret = self.auth_secret.strip()
        if len(secret) < 32 or secret == "your-random-jwt-secret-at-least-32-chars":
            problems.append("AUTH_SECRET must be at least 32 characters in production")
        supabase_parsed = urlparse(self.resolved_supabase_url)
        if not self.resolved_supabase_url:
            problems.append("SUPABASE_URL is required in production")
        elif supabase_parsed.scheme != "https" or not supabase_parsed.netloc:
            problems.append("SUPABASE_URL must be a valid https URL in production")
        if not (self.supabase_service_role_key or self.supabase_secret_key).strip():
            problems.append("SUPABASE_SERVICE_ROLE_KEY is required in production")
        if self.supabase_jwks_url.strip():
            jwks_parsed = urlparse(self.supabase_jwks_url.strip())
            if jwks_parsed.scheme != "https" or not jwks_parsed.netloc:
                problems.append("SUPABASE_JWKS_URL must be a valid https URL in production")
        if not self.frontend_origins:
            problems.append("FRONTEND_ORIGINS must list at least one origin in production")
        else:
            for origin in self.frontend_origins:
                parsed = urlparse(origin)
                if parsed.scheme != "https" or not parsed.netloc:
                    problems.append("FRONTEND_ORIGINS must use valid https origins in production")
                    break
        if not self.public_api_base_url.strip():
            problems.append("PUBLIC_API_BASE_URL is required in production")
        else:
            api_parsed = urlparse(self.public_api_base_url.strip())
            if api_parsed.scheme != "https" or not api_parsed.netloc:
                problems.append("PUBLIC_API_BASE_URL must be a valid https URL in production")
        bucket_re = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
        if (
            not self.supabase_storage_bucket.strip()
            or not self.document_bucket.strip()
            or not self.avatar_bucket.strip()
            or not bucket_re.match(self.supabase_storage_bucket.strip())
            or not bucket_re.match(self.document_bucket.strip())
            or not bucket_re.match(self.avatar_bucket.strip())
        ):
            problems.append("Storage bucket configuration is required and must be valid in production")
        return problems

    def assert_production_ready(self) -> None:
        problems = self.production_problems()
        if problems:
            raise RuntimeError("Invalid production configuration: " + "; ".join(problems))


def get_settings() -> Settings:
    return Settings()

