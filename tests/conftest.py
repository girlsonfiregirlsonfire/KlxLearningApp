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
os.environ["KLX_ASSISTANT_MODEL"] = ""  # réponses IA déterministes: tests reproductibles, sans appel réseau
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
    out_dir = ROOT / "tests" / "report"
    out_dir.mkdir(parents=True, exist_ok=True)
    passed = sum(r["result"] == "PASS" for r in _RESULTS)
    cases = sorted({r["case"] for r in _RESULTS})
    lines = [
        "# KLX Learning Hub — Test execution report",
        "",
        f"- Executed: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}",
        "- Environment: isolated copy of the initialized baseline snapshot for every test (FD section 4.1)",
        "- Reference date: 2026-12-10 unless a test changes it on its isolated copy",
        f"- Result: **{passed}/{len(_RESULTS)} tests passed**, covering {len(cases)} acceptance cases ({', '.join(cases)})",
        "",
        "Generated by `pytest` (tests/conftest.py). Failures are reported as they occurred.",
        "",
        "| Case | Test | Actor / role | Result | Expected outcome | Observed evidence |",
        "|---|---|---|---|---|---|",
    ]
    for r in sorted(_RESULTS, key=lambda r: (r["case"], r["test"])):
        cells = [r["case"], f"`{r['test']}`", r["roles"], f"**{r['result']}**", r["expected"], r["evidence"]]
        lines.append("| " + " | ".join(c.replace("|", "\\|") for c in cells) + " |")
    (out_dir / "test_execution_report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
