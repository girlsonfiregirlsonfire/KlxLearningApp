"""Infrastructure de test des cas d'acceptation AT01–AT17.

- L'application est démarrée en mémoire (TestClient) sur les datasets fournis dans data/.
- Les sorties et l'état sauvegardé sont redirigés vers un dossier temporaire: le baseline n'est jamais touché.
- Chaque test travaille sur une copie isolée neuve du snapshot initialisé (section 4.1, étape 2).
- En fin de session, un rapport d'exécution (AT16) est écrit dans tests/report/.
"""
from __future__ import annotations

import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parent.parent
_TMP = Path(tempfile.mkdtemp(prefix="klx-tests-"))

# À définir avant d'importer l'application.
os.environ["KLX_PROJECT_ROOT"] = str(ROOT)
os.environ["KLX_OUTPUT_DIR"] = str(_TMP / "outputs")
os.environ["KLX_STATE_DIR"] = str(_TMP / "state")
os.environ["KLX_IMPORT_DIR"] = str(_TMP / "imports")
os.environ["KLX_INBOX_DIR"] = str(_TMP / "inbox")
os.environ["KLX_IMPORT_INTERVAL_HOURS"] = "0"  # pas de planificateur pendant les tests
os.environ["KLX_ASSISTANT_MODEL"] = ""  # réponses IA déterministes: tests reproductibles, sans appel réseau
os.environ["KLX_STT_MODEL"] = "none"  # pas de chargement du modèle Whisper pendant les tests
os.environ.pop("KLX_REQUIRE_TOKEN", None)
sys.path.insert(0, str(ROOT / "backend"))

from fastapi.testclient import TestClient  # noqa: E402

from app import app  # noqa: E402

ROLES = ("Employee", "Manager", "Training", "Finance")
EMPLOYEE = "adriana.esteves.00279@example.invalid"
MANAGER = "adriana.ramos.01875@example.invalid"
NON_REPORT = "pedro.almeida.luar.00030@example.invalid"


def pytest_configure(config: pytest.Config) -> None:
    config.addinivalue_line("markers", "case(case_id, roles): acceptance case covered by the test")


class Api:
    """Appels authentifiés par session de démo; isolated=True par défaut (copie de test)."""

    def __init__(self, client: TestClient, tokens: dict[str, str]) -> None:
        self.client = client
        self.tokens = tokens

    def call(self, method: str, path: str, role: str, body: Any = None, isolated: bool = True, **params: Any):
        if isolated:
            params["isolated"] = "true"
        return self.client.request(
            method,
            path,
            headers={"X-Session-Token": self.tokens[role]},
            params={k: v for k, v in params.items() if v is not None},
            json=body,
        )

    def get(self, path: str, role: str, **kw: Any):
        return self.call("GET", path, role, **kw)

    def post(self, path: str, role: str, body: Any = None, **kw: Any):
        return self.call("POST", path, role, body, **kw)

    def put(self, path: str, role: str, body: Any = None, **kw: Any):
        return self.call("PUT", path, role, body, **kw)

    def ok(self, resp) -> Any:
        assert resp.status_code == 200, f"HTTP {resp.status_code}: {resp.text[:300]}"
        return resp.json()


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:  # déclenche le startup: chargement des datasets + snapshot baseline
        yield c


@pytest.fixture(scope="session")
def tokens(client: TestClient) -> dict[str, str]:
    out = {}
    for role in ROLES:
        r = client.post("/api/session", json={"role": role})
        assert r.status_code == 200
        out[role] = r.json()["token"]
    return out


@pytest.fixture()
def api(client: TestClient, tokens: dict[str, str]) -> Api:
    """Copie isolée neuve pour chaque test: aucun test ne dépend d'un autre."""
    a = Api(client, tokens)
    a.ok(a.post("/api/snapshot/isolate", "Training", isolated=False))
    return a


# --- Rapport d'exécution (AT16) -------------------------------------------------------------------

_RESULTS: list[dict[str, str]] = []


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item: pytest.Item, call: pytest.CallInfo):
    outcome = yield
    rep = outcome.get_result()
    if rep.when != "call" and not (rep.when == "setup" and rep.failed):
        return
    marker = item.get_closest_marker("case")
    case_id = marker.args[0] if marker else "-"
    roles = marker.kwargs.get("roles", "") if marker else ""
    doc = " ".join((item.obj.__doc__ or "").split())
    evidence = "; ".join(str(v) for k, v in rep.user_properties if k == "evidence")
    if rep.failed:
        result = "FAIL"
        msg = str(rep.longrepr).strip().splitlines()[-1] if rep.longrepr else ""
        evidence = f"{evidence}; {msg}" if evidence else msg
    else:
        result = "SKIP" if rep.skipped else "PASS"
    _RESULTS.append({"case": case_id, "test": item.name, "roles": roles, "result": result, "expected": doc, "evidence": evidence})


def pytest_sessionfinish(session: pytest.Session, exitstatus: int) -> None:
    if not _RESULTS:
        return
    import json

    cases = json.loads((ROOT / "tests" / "acceptance_cases.json").read_text(encoding="utf-8"))
    if not any(r["case"] in cases for r in _RESULTS):
        return  # only non-acceptance tests ran: keep the last AT01-AT17 report
    out_dir = ROOT / "tests" / "report"
    out_dir.mkdir(parents=True, exist_ok=True)
    by_case: dict[str, list[dict[str, str]]] = {}
    for r in _RESULTS:
        by_case.setdefault(r["case"], []).append(r)

    def verdict(rs: list[dict[str, str]]) -> str:
        if not rs:
            return "NOT EXECUTED"
        if any(r["result"] == "FAIL" for r in rs):
            return "FAIL"
        return "PASS" if all(r["result"] == "PASS" for r in rs) else "PARTIAL"

    passed = sum(r["result"] == "PASS" for r in _RESULTS)
    case_pass = sum(verdict(by_case.get(c, [])) == "PASS" for c in cases)
    esc = lambda t: str(t).replace("|", "\\|")  # noqa: E731
    lines = [
        "# KLX Learning Hub — Test execution report (AT01–AT17)",
        "",
        f"- Executed: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}",
        "- Specification: KLX_Learning_Hub_Functional_Design_V4.0, section 2 (Given / When / Then quoted below)",
        "- Environment: each test runs on a fresh isolated copy of the initialized baseline snapshot (FD section 4.1); "
        "baseline outputs are never edited",
        "- Reference date: 2026-12-10 unless a test changes it on its isolated copy",
        f"- Result: **{case_pass}/{len(cases)} acceptance cases passed**, {passed}/{len(_RESULTS)} automated tests passed",
        "- How to reproduce: `.venv/bin/python -m pytest tests` from the project root (this file is regenerated)",
        "",
        "## Summary",
        "",
        "| Case | Requirement | Actor / role | Result | Tests |",
        "|---|---|---|---|---|",
    ]
    for cid, c in cases.items():
        rs = by_case.get(cid, [])
        roles = sorted({x.strip() for r in rs for x in r["roles"].split(",") if x.strip()})
        ok = sum(r["result"] == "PASS" for r in rs)
        lines.append(f"| {cid} | {esc(c['title'])} | {', '.join(roles)} | **{verdict(rs)}** | {ok}/{len(rs)} |")
    for cid, c in cases.items():
        rs = sorted(by_case.get(cid, []), key=lambda r: r["test"])
        lines += ["", f"## {cid} — {c['title']}", "", f"**Result: {verdict(rs)}**", "",
                  f"- **Given:** {c['given']}", f"- **When:** {c['when']}", f"- **Then:** {c['then']}", ""]
        if rs:
            lines += ["| Test | Actor / role | Result | What it checks | Observed evidence |", "|---|---|---|---|---|"]
            for r in rs:
                lines.append(f"| `{r['test']}` | {esc(r['roles'])} | **{r['result']}** | {esc(r['expected'])} | {esc(r['evidence'])} |")
        else:
            lines.append("No automated test was executed for this case in this run.")
        if c.get("limitations"):
            lines += ["", f"*Not covered or limits:* {c['limitations']}"]
    (out_dir / "test_execution_report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
