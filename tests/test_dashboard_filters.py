"""Dashboard column filters (Manager and Training): possible values stay inside the role scope, and the KPIs,
the employee list and the CSV export use the same filters."""

from __future__ import annotations

import csv
import io
import json

from app import runtime


def options(api, role: str) -> dict:
    return api.ok(api.get("/api/dashboard/filters", role, isolated=False))


def col(opts: dict, key: str) -> list[dict]:
    return next(c for c in opts["columns"] if c["key"] == key)["values"]


def test_filter_values_are_limited_to_the_role_scope(api):
    """Training sees every value of the company; a Manager only sees values of their direct reports."""
    tr, mg = options(api, "Training"), options(api, "Manager")
    assert {c["key"] for c in tr["columns"]} == {"bu", "team", "employee_type", "role", "job_title", "manager"}
    assert sum(v["count"] for v in col(tr, "team")) == tr["people"]
    people = api.ok(api.get("/api/people", "Manager", isolated=False))["items"]
    assert mg["people"] == len(people) and mg["people"] < tr["people"]
    assert {v["value"] for v in col(mg, "team")} == {p["team"] or "Not set" for p in people}
    assert len(col(mg, "manager")) == 1  # every direct report has this manager


def test_kpis_people_and_export_use_the_same_filters(api):
    """Filtering on a team and a job title gives the same people in the KPIs, the list and the CSV export."""
    tr = options(api, "Training")
    team = next(v["value"] for v in col(tr, "team") if v["value"] != "Not set")
    f = json.dumps({"team": [team]})
    people = api.ok(api.get("/api/people", "Training", isolated=False, filters=f))["items"]
    assert people and all(p["team"] == team for p in people)
    k = api.ok(api.get("/api/kpis", "Training", isolated=False, filters=f))
    active = sum(1 for p in people if runtime.state.identity.employees[p["person_id"]].is_active)
    assert k["active_headcount"] == active and k["scope"]["filters"] == {"team": [team]}
    rows = list(csv.DictReader(io.StringIO(
        api.get("/api/export/compliance.csv", "Training", isolated=False, filters=f).text.lstrip("﻿"))))
    assert {r["person_id"] for r in rows} == {p["person_id"] for p in people}

    # values of one column are OR-ed, columns are AND-ed
    titles = sorted({p["job_title"] for p in people if p["job_title"]})[:2]
    both = json.dumps({"team": [team], "job_title": titles})
    narrowed = api.ok(api.get("/api/people", "Training", isolated=False, filters=both))["items"]
    assert {p["person_id"] for p in narrowed} == {p["person_id"] for p in people if p["job_title"] in titles}


def test_manager_filters_cannot_widen_the_scope(api):
    """A Manager filtering on another manager's team gets nothing outside their own reports."""
    tr, mg = options(api, "Training"), options(api, "Manager")
    own = {v["value"] for v in col(mg, "team")}
    other = next(v["value"] for v in col(tr, "team") if v["value"] not in own)
    f = json.dumps({"team": [other]})
    assert api.ok(api.get("/api/people", "Manager", isolated=False, filters=f))["items"] == []
    assert api.ok(api.get("/api/kpis", "Manager", isolated=False, filters=f))["active_headcount"] == 0


def test_bad_filters_and_roles_are_refused(api):
    """Unknown columns and malformed JSON are refused; Employee and Finance have no column filters."""
    assert api.get("/api/kpis", "Training", isolated=False, filters='{"salary": ["x"]}').status_code == 400
    assert api.get("/api/people", "Training", isolated=False, filters="not json").status_code == 400
    for role in ("Employee", "Finance"):
        assert api.get("/api/dashboard/filters", role, isolated=False).status_code == 403
