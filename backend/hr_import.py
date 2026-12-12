"""Weekly import of the source files that change over time.

Employee files : KLx360 Employee, Employee_Contract_History, Employee_Movements.
Training files : IFCAM training extract, LinkedIn learner detail, Pluralsight course summary,
                 Supplementary_Learning_Activity, Training_Catalogue, PIFOR_Course_Mapping, IFCAM_PIFOR_Training_List.

Two modes:
  - snapshot: the new file replaces the one in use (HR extract, catalogue, IFCAM extract, ...);
  - period  : provider exports that cover a period (LinkedIn, Pluralsight). A new period is added next to the
              ones already imported; a file for a period already imported replaces that period only; a file whose
              period overlaps another one is rejected (hours would be counted twice).
Files the application manages itself (assignments, requests, approvals, certifications, learning path
assignments, platform access) are not imported: in-app work is never overwritten by a file.

Flow for each new file (dropped in the inbox folder or uploaded by Training):
  1. detect  - which of the three files it is (file name) and its extract date (file name, else file time);
  2. validate - required columns, readable rows, no sudden loss of people, no rewritten movement,
               not older than the file in use; a failing file is rejected and nothing changes;
  3. compare - against the file in use: people added / removed / modified field by field, new contract
               rows, new movements; every row of the new file is accounted for (reconciliation);
  4. apply   - only on an explicit Apply, or automatically when the file has no error and no warning:
               the file is archived, becomes the active version, and the application recalculates with it
               (population, IFCAM directory, compliance, notifications), keeping every workflow.

Safety:
  - the active files are never modified; each version is archived with its SHA-256, so an import can be traced;
  - the same file imported twice is recognised and changes nothing;
  - movements already contained in the HR extract (effective on or before its extract date), and New Joiners
    whose email is already in the HR extract, are not applied again, so nobody is counted twice.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import threading
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from ifcam_sync import clean_str
from loader import load_csv_auto, load_excel_sheet, parse_date_flex

MAX_UPLOAD_BYTES = 30 * 1024 * 1024
MAX_HEADCOUNT_DROP = 0.20  # a file losing more than 20 % of its people or active people is rejected
SAMPLE_LIMIT = 300

KINDS: dict[str, dict[str, Any]] = {
    "hr": {
        "label": "KLx360 Employee",
        "frame": "df_hr",
        "extensions": {".xlsx"},
        "name_hint": "klx360employee",
        "required": ["Full Name", "Employee Type", "Internal KLx", "External KLx", "Business Unit", "Other BU",
                     "Team", "Email K Lx", "Entry Date", "Internalization Date", "Leave Date", "Role",
                     "Manager", "Manager Email", "Job Title", "Is Active"],
    },
    "history": {
        "label": "Employee_Contract_History",
        "frame": "df_hist",
        "extensions": {".csv"},
        "name_hint": "employeecontracthistory",
        "required": ["PersonReference", "SourceRow", "Full Name", "Email K Lx", "Entry Date", "Leave Date", "Is Active"],
    },
    "movements": {
        "label": "Employee_Movements",
        "frame": "df_mov",
        "extensions": {".csv"},
        "name_hint": "employeemovements",
        "required": ["MovementID", "Scenario", "EffectiveDate", "EmployeeEmailBefore", "EmployeeExternalIDBefore",
                     "BeforeJSON", "AfterJSON"],
    },
    # ---- training files
    "ifcam": {
        "group": "training",
        "label": "IFCAM training extract",
        "frame": "df_ifcam",
        "extensions": {".csv"},
        "name_hint": "extractifcam",
        "sep": ";",
        "required": ["ExternalId", "ID", "Email address", "Code", "Formation", "Session", "Start of registration",
                     "Progression %", "Date de la première complétude", "1ère complétude", "Temps passé (min)",
                     "Dernier accès"],
        "key": ["ID", "ExternalId", "Code", "Session", "Start of registration"],
        "key_required": ["Code"],
        "label_cols": ["First name", "Last Name", "Formation"],
        "max_drop": MAX_HEADCOUNT_DROP,
    },
    "linkedin": {
        "group": "training",
        "mode": "period",
        "label": "LinkedIn learner detail",
        "frame": "df_li",
        "extensions": {".csv"},
        "name_hint": "linkedinlearnerdetail",
        "required": ["Email", "Content ID", "Content Name",
                     "Hours Viewed (LinkedIn Learning and Organization Content Only)", "Percent Completed",
                     "Started (PST/PDT)", "Last Viewed During Time Range (PST/PDT)", "Completed At (PST/PDT)"],
        "key": ["Email", "Content ID"],
        "key_required": ["Email", "Content ID"],
        "label_cols": ["Name", "Content Name"],
        "max_drop": MAX_HEADCOUNT_DROP,
        "period_example": "LinkedIn_LearnerDetail_01Nov2026-30Nov2026.csv",
    },
    "pluralsight": {
        "group": "training",
        "mode": "period",
        "label": "Pluralsight course summary",
        "frame": "df_ps",
        "extensions": {".csv"},
        "name_hint": "pluralsightcoursesummary",
        "required": ["Email", "ContentId", "ContentName", "StartDate", "LastViewDate", "Year", "Month",
                     "TotalHours", "CompletionPercentage"],
        "key": ["Email", "ContentId", "Year", "Month"],
        "key_required": ["Email", "ContentId"],
        "label_cols": ["FirstName", "LastName", "ContentName"],
        "max_drop": MAX_HEADCOUNT_DROP,
        "period_example": "Pluralsight_CourseSummary_202611.csv",
    },
    "supp": {
        "group": "training",
        "label": "Supplementary_Learning_Activity",
        "frame": "df_supp",
        "extensions": {".csv"},
        "name_hint": "supplementarylearningactivity",
        "required": ["ActivityID", "EmployeeEmail", "Provider", "CourseID", "ProgressPercent", "CompletionDate",
                     "ActivityDate", "Hours"],
        "key": ["ActivityID"],
        "key_required": ["ActivityID"],
        "label_cols": ["EmployeeEmail", "CourseID"],
        "max_drop": MAX_HEADCOUNT_DROP,
    },
    "catalogue": {
        "group": "training",
        "label": "Training_Catalogue",
        "frame": "df_cat",
        "extensions": {".csv"},
        "name_hint": "trainingcatalogue",
        "required": ["CourseID", "Provider", "ProviderContentID", "Title", "Category", "DurationHours", "CostEUR",
                     "Active"],
        "key": ["CourseID"],
        "key_required": ["CourseID"],
        "label_cols": ["Title"],
        "max_drop": MAX_HEADCOUNT_DROP,
    },
    "pifor_map": {
        "group": "training",
        "label": "PIFOR_Course_Mapping",
        "frame": "df_pifor_map",
        "extensions": {".csv"},
        "name_hint": "piforcoursemapping",
        "required": ["PIFORCode", "CourseID", "ProviderContentID", "InitialDeadlineDays"],
        "key": ["PIFORCode"],
        "key_required": ["PIFORCode"],
        "label_cols": ["PIFORCode", "CourseID"],
    },
    "pifor_list": {
        "group": "training",
        "label": "IFCAM_PIFOR_Training_List",
        "frame": "df_pifor_list",
        "extensions": {".xlsx"},
        "name_hint": "ifcampifortraininglist",
        "required": ["KLx Int or Ext", "Trainings groups target", 'PIFOR training list to fullfil "annuaire"'],
        "key": ["KLx Int or Ext", "Trainings groups target"],
        "key_required": ["Trainings groups target"],
        "label_cols": ["Trainings groups target"],
    },
}
for _spec in KINDS.values():
    _spec.setdefault("group", "employee")
    _spec.setdefault("mode", "snapshot")
    _spec.setdefault("sep", ",")

# Files the application manages itself: never replaced from outside.
APP_MANAGED = {
    "trainingassignments": "Training_Assignments", "trainingrequests": "Training_Requests",
    "trainingapprovals": "Training_Approvals", "certifications": "Certifications",
    "learningpathassignments": "Learning_Path_Assignments", "platformaccess": "Platform_Access",
}

_MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
_MONTHS.update({"fev": 2, "avr": 4, "mai": 5, "juin": 6, "juil": 7, "aou": 8, "dec": 12})


def detect_kind(filename: str) -> str | None:
    flat = re.sub(r"[^a-z0-9]", "", filename.lower())
    ext = Path(filename).suffix.lower()
    for kind, spec in KINDS.items():
        if spec["name_hint"] in flat and ext in spec["extensions"]:
            return kind
    return None


def app_managed(filename: str) -> str | None:
    flat = re.sub(r"[^a-z0-9]", "", filename.lower())
    return next((label for hint, label in APP_MANAGED.items() if hint in flat), None)


def is_period(kind: str) -> bool:
    return KINDS[kind]["mode"] == "period"


def extract_period_from_name(filename: str) -> tuple[date, date] | None:
    """'..._30Sep2026-31Oct2026.csv', '..._20261101-20261130.csv', '..._2026-11-01_2026-11-30.csv' or a month
    '..._202611.csv' / '..._2026-11.csv'. Returns (first day, last day)."""
    name = Path(filename).stem
    found: list[date] = []
    for m in re.finditer(r"(?<!\d)(\d{1,2})[ _.-]*([A-Za-zéû]{3,9})[ _.-]*(20\d{2})(?!\d)", name):
        mon = _MONTHS.get(m.group(2).lower()[:3]) or _MONTHS.get(m.group(2).lower()[:4])
        try:
            if mon:
                found.append(date(int(m.group(3)), mon, int(m.group(1))))
        except ValueError:
            pass
    if not found:
        for m in re.finditer(r"(?<!\d)(20\d{2})-?(\d{2})-?(\d{2})(?!\d)", name):
            try:
                found.append(date(int(m.group(1)), int(m.group(2)), int(m.group(3))))
            except ValueError:
                pass
    if found:
        lo, hi = min(found), max(found)
        return lo, hi
    m = re.search(r"(?<!\d)(20\d{2})[-_]?(\d{2})(?!\d)", name)
    if m and 1 <= int(m.group(2)) <= 12:
        y, mo = int(m.group(1)), int(m.group(2))
        nxt = date(y + (mo == 12), mo % 12 + 1, 1)
        return date(y, mo, 1), date.fromordinal(nxt.toordinal() - 1)
    return None


def period_key(p: tuple[date, date]) -> str:
    return f"{p[0].isoformat()}..{p[1].isoformat()}"


def extract_date_from_name(filename: str) -> date | None:
    """'KLx360_Employee_ 25 Nov 2026 09_00.xlsx', '..._20261125.csv' or '..._2026-11-25.csv'."""
    name = Path(filename).stem
    m = re.search(r"(?<!\d)(\d{1,2})[ _.-]+([A-Za-zéû]{3,9})[ _.-]+(20\d{2})(?!\d)", name)
    if m:
        mon = _MONTHS.get(m.group(2).lower()[:3]) or _MONTHS.get(m.group(2).lower()[:4])
        if mon:
            try:
                return date(int(m.group(3)), mon, int(m.group(1)))
            except ValueError:
                pass
    m = re.search(r"(?<!\d)(20\d{2})[-_]?(\d{2})[-_]?(\d{2})(?!\d)", name)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            pass
    return None


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_frame(kind: str, path: Path) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    if path.suffix.lower() == ".xlsx":
        import openpyxl
        wb = openpyxl.load_workbook(path, read_only=True)
        sheet = "Sheet1" if "Sheet1" in wb.sheetnames else wb.sheetnames[0]
        wb.close()
        df, d = load_excel_sheet(path, sheet)
    else:
        df, d = load_csv_auto(path, sep=KINDS[kind]["sep"])
    df.attrs["source_file"] = path.name
    return df, d


def load_period_frames(kind: str, files: list["ActiveFile"]) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """All imported periods of a provider export, one frame; each row keeps its file and row number."""
    frames, diags = [], []
    for f in files:
        df, d = load_frame(kind, Path(f.path))
        diags.extend(d)
        if df.empty:
            continue
        df = df.copy()
        rows = df["_row_number"] if "_row_number" in df.columns else pd.Series(range(2, len(df) + 2), index=df.index)
        df["_source_file"] = f.name
        df["_source_row"] = rows.astype(int).values
        frames.append(df)
    if not frames:
        return pd.DataFrame(), diags
    return pd.concat(frames, ignore_index=True), diags


# --------------------------------------------------------------------------- normalisation & keys


def _norm(v: Any) -> str:
    s = clean_str(v)
    if not s:
        return ""
    if re.match(r"^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$", s) or re.match(r"^\d{1,2}/\d{1,2}/\d{4}$", s):
        d = parse_date_flex(s)
        return d.isoformat() if d else s
    if s.lower() in {"true", "false"}:
        return s.lower()
    try:
        f = float(s)
        return f"{f:g}"
    except ValueError:
        return s


def _blank_mask(df: pd.DataFrame) -> pd.Series:
    cols = [c for c in df.columns if not str(c).startswith("_")]
    if not cols:
        return pd.Series(True, index=df.index)
    return df[cols].apply(lambda s: s.map(lambda v: _norm(v) == "")).all(axis=1)


def _row_no(df: pd.DataFrame, idx: Any) -> int:
    if "_row_number" in df.columns:
        return int(df.at[idx, "_row_number"])
    return int(idx) + 2


def record_key(kind: str, row: pd.Series) -> str:
    if kind == "hr":
        em = clean_str(row.get("Email K Lx")).lower()
        if em:
            return em
        code = clean_str(row.get("Internal KLx")) or clean_str(row.get("External KLx"))
        return f"code:{code}" if code else ""
    if kind == "history":
        ref, src = clean_str(row.get("PersonReference")).lower(), _norm(row.get("SourceRow"))
        return f"{ref}#{src}" if ref and src else ""
    if kind == "movements":
        return clean_str(row.get("MovementID"))
    spec = KINDS[kind]
    if any(not clean_str(row.get(c)) for c in spec["key_required"]):
        return ""
    return "|".join(_norm(row.get(c)).lower() for c in spec["key"])


def _records(kind: str, df: pd.DataFrame) -> tuple[dict[str, tuple[int, dict[str, str]]], list[int], list[int], list[str]]:
    """key -> (source row, normalised values); plus blank rows, unkeyed rows and duplicate keys."""
    out: dict[str, tuple[int, dict[str, str]]] = {}
    blanks, unkeyed, dups = [], [], []
    if df.empty:
        return out, blanks, unkeyed, dups
    blank = _blank_mask(df)
    cols = [c for c in df.columns if not str(c).startswith("_")]
    for idx, r in df.iterrows():
        n = _row_no(df, idx)
        if blank[idx]:
            blanks.append(n)
            continue
        k = record_key(kind, r)
        if not k:
            unkeyed.append(n)
            continue
        if k in out:
            dups.append(k)
            continue
        out[k] = (n, {c: _norm(r.get(c)) for c in cols})
    return out, blanks, unkeyed, dups


def _is_active(vals: dict[str, str], ref: date) -> bool:
    if vals.get("Is Active") != "true":
        return False
    leave = parse_date_flex(vals.get("Leave Date"))
    entry = parse_date_flex(vals.get("Entry Date"))
    return (leave is None or leave > ref) and (entry is None or entry <= ref)


# --------------------------------------------------------------------------- compare & validate


def compare(kind: str, prev: pd.DataFrame, new: pd.DataFrame) -> dict[str, Any]:
    old_r, _, _, _ = _records(kind, prev)
    new_r, blanks, unkeyed, dups = _records(kind, new)
    added = sorted(set(new_r) - set(old_r))
    removed = sorted(set(old_r) - set(new_r))
    modified: list[str] = []
    field_counts: dict[str, int] = {}
    samples: list[dict[str, Any]] = []

    def label(vals: dict[str, str]) -> str:
        cols = KINDS[kind].get("label_cols")
        if cols:
            return " · ".join(vals[c] for c in cols if vals.get(c))
        return vals.get("Full Name") or vals.get("Scenario") or ""

    for k in added:
        if len(samples) < SAMPLE_LIMIT:
            samples.append({"key": k, "change": "Added", "row": new_r[k][0], "name": label(new_r[k][1]),
                            "field": "*", "before": "", "after": ""})
    for k in removed:
        if len(samples) < SAMPLE_LIMIT:
            samples.append({"key": k, "change": "Removed", "row": old_r[k][0], "name": label(old_r[k][1]),
                            "field": "*", "before": "", "after": ""})
    for k in sorted(set(new_r) & set(old_r)):
        o, n = old_r[k][1], new_r[k][1]
        diff_fields = [c for c in sorted(set(o) | set(n)) if o.get(c, "") != n.get(c, "")]
        if diff_fields:
            modified.append(k)
            for c in diff_fields:
                field_counts[c] = field_counts.get(c, 0) + 1
                if len(samples) < SAMPLE_LIMIT:
                    samples.append({"key": k, "change": "Modified", "row": new_r[k][0], "name": label(n),
                                    "field": c, "before": o.get(c, ""), "after": n.get(c, "")})
    total = len(new)
    return {
        "added": len(added),
        "removed": len(removed),
        "modified": len(modified),
        "unchanged": len(set(new_r) & set(old_r)) - len(modified),
        "modified_fields": dict(sorted(field_counts.items(), key=lambda x: -x[1])),
        "changed_keys": {"modified": modified[:5000], "removed": removed[:5000]},
        "samples": samples,
        "reconciliation": {
            "rows_in_file": total,
            "rows_with_key": len(new_r),
            "blank_rows": len(blanks),
            "rows_without_key": len(unkeyed),
            "duplicate_key_rows": len(dups),
            "accounted": len(new_r) + len(blanks) + len(unkeyed) + len(dups) == total,
            "rows_without_key_list": unkeyed[:50],
            "duplicate_keys": sorted(set(dups))[:50],
        },
    }


def validate(kind: str, prev: pd.DataFrame, new: pd.DataFrame, cmp: dict[str, Any], ref_date: date,
             new_extract: date | None, active_extract: date | None,
             period: tuple[date, date] | None = None) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    missing = [c for c in KINDS[kind]["required"] if c not in new.columns]
    if missing:
        errors.append(f"Missing required column(s): {', '.join(missing)}")
        return errors, warnings
    rec = cmp["reconciliation"]
    if rec["rows_with_key"] == 0:
        errors.append("The file has no usable row.")
        return errors, warnings
    if new_extract and active_extract and new_extract < active_extract:
        errors.append(f"Extract date {new_extract} is older than the file in use ({active_extract}).")
    if rec["rows_without_key"]:
        warnings.append(f"{rec['rows_without_key']} row(s) without an identifying key cannot be tracked "
                        f"(rows {rec['rows_without_key_list'][:10]}).")
    if rec["duplicate_key_rows"]:
        msg = f"{rec['duplicate_key_rows']} row(s) repeat a key already in the file ({', '.join(rec['duplicate_keys'][:5])})."
        (errors if kind == "movements" else warnings).append(msg)

    old_r, _, _, _ = _records(kind, prev)
    new_r, _, _, _ = _records(kind, new)
    if kind == "hr" and old_r:
        if len(new_r) < (1 - MAX_HEADCOUNT_DROP) * len(old_r):
            errors.append(f"People drop from {len(old_r)} to {len(new_r)} (more than {MAX_HEADCOUNT_DROP:.0%}): "
                          "the file looks truncated.")
        a_old = sum(_is_active(v, ref_date) for _, v in old_r.values())
        a_new = sum(_is_active(v, ref_date) for _, v in new_r.values())
        if a_old and a_new < (1 - MAX_HEADCOUNT_DROP) * a_old:
            errors.append(f"Active people drop from {a_old} to {a_new} (more than {MAX_HEADCOUNT_DROP:.0%}).")
        bad_dates = sum(1 for _, v in new_r.values() for c in ("Entry Date", "Leave Date", "Internalization Date")
                        if v.get(c) and parse_date_flex(v.get(c)) is None)
        if bad_dates:
            warnings.append(f"{bad_dates} date cell(s) cannot be read.")
        if cmp["removed"]:
            warnings.append(f"{cmp['removed']} person(s) are no longer in the HR extract: they will no longer be "
                            "counted. A departure should normally stay in the file with a Leave Date.")
    if kind == "movements":
        for k, (n, vals) in new_r.items():
            for c in ("BeforeJSON", "AfterJSON"):
                try:
                    if vals.get(c):
                        json.loads(vals[c])
                except ValueError:
                    errors.append(f"Movement {k} (row {n}): {c} is not valid JSON.")
            if not parse_date_flex(vals.get("EffectiveDate")):
                errors.append(f"Movement {k} (row {n}): EffectiveDate cannot be read.")
        rewritten = [k for k in set(old_r) & set(new_r)
                     if {c: old_r[k][1].get(c) for c in ("Scenario", "EffectiveDate", "AfterJSON")}
                     != {c: new_r[k][1].get(c) for c in ("Scenario", "EffectiveDate", "AfterJSON")}]
        if rewritten:
            errors.append(f"Movement(s) already imported were changed: {', '.join(sorted(rewritten)[:10])}. "
                          "A correction must be a new movement.")
        if cmp["removed"]:
            errors.append(f"{cmp['removed']} movement(s) already imported are missing from the new file.")
    if kind == "history" and cmp["removed"]:
        warnings.append(f"{cmp['removed']} contract history row(s) are no longer in the file.")
    if KINDS[kind]["group"] == "training":
        _validate_training(kind, old_r, new_r, cmp, errors, warnings, period)
    return errors, warnings


def _num(v: str | None) -> float | None:
    try:
        return float(v) if v not in (None, "") else None
    except ValueError:
        return None


def is_completed(kind: str, vals: dict[str, str]) -> bool:
    """Same completion rules as the activity ingestion (identity.ingest_activities)."""
    if kind == "ifcam":
        flag = (vals.get("1ère complétude") or "").lower()
        return bool(vals.get("Date de la première complétude")) or flag in {"1", "true", "oui", "yes"} \
            or parse_date_flex(flag) is not None
    if kind == "linkedin":
        return bool(vals.get("Completed At (PST/PDT)")) or (_num(vals.get("Percent Completed")) or 0) >= 100
    if kind == "pluralsight":
        return _num(vals.get("CompletionPercentage")) == 1.0
    if kind == "supp":
        return bool(vals.get("CompletionDate")) or (_num(vals.get("ProgressPercent")) or 0) >= 100
    return False


def _validate_training(kind: str, old_r: dict, new_r: dict, cmp: dict[str, Any], errors: list[str],
                       warnings: list[str], period: tuple[date, date] | None) -> None:
    spec = KINDS[kind]
    drop = spec.get("max_drop")
    if drop and old_r and len(new_r) < (1 - drop) * len(old_r):
        errors.append(f"Rows drop from {len(old_r)} to {len(new_r)} (more than {drop:.0%}): the file looks truncated.")
    if kind in {"ifcam", "linkedin", "pluralsight", "supp"} and old_r:
        lost = [k for k, (_, v) in old_r.items() if is_completed(kind, v)
                and (k not in new_r or not is_completed(kind, new_r[k][1]))]
        if lost:
            warnings.append(f"{len(lost)} completed training(s) are no longer completed or no longer in the file "
                            f"({', '.join(lost[:3])}): people may lose their compliance. Check before import.")
    if kind in {"catalogue", "pifor_map", "pifor_list"} and cmp["removed"]:
        warnings.append(f"{cmp['removed']} entr(y/ies) removed. Assignments or PIFOR rules may point to them: "
                        "for a course, prefer Active=False.")
    if kind == "catalogue":
        bad = sum(1 for _, v in new_r.values() if v.get("DurationHours") and (_num(v["DurationHours"]) is None
                                                                             or _num(v["DurationHours"]) < 0))
        if bad:
            warnings.append(f"{bad} course(s) have an unreadable or negative DurationHours.")
    if kind == "pluralsight":
        bad = sum(1 for _, v in new_r.values() if _num(v.get("CompletionPercentage")) is not None
                  and not 0 <= _num(v["CompletionPercentage"]) <= 1)
        if bad:
            warnings.append(f"{bad} row(s) have a CompletionPercentage outside 0..1: they will be ignored.")
        if period:
            months = {(int(_num(v.get("Year")) or 0), int(_num(v.get("Month")) or 0)) for _, v in new_r.values()}
            inside = {(y, m) for y in range(period[0].year, period[1].year + 1) for m in range(1, 13)
                      if date(y, m, 1) <= period[1] and (y, m) >= (period[0].year, period[0].month)}
            outside = sorted(months - inside)
            if outside:
                errors.append(f"Rows for month(s) {', '.join(f'{y}-{m:02d}' for y, m in outside[:5])} are outside "
                              f"the period of the file name ({period[0]} to {period[1]}).")
    if kind == "supp" and cmp["removed"]:
        warnings.append(f"{cmp['removed']} learning activit(y/ies) are no longer in the file.")


# --------------------------------------------------------------------------- movements already in the HR extract


def effective_movements(df_mov: pd.DataFrame, df_hr: pd.DataFrame, hr_extract: date | None) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """Movements still to apply on top of the HR extract (original row index kept)."""
    diags: list[dict[str, Any]] = []
    if df_mov.empty:
        return df_mov, diags
    hr_emails: set[str] = set()
    for col in ("Email K Lx", "Email", "Client Email"):
        if col in df_hr.columns:
            hr_emails |= {clean_str(v).lower() for v in df_hr[col] if clean_str(v)}
    keep = []
    for idx, mv in df_mov.iterrows():
        mv_id = clean_str(mv.get("MovementID"))
        eff = parse_date_flex(mv.get("EffectiveDate"))
        if hr_extract and eff and eff <= hr_extract:
            diags.append({"level": "info", "file": "Employee_Movements", "movement_id": mv_id,
                          "message": f"Movement {mv_id} (effective {eff}) is already contained in the HR extract of {hr_extract}: not applied again"})
            continue
        if clean_str(mv.get("Scenario")) == "New Joiner":
            try:
                after = json.loads(clean_str(mv.get("AfterJSON")) or "{}")
            except ValueError:
                after = {}
            em = clean_str(after.get("Email K Lx") if isinstance(after, dict) else "").lower()
            if em and em in hr_emails:
                diags.append({"level": "info", "file": "Employee_Movements", "movement_id": mv_id,
                              "message": f"New Joiner {mv_id} ({em}) is already in the HR extract: not added twice"})
                continue
        keep.append(idx)
    return df_mov.loc[keep], diags


# --------------------------------------------------------------------------- registry


@dataclass
class ActiveFile:
    kind: str
    path: str
    name: str
    sha256: str
    extract_date: str | None
    rows: int
    imported_at: str
    import_id: str
    period: str | None = None

    def to_dict(self) -> dict[str, Any]:
        spec = KINDS[self.kind]
        return dict(self.__dict__, label=spec["label"], group=spec["group"], mode=spec["mode"])


class ImportRegistry:
    """Active version of each source file (or each period of a provider export), pending candidates and history."""

    def __init__(self, root: Path, inbox: Path, defaults: dict[str, Path]) -> None:
        self.root = root
        self.inbox = inbox
        self.defaults = defaults
        self.file = root / "registry.json"
        self.lock = threading.RLock()
        # Optional checks that need the application state (e.g. catalogue courses edited in the application).
        self.extra_checks: Any = None
        self.data: dict[str, Any] = {"active": {}, "periods": {}, "history": [], "pending": {}}
        if self.file.exists():
            try:
                self.data = json.loads(self.file.read_text(encoding="utf-8"))
            except ValueError:
                pass
        for k in ("active", "periods", "history", "pending"):
            self.data.setdefault(k, {} if k != "history" else [])

    @classmethod
    def from_env(cls, project_root: Path, defaults: dict[str, Path]) -> "ImportRegistry":
        root = Path(os.environ.get("KLX_IMPORT_DIR", project_root / "data" / "imports"))
        inbox = Path(os.environ.get("KLX_INBOX_DIR", project_root / "data" / "inbox"))
        return cls(root, inbox, defaults)

    def _save(self) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
        os.replace(tmp, self.file)

    def period_files(self, kind: str) -> list[ActiveFile]:
        """Every imported period of a provider export (the supplied file counts as its own period), oldest first."""
        reg = {pk: ActiveFile(**a) for pk, a in self.data["periods"].get(kind, {}).items() if Path(a["path"]).exists()}
        p = self.defaults[kind]
        per = extract_period_from_name(p.name)
        if per and p.exists() and period_key(per) not in reg:
            reg[period_key(per)] = ActiveFile(kind=kind, path=str(p), name=p.name, sha256="",
                                              extract_date=per[1].isoformat(), rows=0, imported_at="",
                                              import_id="initial", period=period_key(per))
        return [reg[k] for k in sorted(reg)]

    def active_files(self, kind: str) -> list[ActiveFile]:
        return self.period_files(kind) if is_period(kind) else [self.active(kind)]

    def active(self, kind: str) -> ActiveFile:
        if is_period(kind):
            files = self.period_files(kind)
            if files:
                return files[-1]
        a = self.data["active"].get(kind)
        if a and Path(a["path"]).exists():
            return ActiveFile(**a)
        p = self.defaults[kind]
        d = extract_date_from_name(p.name)
        return ActiveFile(kind=kind, path=str(p), name=p.name, sha256="", extract_date=d.isoformat() if d else None,
                          rows=0, imported_at="", import_id="initial")

    def active_path(self, kind: str) -> Path:
        return Path(self.active(kind).path)

    def active_extract(self, kind: str) -> date | None:
        return parse_date_flex(self.active(kind).extract_date)

    # -- candidates

    def preview(self, src: Path, ref_date: date, original_name: str | None = None, actor: str = "") -> dict[str, Any]:
        """Validate and compare a new file without applying it. The file is copied to pending/."""
        name = original_name or src.name
        kind = detect_kind(name)
        digest = sha256_file(src)
        cand: dict[str, Any] = {
            "candidate_id": digest[:16], "name": name, "kind": kind, "sha256": digest,
            "received_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "received_by": actor,
            "errors": [], "warnings": [], "status": "rejected",
        }
        if kind is None:
            managed = app_managed(name)
            if managed:
                cand["errors"].append(f"{managed} is managed inside the application (assignments, requests, "
                                      "approvals, certifications...): it is not imported from a file, so work "
                                      "done in the application is never overwritten.")
            else:
                cand["errors"].append("Unknown file. Accepted: " + ", ".join(
                    f"{s['label']} ({'/'.join(sorted(s['extensions']))})" for s in KINDS.values()) + ".")
            return self._remember(cand, src)
        spec = KINDS[kind]
        cand["label"] = spec["label"]
        cand["group"] = spec["group"]
        cand["mode"] = spec["mode"]
        current = self.active_files(kind)
        if any(f.sha256 == digest or (not f.sha256 and Path(f.path).exists() and sha256_file(Path(f.path)) == digest)
               for f in current):
            cand["status"] = "duplicate"
            cand["warnings"].append("This exact file is already in use: nothing to import.")
            return self._remember(cand, src)
        period = None
        active: ActiveFile | None
        if is_period(kind):
            period = extract_period_from_name(name)
            if not period:
                cand["errors"].append(f"The period covered must be in the file name, e.g. {spec['period_example']}.")
                return self._remember(cand, src)
            pk = period_key(period)
            cand["period"] = pk
            active = next((f for f in current if f.period == pk), None)
            for f in current:
                fp = tuple(date.fromisoformat(x) for x in (f.period or "").split(".."))
                if f.period != pk and len(fp) == 2 and fp[0] <= period[1] and period[0] <= fp[1]:
                    cand["errors"].append(f"The period {period[0]} to {period[1]} overlaps the period already "
                                          f"imported from {f.name} ({fp[0]} to {fp[1]}): hours would be counted twice. "
                                          "Send a file for exactly that period to replace it, or a non-overlapping period.")
            extract = period[1]
            cand["extract_date_source"] = "period in file name"
        else:
            active = current[0]
            extract = extract_date_from_name(name) or datetime.fromtimestamp(src.stat().st_mtime).date()
            cand["extract_date_source"] = "file name" if extract_date_from_name(name) else "file time"
        cand["extract_date"] = extract.isoformat()
        try:
            new_df, _ = load_frame(kind, src)
        except Exception as exc:  # unreadable workbook / CSV
            cand["errors"].append(f"The file cannot be read: {exc}")
            return self._remember(cand, src)
        prev_df = load_frame(kind, Path(active.path))[0] if active else pd.DataFrame()
        cmp = compare(kind, prev_df, new_df)
        # "older than the file in use" only when both dates come from the file names (a copied file keeps any time)
        older_ref = extract_date_from_name(active.name) if (active and not is_period(kind)) else None
        errors, warnings = validate(kind, prev_df, new_df, cmp, ref_date,
                                    extract_date_from_name(name), older_ref, period)
        errors = cand["errors"] + errors
        if self.extra_checks:
            warnings = warnings + list(self.extra_checks(kind, cmp))
        cand.update(errors=errors, warnings=warnings, rows=len(new_df), changes=cmp,
                    replaces={"name": active.name, "extract_date": active.extract_date} if active else None)
        cand["status"] = "rejected" if errors else "ready"
        return self._remember(cand, src)

    def _remember(self, cand: dict[str, Any], src: Path) -> dict[str, Any]:
        with self.lock:
            if cand["status"] == "ready":
                dest = self.root / "pending" / cand["candidate_id"]
                dest.mkdir(parents=True, exist_ok=True)
                target = dest / cand["name"]
                if src.resolve() != target.resolve():
                    shutil.copy2(src, target)
                cand["path"] = str(target)
                self.data["pending"][cand["candidate_id"]] = cand
            else:
                self.data["history"].append({k: v for k, v in cand.items() if k != "changes"}
                                            | {"changes_summary": _summary(cand.get("changes"))})
            self._save()
        return cand

    def pending(self) -> list[dict[str, Any]]:
        return list(self.data["pending"].values())

    def apply(self, candidate_id: str, actor: str) -> dict[str, Any]:
        with self.lock:
            cand = self.data["pending"].get(candidate_id)
            if not cand:
                raise KeyError(candidate_id)
            kind = cand["kind"]
            import_id = f"{(cand.get('extract_date') or 'nodate')}_{kind}_{candidate_id[:8]}"
            dest = self.root / "archive" / import_id
            dest.mkdir(parents=True, exist_ok=True)
            final = dest / cand["name"]
            shutil.move(cand["path"], final)
            shutil.rmtree(Path(cand["path"]).parent, ignore_errors=True)
            now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            pk = cand.get("period")
            if pk:
                prev_f = next((f for f in self.period_files(kind) if f.period == pk), None)
                previous = prev_f.to_dict() if prev_f else None
            else:
                previous = self.active(kind).to_dict()
            new_active = ActiveFile(
                kind=kind, path=str(final), name=cand["name"], sha256=cand["sha256"],
                extract_date=cand.get("extract_date"), rows=cand.get("rows", 0), imported_at=now, import_id=import_id,
                period=pk,
            ).__dict__
            if pk:
                self.data["periods"].setdefault(kind, {})[pk] = new_active
            else:
                self.data["active"][kind] = new_active
            del self.data["pending"][candidate_id]
            entry = {k: v for k, v in cand.items() if k not in {"changes", "path"}} | {
                "status": "applied", "import_id": import_id, "applied_at": now, "applied_by": actor,
                "previous": {"name": previous["name"], "extract_date": previous["extract_date"]} if previous else None,
                "changes_summary": _summary(cand.get("changes")),
            }
            (dest / "report.json").write_text(json.dumps(cand | {"status": "applied", "applied_by": actor,
                                                                 "applied_at": now}, ensure_ascii=False, indent=1,
                                                         default=str), encoding="utf-8")
            self.data["history"].append(entry)
            self._save()
            return entry

    def discard(self, candidate_id: str, actor: str) -> None:
        with self.lock:
            cand = self.data["pending"].pop(candidate_id, None)
            if cand:
                shutil.rmtree(Path(cand["path"]).parent, ignore_errors=True)
                self.data["history"].append({k: v for k, v in cand.items() if k not in {"changes", "path"}}
                                            | {"status": "discarded", "discarded_by": actor,
                                               "changes_summary": _summary(cand.get("changes"))})
                self._save()

    def report(self, import_id: str) -> dict[str, Any] | None:
        p = self.root / "archive" / import_id / "report.json"
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None

    # -- inbox

    def scan_inbox(self, ref_date: date, actor: str = "scheduler") -> list[dict[str, Any]]:
        """Preview every file in the inbox; processed files move to inbox/processed/."""
        out: list[dict[str, Any]] = []
        if not self.inbox.exists():
            return out
        done = self.inbox / "processed"
        for f in sorted(p for p in self.inbox.iterdir() if p.is_file() and not p.name.startswith((".", "~$"))):
            cand = self.preview(f, ref_date, actor=actor)
            done.mkdir(parents=True, exist_ok=True)
            stamp = datetime.now().strftime("%Y%m%d%H%M%S")
            shutil.move(str(f), done / f"{stamp}_{f.name}")
            out.append(cand)
        return out


def _summary(cmp: dict[str, Any] | None) -> dict[str, Any] | None:
    if not cmp:
        return None
    return {k: cmp[k] for k in ("added", "removed", "modified", "unchanged")} | {
        "accounted": cmp["reconciliation"]["accounted"], "rows_in_file": cmp["reconciliation"]["rows_in_file"]}


CATALOGUE_APP_ACTIONS = {"CREATE_CATALOGUE", "UPDATE_CATALOGUE", "DEACTIVATE_CATALOGUE"}


def merge_catalogue(from_file: dict[str, dict[str, Any]], current: dict[str, dict[str, Any]],
                    edited_in_app: set[str]) -> dict[str, dict[str, Any]]:
    """New catalogue after a Training_Catalogue import: the file is the base; a course created or edited in the
    application keeps its application version; a course missing from the new file is kept but made inactive,
    so no assignment points to an unknown course."""
    out = {cid: dict(c) for cid, c in from_file.items()}
    for cid, c in current.items():
        if cid in edited_in_app:
            out[cid] = dict(c)
        elif cid not in out:
            out[cid] = dict(c) | {"Active": False}
    return out


def auto_apply_allowed(cand: dict[str, Any]) -> bool:
    """The scheduler applies a file on its own only if it has no error and no warning."""
    return cand.get("status") == "ready" and not cand.get("errors") and not cand.get("warnings")
