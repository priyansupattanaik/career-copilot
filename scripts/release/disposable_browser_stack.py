"""Disposable loopback stack for Career Copilot persistence closure.

Reuses the schema chain and PostgREST/Storage shim pattern from
scripts/release/hosted_acceptance.py. Interview flags are enabled only in
this process. The model endpoint is a local stub, never a paid provider.
"""
from __future__ import annotations

import json
import os
import sys
import traceback
from contextlib import ExitStack
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory, gettempdir
from threading import Lock, Thread
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import httpx

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "release"))
sys.path.insert(0, str(ROOT / "backend"))

import migration_planner as mp  # noqa: E402
from hosted_acceptance import SCHEMA, free_port, wait_http  # noqa: E402

stack_label = os.environ.get("RC_STACK_LABEL", "stack")
if not stack_label.isalnum():
    raise ValueError("RC_STACK_LABEL must contain only letters and digits")
OUT = Path(gettempdir()) / f"cc-rc-{stack_label}.json"
LOG = OUT.with_suffix(".log")


def log(message: str) -> None:
    line = f"{datetime.now(timezone.utc).isoformat()} {message}"
    print(line, flush=True)
    with LOG.open("a", encoding="utf-8") as handle:
        handle.write(line + "\n")


PLAN = {
    "questions": [
        {
            "question": "How would you benchmark REST APIs latency on a small service?",
            "question_type": "technical",
            "task": "foundation",
            "topic": "REST APIs",
            "source_refs": [],
            "reference_id": None,
        },
        {
            "question": "Which REST APIs status code fits a missing resource, and why?",
            "question_type": "technical",
            "task": "foundation",
            "topic": "REST APIs",
            "source_refs": [],
            "reference_id": None,
        },
        {
            "question": "How can REST APIs clients retry an idempotent request safely?",
            "question_type": "technical",
            "task": "foundation",
            "topic": "REST APIs",
            "source_refs": [],
            "reference_id": None,
        },
    ]
}


class StubHandler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        return

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        from workflow_provider_simulator import audio_response
        audio = audio_response(self.path, self.headers.get("Content-Type", ""), raw)
        if audio:
            status, mime, data = audio
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if b"SIM_PROVIDER_FAILURE" in raw:
            self.send_error(503, "synthetic provider failure")
            return
        body = json.loads(raw.decode("utf-8") or "{}")
        messages = body.get("messages") or []
        user = messages[-1]["content"] if messages else "{}"
        if "SIM_MALFORMED" in user:
            content = "NOT_JSON"
            encoded = json.dumps(
                {"choices": [{"message": {"role": "assistant", "content": content}}], "usage": {"total_tokens": 8}}
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)
            return
        parsed = json.loads(user)
        payload = parsed.get("input") or {}
        from document_provider_simulator import document_response
        result = document_response(parsed)
        if result is None:
            try:
                from workflow_provider_simulator import workflow_response
            except ModuleNotFoundError:
                result = None
            else:
                result = workflow_response(messages[0]["content"], payload)
        if result is not None:
            content = json.dumps(result)
        elif "answers_by_question_id" in payload:
            answers = []
            for question_id, item in payload["answers_by_question_id"].items():
                quote = str(item.get("answer") or "")[:400]
                criteria = [
                    {
                        "criterion_id": criterion_id,
                        "outcome": "satisfied",
                        "quote": quote,
                        "explanation": "The answer states a concrete check.",
                        "improvement": None,
                    }
                    for criterion_id in (item.get("criteria") or {})
                ]
                answers.append({"question_id": question_id, "criteria": criteria})
            content = json.dumps({"answers": answers})
        elif "question" in messages[0]["content"].lower():
            content = json.dumps(PLAN)
        else:
            self.send_error(422, "Unsupported fixture contract")
            return
        encoded = json.dumps(
            {"choices": [{"message": {"role": "assistant", "content": content}}], "usage": {"total_tokens": 32}}
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)


class PrefixProxy(BaseHTTPRequestHandler):
    upstream = ""

    def log_message(self, *_args):
        return

    def _forward(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/v1"):
            target = path
        elif path.startswith("/interviews") or path.startswith("/auth"):
            target = "/api/v1" + path
        else:
            target = path
        url = self.upstream + target
        if parsed.query:
            url += "?" + parsed.query
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        headers = {}
        for key in ("Authorization", "Content-Type", "Accept", "Prefer", "Cookie"):
            value = self.headers.get(key)
            if value:
                headers[key] = value
        response = httpx.request(self.command, url, content=raw, headers=headers, timeout=60, trust_env=False)
        body = response.content
        self.send_response(response.status_code)
        content_type = response.headers.get("content-type", "application/json")
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    do_GET = do_POST = do_PATCH = do_PUT = do_DELETE = do_HEAD = _forward


def main() -> int:
    import jwt as pyjwt
    import psycopg
    import uvicorn
    from embedded_postgres import get_server
    from psycopg.rows import dict_row
    from psycopg.types.json import Jsonb

    from app.core.config import get_settings
    from app.core.logging import install_log_redaction
    from app.features.auth.service import create_access_token
    from app.main import app

    install_log_redaction()
    objects: dict[str, bytes] = {}
    pg_secret = uuid4().hex * 2

    with ExitStack() as stack:
        tmp = Path(stack.enter_context(TemporaryDirectory(prefix="cc-closure-")))
        log(f"postgres dir {tmp}")
        pg = stack.enter_context(get_server(tmp / "postgres"))
        uri = pg.get_uri()
        db = stack.enter_context(psycopg.connect(uri, autocommit=True))
        db.execute(
            "create role anon; create role authenticated; create role service_role nologin bypassrls; "
            "create schema auth; create function auth.uid() returns uuid language sql stable as "
            "$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;"
        )
        for fname in mp.CHAIN:
            sql = (SCHEMA / fname).read_text(encoding="utf-8-sig")
            if fname == "supabase-schema.sql":
                sql = mp.strip_extensions(sql)
            db.execute(sql)
        log("schema applied")

        col_types = {
            (table, column): kind
            for table, column, kind in db.execute(
                "select table_name, column_name, data_type from information_schema.columns where table_schema='public'"
            ).fetchall()
        }
        shim = stack.enter_context(psycopg.connect(uri, autocommit=True, row_factory=dict_row))
        lock = Lock()

        def adapt(table: str, column: str, value):
            kind = col_types.get((table, column), "")
            if kind in ("jsonb", "json") or (isinstance(value, (dict, list)) and kind != "ARRAY"):
                return Jsonb(value) if value is not None else None
            return value

        def where_clause(qparams: dict[str, list[str]]):
            clauses, values = [], []
            for column, raw_list in qparams.items():
                if column in {"select", "order", "limit", "offset", "on_conflict"}:
                    continue
                for raw in raw_list:
                    if "." not in raw:
                        continue
                    op, val = raw.split(".", 1)
                    quoted = f'"{column}"'
                    if op == "eq":
                        clauses.append(f"{quoted} = %s")
                        values.append(val)
                    elif op == "neq":
                        clauses.append(f"{quoted} IS DISTINCT FROM %s")
                        values.append(val)
                    elif op == "ilike":
                        clauses.append(f"{quoted}::text ILIKE %s")
                        values.append(val.replace("*", "%"))
                    elif op in {"lt", "lte", "gt", "gte"}:
                        symbol = {"lt": "<", "lte": "<=", "gt": ">", "gte": ">="}[op]
                        clauses.append(f"{quoted} {symbol} %s")
                        values.append(val)
                    elif op == "is":
                        lowered = val.lower()
                        if lowered == "null":
                            clauses.append(f"{quoted} IS NULL")
                        elif lowered == "true":
                            clauses.append(f"{quoted} IS TRUE")
                        elif lowered == "false":
                            clauses.append(f"{quoted} IS FALSE")
                    elif op == "in":
                        inner = val.strip()
                        if inner.startswith("(") and inner.endswith(")"):
                            inner = inner[1:-1]
                        items = [item.strip().strip('"') for item in inner.split(",") if item.strip()]
                        clauses.append(f"{quoted}::text = ANY(%s)" if items else "1 = 0")
                        if items:
                            values.append(items)
            return ((" WHERE " + " AND ".join(clauses)) if clauses else ""), values

        class SupaHandler(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                return

            def _send(self, code: int, payload, extra=None):
                body = json.dumps(payload, default=str).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                for key, value in (extra or {}).items():
                    self.send_header(key, value)
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body)

            def _handle(self):
                parsed = urlparse(self.path)
                path = parsed.path
                qparams = parse_qs(parsed.query, keep_blank_values=True)
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length) if length else b""
                if path.startswith("/storage/v1/object/"):
                    key = path.split("/storage/v1/object/", 1)[-1]
                    if self.command == "POST":
                        objects[key] = raw
                        return self._send(200, {"Key": key})
                    if self.command == "GET":
                        data = objects.get(key)
                        if data is None:
                            return self._send(404, {"error": "not_found"})
                        self.send_response(200)
                        self.send_header("Content-Type", "application/octet-stream")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                        return
                    if self.command == "DELETE":
                        objects.pop(key, None)
                        return self._send(200, {"message": "deleted"})
                if path.startswith("/storage/v1/object/list/") or path.startswith("/storage/v1/object/sign/"):
                    return self._send(200, [] if "list" in path else {"signedURL": "/storage/v1/object/sign/stub?token=STUB"})
                if path == "/auth/v1/admin/users" and self.command == "GET":
                    # This stack seeds application users only, with no hosted Auth identities.
                    return self._send(200, {"users": []})
                if path.startswith("/auth/v1/"):
                    return self._send(200, {"id": str(uuid4()), "email": "local@career-copilot.local"})
                rel = path.removeprefix("/rest/v1/").strip("/")
                body = json.loads(raw.decode("utf-8")) if raw else None
                prefer = self.headers.get("Prefer", "")
                with lock:
                    try:
                        if rel.startswith("rpc/"):
                            fn = rel.split("/", 1)[1]
                            params = body if isinstance(body, dict) else {}
                            proc = shim.execute(
                                "select p.proretset, p.proargnames, coalesce((select array_agg(pg_catalog.format_type(t, null) order by i) "
                                "from unnest(p.proargtypes) with ordinality as u(t, i)), array[]::text[]) as atypes "
                                "from pg_proc p join pg_namespace n on n.oid=p.pronamespace "
                                "where n.nspname='public' and p.proname=%s limit 1",
                                (fn,),
                            ).fetchone()
                            if not proc:
                                return self._send(404, {"code": "PGRST202", "message": f"Function {fn} not found"})
                            names, types = list(proc["proargnames"] or []), list(proc["atypes"] or [])
                            mapped = {names[index]: types[index] for index in range(min(len(names), len(types)))}
                            parts, values = [], []
                            for key, value in params.items():
                                kind = mapped.get(key, "")
                                if "json" in kind:
                                    parts.append(f"{key} => %s::jsonb")
                                    values.append(Jsonb(value) if value is not None else None)
                                elif kind == "uuid":
                                    parts.append(f"{key} => %s::uuid")
                                    values.append(value)
                                elif "timestamp" in kind:
                                    parts.append(f"{key} => %s::timestamptz")
                                    values.append(value)
                                else:
                                    parts.append(f"{key} => %s")
                                    values.append(Jsonb(value) if isinstance(value, (dict, list)) else value)
                            sql = (
                                f'SELECT * FROM public."{fn}"({", ".join(parts)})'
                                if proc["proretset"]
                                else f'SELECT public."{fn}"({", ".join(parts)}) AS res'
                            )
                            rows = shim.execute(sql, values).fetchall()
                            return self._send(200, rows if proc["proretset"] else (rows[0]["res"] if rows else None))
                        table = rel
                        if self.command in ("GET", "HEAD"):
                            selected = (qparams.get("select") or ["*"])[0]
                            columns = "*" if selected.strip() == "*" else ", ".join(
                                f'"{column.strip()}"' for column in selected.split(",") if column.strip() and "(" not in column
                            )
                            where, values = where_clause(qparams)
                            order = ""
                            if "order" in qparams:
                                parts = [
                                    f'"{item.split(".")[0]}" {"DESC" if item.split(".")[1].lower()=="desc" else "ASC"}'
                                    for item in qparams["order"][0].split(",")
                                    if "." in item
                                ]
                                if parts:
                                    order = " ORDER BY " + ", ".join(parts)
                            limit = f" LIMIT {int(qparams['limit'][0])}" if "limit" in qparams else ""
                            rows = shim.execute(f'SELECT {columns} FROM public."{table}"{where}{order}{limit}', values).fetchall()
                            extra = {"Content-Range": f"0-{max(len(rows)-1, 0)}/{len(rows)}"} if "count=exact" in prefer else None
                            return self._send(200, rows, extra)
                        if self.command == "POST":
                            items = body if isinstance(body, list) else [body or {}]
                            conflict = [item.strip() for item in qparams.get("on_conflict", [""])[0].split(",") if item.strip()]
                            stored = []
                            for item in items:
                                cols = list(item.keys())
                                sql_cols = ", ".join(f'"{column}"' for column in cols)
                                placeholders = ", ".join(["%s"] * len(cols))
                                values = [adapt(table, column, item[column]) for column in cols]
                                conflict_sql = ""
                                if "resolution=merge-duplicates" in prefer and conflict:
                                    target = ", ".join(f'"{column}"' for column in conflict)
                                    sets = ", ".join(f'"{column}" = EXCLUDED."{column}"' for column in cols if column not in conflict)
                                    conflict_sql = (
                                        f" ON CONFLICT ({target}) DO UPDATE SET {sets}" if sets else f" ON CONFLICT ({target}) DO NOTHING"
                                    )
                                row = shim.execute(
                                    f'INSERT INTO public."{table}" ({sql_cols}) VALUES ({placeholders}){conflict_sql} RETURNING *',
                                    values,
                                ).fetchone()
                                if row is not None:
                                    stored.append(row)
                            return self._send(201, stored)
                        if self.command == "PATCH":
                            where, values = where_clause(qparams)
                            cols = list((body or {}).keys())
                            sets = ", ".join(f'"{column}" = %s' for column in cols)
                            rows = shim.execute(
                                f'UPDATE public."{table}" SET {sets}{where} RETURNING *',
                                [adapt(table, column, body[column]) for column in cols] + values,
                            ).fetchall()
                            return self._send(200, rows)
                        if self.command == "DELETE":
                            where, values = where_clause(qparams)
                            rows = shim.execute(f'DELETE FROM public."{table}"{where} RETURNING *', values).fetchall()
                            return self._send(200, rows)
                        return self._send(405, {"message": "method_not_supported"})
                    except psycopg.Error as exc:
                        log(f"shim {self.command} {path} {exc}")
                        code = getattr(exc, "sqlstate", None) or "P0001"
                        return self._send(400 if code != "23505" else 409, {"code": code, "message": str(exc)})

            do_GET = do_HEAD = do_POST = do_PATCH = do_DELETE = _handle

        supa_port = free_port()
        supa = ThreadingHTTPServer(("127.0.0.1", supa_port), SupaHandler)
        stack.callback(supa.shutdown)
        Thread(target=supa.serve_forever, daemon=True).start()
        supa_url = f"http://127.0.0.1:{supa_port}"

        llm_port = free_port()
        llm = ThreadingHTTPServer(("127.0.0.1", llm_port), StubHandler)
        stack.callback(llm.shutdown)
        Thread(target=llm.serve_forever, daemon=True).start()
        llm_url = f"http://127.0.0.1:{llm_port}"

        api_port = free_port()
        api_url = f"http://127.0.0.1:{api_port}"
        auth_secret = uuid4().hex * 2
        service_jwt = pyjwt.encode({"role": "service_role"}, pg_secret, algorithm="HS256")

        def make_settings():
            return get_settings().model_copy(update={
                "app_env": "development",
                "auth_secret": auth_secret,
                "public_api_base_url": api_url,
                "supabase_url": supa_url,
                "supabase_service_role_key": service_jwt,
                "supabase_secret_key": "",
                "groq_api_key": "local-disposable-stub",
                "groq_model": "local-stub",
                "groq_base_url": llm_url,
                "nvidia_api_key": "",
                "fish_audio_api_key": "",
                "youtube_api_key": "",
                "ats_confirmed_sources_enabled": True,
                "interview_personalization_enabled": True,
                "interview_assessment_enabled": True,
                "ai_document_section_extract_enabled": True,
                "ai_profile_autofill_enabled": True,
                "ai_ats_improvement_brief_enabled": True,
                "ai_resume_improvement_enabled": True,
                "ai_interview_enabled": True,
                "ai_learning_planner_enabled": True,
                "ai_job_matching_enabled": True,
                "ai_voice_tts_enabled": True,
                "ai_voice_stt_enabled": True,
                "ai_canary_budget_enabled": False,
                "ai_canary_allowed_user_ids": "",
                "ai_stage2_canary_allowed_user_ids": "",
                "ai_stage3_canary_allowed_user_ids": "",
            })

        app.dependency_overrides[get_settings] = make_settings
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=api_port, log_level="warning"))
        thread = Thread(target=server.run, daemon=True)
        thread.start()
        wait_http(f"{api_url}/api/v1/health/live", timeout=30)
        stack.callback(lambda: setattr(server, "should_exit", True))
        log(f"uvicorn {api_url}")

        public_port = free_port()
        PrefixProxy.upstream = api_url
        proxy = ThreadingHTTPServer(("127.0.0.1", public_port), PrefixProxy)
        stack.callback(proxy.shutdown)
        Thread(target=proxy.serve_forever, daemon=True).start()
        public_url = f"http://127.0.0.1:{public_port}"

        settings = make_settings()
        user_a = uuid4()
        user_b = uuid4()
        db.execute(
            "insert into public.users (id, email, full_name, password_hash, token_version) values (%s, %s, %s, %s, 0), (%s, %s, %s, %s, 0)",
            (user_a, "closure-a@career-copilot.local", "Closure A", "local-hash", user_b, "closure-b@career-copilot.local", "Closure B", "local-hash"),
        )
        token_a = create_access_token(user_a, "closure-a@career-copilot.local", settings)
        token_b = create_access_token(user_b, "closure-b@career-copilot.local", settings)
        user_c = uuid4()
        email_c = "closure-c@career-copilot.local"
        db.execute(
            "insert into public.users (id, email, full_name, password_hash, token_version) values (%s,%s,%s,%s,0)",
            (user_c, email_c, "Disposable deletion account", "local-hash"),
        )

        OUT.write_text(json.dumps({
            "api": public_url,
            "uvicorn": api_url,
            "supabase": supa_url,
            "llm": llm_url,
            "postgres_uri": uri,
            "token_a": token_a,
            "token_b": token_b,
            "token_c": create_access_token(user_c, email_c, settings),
            "user_c": str(user_c),
            "user_a": str(user_a),
            "user_b": str(user_b),
        }), encoding="utf-8")
        log("READY")
        stop = OUT.with_suffix(".stop")
        try:
            while not stop.exists() and thread.is_alive():
                thread.join(timeout=1)
        finally:
            OUT.unlink(missing_ok=True)
            stop.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception:
        traceback.print_exc()
        log("FAILED\n" + traceback.format_exc())
        raise
