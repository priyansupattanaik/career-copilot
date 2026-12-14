#!/usr/bin/env sh
set -eu

# Career Copilot production startup script.
# Enforces single uvicorn worker because API/provider/community/autofill rate limits are process-local.
export APP_ENV="${APP_ENV:-production}"

exec uvicorn app.main:app \
  --app-dir backend \
  --host "${HOST:-0.0.0.0}" \
  --port "${PORT:-8000}" \
  --workers 1 \
  --proxy-headers \
  --forwarded-allow-ips="${FORWARDED_ALLOW_IPS:-127.0.0.1}" \
  --log-level "${LOG_LEVEL:-info}"
