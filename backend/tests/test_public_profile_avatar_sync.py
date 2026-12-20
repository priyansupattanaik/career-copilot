from __future__ import annotations

from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from app.core.errors import ApiError
from fastapi.testclient import TestClient

from app.api.routers import directory as directory_router
from app.core.config import get_settings


PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01"
    b"\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc`"
    b"\x00\x00\x00\x02\x00\x01\xe2!\xbc3\x00\x00\x00\x00IEND\xaeB`\x82"
)


class _FakeBucket:
    def __init__(self, files: dict[str, bytes]):
        self._files = files

    def download(self, path: str) -> bytes:
        if path not in self._files:
            raise FileNotFoundError(path)
        return self._files[path]


class _FakeStorage:
    def __init__(self, files: dict[str, bytes]):
        self._files = files

    def from_(self, _bucket: str):
        return _FakeBucket(self._files)


class _FakeDbClient:
    def __init__(self, profiles: dict[str, dict], files: dict[str, bytes]):
        self._profiles = profiles
        self.storage = _FakeStorage(files)

    def rpc(self, name: str, params: dict):
        if name == "community_get_public_profile":
            uname = str(params.get("p_username") or "").lower()
            return self._profiles.get(uname)
        return None


def _test_app() -> FastAPI:
    app = FastAPI()

    @app.exception_handler(ApiError)
    async def _handle_api_error(_request, exc: ApiError):
        return JSONResponse(status_code=exc.status_code, content={"error": exc.code, "message": exc.message})
    app.include_router(directory_router.router, prefix="/api/v1")
    fake_settings = SimpleNamespace(
        public_api_base_url="https://api.careercopilot.example",
        api_v1_prefix="/api/v1",
        avatar_bucket="career-copilot-avatars",
    )
    app.dependency_overrides[get_settings] = lambda: fake_settings
    return app


def test_public_profile_exposes_safe_proxy_avatar_and_streams_bytes(monkeypatch):
    secret_path = "user-123/avatars/secret-photo.png"
    fake_db = _FakeDbClient(
        profiles={
            "alice_dev": {
                "profile": {
                    "id": "user-123",
                    "username": "alice_dev",
                    "full_name": "Alice Dev",
                    "avatar_url": "https://example.supabase.co/storage/v1/object/sign/avatars/secret-photo.png?token=abc",
                    "avatar_path": secret_path,
                    "bio": "Building reliable AI systems.",
                    "location": "Bengaluru",
                    "target_role": "ML Engineer",
                    "current_role": "Senior Engineer",
                    "years_experience": 5,
                },
                "sections": {"skills": [{"name": "Python"}]},
            }
        },
        files={secret_path: PNG_BYTES},
    )
    monkeypatch.setattr(directory_router, "database_client", lambda _settings: fake_db)
    client = TestClient(_test_app())

    # 1. Public profile detail returns token-free proxy avatar_url and never leaks avatar_path
    res = client.get("/api/v1/public/profiles/alice_dev")
    assert res.status_code == 200
    body = res.json()
    avatar_url = body["profile"]["avatar_url"]
    assert avatar_url is not None
    assert avatar_url.startswith("https://api.careercopilot.example/api/v1/public/profiles/alice_dev/avatar?v=")
    assert "secret-photo" not in res.text
    assert "token=" not in res.text
    assert "avatar_path" not in body["profile"]

    # 2. Avatar proxy streams the PNG bytes for published profile
    img_res = client.get("/api/v1/public/profiles/alice_dev/avatar")
    assert img_res.status_code == 200
    assert img_res.headers["content-type"].startswith("image/png")
    assert img_res.content == PNG_BYTES

    # 3. Private / unpublished profile fails closed with 404
    priv_res = client.get("/api/v1/public/profiles/private_user/avatar")
    assert priv_res.status_code == 404
