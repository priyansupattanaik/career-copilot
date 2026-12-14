# Career Copilot — Deployment, Migration & Rollback Runbook

## 1. Architecture
- **Frontend**: Static Vite SPA (`frontend/dist`), served over HTTPS with SPA fallback (`/index.html`) and immutable asset caching (`/assets/*`).
- **Backend**: FastAPI + Uvicorn (`app.main:app`) running with `--workers 1` (single worker mandatory because API, community, autofill, and provider rate limiters are process-local).
- **Database, Auth & Storage**: Hosted Supabase PostgreSQL, Supabase Auth, and private Supabase Storage bucket (`career-copilot-files`, prefixes `resumes` and `avatars`).
- **Optional AI Providers**: Server-side only (`GROQ_API_KEY`, `NVIDIA_API_KEY`). Core startup succeeds when keys are absent.

## 2. Production Startup Validation
FastAPI `lifespan` invokes `settings.assert_production_ready()` on startup when `APP_ENV=production`. Startup aborts before serving requests if:
- `AUTH_SECRET` is missing, shorter than 32 characters, or uses an example placeholder.
- `SUPABASE_URL` or `SUPABASE_JWKS_URL` is not valid HTTPS, or both `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_SECRET_KEY` are missing.
- `FRONTEND_ORIGINS` is empty or contains non-HTTPS origins, or `PUBLIC_API_BASE_URL` is invalid/non-HTTPS.
- Storage bucket names (`SUPABASE_STORAGE_BUCKET`, `DOCUMENT_BUCKET`, `AVATAR_BUCKET`) fail `^[A-Za-z0-9][A-Za-z0-9._-]*$`.

## 3. Health & Readiness Endpoints
- **Liveness**: `GET /api/v1/health/live` -> HTTP `200` with `{"status": "ok", "live": true}` whenever the ASGI process responds.
- **Readiness**: `GET /api/v1/health/ready` -> runs an uncached database connectivity probe (`users?select=id&limit=1`) with a 3.0s timeout. Returns HTTP `200` `{"status": "ready", "live": true, "database": "ready"}` when healthy, or HTTP `503` `{"status": "not_ready", "live": true, "database": "unavailable"}` without leaking credentials or internal hosts.

## 4. Authoritative 22-File Migration Execution Order
Run `scripts/release/preflight_schema.sql` and `python scripts/release/migration_planner.py --inspect --expected-project-ref <supabase-ref>` before upgrading an existing database. Take a logical `pg_dump -Fc` backup, verify restore (`pg_restore`), compute `--backup-sha256`, obtain owner approval, and run `python scripts/release/migration_planner.py --apply --i-have-owner-approval --expected-project-ref <ref> --expected-pending-sha256 <sha256> --backup-file <dump> --backup-sha256 <sha256> --backup-restore-evidence <evidence.json>` (or execute in order with `psql -v ON_ERROR_STOP=1`):
1. `docs/database/supabase-schema.sql`
2. `docs/database/supabase-grants.sql`
3. `docs/database/username-public-profile.sql`
4. `docs/database/community-phase-2.sql`
5. `docs/database/community-phase-3.sql`
6. `docs/database/settings-phase-2.sql`
7. `docs/database/onboarding-phase-2.sql`
8. `docs/database/recommended-jobs-phase-2.sql`
9. `docs/database/recommended-jobs-phase-3.sql`
10. `docs/database/learning-path-phase-2.sql`
11. `docs/database/learning-path-phase-3.sql`
12. `docs/database/learning-path-phase-4.sql`
13. `docs/database/learning-path-phase-5.sql`
14. `docs/database/learning-progress-generation-guard.sql`
15. `docs/database/mock-interview-phase-2.sql`
16. `docs/database/mock-interview-phase-3.sql`
17. `docs/database/product-assurance-phase-2.1-resume-lifecycle.sql`
18. `docs/database/product-assurance-phase-2.sql`
19. `docs/database/ats-confirmed-source-revisions.sql`
20. `docs/database/ats-phase5-integrity.sql`
21. `docs/database/product-assurance-phase-4.sql`
22. `docs/database/product-assurance-phase-4.1.sql`

## 5. Build & Rollback Procedure
- **Frontend build**: `cd frontend && npm ci && npm run build` -> upload `frontend/dist` and `deployment/nginx.conf` (or `frontend/vercel.json` / `deployment/vercel.json`).
- **Backend build**: `docker build -f deployment/Dockerfile.backend -t career-copilot-api:rc .`
- **Database rollback**: Do NOT edit historical SQL migrations after deployment. If an upgrade fails pre-cutover or exhibits post-release regression, put maintenance mode up, restore the pre-migration `pg_dump -Fc` snapshot into a clean target database with `pg_restore --exit-on-error --no-owner`, verify row counts, constraints, triggers, and grants, then redeploy the prior backend/frontend artifact digests.
- **Application rollback**: Revert the container image tag and static frontend bundle to the prior known-good release digest; keep `ATS_CONFIRMED_SOURCES_ENABLED=false`, `INTERVIEW_PERSONALIZATION_ENABLED=false`, `INTERVIEW_ASSESSMENT_ENABLED=false`, and `FREEHIRE_ENABLED=false` during isolated staging checks.
- **Linux container & Nginx verification** (run in Linux CI or host with Docker & Nginx before cutover):
  - `docker build -f deployment/Dockerfile.backend -t career-copilot-api:rc .`
  - `nginx -t -c $(pwd)/deployment/nginx.conf` (inside an Nginx container/host serving `/usr/share/nginx/html`)
