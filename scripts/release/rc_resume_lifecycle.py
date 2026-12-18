"""Resume improvement lifecycle against the disposable API and real validators."""
import json
from io import BytesIO
from zipfile import ZipFile
from xml.etree import ElementTree

from pypdf import PdfReader
import sys
from pathlib import Path

import httpx

manifest = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
api = manifest["uvicorn"].rstrip("/") + "/api/v1"
if not api.startswith("http://127.0.0.1:"):
    raise SystemExit("loopback API required")


def client(token):
    return httpx.Client(base_url=api, headers={"Authorization": "Bearer " + token}, timeout=60)


def main():
    evidence = {}
    with client(manifest["token_a"]) as owner, client(manifest["token_b"]) as other:
        analyses = owner.get("/ats-analyses")
        evidence["analyses_status"] = analyses.status_code
        rows = analyses.json()
        if isinstance(rows, dict):
            rows = rows.get("analyses") or rows.get("items") or []
        completed = [row for row in rows if row.get("status") == "completed"]
        analysis = completed[0]
        version_id = analysis["resume_version_id"]
        before = owner.get(f"/resume-versions/{version_id}")
        original = before.json()
        evidence["original_score"] = analysis.get("overall_score")
        evidence["original_filename"] = original.get("original_filename") or original.get("version", {}).get("original_filename")
        created = owner.post("/resume-improvements", json={
            "resume_version_id": version_id,
            "ats_analysis_id": analysis["id"],
            "section_keys": ["experience", "skills"],
        })
        evidence["improvement_status"] = created.status_code
        body = created.json()
        evidence["improvement_body_keys"] = sorted(body.keys()) if isinstance(body, dict) else type(body).__name__
        if created.status_code != 201:
            evidence["improvement_error"] = body
            Path(sys.argv[2]).write_text(json.dumps(evidence, indent=2, default=str), encoding="utf-8")
            raise SystemExit(1)
        suggestions = body.get("suggestions") or []
        summary = (body.get("run") or {}).get("validation_summary") or {}
        evidence["available"] = len(suggestions)
        evidence["blocked"] = summary.get("blocked")
        evidence["unsafe_absent"] = all("Kubernetes" not in (item.get("suggested_text") or "") for item in suggestions)
        if len(suggestions) >= 1:
            accepted = owner.patch(f"/resume-suggestions/{suggestions[0]['id']}", json={"decision": "accepted"})
            evidence["accept"] = accepted.status_code
        if len(suggestions) >= 2:
            rejected = owner.patch(f"/resume-suggestions/{suggestions[1]['id']}", json={"decision": "rejected"})
            evidence["reject"] = rejected.status_code
        else:
            evidence["reject"] = "NOT_APPLICABLE_WITH_REASON: fewer than two safe suggestions"
        applied = owner.post(f"/resume-improvements/{body['run']['id']}/apply", json={"apply_mode": "new_version"})
        evidence["apply"] = applied.status_code
        applied_body = applied.json()
        new_version = (applied_body.get("resume_version") or {}).get("id")
        evidence["new_version"] = new_version
        evidence["version_changed"] = bool(new_version and new_version != version_id)
        compared = owner.get("/resume-comparisons", params={"source_version_id": version_id, "target_version_id": new_version})
        evidence["compare"] = compared.status_code
        evidence["compare_keys"] = sorted(compared.json().keys()) if compared.status_code == 200 else compared.text[:400]
        exports = {}
        for fmt in ("pdf", "docx"):
            exported = owner.post(f"/resume-versions/{new_version}/exports", json={"format": fmt})
            exports[fmt] = {"status": exported.status_code}
            if exported.status_code == 201:
                download = owner.get(f"/resume-exports/{exported.json()['id']}/download")
                download.raise_for_status()
                url = httpx.URL(download.json()["download_url"])
                if not url.path.startswith("/api/v1/files/"):
                    raise ValueError("Unexpected file endpoint")
                download = owner.get(manifest["uvicorn"] + url.raw_path.decode("ascii"))
                if download.status_code != 200:
                    raise ValueError(f"File request failed ({download.status_code})")
                exports[fmt]["download"] = download.status_code
                exports[fmt]["bytes"] = len(download.content)
                stream = BytesIO(download.content)
                if fmt == "pdf":
                    text = " ".join(page.extract_text() for page in PdfReader(stream, strict=True).pages)
                else:
                    with ZipFile(stream) as archive:
                        if archive.testzip() or "[Content_Types].xml" not in archive.namelist():
                            raise ValueError("Invalid DOCX package")
                        text = " ".join(ElementTree.fromstring(archive.read("word/document.xml")).itertext())
                exports[fmt]["content_ok"] = all(word in text for word in ("Python", "SQL"))
        evidence["exports"] = exports
        again = owner.get(f"/ats-analyses/{analysis['id']}")
        evidence["score_preserved"] = again.json().get("overall_score") == analysis.get("overall_score")
        isolated = other.get(f"/resume-improvements/{body['run']['id']}")
        evidence["cross_account"] = isolated.status_code
        original_after = owner.get(f"/resume-versions/{version_id}")
        evidence["original_still_present"] = original_after.status_code == 200
    Path(sys.argv[2]).write_text(json.dumps(evidence, indent=2, default=str), encoding="utf-8")
    print(json.dumps({key: evidence[key] for key in evidence if "token" not in key}, indent=2, default=str))
    ok = (
        evidence["improvement_status"] == 201 and evidence["unsafe_absent"] and evidence.get("blocked", 0) >= 1
        and evidence.get("accept") == 200 and evidence.get("reject") == 200
        and evidence["apply"] == 201 and evidence["version_changed"] and evidence["compare"] == 200
        and all(item["status"] == 201 and item.get("bytes", 0) > 100 and item["download"] == 200 and item["content_ok"] for item in exports.values())
        and evidence["score_preserved"] and evidence["cross_account"] in {403, 404}
        and evidence["original_still_present"]
    )
    if not ok:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
