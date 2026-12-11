from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path
from typing import Any

import openpyxl
import pandas as pd


def parse_date_flex(val: Any) -> date | None:
    if val is None or pd.isna(val):
        return None
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    s = str(val).strip()
    if not s or s.lower() in {"nan", "nat", "none", "null"}:
        return None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%Y-%m-%d %H:%M:%S", "%d/%m/%Y %H:%M:%S", "%m/%d/%Y"):
        try:
            return datetime.strptime(s[:19], fmt).date()
        except ValueError:
            continue
    dt = pd.to_datetime(s, errors="coerce", dayfirst=True)
    if pd.isna(dt):
        return None
    return dt.date()


def format_date_ifcam(d: date | None) -> str:
    return d.strftime("%d/%m/%Y") if d else ""


def parse_bool_flex(val: Any) -> bool:
    if isinstance(val, bool):
        return val
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return False
    s = str(val).strip().lower()
    return s in {"true", "1", "yes", "oui", "y"}


def read_ifcam_spec_columns(spec_xlsx_path: Path) -> list[str]:
    wb = openpyxl.load_workbook(spec_xlsx_path, data_only=True)
    ws = wb["Utilisateurs"] if "Utilisateurs" in wb.sheetnames else wb.active
    cols = [ws.cell(1, c).value for c in range(2, 30)]  # B (2) à AC (29)
    return [str(c).strip() for c in cols if c is not None]


def load_csv_auto(csv_path: Path, sep: str | None = None) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    diagnostics: list[dict[str, Any]] = []
    if not csv_path.exists():
        diagnostics.append({"file": csv_path.name, "level": "error", "message": "File missing"})
        return pd.DataFrame(), diagnostics
    df = pd.read_csv(
        csv_path,
        sep=sep,
        engine="python" if sep is None else "c",
        encoding="utf-8-sig",
        dtype=str,
        keep_default_na=False,
    )
    # Nettoie d'éventuelles colonnes vides trailing issues du CSV
    cleaned_cols = [c for c in df.columns if not str(c).startswith("Unnamed:") and str(c).strip() != ""]
    if len(cleaned_cols) < len(df.columns):
        diagnostics.append({
            "file": csv_path.name,
            "level": "info",
            "message": f"Ignored {len(df.columns) - len(cleaned_cols)} trailing unnamed/empty column(s)",
        })
    return df[cleaned_cols], diagnostics


def load_excel_sheet(xlsx_path: Path, sheet_name: str | None = None) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    diagnostics: list[dict[str, Any]] = []
    if not xlsx_path.exists():
        diagnostics.append({"file": xlsx_path.name, "level": "error", "message": "File missing"})
        return pd.DataFrame(), diagnostics
    wb = openpyxl.load_workbook(xlsx_path, data_only=True)
    sname = sheet_name or wb.sheetnames[0]
    ws = wb[sname]
    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        return pd.DataFrame(), diagnostics
    headers = [str(h).strip() if h is not None else f"col_{i}" for i, h in enumerate(rows[0])]
    records = []
    for idx, r in enumerate(rows[1:], start=2):
        rec = {headers[i]: (r[i] if i < len(r) else None) for i in range(len(headers))}
        rec["_row_number"] = idx
        records.append(rec)
    return pd.DataFrame(records), diagnostics


def parse_json_cell(val: Any, file_name: str, row_id: str, diagnostics: list[dict[str, Any]]) -> dict[str, Any]:
    if val is None:
        return {}
    s = str(val).strip()
    if not s:
        return {}
    try:
        parsed = json.loads(s)
        return parsed if isinstance(parsed, dict) else {}
    except Exception as exc:
        diagnostics.append({
            "file": file_name,
            "level": "warning",
            "row_id": row_id,
            "message": f"Invalid JSON: {exc}",
        })
        return {}