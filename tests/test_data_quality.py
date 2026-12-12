"""Data-quality pipeline used by the AI context: the safety rules that keep suggestions out of the calculations."""

from __future__ import annotations

from datetime import date

import pandas as pd

import data_quality as dq
from app import _dq_report, runtime


def _raw():
    return runtime._raw_cache or runtime._load_all_sources()


def _rules() -> dict[str, dq.RuleResult]:
    return {r.rule_id: r for r in _dq_report()["rules"]}


def test_report_never_modifies_source_frames(client):
    """Building the report works on copies: every source frame is identical afterwards."""
    raw = _raw()
    before = {k: v.copy(deep=True) for k, v in raw.items() if isinstance(v, pd.DataFrame)}
    dq.build_report(raw, date(2026, 12, 10))
    for k, df in before.items():
        assert raw[k].equals(df), k


def test_calculations_unchanged_by_data_quality(api):
    """KPIs and the IFCAM summary are identical before and after the report is built."""
    k0 = api.ok(api.get("/api/kpis", "Training"))
    i0 = api.ok(api.get("/api/ifcam/summary", "Training", isolated=False))
    dq.build_report(_raw(), date(2026, 12, 10))
    assert api.ok(api.get("/api/kpis", "Training")) == k0
    assert api.ok(api.get("/api/ifcam/summary", "Training", isolated=False)) == i0


def test_rules_are_validated_and_protected_fields_untouched(client):
    """Active rules reach the backtest precision; rejected rules propose nothing; protected fields never get a rule."""
    rep = _dq_report()
    assert rep["policy"]["applied_to_calculations"] is False
    protected = {(p["dataset"], p["column"]) for p in rep["protected"]}
    assert ("df_ifcam", "Temps passé (min)") in protected
    for r in rep["rules"]:
        assert (r.dataset, r.column) not in protected, r.rule_id
        if r.status == "active":
            assert r.precision >= dq.MIN_PRECISION, r.rule_id
        else:
            assert not r.suggestions, r.rule_id
    # Contract history holds earlier contracts: its entry dates do not match the current one.
    assert _rules()["HR_ENTRY_FROM_HISTORY"].status == "rejected"


def test_bu_suggestion_does_not_change_primary_bu(client):
    """FD 3.6: a person with a missing primary BU stays in the Unknown bucket even when a BU is suggested."""
    items = _rules()["HR_BU_FROM_OTHER_BU"].suggestions
    assert items
    st = runtime._require_state(isolated=False)
    for it in items[:50]:
        pid = st.identity.resolve_email(it.record)
        if pid:
            assert st.identity.employees[pid].primary_bu == ""


def test_manager_never_suggested_as_self(client):
    """Nobody is proposed as their own manager."""
    assert all(s.suggested != s.record for s in _rules()["HR_MANAGER_FROM_TEAM"].suggestions)


def test_blank_hr_rows_are_not_people(client):
    """Fully blank HR rows no longer create employee records; the skip is reported as a diagnostic."""
    st = runtime._require_state(isolated=False)
    assert all(e.full_name or e.primary_email for e in st.identity.employees.values())
    assert any("fully blank HR row" in d.get("message", "") for d in st.identity.diagnostics)


def test_data_quality_page_is_not_exposed(api):
    """The data-quality report is not a page of the application: it only feeds the AI context."""
    for role in ("Training", "Manager", "Employee", "Finance"):
        assert api.get("/api/data-quality", role, isolated=False).status_code == 404
