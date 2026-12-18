"""Run synthetic resume checks in an isolated production build."""
import json
import os
import subprocess
import sys
import tempfile
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
import psycopg

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "audit-output/career-copilot-modern-final-qualification"
FRONT = ROOT / "frontend"


class Preview(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith(("/resume-analysis", "/learning/")):
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, *args):
        pass


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    label = uuid4().hex
    manifest = Path(tempfile.gettempdir()) / f"cc-rc-{label}.json"
    integration = "--integration" in sys.argv
    state = {"run": label, "completed": []}
    filename = "integration.json" if integration else "execution.json"

    def checkpoint(step):
        state["completed"].append(step)
        tmp = OUT / f"{label}.tmp"
        tmp.write_text(json.dumps(state, indent=2))
        tmp.replace(OUT / filename)

    py = sys.executable
    proc = subprocess.Popen([py, "scripts/release/disposable_browser_stack.py"], cwd=ROOT,
                            env=dict(os.environ, RC_STACK_LABEL=label), stdout=subprocess.DEVNULL)
    state["pid"] = proc.pid
    try:
        deadline = time.monotonic() + 90
        while proc.poll() is None and time.monotonic() < deadline:
            if manifest.exists():
                try:
                    stack = json.loads(manifest.read_text())
                    break
                except json.JSONDecodeError:
                    pass
            time.sleep(.2)
        else:
            raise RuntimeError("Disposable stack did not become ready")
        state["ports"] = {k: urlsplit(stack[k]).port for k in ("uvicorn", "api", "supabase", "llm", "postgres_uri")}
        with psycopg.connect(stack["postgres_uri"]) as db:
            db.execute("select 1")
            headers = {"Authorization": "Bearer " + stack["token_a"]}
            httpx.get(stack["uvicorn"] + "/api/v1/ats-analyses", headers=headers, trust_env=False).raise_for_status()
            checkpoint("authenticated")
            if integration:
                with (OUT / "providers.json").open("w") as log:
                    subprocess.run([py, "scripts/release/rc_provider_contracts.py", manifest],
                                   cwd=ROOT, check=True, stdout=log)
                checkpoint("provider-contracts")
                env = dict(os.environ, FRONTEND_PORT="3461", PLAYWRIGHT_BASE_URL="http://127.0.0.1:3461",
                           MOCK_INTERVIEW_PHASE3_TOKEN=stack["token_a"], MOCK_INTERVIEW_PHASE3_API=stack["api"],
                           MOCK_INTERVIEW_REAL_TOKEN=stack["token_b"], MOCK_INTERVIEW_REAL_API=stack["api"],
                           RC_DISPOSABLE_MANIFEST=str(manifest), RC_EVIDENCE_DIR=str(OUT),
                           VITE_SUPABASE_URL=stack["supabase"], VITE_SUPABASE_PUBLISHABLE_KEY="synthetic")
                with (OUT / "integration.log").open("w") as log:
                    run = subprocess.run(["node", "node_modules/@playwright/test/cli.js", "test",
                                          "--output=../audit-output/qualification-integration",
                                          "-g", "Phase 3 prepared plan|browser saves and reads|disposable privacy"],
                                         cwd=FRONT, env=env, stdout=log, stderr=subprocess.STDOUT)
                state["browser_exit"] = run.returncode
                for account in ("a", "b", "c"):
                    count, = db.execute("select count(*) from users where id=%s", (stack["user_" + account],)).fetchone()
                    state["remaining_" + account] = count
                checkpoint("account-counts")
                run.check_returncode()
                if [state["remaining_" + k] for k in "abc"] != [1, 1, 0]:
                    raise ValueError("Account isolation mismatch")
                return
            subprocess.run([py, "scripts/release/synthetic_browser_resume.py", OUT / "resume-fixtures"], cwd=ROOT, check=True)
            with tempfile.TemporaryDirectory() as dist:
                env = dict(os.environ, VITE_API_BASE_URL="", VITE_SUPABASE_URL=stack["supabase"],
                           VITE_SUPABASE_PUBLISHABLE_KEY="synthetic")
                subprocess.run(["node", "node_modules/vite/bin/vite.js", "build", "--outDir", dist],
                               cwd=FRONT, env=env, check=True, stdout=subprocess.DEVNULL)
                with ThreadingHTTPServer(("127.0.0.1", 0), partial(Preview, directory=dist)) as server:
                    state["ports"]["preview"] = server.server_port
                    Thread(target=server.serve_forever, daemon=True).start()
                    try:
                        base = f"http://127.0.0.1:{server.server_port}"
                        httpx.get(base, trust_env=False).raise_for_status()
                        checkpoint("preview")
                        subprocess.run(["node", "scripts/verify-disposable-resume.mjs", manifest, base, OUT],
                                       cwd=FRONT, check=True, timeout=200)
                    finally:
                        server.shutdown()
            learning = json.loads((OUT / "learning.json").read_text())
            # Completing an item completes all resources. Marking it pending preserves them.
            resource, item, path_id = db.execute(
                "select r.watch_status, i.status, i.learning_path_id from learning_resources r "
                "join learning_items i on i.id=r.learning_item_id where r.id=%s and i.id=%s",
                (learning[0]["id"], learning[3]["id"]),
            ).fetchone()
            state["final_learning"] = [resource, item]
            if (resource, item) != ("completed", "pending") or [r["progress"] for r in learning[-2:]] != [100, 0]:
                raise ValueError("Learning reset mismatch")
            path_url = f"{stack['uvicorn']}/api/v1/learning-paths/{path_id}"
            httpx.delete(path_url, headers=headers, trust_env=False).raise_for_status()
            if httpx.get(path_url, headers=headers, trust_env=False).status_code != 404:
                raise ValueError("Deleted path still accessible")
            checkpoint("learning-reset")
            scores = {}
            for row in json.loads((OUT / "resume-browser-results.json").read_text()):
                key = row["report"].split("/")[-1]
                score, = db.execute("select overall_score from ats_analyses where id=%s", (key,)).fetchone()
                if score != row["score"]:
                    raise ValueError("Database score mismatch")
                scores[key] = float(score)
            state["scores"] = scores
            checkpoint("database-browser-reload")
            subprocess.run([py, "scripts/release/rc_resume_lifecycle.py", manifest, OUT / "resume-lifecycle.json"],
                           cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
            checkpoint("improvements")
    finally:
        if proc.poll() is None:
            manifest.with_suffix(".stop").touch()
            proc.wait(timeout=45)
        state["stack_exit"] = proc.returncode
        checkpoint("stack-exited")


if __name__ == "__main__":
    main()
