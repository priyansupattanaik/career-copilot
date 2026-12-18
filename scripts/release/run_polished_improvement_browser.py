"""Run the candidate-facing resume improvement browser workflow on a disposable stack."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "audit-output/career-copilot-modern-polished-final"
FRONT = ROOT / "frontend"


class Preview(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/resume-analysis"):
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, *args):
        pass


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    label = uuid4().hex
    manifest = Path(tempfile.gettempdir()) / f"cc-rc-{label}.json"
    node = shutil.which("node") or "node"
    py = sys.executable
    state = {"run": label, "completed": []}

    def checkpoint(name: str) -> None:
        state["completed"].append(name)
        (OUT / "improvement-execution.json").write_text(json.dumps(state, indent=2), encoding="utf-8")

    stack_log = (OUT / "improvement-stack.log").open("w", encoding="utf-8")
    proc = subprocess.Popen(
        [py, "scripts/release/disposable_browser_stack.py"],
        cwd=ROOT,
        env=dict(os.environ, RC_STACK_LABEL=label),
        stdout=stack_log,
        stderr=subprocess.STDOUT,
    )
    state["pid"] = proc.pid
    try:
        deadline = time.monotonic() + 90
        stack = None
        while proc.poll() is None and time.monotonic() < deadline:
            if manifest.exists():
                try:
                    stack = json.loads(manifest.read_text(encoding="utf-8"))
                    break
                except json.JSONDecodeError:
                    pass
            time.sleep(0.2)
        if stack is None:
            raise RuntimeError("Disposable stack did not become ready")
        checkpoint("stack-ready")

        subprocess.run(
            [py, "scripts/release/synthetic_browser_resume.py", str(OUT / "resume-fixtures")],
            cwd=ROOT,
            check=True,
        )
        checkpoint("fixtures")

        with tempfile.TemporaryDirectory() as dist:
            env = dict(
                os.environ,
                VITE_API_BASE_URL="",
                VITE_SUPABASE_URL=stack["supabase"],
                VITE_SUPABASE_PUBLISHABLE_KEY="synthetic",
            )
            build_log = (OUT / "improvement-build.log").open("w", encoding="utf-8")
            subprocess.run(
                [node, "node_modules/vite/bin/vite.js", "build", "--outDir", dist],
                cwd=FRONT,
                env=env,
                check=True,
                stdout=build_log,
                stderr=subprocess.STDOUT,
            )
            checkpoint("build")
            with ThreadingHTTPServer(("127.0.0.1", 0), partial(Preview, directory=dist)) as server:
                Thread(target=server.serve_forever, daemon=True).start()
                base = f"http://127.0.0.1:{server.server_port}"
                try:
                    run_log = (OUT / "improvement-browser.log").open("w", encoding="utf-8")
                    result = subprocess.run(
                        [node, "scripts/verify-disposable-improvement.mjs", str(manifest), base, str(OUT)],
                        cwd=FRONT,
                        env=dict(os.environ, PATH=str(Path(node).parent) + os.pathsep + os.environ.get("PATH", "")),
                        stdout=run_log,
                        stderr=subprocess.STDOUT,
                        timeout=240,
                    )
                    state["browser_exit"] = result.returncode
                    checkpoint("browser")
                    if result.returncode != 0:
                        print((OUT / "improvement-browser.log").read_text(encoding="utf-8")[-4000:])
                        return result.returncode
                finally:
                    server.shutdown()
    finally:
        if proc.poll() is None:
            manifest.with_suffix(".stop").touch()
            try:
                proc.wait(timeout=45)
            except subprocess.TimeoutExpired:
                proc.terminate()
        stack_log.close()
        state["stack_exit"] = proc.returncode
        checkpoint("stack-exited")
    evidence = json.loads((OUT / "improvement-browser-results.json").read_text(encoding="utf-8"))
    print(json.dumps({"completed": state["completed"], "stages": evidence.get("stages"), "failures": evidence.get("failures"), "stack_exit": state["stack_exit"]}, indent=2))
    return 0 if evidence.get("stages") and not evidence.get("failures") else 1


if __name__ == "__main__":
    raise SystemExit(main())
