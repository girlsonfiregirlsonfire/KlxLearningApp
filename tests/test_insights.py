"""Mobility paths, audit simulator, compliance weather, org chart and the multilingual assistant."""

from __future__ import annotations

import pytest

from assistant_context import _numbers, extract_answer
from conftest import EMPLOYEE, MANAGER
from lang_detect import detect_language

# --- Parcours de mobilité -------------------------------------------------------------------------


def test_mobility_new_joiner_needs_every_pifor_training(api):
    """A new joiner has no former profile: every training of the new profile is a new requirement."""
    data = api.ok(api.get("/api/mobility", "Training"))
    joiner = next(c for c in data["items"] if c["scenario"] == "New Joiner")
    assert joiner["before"] is None
    assert joiner["new_requirements"] == joiner["pifor_after"] and joiner["pifor_after"]
    assert all(c["is_new_requirement"] for c in joiner["courses"])
    assert joiner["readiness_percent"] == 0.0


def test_mobility_internalization_adds_internal_requirements(api):
    """External -> internal: the internal PIFOR group adds trainings the external one did not require."""
    data = api.ok(api.get("/api/mobility", "Training"))
    case = next(c for c in data["items"] if c["scenario"] == "Internalization")
    assert case["before"]["Employee Type"] == "External" and case["after"]["Employee Type"] == "Internal"
    assert case["new_requirements"], "internal profile must add PIFOR codes"
    assert set(case["new_requirements"]) <= set(case["pifor_after"])
    assert not set(case["new_requirements"]) & set(case["pifor_before"])


def test_mobility_departures_are_not_listed(api):
    data = api.ok(api.get("/api/mobility", "Training"))
    assert not any(c["scenario"] in {"Departure", "Unchanged"} for c in data["items"])


def test_mobility_scope_by_role(api):
    """Manager sees only people moving to them or their reports; Employee only self; Finance nothing."""
    mgr = api.ok(api.get("/api/mobility", "Manager"))
    assert mgr["count"] >= 1
    assert all(c["new_manager_email"] == MANAGER or c["person_id"] for c in mgr["items"])
    emp = api.ok(api.get("/api/mobility", "Employee"))
    assert all(c["email"] == EMPLOYEE for c in emp["items"])
    assert api.get("/api/mobility", "Finance").status_code == 403


def test_arrival_kit_assigns_missing_trainings(api):
    """Training sends the kit: one mandatory assignment per missing training, then nothing left to send."""
    data = api.ok(api.get("/api/mobility", "Training"))
    case = next(c for c in data["items"] if c["scenario"] == "New Joiner")
    missing = [c["course_id"] for c in case["courses"] if c["status"] == "missing" and c["active_in_catalogue"]]
    res = api.ok(api.post("/api/mobility/arrival-kit", "Training", {"movement_id": case["movement_id"]}))
    assert res["created_count"] == len(missing) and not res["errors"]
    assert all(a["Type"] == "Mandatory" and a["TargetDate"] for a in res["created"])
    again = api.ok(api.get("/api/mobility", "Training"))
    after = next(c for c in again["items"] if c["movement_id"] == case["movement_id"])
    assert after["missing_count"] == 0
    assert api.post("/api/mobility/arrival-kit", "Employee", {"movement_id": case["movement_id"]}).status_code == 403


# --- Simulateur d'audit ---------------------------------------------------------------------------


def test_audit_simulation_is_reproducible_and_traced(api):
    """Same draw number = same sample and score; the run is written to the audit trail."""
    a = api.ok(api.post("/api/audit-sim", "Training", {"sample_size": 20, "seed": 7}))
    b = api.ok(api.post("/api/audit-sim", "Training", {"sample_size": 20, "seed": 7}))
    assert [p["person_id"] for p in a["people"]] == [p["person_id"] for p in b["people"]]
    assert a["score"] == b["score"] and a["sample_size"] == 20
    assert sum(a["tally"].values()) == a["obligations_checked"]
    assert a["grade"] in {"A", "B", "C", "D"}
    audit = api.ok(api.get("/api/audit", "Training"))
    assert any(e.get("Action") == "AUDIT_SIMULATION" or e.get("action") == "AUDIT_SIMULATION" for e in audit.get("items", audit.get("events", [])))


def test_audit_simulation_overdue_is_critical(api):
    res = api.ok(api.post("/api/audit-sim", "Training", {"sample_size": 25, "seed": 42}))
    for p in res["people"]:
        for o in p["obligations"]:
            if o["kind"] == "training" and o["compliance_status"] == "Non-Compliant" and o["training_status"] != "Completed":
                assert o["verdict"] == "gap" and o["issue"].startswith("Overdue")


def test_audit_simulation_scope(api):
    """Manager audits only direct reports; Employee and Finance cannot run it."""
    res = api.ok(api.post("/api/audit-sim", "Manager", {"sample_size": 200, "seed": 1}))
    team = api.ok(api.get("/api/people", "Manager"))
    assert {p["email"] for p in res["people"]} <= {p["email"] for p in team["items"]}
    assert api.post("/api/audit-sim", "Employee", {}).status_code == 403
    assert api.post("/api/audit-sim", "Finance", {}).status_code == 403


def test_audit_pack_csv(api):
    r = api.get("/api/audit-sim/pack.csv", "Training", seed=3, sample_size=5)
    assert r.status_code == 200
    lines = r.content.decode("utf-8-sig").strip().splitlines()
    assert lines[0].startswith("full_name,email") and len(lines) > 1


# --- Météo de conformité --------------------------------------------------------------------------


def test_forecast_shapes_and_scope(api):
    tr = api.ok(api.get("/api/forecast", "Training", weeks=4))
    assert tr["group_by"] == "team" and tr["overall"] and len(tr["overall"]["forecast"]) == 4
    g = tr["overall"]
    assert g["final_weather"] in {"sunny", "partly", "rain", "storm"}
    # Une projection ne peut que baisser: chaque échéance manquée retire de la conformité.
    rates = [w["projected_rate"] for w in g["forecast"]]
    assert rates == sorted(rates, reverse=True) and rates[0] <= g["current_rate"]
    mgr = api.ok(api.get("/api/forecast", "Manager"))
    team = api.ok(api.get("/api/people", "Manager"))
    assert sum(x["people"] for x in mgr["groups"]) <= team["count"]
    emp = api.ok(api.get("/api/forecast", "Employee"))
    assert len(emp["groups"]) <= 1
    assert api.get("/api/forecast", "Finance").status_code == 403
    assert api.get("/api/forecast", "Training", group_by="person").status_code == 400


# --- Organigramme ---------------------------------------------------------------------------------


def test_org_chart_chain_reports_and_gender(api):
    emp = api.ok(api.get("/api/org-chart", "Employee"))
    assert emp["me"] and emp["focus"]["email"] == EMPLOYEE
    assert emp["chain"] and emp["chain"][-1]["email"] == MANAGER
    assert emp["focus"]["gender"] in {"Female", "Male"}
    mgr = api.ok(api.get("/api/org-chart", "Manager"))
    assert mgr["reports_total"] == len(mgr["reports"]) > 0


def test_org_chart_hides_status_outside_scope(api):
    """Directory data is visible to everyone; the compliance status only inside the RBAC scope."""
    emp = api.ok(api.get("/api/org-chart", "Employee", email=MANAGER))
    assert emp["focus"]["status"] is None
    assert all(r["status"] is None for r in emp["reports"] if r["email"] != EMPLOYEE)
    mgr = api.ok(api.get("/api/org-chart", "Manager"))
    assert all(r["status"] for r in mgr["reports"])
    fin = api.ok(api.get("/api/org-chart", "Finance", email=MANAGER))
    assert fin["focus"]["status"] is None


def test_org_search(api):
    items = api.ok(api.get("/api/org-chart/search", "Employee", q="ramos"))["items"]
    assert any(i["email"] == MANAGER for i in items)


# --- Assistant multilingue ------------------------------------------------------------------------


@pytest.mark.parametrize("text,lang", [
    ("chnowa el formations elli lazem na3mlhom?", "ar-TN"),
    ("شنوة الفورماسيونات اللي لازمني نعملهم؟", "ar-TN"),
    ("ما هي التدريبات الإلزامية المتبقية؟", "ar"),
    ("Quel est mon statut de conformité ?", "fr"),
    ("What is my team compliance rate?", "en"),
    ("Você pode me ajudar com os treinamentos?", "pt-BR"),
    ("Quais são as formações obrigatórias da minha equipa?", "pt-PT"),
])
def test_language_detection(text, lang):
    assert detect_language(text) == lang


def test_arabizi_digits_are_not_numbers():
    """'a7wel', '3lech', '9a3ed' must not be read as figures by the anti-hallucination check."""
    assert _numbers("a7wel 3lech 9a3ed: 12 formations, 45.5%") == {12.0, 45.5}


def test_extract_answer_keeps_only_tagged_reply():
    assert extract_answer("thinking 1-3 sentences\n<answer>Deadline mte3ek 2026-12-15.</answer>") == "Deadline mte3ek 2026-12-15."
    assert extract_answer("plain answer") == "plain answer"


def test_ai_answer_reports_language(api):
    res = api.ok(api.post("/api/ai/ask", "Employee", {"question": "chnowa el deadline mte3i?"}))
    assert res["language"] == "ar-TN"


# --- Messages vocaux ------------------------------------------------------------------------------


def _wav(seconds: float = 1.0) -> bytes:
    import io
    import math
    import struct
    import wave

    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(b"".join(struct.pack("<h", int(8000 * math.sin(2 * math.pi * 220 * i / 16000))) for i in range(int(16000 * seconds))))
    return buf.getvalue()


def test_voice_audio_is_decoded_to_16k_mono():
    import speech

    audio = speech.decode(_wav(1.5))
    assert abs(len(audio) - 24000) < 400 and audio.dtype.name == "float32"


def test_quiet_voice_is_amplified_but_noise_is_capped():
    """A quiet recording is brought to the target level; the gain is capped so near-silence stays quiet."""
    import numpy as np
    import speech

    quiet = speech.decode(_wav(1.0)) * 0.2  # pic ~0.05: gain ~18, sous le plafond
    assert abs(float(np.abs(speech.normalize(quiet)).max()) - speech.TARGET_PEAK) < 0.01
    hiss = np.full(1600, 0.001, dtype=np.float32)
    assert float(np.abs(speech.normalize(hiss)).max()) <= 0.001 * speech.MAX_GAIN + 1e-6


def test_voice_endpoint_rules(api):
    """Finance is refused; with speech turned off the server says so; an empty body is rejected."""
    assert api.client.post("/api/ai/voice", content=_wav(), headers={"X-Session-Token": api.tokens["Finance"], "Content-Type": "audio/wav"}).status_code == 403
    r = api.client.post("/api/ai/voice", content=_wav(), headers={"X-Session-Token": api.tokens["Employee"], "Content-Type": "audio/wav"})
    assert r.status_code == 503 and "turned off" in r.json()["detail"]
