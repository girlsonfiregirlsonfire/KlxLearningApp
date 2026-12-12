"""Weekly import of the employee files: detection, validation, comparison, apply, safety rules."""

from __future__ import annotations

import copy
import csv
import io
import shutil
from datetime import date
from pathlib import Path

import openpyxl
import pandas as pd
import pytest

import hr_import
from app import run_inbox_check, runtime
from conftest import ROOT

HR_SRC = ROOT / "data/reference/KLx360_Employee_ 18 Nov 2026 15_15.xlsx"
MOV_SRC = ROOT / "data/complementary/Employee_Movements.csv"
NEWCOMER = "test.newcomer.77777@example.invalid"


@pytest.fixture()
def restore_imports():
    """Every test starts and ends on the supplied files: the registry and the state are put back."""
    saved = copy.deepcopy(runtime.imports.data)
    yield
    runtime.imports.data = saved
    runtime.imports._save()
    runtime.reload_sources()


def hr_file(tmp_path: Path, name: str = "KLx360_Employee_ 25 Nov 2026 09_00.xlsx", keep_rows: int | None = None) -> Path:
    """Copy of the HR extract with one new person and one changed job title."""
    wb = openpyxl.load_workbook(HR_SRC)
    ws = wb["Sheet1"]
    hdr = [c.value for c in ws[1]]
    col = lambda n: hdr.index(n) + 1  # noqa: E731
    if keep_rows:
        ws.delete_rows(keep_rows + 2, ws.max_row)
    ws.cell(2, col("Job Title")).value = "Data Engineer"
    r = ws.max_row + 1
    for k, v in {"Full Name": "Test Newcomer", "Short Name": "Test Newcomer", "Employee Type": "Internal",
                 "Internal KLx": "K777777", "Organization": "KLx", "Business Unit": "LCL", "Email K Lx": NEWCOMER,
                 "Entry Date": "2026-11-20", "Is Active": True, "Role": "Consultant"}.items():
        ws.cell(r, col(k)).value = v
    out = tmp_path / name
    wb.save(out)
    return out


def upload(api, path: Path) -> dict:
    r = api.client.post("/api/imports/upload", params={"filename": path.name}, content=path.read_bytes(),
                        headers={"X-Session-Token": api.tokens["Training"]})
    assert r.status_code == 200, r.text
    return r.json()


def test_detects_kind_and_extract_date():
    """The file kind and its extract date are read from the file name."""
    assert hr_import.detect_kind("KLx360_Employee_ 25 Nov 2026 09_00.xlsx") == "hr"
    assert hr_import.detect_kind("Employee_Movements_2026-12-09.csv") == "movements"
    assert hr_import.detect_kind("Employee_Contract_History_20261209.csv") == "history"
    assert hr_import.detect_kind("random.xlsx") is None
    assert hr_import.extract_date_from_name("KLx360_Employee_ 25 Nov 2026 09_00.xlsx") == date(2026, 11, 25)
    assert hr_import.extract_date_from_name("Employee_Movements_20261209.csv") == date(2026, 12, 9)


def test_weekly_hr_file_is_compared_applied_and_traced(api, tmp_path, restore_imports):
    """A new weekly HR extract shows exactly what changed, every row is accounted for, and applying it updates
    the population, keeps the workflows and leaves an audit event; the same file again changes nothing."""
    before = runtime.state.workflows.requests.copy()
    cand = upload(api, hr_file(tmp_path))
    assert cand["status"] == "ready" and not cand["errors"]
    ch = cand["changes"]
    assert (ch["added"], ch["removed"], ch["modified"]) == (1, 0, 1)
    assert ch["modified_fields"] == {"Job Title": 1}
    assert ch["reconciliation"]["accounted"] is True

    head0 = sum(e.is_active for e in runtime.state.identity.employees.values())
    res = api.ok(api.post(f"/api/imports/{cand['candidate_id']}/apply", "Training", isolated=False))
    assert res["applied"]["active_headcount"] == {"before": head0, "after": head0 + 1}
    pid = runtime.state.identity.resolve_email(NEWCOMER)
    assert pid and runtime.state.identity.employees[pid].is_active
    assert runtime.state.workflows.requests.keys() == before.keys()  # workflows kept
    audit = [e for e in api.ok(api.get("/api/audit", "Training", isolated=False))["items"]
             if e["action"] == "IMPORT_EMPLOYEE_FILE"]
    assert audit and audit[-1]["details"]["changes"]["added"] == 1

    again = upload(api, hr_file(tmp_path, name="KLx360_Employee_ 25 Nov 2026 09_00.xlsx"))
    assert again["status"] in {"duplicate", "ready"}
    if again["status"] == "ready":  # openpyxl may write a byte-different copy: then nothing must change
        assert (again["changes"]["added"], again["changes"]["removed"], again["changes"]["modified"]) == (0, 0, 0)

    rows = list(csv.DictReader(io.StringIO(api.get("/api/imports/changes.csv", "Training", isolated=False,
                                                   id=res["applied"]["import_id"]).text.lstrip("﻿"))))
    assert {r["change"] for r in rows} == {"Added", "Modified"}


def test_truncated_hr_file_is_rejected_and_nothing_changes(api, tmp_path, restore_imports):
    """A file that lost most of its people is rejected; the file in use stays."""
    active = runtime.imports.active("hr").name
    cand = upload(api, hr_file(tmp_path, keep_rows=200))
    assert cand["status"] == "rejected"
    assert any("drop" in e for e in cand["errors"])
    assert runtime.imports.active("hr").name == active
    assert api.post(f"/api/imports/{cand['candidate_id']}/apply", "Training", isolated=False).status_code == 404


def test_older_extract_is_rejected(api, tmp_path, restore_imports):
    """An extract older than the one in use is rejected."""
    cand = upload(api, hr_file(tmp_path, name="KLx360_Employee_ 01 Nov 2026 09_00.xlsx"))
    assert cand["status"] == "rejected" and any("older" in e for e in cand["errors"])


def test_movement_history_cannot_be_rewritten(api, tmp_path, restore_imports):
    """Movements already imported cannot be changed or removed; a new movement is accepted."""
    df = pd.read_csv(MOV_SRC, dtype=str, keep_default_na=False, encoding="utf-8-sig")
    changed = df.copy()
    changed.loc[changed["MovementID"] == "M001", "EffectiveDate"] = "2026-12-03"
    p = tmp_path / "Employee_Movements_2026-12-09.csv"
    changed.to_csv(p, index=False)
    cand = upload(api, p)
    assert cand["status"] == "rejected" and any("M001" in e for e in cand["errors"])

    removed = df[df["MovementID"] != "M008"]
    removed.to_csv(p, index=False)
    assert upload(api, p)["status"] == "rejected"

    added = pd.concat([df, pd.DataFrame([{**df.iloc[1].to_dict(), "MovementID": "M100", "EffectiveDate": "2026-12-08"}])])
    added.to_csv(p, index=False)
    ok = upload(api, p)
    assert ok["status"] == "ready" and ok["changes"]["added"] == 1


def test_movements_already_in_hr_extract_are_not_applied_twice():
    """A movement effective on or before the HR extract date, or a New Joiner already in the extract, is skipped."""
    mov = pd.read_csv(MOV_SRC, dtype=str, keep_default_na=False, encoding="utf-8-sig")
    hr = pd.DataFrame([{"Email K Lx": "aurora.vale.99999@example.invalid"}])
    kept, diags = hr_import.effective_movements(mov, hr, date(2026, 11, 18))
    assert "M000" not in set(kept["MovementID"]) and len(kept) == len(mov) - 1
    assert any("already in the HR extract" in d["message"] for d in diags)
    kept2, _ = hr_import.effective_movements(mov, pd.DataFrame([{"Email K Lx": "x@y.z"}]), date(2026, 12, 2))
    assert kept2.empty  # every movement is effective on 2026-12-02, so already contained in that extract


def test_inbox_check_applies_clean_files_and_holds_the_rest(api, tmp_path, restore_imports):
    """The weekly check applies on its own only a file with no error and no warning; others wait for review."""
    inbox = runtime.imports.inbox
    inbox.mkdir(parents=True, exist_ok=True)
    shutil.copy(hr_file(tmp_path), inbox)
    res = run_inbox_check()
    assert [r["status"] for r in res] == ["applied"]
    assert runtime.state.identity.resolve_email(NEWCOMER)

    df = pd.read_csv(MOV_SRC, dtype=str, keep_default_na=False, encoding="utf-8-sig")
    df.loc[df["MovementID"] == "M001", "EffectiveDate"] = "2026-12-03"
    df.to_csv(inbox / "Employee_Movements_2026-12-09.csv", index=False)
    res = run_inbox_check()
    assert [r["status"] for r in res] == ["rejected"]
    assert not [p for p in inbox.iterdir() if p.is_file()]  # processed files leave the inbox


def test_imports_are_training_only(api):
    """Manager, Employee and Finance cannot see or upload employee files."""
    for role in ("Manager", "Employee", "Finance"):
        assert api.get("/api/imports", role, isolated=False).status_code == 403
        r = api.client.post("/api/imports/upload", params={"filename": "KLx360_Employee_x.xlsx"}, content=b"x",
                            headers={"X-Session-Token": api.tokens[role]})
        assert r.status_code == 403


def test_excel_serial_dates_are_read_as_dates(tmp_path):
    """A date column saved as Excel serial numbers is read as dates."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Sheet1"
    ws.append(["Full Name", "Entry Date"])
    ws.append(["A", 46344])  # 2026-11-18
    p = tmp_path / "KLx360_Employee_ 18 Nov 2026.xlsx"
    wb.save(p)
    df, diags = hr_import.load_frame("hr", p)
    assert pd.Timestamp(df.at[0, "Entry Date"]).date() == date(2026, 11, 18)
    assert diags and "serial" in diags[0]["message"]
