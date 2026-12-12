"""Data-quality pipeline: the safety rules that keep suggestions out of the calculations."""

from __future__ import annotations

import csv
import io
from datetime import date

import pandas as pd

import data_quality as dq
from app import runtime


def _raw():
    return runtime._raw_cache or runtime._load_all_sources()


def _csv(text: str) -> list[dict[str, str]]:
    return list(csv.DictReader(io.StringIO(text.lstrip("﻿"))))


def test_report_never_modifies_source_frames(client):
    """Building the report works on copies: every source frame is identical afterwards."""
    raw = _raw()
    before = {k: v.copy(deep=True) for k, v in raw.items() if isinstance(v, pd.DataFrame)}
    dq.build_report(raw, date(2026, 12, 10))
    for k, df in before.items():
        assert raw[k].equals(df), k


def test_calculations_unchanged_by_data_quality(api):
    """KPIs and the IFCAM summary are identical before and after the data-quality endpoints run."""
    k0 = api.ok(api.get("/api/kpis", "Training"))
    i0 = api.ok(api.get("/api/ifcam/summary", "Training", isolated=False))
    api.ok(api.get("/api/data-quality", "Training", isolated=False))
    api.get("/api/data-quality/export/cleaned.csv", "Training", isolated=False, dataset="df_hr")
    assert api.ok(api.get("/api/kpis", "Training")) == k0
    assert api.ok(api.get("/api/ifcam/summary", "Training", isolated=False)) == i0


def test_rules_are_validated_and_protected_fields_untouched(api):
    """Active rules reach the backtest precision; rejected rules propose nothing; protected fields never get a rule."""
    j = api.ok(api.get("/api/data-quality", "Training", isolated=False))
    assert j["policy"]["applied_to_calculations"] is False
    protected = {(p["dataset"], p["column"]) for p in j["protected"]}
    assert ("df_ifcam", "Temps passé (min)") in protected
    for r in j["rules"]:
        assert (r["dataset"], r["column"]) not in protected, r["rule_id"]
        if r["status"] == "active":
            assert r["backtest"]["precision"] >= dq.MIN_PRECISION, r["rule_id"]
        else:
            assert r["suggestion_count"] == 0, r["rule_id"]
    by_id = {r["rule_id"]: r for r in j["rules"]}
    # Contract history holds earlier contracts: its entry dates do not match the current one.
    assert by_id["HR_ENTRY_FROM_HISTORY"]["status"] == "rejected"


def test_bu_suggestion_does_not_change_primary_bu(api):
    """FD 3.6: a person with a missing primary BU stays in the Unknown bucket even when a BU is suggested."""
    items = api.ok(api.get("/api/data-quality/suggestions", "Training", isolated=False, rule_id="HR_BU_FROM_OTHER_BU", limit=5000))["items"]
    assert items
    st = runtime._require_state(isolated=False)
    for it in items[:50]:
        pid = st.identity.resolve_email(it["record"])
        if pid:
            assert st.identity.employees[pid].primary_bu == ""


def test_manager_never_suggested_as_self(api):
    """Nobody is proposed as their own manager."""
    items = api.ok(api.get("/api/data-quality/suggestions", "Training", isolated=False, rule_id="HR_MANAGER_FROM_TEAM", limit=5000))["items"]
    assert all(i["suggested"] != i["record"] for i in items)


def test_cleaned_export_keeps_originals_and_separates_suggestions(api):
    """Cleaned HR copy: blank rows dropped, empty cells stay empty, suggestions only in __suggested columns."""
    r = api.get("/api/data-quality/export/cleaned.csv", "Training", isolated=False, dataset="df_hr")
    assert r.status_code == 200
    rows = _csv(r.text)
    hr = _raw()["df_hr"]
    blank = hr.drop(columns="_row_number").apply(dq._empty_mask).all(axis=1)
    assert len(rows) == int((~blank).sum())
    sug = [x for x in rows if x["Business Unit__suggested"]]
    assert sug and all(x["Business Unit"] == "" for x in sug)


def test_blank_hr_rows_are_not_people(client):
    """Fully blank HR rows no longer create employee records; the skip is reported as a diagnostic."""
    st = runtime._require_state(isolated=False)
    assert all(e.full_name or e.primary_email for e in st.identity.employees.values())
    assert any("fully blank HR row" in d.get("message", "") for d in st.identity.diagnostics)


def test_data_quality_is_training_only(api):
    """Manager, Employee and Finance cannot read the data-quality report or exports."""
    for role in ("Manager", "Employee", "Finance"):
        assert api.get("/api/data-quality", role, isolated=False).status_code == 403
        assert api.get("/api/data-quality/export/suggestions.csv", role, isolated=False).status_code == 403


def test_features_have_no_sensitive_attributes(api):
    """The feature table is built from resolved data only, without birth date, gender or nationality."""
    r = api.get("/api/data-quality/export/features.csv", "Training", isolated=False)
    rows = _csv(r.text)
    assert rows
    cols = set(rows[0])
    assert not cols & {"Date Of Birth", "Gender", "Nationality", "age", "gender"}
    assert {"tenure_years", "observed_hours", "activities_missing_hours", "compliance_status"} <= cols
