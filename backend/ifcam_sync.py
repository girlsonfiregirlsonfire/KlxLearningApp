from __future__ import annotations

import csv
import json
import re
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any

import pandas as pd

from loader import (
    format_date_ifcam,
    parse_bool_flex,
    parse_date_flex,
    parse_json_cell,
)

BU_ALIASES: dict[str, str] = {
    "AZQORE BPO": "AZQORE",
    "CAIWE Client Data": "CAIWM",
    "CAA - OneShot": "One Shot",
}

PIFOR_RULES: list[tuple[int, str, str, str, str]] = [
    (10, "KLx_Int", "Corporate Services", r"head of|codir", "CS - Risk (HeadOf)"),
    (20, "KLx_Int", "Corporate Services", r"risk.*assistant", "CS - Risk (Assistant)"),
    (25, "KLx_Int", "CACIB", r"prm", "PRM CACIB"),
    (30, "KLx_Int", "*", r"head of|prm|sourcing|facilities|procurement", "HeadOf+PRM+Sourcing+Facilities+Procurement"),
    (40, "KLx_Int", "Corporate Services", r".*", "CS-All"),
    (50, "KLx_Int", "CACIB", r".*", "Operational CACIB"),
    (60, "KLx_Int", "*", r".*", "Operational (w/o CACIB)"),
    (70, "KLx_Ext", "CACIB", r".*", "KLx-ext CACIB"),
    (80, "KLx_Ext", "*", r".*", "KLx-ext (W/o CACIB)"),
]

PREV_TO_CANONICAL_RENAMES: dict[str, str] = {
    "ExternalID": "ExternalId",
    "Email": "Mail",
    "JobStartedOn": "JobStartedOn#",
    "ManagerExternalId": "ManagerExternalId#",
    "DomainStartedOn": "DomainStartedOn#",
    "StartedOn": "StartedOn#",
    "FinishedOn": "FinishedOn#",
    "OptionalEnumField42": "OptionalEnumField4#",
}

PRM_FALLBACK_NAME = "Pedro Almeida Luar"
PRM_FALLBACK_EMAIL = "pedro.almeida.luar.00030@example.invalid"
PRM_FALLBACK_EXT_ID = "I9000035"


def clean_str(val: Any) -> str:
    """Convertit None, NaN ou chaînes vides/null en chaîne vide propre."""
    if val is None:
        return ""
    try:
        if pd.isna(val):
            return ""
    except Exception:
        pass
    s = str(val).strip()
    if s.lower() in {"nan", "nat", "none", "null"}:
        return ""
    return s


def clean_record(row: Any) -> dict[str, Any]:
    """Normalise une ligne source: NaN/blank -> None, chaînes trimées.

    Indispensable car pandas représente les cellules vides en float NaN, qui est
    "truthy": `p.get("Internal KLx") or p.get("External KLx")` renverrait NaN.
    """
    out: dict[str, Any] = {}
    for k, v in dict(row).items():
        if isinstance(v, str):
            v = v.strip()
            out[k] = v if v and v.lower() not in {"nan", "nat", "none", "null"} else None
            continue
        try:
            out[k] = None if pd.isna(v) else v
        except (TypeError, ValueError):
            out[k] = v
    return out


def first_non_empty(row: dict[str, Any], *keys: str) -> str:
    for k in keys:
        v = clean_str(row.get(k))
        if v:
            return v
    return ""


def build_bu_structure_map(df_structures: pd.DataFrame) -> dict[str, str]:
    """BU canonique -> identifiant de structure IFCAM, lu depuis le référentiel (jamais deviné)."""
    mapping: dict[str, str] = {}
    if df_structures.empty:
        return mapping
    cols = [c for c in df_structures.columns if c != "_row_number"]
    bu_col = "BU KLx 360" if "BU KLx 360" in cols else cols[0]
    struct_col = "Structure Name" if "Structure Name" in cols else (cols[1] if len(cols) > 1 else cols[0])
    for _, sr in df_structures.iterrows():
        b = canonicalize_bu(sr.get(bu_col))
        code = clean_str(sr.get(struct_col))
        if b and code:
            mapping[b] = code
    return mapping


def canonicalize_bu(raw_bu: str | None) -> str:
    s = clean_str(raw_bu)
    if not s:
        return ""
    first_bu = s.split(",")[0].strip()
    return BU_ALIASES.get(first_bu, first_bu)


def normalize_pifor_codes(raw_codes: str | None) -> str:
    s = clean_str(raw_codes)
    if not s:
        return ""
    tokens = sorted({t.strip() for t in s.split("|") if t.strip()})
    return "|".join(tokens)


def is_active_on_ref_date(row: dict[str, Any], ref_date: date) -> bool:
    is_active = parse_bool_flex(row.get("Is Active"))
    entry_dt = parse_date_flex(row.get("Entry Date"))
    leave_dt = parse_date_flex(row.get("Leave Date"))
    if isinstance(entry_dt, datetime):
        entry_dt = entry_dt.date()
    if isinstance(leave_dt, datetime):
        leave_dt = leave_dt.date()
    if entry_dt is not None and entry_dt > ref_date:
        return False
    if leave_dt is not None and leave_dt <= ref_date:
        return False
    return is_active


def resolve_category(row: dict[str, Any]) -> str:
    emp_type = clean_str(row.get("Employee Type")).lower()
    if "ext" in emp_type:
        return "KLx_Ext"
    return "KLx_Int"


@dataclass
class IfcamSyncResult:
    directory_rows: list[dict[str, str]]
    change_report: list[dict[str, str]]
    diagnostics: list[dict[str, Any]] = field(default_factory=list)
    applied_movement_ids: set[str] = field(default_factory=set)


class IfcamSyncEngine:
    """Moteur déterministe de synchronisation de l'annuaire IFCAM (28 colonnes + Change Report)."""

    def __init__(self, cols_28: list[str], default_language: str = "2") -> None:
        self.cols_28 = list(cols_28)
        self.default_language = clean_str(default_language) or "2"

    def resolve_pifor_string(
        self,
        category: str,
        primary_bu: str,
        role: str | None,
        pifor_list_df: pd.DataFrame,
        diagnostics: list[dict[str, Any]],
        person_label: str,
    ) -> str:
        role_txt = clean_str(role)
        matched_group: str | None = None

        for _, rule_cat, rule_bu, pattern, target_group in sorted(PIFOR_RULES, key=lambda x: x[0]):
            if rule_cat != category:
                continue
            if rule_bu != "*" and rule_bu != primary_bu:
                continue
            if re.search(pattern, role_txt, flags=re.IGNORECASE):
                matched_group = target_group
                break

        if not matched_group:
            diagnostics.append({
                "level": "warning",
                "person": person_label,
                "message": f"No PIFOR rule matched for category={category}, bu={primary_bu}, role={role_txt}",
            })
            return ""

        if pifor_list_df.empty:
            return ""

        cols = list(pifor_list_df.columns)
        group_col = cols[1] if len(cols) > 1 else cols[0]
        codes_col = cols[2] if len(cols) > 2 else cols[-1]

        matches = pifor_list_df[
            pifor_list_df[group_col].apply(clean_str) == matched_group
        ]
        if matches.empty:
            diagnostics.append({
                "level": "warning",
                "person": person_label,
                "message": f"PIFOR target group '{matched_group}' not found in workbook",
            })
            return ""

        raw_list = clean_str(matches.iloc[0][codes_col])
        return normalize_pifor_codes(raw_list)

    def normalize_previous_directory(self, df_prev: pd.DataFrame) -> list[dict[str, str]]:
        normalized_rows: list[dict[str, str]] = []
        if df_prev.empty:
            return normalized_rows

        for _, r in df_prev.iterrows():
            renamed: dict[str, str] = {}
            for k, v in r.items():
                k_str = clean_str(k)
                if not k_str or k_str.startswith("Unnamed:"):
                    continue
                target_k = PREV_TO_CANONICAL_RENAMES.get(k_str, k_str)
                renamed[target_k] = clean_str(v)

            row_28: dict[str, str] = {c: "" for c in self.cols_28}
            for c in self.cols_28:
                if c in renamed:
                    row_28[c] = renamed[c]

            row_28["PasswordClear!"] = ""
            row_28["OptionalField5"] = ""
            row_28["ImportName"] = "Generic"
            if row_28.get("Language!", "") not in {"1", "2"}:
                row_28["Language!"] = self.default_language
            if row_28.get("OptionalField4#"):
                row_28["OptionalField4#"] = normalize_pifor_codes(row_28["OptionalField4#"])

            normalized_rows.append(row_28)

        return normalized_rows

    @staticmethod
    def sanitize_manager_references(rows: list[dict[str, str]], diagnostics: list[dict[str, Any]]) -> None:
        valid_ids = {clean_str(r.get("ExternalId")) for r in rows if clean_str(r.get("ExternalId"))}
        parent_map = {
            clean_str(r.get("ExternalId")): clean_str(r.get("ManagerExternalId#"))
            for r in rows
            if clean_str(r.get("ExternalId"))
        }

        for r in rows:
            eid = clean_str(r.get("ExternalId"))
            mgr = clean_str(r.get("ManagerExternalId#"))
            if mgr and mgr not in valid_ids:
                diagnostics.append({
                    "level": "warning",
                    "external_id": eid,
                    "message": f"Cleared invalid ManagerExternalId# '{mgr}' not in final export",
                })
                r["ManagerExternalId#"] = ""
                parent_map[eid] = ""

        for idx, r in enumerate(rows):
            start_id = clean_str(r.get("ExternalId"))
            if not start_id:
                continue
            visited: set[str] = {start_id}
            curr = clean_str(r.get("ManagerExternalId#"))
            while curr:
                if curr == start_id:
                    diagnostics.append({
                        "level": "warning",
                        "external_id": start_id,
                        "message": f"Cleared cyclic ManagerExternalId# '{r.get('ManagerExternalId#')}' at output row {idx}",
                    })
                    r["ManagerExternalId#"] = ""
                    parent_map[start_id] = ""
                    break
                if curr in visited:
                    break
                visited.add(curr)
                curr = clean_str(parent_map.get(curr))

    @staticmethod
    def _resolve_managers(
        final_rows: list[dict[str, str]],
        active_email_to_ext_id: dict[str, str],
        manager_request: dict[str, tuple[str, set[str], bool]],
        diagnostics: list[dict[str, Any]],
    ) -> None:
        """Section 3.5: manager actif avec identité annuaire, sinon fallback PRM, sinon vide + exception.

        Un manager parti n'est jamais utilisé (seules les personnes actives exportées sont indexées).
        """
        exported_ids = {clean_str(r.get("ExternalId")) for r in final_rows}
        active_ids = set(active_email_to_ext_id.values())
        prm_available = PRM_FALLBACK_EXT_ID in exported_ids
        for r in final_rows:
            eid = clean_str(r.get("ExternalId"))
            if eid not in manager_request:
                continue  # ligne préservée (absente des RH): garde sa valeur, contrôlée ensuite
            mgr_email, own_emails, bu_supported = manager_request[eid]
            if not mgr_email:
                # Section 3.5 "Existing employee": seul un manager RH NON VIDE met à jour la valeur.
                # On conserve donc le manager précédent s'il reste une identité active de l'export.
                prior = clean_str(r.get("ManagerExternalId#"))
                if prior and prior != eid and prior in active_ids:
                    continue
                r["ManagerExternalId#"] = ""
                diagnostics.append({
                    "level": "warning",
                    "external_id": eid,
                    "message": (
                        f"No HR manager and previous manager '{prior}' is not an active exported identity; left blank"
                        if prior else "No HR manager; ManagerExternalId# left blank"
                    ),
                })
                continue
            mgr_id = "" if mgr_email in own_emails else active_email_to_ext_id.get(mgr_email, "")
            if mgr_id and mgr_id != eid and mgr_id in exported_ids:
                r["ManagerExternalId#"] = mgr_id
                continue
            if prm_available and bu_supported and eid != PRM_FALLBACK_EXT_ID:
                r["ManagerExternalId#"] = PRM_FALLBACK_EXT_ID
                diagnostics.append({
                    "level": "info",
                    "external_id": eid,
                    "message": f"Manager '{mgr_email}' has no usable active directory identity; PRM fallback {PRM_FALLBACK_EXT_ID} applied",
                })
            else:
                r["ManagerExternalId#"] = ""
                diagnostics.append({
                    "level": "warning",
                    "external_id": eid,
                    "message": f"Manager '{mgr_email}' unusable and PRM fallback unavailable/self; left blank",
                })

    def sync(
        self,
        ref_date: date,
        df_prev: pd.DataFrame,
        df_hr: pd.DataFrame,
        df_movements: pd.DataFrame,
        df_structures: pd.DataFrame,
        df_pifor_list: pd.DataFrame,
        applied_movement_ids: set[str] | None = None,
    ) -> IfcamSyncResult:
        diagnostics: list[dict[str, Any]] = []
        seen_movements: set[str] = set(applied_movement_ids or set())

        prev_norm_rows = self.normalize_previous_directory(df_prev)
        prev_by_ext_id: dict[str, dict[str, str]] = {
            r["ExternalId"]: r for r in prev_norm_rows if r.get("ExternalId")
        }
        prev_by_mail: dict[str, dict[str, str]] = {
            r["Mail"].strip().lower(): r for r in prev_norm_rows if r.get("Mail", "").strip()
        }

        bu_to_structure = build_bu_structure_map(df_structures)

        people: list[dict[str, Any]] = []
        email_to_person: dict[str, dict[str, Any]] = {}
        if not df_hr.empty:
            for _, hr_row in df_hr.iterrows():
                p = clean_record(hr_row)
                people.append(p)
                for ecol in ("Email K Lx", "Email", "Client Email"):
                    em = clean_str(p.get(ecol)).lower()
                    if em:
                        email_to_person[em] = p

        if not df_movements.empty:
            for _, mv in df_movements.iterrows():
                mv_id = clean_str(mv.get("MovementID"))
                eff_dt = parse_date_flex(mv.get("EffectiveDate"))
                if not mv_id or (eff_dt is not None and eff_dt > ref_date):
                    continue
                if mv_id in seen_movements:
                    continue
                seen_movements.add(mv_id)

                scenario = clean_str(mv.get("Scenario"))
                email_before = clean_str(mv.get("EmployeeEmailBefore")).lower()
                ext_before = clean_str(mv.get("EmployeeExternalIDBefore"))
                after_data = clean_record(
                    parse_json_cell(mv.get("AfterJSON"), "Employee_Movements.csv", mv_id, diagnostics)
                )

                target_person = email_to_person.get(email_before)
                if scenario == "New Joiner":
                    new_p = dict(after_data)
                    new_p["_is_new_joiner"] = True
                    code_seed = first_non_empty(after_data, "Internal KLx", "External KLx")
                    if code_seed:
                        new_p["_ext_id_override"] = f"NEW-{code_seed}"
                    people.append(new_p)
                    for ecol in ("Email K Lx", "Email", "Client Email"):
                        em = clean_str(new_p.get(ecol)).lower()
                        if em:
                            email_to_person[em] = new_p
                elif target_person is not None:
                    if ext_before and "_ext_id_override" not in target_person:
                        target_person["_ext_id_override"] = ext_before
                    if scenario == "Internalization":
                        target_person["_internalized_from_email"] = email_before
                    for k, v in after_data.items():
                        target_person[k] = v
                else:
                    diagnostics.append({
                        "level": "warning",
                        "movement_id": mv_id,
                        "message": f"Movement {mv_id} ({scenario}) could not match HR person for '{email_before}'",
                    })

        # Emails -> ExternalId des personnes actives exportées dans CE run (résolution manager)
        active_email_to_ext_id: dict[str, str] = {}
        manager_request: dict[str, tuple[str, set[str], bool]] = {}

        existing_seen_ids: set[str] = set()
        updated_existing_rows: list[dict[str, str]] = []
        added_new_rows: list[dict[str, str]] = []
        processed_ext_ids: set[str] = set()

        for p in people:
            full_name = clean_str(p.get("Full Name"))
            mail = first_non_empty(p, "Email K Lx", "Email", "Client Email")
            mail_l = mail.lower()

            ext_id = clean_str(p.get("_ext_id_override"))
            if not ext_id and mail_l in prev_by_mail:
                ext_id = clean_str(prev_by_mail[mail_l].get("ExternalId"))
            if not ext_id and p.get("_internalized_from_email"):
                prev_m = prev_by_mail.get(clean_str(p.get("_internalized_from_email")).lower())
                if prev_m:
                    ext_id = clean_str(prev_m.get("ExternalId"))

            active_now = is_active_on_ref_date(p, ref_date)
            prior_row = prev_by_ext_id.get(ext_id) if ext_id else None

            if not active_now:
                if ext_id:
                    processed_ext_ids.add(ext_id)
                continue

            # Section 3.6: ne jamais substituer "Other BU" à une BU principale manquante
            primary_bu = canonicalize_bu(p.get("Business Unit"))
            category = resolve_category(p)
            struct_candidate = bu_to_structure.get(primary_bu, "") if primary_bu else ""
            structure_ok = bool(struct_candidate)

            if prior_row is None and not structure_ok:
                diagnostics.append({
                    "level": "warning",
                    "external_id": ext_id or full_name,
                    "message": f"Quarantined new export record due to unknown/unsupported BU '{primary_bu}'",
                })
                continue

            base = dict(prior_row) if prior_row else {c: "" for c in self.cols_28}
            if not ext_id:
                code_val = first_non_empty(p, "Internal KLx", "External KLx")
                if not code_val:
                    diagnostics.append({
                        "level": "warning",
                        "external_id": full_name or mail,
                        "message": "Quarantined new export record: no Internal KLx / External KLx code to build NEW- ExternalId",
                    })
                    continue
                ext_id = f"NEW-{code_val}"

            if prior_row is None and ext_id in existing_seen_ids:
                diagnostics.append({
                    "level": "error",
                    "external_id": ext_id,
                    "message": f"Rejected conflicting generated ExternalId '{ext_id}'",
                })
                continue

            processed_ext_ids.add(ext_id)
            existing_seen_ids.add(ext_id)

            name_parts = [part for part in full_name.split() if part]
            first_name = name_parts[0] if name_parts else clean_str(base.get("FirstName"))
            last_name = " ".join(name_parts[1:]) if len(name_parts) > 1 else clean_str(base.get("LastName"))

            job_dt = parse_date_flex(p.get("Internalization Date")) or parse_date_flex(p.get("Entry Date"))
            if job_dt is not None:
                job_started_str = format_date_ifcam(job_dt)
            elif prior_row is None:
                job_started_str = ""
            else:
                job_started_str = clean_str(base.get("JobStartedOn#"))

            own_emails = {
                clean_str(p.get(ecol)).lower()
                for ecol in ("Email K Lx", "Email", "Client Email")
                if clean_str(p.get(ecol))
            }
            if p.get("_internalized_from_email"):
                own_emails.add(clean_str(p.get("_internalized_from_email")).lower())
            for em in own_emails:
                active_email_to_ext_id[em] = ext_id
            manager_request[ext_id] = (clean_str(p.get("Manager Email")).lower(), own_emails, structure_ok)

            code_val = first_non_empty(p, "Internal KLx", "External KLx") or clean_str(base.get("Code"))
            job_title = clean_str(p.get("Job Title")) or clean_str(base.get("PositionTitle"))
            pifor_str = self.resolve_pifor_string(
                category, primary_bu, p.get("Role"), df_pifor_list, diagnostics, full_name or ext_id
            )

            row_out = {c: clean_str(base.get(c, "")) for c in self.cols_28}
            row_out["ExternalId"] = ext_id
            row_out["Login"] = mail or row_out["Login"]
            row_out["LastName"] = last_name
            row_out["FirstName"] = first_name
            row_out["Mail"] = mail or row_out["Mail"]
            row_out["Import_DomainExternalId"] = "462"

            if structure_ok:
                row_out["Structures.Structure.ExternalId"] = struct_candidate
            elif prior_row is not None:
                diagnostics.append({
                    "level": "warning",
                    "external_id": ext_id,
                    "message": f"Preserved prior structure '{row_out['Structures.Structure.ExternalId']}' due to unsupported BU '{primary_bu}'",
                })

            if prior_row is None:
                row_out["Import_CodeProfils"] = "Apprenant"
                g_str = clean_str(p.get("Gender")).lower()
                if g_str in {"male", "m", "1", "masculin"}:
                    row_out["Prefix"] = "1"
                    row_out["Gender"] = "1"
                elif g_str in {"female", "f", "2", "féminin", "feminin"}:
                    row_out["Prefix"] = "2"
                    row_out["Gender"] = "2"
                dob = parse_date_flex(p.get("Date Of Birth"))
                row_out["BornOn"] = format_date_ifcam(dob)
                row_out["OptionalEnumField4#"] = "1"
                row_out["Language!"] = self.default_language
            else:
                if not row_out["Import_CodeProfils"]:
                    row_out["Import_CodeProfils"] = "Apprenant"
                if row_out["Language!"] not in {"1", "2"}:
                    row_out["Language!"] = self.default_language

            row_out["PositionTitle"] = job_title
            row_out["JobStartedOn#"] = job_started_str
            row_out["Category"] = category
            # ManagerExternalId# garde la valeur précédente ici; résolu après construction de l'export complet
            row_out["Code"] = code_val
            row_out["PasswordClear!"] = ""
            row_out["OptionalField4#"] = pifor_str
            row_out["OptionalField5"] = ""
            row_out["ImportName"] = "Generic"

            if prior_row is not None:
                updated_existing_rows.append(row_out)
            else:
                added_new_rows.append(row_out)

        final_rows: list[dict[str, str]] = []
        updated_map = {r["ExternalId"]: r for r in updated_existing_rows}
        for prev_r in prev_norm_rows:
            eid = prev_r["ExternalId"]
            if eid in updated_map:
                final_rows.append(updated_map[eid])
            elif eid not in processed_ext_ids:
                diagnostics.append({
                    "level": "warning",
                    "external_id": eid,
                    "message": "Preserved previous directory row absent from current HR without explicit departure evidence",
                })
                final_rows.append(dict(prev_r))

        for new_r in sorted(added_new_rows, key=lambda x: x["ExternalId"]):
            final_rows.append(new_r)

        self._resolve_managers(final_rows, active_email_to_ext_id, manager_request, diagnostics)
        self.sanitize_manager_references(final_rows, diagnostics)

        final_by_id = {r["ExternalId"]: r for r in final_rows}
        change_report: list[dict[str, str]] = []

        for prev_r in prev_norm_rows:
            eid = prev_r["ExternalId"]
            if eid not in final_by_id:
                change_report.append({
                    "ExternalId": eid,
                    "Action": "Removed",
                    "Field": "*",
                    "Before": json.dumps(prev_r, ensure_ascii=False, sort_keys=True),
                    "After": "",
                })
            else:
                curr_r = final_by_id[eid]
                for col in self.cols_28:
                    b_val = clean_str(prev_r.get(col, ""))
                    a_val = clean_str(curr_r.get(col, ""))
                    if b_val != a_val:
                        change_report.append({
                            "ExternalId": eid,
                            "Action": "Modified",
                            "Field": col,
                            "Before": b_val,
                            "After": a_val,
                        })

        for new_r in sorted(added_new_rows, key=lambda x: x["ExternalId"]):
            eid = new_r["ExternalId"]
            if eid not in prev_by_ext_id:
                change_report.append({
                    "ExternalId": eid,
                    "Action": "Added",
                    "Field": "*",
                    "Before": "",
                    "After": json.dumps(new_r, ensure_ascii=False, sort_keys=True),
                })

        return IfcamSyncResult(
            directory_rows=final_rows,
            change_report=change_report,
            diagnostics=diagnostics,
            applied_movement_ids=seen_movements,
        )


def run_ifcam_sync(
    ref_date: date,
    cols_28: list[str],
    df_prev: pd.DataFrame,
    df_hr: pd.DataFrame,
    df_movements: pd.DataFrame,
    df_structures: pd.DataFrame,
    df_pifor_list: pd.DataFrame,
    applied_movement_ids: set[str] | None = None,
    default_language: str = "2",
) -> tuple[list[dict[str, str]], list[dict[str, str]], list[dict[str, Any]], set[str]]:
    engine = IfcamSyncEngine(cols_28=cols_28, default_language=default_language)
    res = engine.sync(
        ref_date=ref_date,
        df_prev=df_prev,
        df_hr=df_hr,
        df_movements=df_movements,
        df_structures=df_structures,
        df_pifor_list=df_pifor_list,
        applied_movement_ids=applied_movement_ids,
    )
    return res.directory_rows, res.change_report, res.diagnostics, res.applied_movement_ids


def write_ifcam_outputs(
    out_dir: Path,
    cols_28: list[str],
    final_rows: list[dict[str, str]],
    change_report: list[dict[str, str]],
) -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    dir_path = out_dir / "IFCAM_Generated_Directory.csv"
    rep_path = out_dir / "IFCAM_Change_Report.csv"

    with open(dir_path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=cols_28,
            delimiter=";",
            lineterminator="\r\n",
            quoting=csv.QUOTE_MINIMAL,
        )
        writer.writeheader()
        for r in final_rows:
            writer.writerow({c: clean_str(r.get(c, "")) for c in cols_28})

    rep_cols = ["ExternalId", "Action", "Field", "Before", "After"]
    with open(rep_path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=rep_cols,
            delimiter=",",
            lineterminator="\r\n",
            quoting=csv.QUOTE_MINIMAL,
        )
        writer.writeheader()
        for cr in change_report:
            writer.writerow({c: clean_str(cr.get(c, "")) for c in rep_cols})

    return dir_path, rep_path