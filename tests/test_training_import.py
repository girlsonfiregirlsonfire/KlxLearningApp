"""Weekly import of the training files: snapshot files (catalogue, IFCAM extract, ...) and period exports
(LinkedIn, Pluralsight) that add up period after period."""

from __future__ import annotations

import copy
from datetime import date
from pathlib import Path

import pandas as pd

import hr_import
from app import run_inbox_check, runtime
from conftest import ROOT
from test_hr_import import restore_imports, upload  # noqa: F401  (fixture re-used)

REF = ROOT / "data/reference"
COMP = ROOT / "data/complementary"
LI_SRC = REF / "LinkedIn_LearnerDetail_30Sep2026-31Oct2026.csv"
PS_SRC = REF / "Pluralsight_CourseSummary_202610.csv"
CAT_SRC = COMP / "Training_Catalogue.csv"
IFCAM_SRC = REF / "20261118_Extract_IFCAM - Copia.csv"


def read(path: Path, sep: str = ",") -> pd.DataFrame:
    return pd.read_csv(path, dtype=str, keep_default_na=False, encoding="utf-8-sig", sep=sep)


def apply(api, cand: dict) -> dict:
    return api.ok(api.post(f"/api/imports/{cand['candidate_id']}/apply", "Training", isolated=False))


def test_training_files_are_detected_with_their_period():
    """Each training file is recognised; provider exports read their period from the file name."""
    assert hr_import.detect_kind("LinkedIn_LearnerDetail_01Nov2026-30Nov2026.csv") == "linkedin"
    assert hr_import.detect_kind("Pluralsight_CourseSummary_202611.csv") == "pluralsight"
    assert hr_import.detect_kind("20261209_Extract_IFCAM.csv") == "ifcam"
    assert hr_import.detect_kind("Training_Catalogue_2026-12-09.csv") == "catalogue"
    assert hr_import.detect_kind("IFCAM_PIFOR_Training_List_2027.xlsx") == "pifor_list"
    assert hr_import.extract_period_from_name("LinkedIn_LearnerDetail_01Nov2026-30Nov2026.csv") == (
        date(2026, 11, 1), date(2026, 11, 30))
    assert hr_import.extract_period_from_name("Pluralsight_CourseSummary_202612.csv") == (
        date(2026, 12, 1), date(2026, 12, 31))


def test_new_linkedin_period_is_added_next_to_the_previous_one(api, tmp_path, restore_imports):
    """A new period is added: both periods are used, each record keeps its source file; an overlapping period
    is rejected because hours would be counted twice."""
    n0 = len(runtime.state.identity.activities)
    df = read(LI_SRC).head(3).copy()
    df["Content ID"] = [f"NEW-{i}" for i in range(3)]
    df["Last Viewed During Time Range (PST/PDT)"] = "2026-11-15 10:00"
    p = tmp_path / "LinkedIn_LearnerDetail_01Nov2026-30Nov2026.csv"
    df.to_csv(p, index=False)
    cand = upload(api, p)
    assert cand["status"] == "ready" and cand["period"] == "2026-11-01..2026-11-30" and cand["replaces"] is None
    assert cand["changes"]["added"] == 3 and not cand["warnings"]
    res = apply(api, cand)
    assert res["applied"]["learning_records"]["after"] == n0 + 3
    assert [f.period for f in runtime.imports.period_files("linkedin")] == [
        "2026-09-30..2026-10-31", "2026-11-01..2026-11-30"]
    assert sum(a.source_file == p.name for a in runtime.state.identity.activities) == 3
    assert any(e["action"] == "IMPORT_TRAINING_FILE"
               for e in api.ok(api.get("/api/audit", "Training", isolated=False))["items"])

    overlap = tmp_path / "LinkedIn_LearnerDetail_15Oct2026-15Nov2026.csv"
    df.assign(**{"Content ID": [f"OTHER-{i}" for i in range(3)]}).to_csv(overlap, index=False)
    bad = upload(api, overlap)
    assert bad["status"] == "rejected" and any("overlaps" in e for e in bad["errors"])


def test_replacing_a_period_that_loses_completions_waits_for_review(api, restore_imports, tmp_path):
    """A corrected file for a period already imported is compared with it; a completion that disappears is a
    warning, so the weekly check does not apply the file on its own."""
    df = read(LI_SRC)
    done = df["Completed At (PST/PDT)"].str.strip() != ""
    assert done.any()
    df.loc[done.idxmax(), ["Completed At (PST/PDT)", "Percent Completed"]] = ["", "40"]
    inbox = runtime.imports.inbox
    inbox.mkdir(parents=True, exist_ok=True)
    df.to_csv(inbox / LI_SRC.name, index=False)
    res = run_inbox_check()
    assert [r["status"] for r in res] == ["ready"]
    cand = runtime.imports.pending()[-1]
    assert cand["replaces"]["name"] == LI_SRC.name and cand["changes"]["modified"] == 1
    assert any("completed training" in w for w in cand["warnings"])


def test_pluralsight_rows_must_match_the_period_of_the_file(api, tmp_path, restore_imports):
    """Rows of October in a file named for November are rejected."""
    p = tmp_path / "Pluralsight_CourseSummary_202611.csv"
    read(PS_SRC).to_csv(p, index=False)
    cand = upload(api, p)
    assert cand["status"] == "rejected" and any("outside the period" in e for e in cand["errors"])


def test_catalogue_update_keeps_courses_edited_in_the_application(api, tmp_path, restore_imports):
    """The new catalogue file is used; a course edited in the application keeps the application version; a
    course missing from the file stays, inactive, so no assignment points to an unknown course."""
    wf = runtime.state.workflows
    saved_cat, n_audit = copy.deepcopy(wf.catalogue), len(wf.audit_log)
    try:
        _catalogue_scenario(api, tmp_path)
    finally:  # the in-app edit must not leak into the other tests
        wf = runtime.state.workflows
        wf.catalogue = saved_cat
        del wf.audit_log[n_audit:]


def _catalogue_scenario(api, tmp_path):
    wf = runtime.state.workflows
    edited = "C00002"
    api.ok(api.post("/api/catalogue", "Training", {
        "course_id": edited, "title": "Edited in the app", "category": "Compliance", "duration_hours": 1,
        "cost_eur": 0, "provider": wf.catalogue[edited]["Provider"],
        "provider_content_id": wf.catalogue[edited]["ProviderContentID"], "active": True}, isolated=False))
    df = read(CAT_SRC)
    df.loc[df["CourseID"] == "C00001", "Title"] = "New title from the file"
    df.loc[df["CourseID"] == edited, "Title"] = "File title for C00002"
    gone = df.iloc[-1]["CourseID"]
    df = df.iloc[:-1]
    df = pd.concat([df, pd.DataFrame([{**df.iloc[0].to_dict(), "CourseID": "C99999", "Title": "Brand new course"}])])
    p = tmp_path / "Training_Catalogue_2026-12-09.csv"
    df.to_csv(p, index=False)
    cand = upload(api, p)
    assert cand["status"] == "ready"
    assert (cand["changes"]["added"], cand["changes"]["removed"], cand["changes"]["modified"]) == (1, 1, 2)
    assert any("edited in the application" in w and edited in w for w in cand["warnings"])
    apply(api, cand)
    cat = runtime.state.workflows.catalogue
    assert cat["C00001"]["Title"] == "New title from the file"
    assert cat["C99999"]["Title"] == "Brand new course"
    assert cat[edited]["Title"] == "Edited in the app"
    assert gone in cat and cat[gone]["Active"] is False


def test_truncated_ifcam_extract_is_rejected(api, tmp_path, restore_imports):
    """An IFCAM extract that lost most of its rows is rejected and the extract in use stays."""
    p = tmp_path / "20261209_Extract_IFCAM.csv"
    read(IFCAM_SRC, sep=";").head(500).to_csv(p, index=False, sep=";")
    cand = upload(api, p)
    assert cand["status"] == "rejected" and any("truncated" in e for e in cand["errors"])
    assert runtime.imports.active("ifcam").name == IFCAM_SRC.name


def test_files_managed_in_the_application_are_not_imported(api, tmp_path):
    """Assignments, requests, approvals... live in the application: such a file is refused with the reason."""
    p = tmp_path / "Training_Assignments.csv"
    p.write_bytes((COMP / "Training_Assignments.csv").read_bytes())
    cand = upload(api, p)
    assert cand["status"] == "rejected" and "managed inside the application" in cand["errors"][0]
