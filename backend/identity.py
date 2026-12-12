from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import pandas as pd

from ifcam_sync import canonicalize_bu, clean_record, clean_str, first_non_empty, is_active_on_ref_date, resolve_category
from loader import parse_bool_flex, parse_date_flex, parse_json_cell


_PROVIDER_ALIASES = {
    "ifcam": "IFCAM",
    "linkedin": "LinkedIn",
    "linkedin learning": "LinkedIn",
    "pluralsight": "Pluralsight",
}


def canonical_provider(raw: Any) -> str:
    """Nom de fournisseur unique pour catalogue, activités et accès (le catalogue utilise 'LinkedIn')."""
    s = clean_str(raw)
    return _PROVIDER_ALIASES.get(s.lower(), s)


def parse_hours_value(val: Any) -> float | None:
    s = clean_str(val)
    if not s:
        return None
    if ":" in s:
        parts = s.split(":")
        try:
            if len(parts) == 3:
                h, m, sec = float(parts[0]), float(parts[1]), float(parts[2])
                return h + m / 60.0 + sec / 3600.0
            if len(parts) == 2:
                h, m = float(parts[0]), float(parts[1])
                return h + m / 60.0
        except ValueError:
            return None
    try:
        v = float(s.replace(",", "."))
        return v if not pd.isna(v) else None
    except ValueError:
        return None


def _norm_gender(val: Any) -> str:
    g = clean_str(val).lower()
    if g in {"f", "female", "femme", "feminino", "woman", "w"}:
        return "Female"
    if g in {"m", "male", "homme", "masculino", "man", "h"}:
        return "Male"
    return ""


def parse_float_value(val: Any) -> float | None:
    s = clean_str(val).replace("%", "").strip()
    if not s:
        return None
    try:
        v = float(s.replace(",", "."))
        return v if not pd.isna(v) else None
    except ValueError:
        return None


@dataclass
class EmployeeRecord:
    person_id: str
    full_name: str
    primary_email: str
    emails: set[str]
    employee_type: str
    category: str
    internal_code: str
    external_code: str
    external_id: str
    business_unit_raw: str
    primary_bu: str
    other_bu: str
    team: str
    role: str
    job_title: str
    manager_name: str
    manager_email: str
    entry_date: date | None
    internalization_date: date | None
    leave_date: date | None
    is_active_flag: bool
    is_active: bool
    bu_supported: bool
    pifor_codes: list[str] = field(default_factory=list)
    gender: str = ""  # "Female" | "Male" | "" (colonne Gender du fichier RH; sert aux avatars de l'organigramme)


@dataclass
class NormalizedActivity:
    activity_uid: str
    provider: str
    source_file: str
    source_row: int
    person_id: str | None
    raw_email: str
    raw_employee_code: str
    raw_external_id: str
    course_id: str
    provider_content_id: str
    course_title: str
    grouping_code: str
    registration_start: date | None
    registration_end: date | None
    last_access_date: date | None
    completion_date: date | None
    activity_period_date: date | None
    is_completed: bool
    progress_percent: float | None
    observed_hours: float | None
    estimated_hours: float | None
    request_id: str
    provenance: str


class IdentityAndActivityEngine:
    """Résout les personnes (RH + historique contractuel + mouvements) et normalise les activités."""

    def __init__(self) -> None:
        self.employees: dict[str, EmployeeRecord] = {}
        self.email_to_person_id: dict[str, str] = {}
        self.ambiguous_emails: set[str] = set()
        self.ext_id_to_person_id: dict[str, str] = {}
        self.code_to_person_id: dict[str, str] = {}
        self.direct_reports: dict[str, list[str]] = {}
        self.activities: list[NormalizedActivity] = []
        self.diagnostics: list[dict[str, Any]] = []
        self._seen_activity_keys: set[str] = set()

    def build_population(
        self,
        ref_date: date,
        df_hr: pd.DataFrame,
        df_history: pd.DataFrame,
        df_movements: pd.DataFrame,
        df_structures: pd.DataFrame,
        ifcam_rows: list[dict[str, str]],
        applied_movement_ids: set[str] | None = None,
    ) -> set[str]:
        self.employees.clear()
        self.email_to_person_id.clear()
        self.ambiguous_emails.clear()
        self.ext_id_to_person_id.clear()
        self.code_to_person_id.clear()
        self.direct_reports.clear()
        self.diagnostics = []

        supported_bus: set[str] = set()
        if not df_structures.empty:
            bu_col = df_structures.columns[0]
            for _, sr in df_structures.iterrows():
                b = canonicalize_bu(sr.get(bu_col))
                if b:
                    supported_bus.add(b)

        ifcam_by_mail: dict[str, dict[str, str]] = {}
        ifcam_by_ext: dict[str, dict[str, str]] = {}
        for r in ifcam_rows:
            eid = clean_str(r.get("ExternalId"))
            mail = clean_str(r.get("Mail")).lower()
            if eid:
                ifcam_by_ext[eid] = r
            if mail:
                ifcam_by_mail[mail] = r

        raw_people: list[dict[str, Any]] = []
        email_lookup: dict[str, dict[str, Any]] = {}
        if not df_hr.empty:
            blank_rows = 0
            for idx, r in df_hr.iterrows():
                d = clean_record(r)
                # Fully blank spreadsheet rows are not people: skip them (ids stay tied to the row index).
                if all(v is None or v == "" for k, v in d.items() if k != "_row_number"):
                    blank_rows += 1
                    continue
                d["_pid"] = f"P{idx + 1:05d}"
                raw_people.append(d)
                for ecol in ("Email K Lx", "Email", "Client Email"):
                    em = clean_str(d.get(ecol)).lower()
                    if em:
                        email_lookup[em] = d
            if blank_rows:
                self.diagnostics.append({
                    "level": "info",
                    "file": "KLx360_Employee_ 18 Nov 2026 15_15.xlsx",
                    "message": f"Skipped {blank_rows} fully blank HR row(s): they are not people",
                })

        seen_mov = set(applied_movement_ids or set())
        if not df_movements.empty:
            for _, mv in df_movements.iterrows():
                mv_id = clean_str(mv.get("MovementID"))
                eff_dt = parse_date_flex(mv.get("EffectiveDate"))
                if not mv_id or (eff_dt is not None and eff_dt > ref_date):
                    continue
                if mv_id in seen_mov:
                    continue
                seen_mov.add(mv_id)

                scenario = clean_str(mv.get("Scenario"))
                em_before = clean_str(mv.get("EmployeeEmailBefore")).lower()
                ext_before = clean_str(mv.get("EmployeeExternalIDBefore"))
                after_json = clean_record(
                    parse_json_cell(mv.get("AfterJSON"), "Employee_Movements.csv", mv_id, self.diagnostics)
                )

                if scenario == "New Joiner":
                    np_row = dict(after_json)
                    np_row["_pid"] = f"P_MOV_{mv_id}"
                    code_seed = first_non_empty(np_row, "Internal KLx", "External KLx")
                    if code_seed:
                        np_row["_ext_override"] = f"NEW-{code_seed}"
                    raw_people.append(np_row)
                    for ecol in ("Email K Lx", "Email", "Client Email"):
                        em = clean_str(np_row.get(ecol)).lower()
                        if em:
                            email_lookup[em] = np_row
                elif em_before in email_lookup:
                    target = email_lookup[em_before]
                    target.setdefault("_alias_emails", set()).add(em_before)
                    if ext_before:
                        target["_ext_override"] = ext_before
                    for k, v in after_json.items():
                        target[k] = v
                else:
                    self.diagnostics.append({
                        "level": "warning",
                        "movement_id": mv_id,
                        "message": f"Movement {mv_id} ({scenario}) could not match HR person '{em_before}'",
                    })

        # Historique contractuel -> relie les anciens emails via PersonReference sans augmenter l'effectif
        person_ref_to_pid: dict[str, str] = {}
        for d in raw_people:
            pid = d["_pid"]
            for ecol in ("Email K Lx", "Email", "Client Email"):
                em = clean_str(d.get(ecol)).lower()
                if em:
                    person_ref_to_pid[em] = pid
            for a_em in d.get("_alias_emails", set()):
                person_ref_to_pid[a_em] = pid

        hist_aliases_by_pid: dict[str, set[str]] = {}
        if not df_history.empty:
            for _, hr_hist in df_history.iterrows():
                pref = clean_str(hr_hist.get("PersonReference")).lower()
                matched_pid = person_ref_to_pid.get(pref)
                if not matched_pid:
                    for ecol in ("Email K Lx", "Email", "Client Email"):
                        em = clean_str(hr_hist.get(ecol)).lower()
                        if em in person_ref_to_pid:
                            matched_pid = person_ref_to_pid[em]
                            break
                if matched_pid:
                    s = hist_aliases_by_pid.setdefault(matched_pid, set())
                    if pref and "@" in pref:
                        s.add(pref)
                    for ecol in ("Email K Lx", "Email", "Client Email"):
                        em = clean_str(hr_hist.get(ecol)).lower()
                        if em:
                            s.add(em)

        for d in raw_people:
            pid = d["_pid"]
            emails: set[str] = set(d.get("_alias_emails", set())) | hist_aliases_by_pid.get(pid, set())
            for ecol in ("Email K Lx", "Email", "Client Email"):
                em = clean_str(d.get(ecol)).lower()
                if em:
                    emails.add(em)

            primary_email = first_non_empty(d, "Email K Lx", "Email", "Client Email").lower()
            ext_id = clean_str(d.get("_ext_override"))
            if not ext_id and primary_email in ifcam_by_mail:
                ext_id = clean_str(ifcam_by_mail[primary_email].get("ExternalId"))
            if not ext_id:
                for em in emails:
                    if em in ifcam_by_mail:
                        ext_id = clean_str(ifcam_by_mail[em].get("ExternalId"))
                        break

            bu_raw = clean_str(d.get("Business Unit"))
            primary_bu = canonicalize_bu(bu_raw)
            bu_supported = bool(primary_bu) and (primary_bu in supported_bus)
            active = is_active_on_ref_date(d, ref_date)

            pifor_list: list[str] = []
            if ext_id and ext_id in ifcam_by_ext:
                raw_pifor = clean_str(ifcam_by_ext[ext_id].get("OptionalField4#"))
                pifor_list = [x.strip() for x in raw_pifor.split("|") if x.strip()]

            emp = EmployeeRecord(
                person_id=pid,
                full_name=clean_str(d.get("Full Name")),
                primary_email=primary_email,
                emails=emails,
                employee_type=clean_str(d.get("Employee Type")),
                category=resolve_category(d),
                internal_code=clean_str(d.get("Internal KLx")),
                external_code=clean_str(d.get("External KLx")),
                external_id=ext_id,
                business_unit_raw=bu_raw,
                primary_bu=primary_bu,
                other_bu=clean_str(d.get("Other BU")),
                team=clean_str(d.get("Team")),
                role=clean_str(d.get("Role")),
                job_title=clean_str(d.get("Job Title")),
                manager_name=clean_str(d.get("Manager")),
                manager_email=clean_str(d.get("Manager Email")).lower(),
                entry_date=parse_date_flex(d.get("Entry Date")),
                internalization_date=parse_date_flex(d.get("Internalization Date")),
                leave_date=parse_date_flex(d.get("Leave Date")),
                is_active_flag=parse_bool_flex(d.get("Is Active")),
                is_active=active,
                bu_supported=bu_supported,
                pifor_codes=pifor_list,
                gender=_norm_gender(d.get("Gender")),
            )
            self.employees[pid] = emp

            for em in emails:
                if em in self.email_to_person_id and self.email_to_person_id[em] != pid:
                    self.ambiguous_emails.add(em)
                    self.diagnostics.append({
                        "level": "error",
                        "email": em,
                        "message": f"Conflicting email identity for '{em}' across multiple people",
                    })
                else:
                    self.email_to_person_id[em] = pid

            if ext_id:
                self.ext_id_to_person_id[ext_id] = pid
            if emp.internal_code:
                self.code_to_person_id[emp.internal_code] = pid
            if emp.external_code:
                self.code_to_person_id[emp.external_code] = pid

        # Construction de la hiérarchie RBAC directe (managers actifs uniquement, sans cycle)
        for pid, emp in self.employees.items():
            if not emp.is_active or not emp.manager_email:
                continue
            mgr_pid = self.resolve_email(emp.manager_email)
            if not mgr_pid or mgr_pid == pid:
                continue
            mgr_emp = self.employees.get(mgr_pid)
            if mgr_emp and mgr_emp.is_active:
                self.direct_reports.setdefault(mgr_pid, []).append(pid)

        return seen_mov

    def resolve_email(self, email: str | None) -> str | None:
        em = clean_str(email).lower()
        if not em or em in self.ambiguous_emails:
            return None
        return self.email_to_person_id.get(em)

    def resolve_person(
        self,
        email: str | None = None,
        external_id: str | None = None,
        emp_code: str | None = None,
    ) -> str | None:
        candidates: set[str] = set()
        em = clean_str(email).lower()
        if em:
            if em in self.ambiguous_emails:
                return None
            if em in self.email_to_person_id:
                candidates.add(self.email_to_person_id[em])
        eid = clean_str(external_id)
        if eid and eid in self.ext_id_to_person_id:
            candidates.add(self.ext_id_to_person_id[eid])
        code = clean_str(emp_code)
        if code and code in self.code_to_person_id:
            candidates.add(self.code_to_person_id[code])

        if len(candidates) == 1:
            return next(iter(candidates))
        if len(candidates) > 1:
            self.diagnostics.append({
                "level": "warning",
                "message": f"Conflicting person identifiers: email={em}, ext_id={eid}, code={code}",
            })
        return None

    def ingest_activities(
        self,
        df_ifcam: pd.DataFrame,
        df_linkedin: pd.DataFrame,
        df_pluralsight: pd.DataFrame,
        df_supp: pd.DataFrame,
        df_catalogue: pd.DataFrame,
        reset: bool = False,
    ) -> list[NormalizedActivity]:
        if reset:
            self.activities.clear()
            self._seen_activity_keys.clear()

        # Index catalogue (Provider + ProviderContentID -> CourseID)
        prov_content_to_course: dict[tuple[str, str], str] = {}
        if not df_catalogue.empty:
            for _, cr in df_catalogue.iterrows():
                cid = clean_str(cr.get("CourseID"))
                prov = canonical_provider(cr.get("Provider")).lower()
                pcid = clean_str(cr.get("ProviderContentID"))
                if cid and prov and pcid:
                    prov_content_to_course[(prov, pcid)] = cid

        # 1. IFCAM (20261118_Extract_IFCAM - Copia.csv)
        ifcam_file = df_ifcam.attrs.get("source_file") or "20261118_Extract_IFCAM - Copia.csv"
        if not df_ifcam.empty:
            for idx, r in df_ifcam.iterrows():
                row_num = idx + 2
                ext_id = clean_str(r.get("ExternalId"))
                emp_code = clean_str(r.get("Employee code"))
                email = clean_str(r.get("Email address")).lower()
                rec_id = clean_str(r.get("ID"))
                course_code = clean_str(r.get("Code"))
                grouping_code = clean_str(r.get("Grouping code"))
                session_id = clean_str(r.get("Session"))
                reg_start = parse_date_flex(r.get("Start of registration"))
                reg_end = parse_date_flex(r.get("End of registration"))
                last_access = parse_date_flex(r.get("Dernier accès"))
                first_comp_dt = parse_date_flex(r.get("Date de la première complétude"))
                first_comp_flag = clean_str(r.get("1ère complétude"))
                first_comp_fallback_dt = parse_date_flex(first_comp_flag)

                comp_dt = first_comp_dt or first_comp_fallback_dt
                is_comp = bool(comp_dt is not None or first_comp_flag.lower() in {"1", "true", "oui", "yes"})

                prog = parse_float_value(r.get("Progression %"))
                spent_min = parse_float_value(r.get("Temps passé (min)"))
                est_min = parse_float_value(r.get("Durée estimée (en minutes)"))
                obs_hours = (spent_min / 60.0) if spent_min is not None else None
                est_hours = (est_min / 60.0) if est_min is not None else None

                period_dt = last_access or comp_dt or reg_start
                dedup_key = f"IFCAM|{rec_id or idx}|{ext_id or email}|{course_code}|{session_id}|{reg_start}"
                if dedup_key in self._seen_activity_keys:
                    continue
                self._seen_activity_keys.add(dedup_key)

                pid = self.resolve_person(email=email, external_id=ext_id, emp_code=emp_code)
                if pid is None:
                    self.diagnostics.append({
                        "level": "warning",
                        "file": ifcam_file,
                        "row": row_num,
                        "message": f"Unmatched/ambiguous IFCAM learner: email={email}, ext_id={ext_id}, code={emp_code}",
                    })

                mapped_course_id = prov_content_to_course.get(("ifcam", course_code), course_code)
                self.activities.append(NormalizedActivity(
                    activity_uid=dedup_key,
                    provider="IFCAM",
                    source_file=ifcam_file,
                    source_row=row_num,
                    person_id=pid,
                    raw_email=email,
                    raw_employee_code=emp_code,
                    raw_external_id=ext_id,
                    course_id=mapped_course_id,
                    provider_content_id=course_code,
                    course_title=clean_str(r.get("Formation")),
                    grouping_code=grouping_code,
                    registration_start=reg_start,
                    registration_end=reg_end,
                    last_access_date=last_access,
                    completion_date=comp_dt,
                    activity_period_date=period_dt,
                    is_completed=is_comp,
                    progress_percent=prog,
                    observed_hours=obs_hours,
                    estimated_hours=est_hours,
                    request_id="",
                    provenance=f"IFCAM row {row_num}",
                ))

        # 2. LinkedIn Learning (LinkedIn_LearnerDetail_30Sep2026-31Oct2026.csv)
        if not df_linkedin.empty:
            for idx, r in df_linkedin.iterrows():
                row_num = int(r.get("_source_row") or idx + 2)
                src_file = clean_str(r.get("_source_file")) or "LinkedIn_LearnerDetail_30Sep2026-31Oct2026.csv"
                email = clean_str(r.get("Email")).lower()
                content_id = clean_str(r.get("Content ID"))
                content_name = clean_str(r.get("Content Name"))
                started_raw = clean_str(r.get("Started (PST/PDT)"))
                last_viewed_raw = clean_str(r.get("Last Viewed During Time Range (PST/PDT)"))
                completed_raw = clean_str(r.get("Completed At (PST/PDT)"))

                started_dt = parse_date_flex(started_raw)
                last_viewed_dt = parse_date_flex(last_viewed_raw)
                completed_dt = parse_date_flex(completed_raw)
                prog = parse_float_value(r.get("Percent Completed"))
                obs_hours = parse_hours_value(r.get("Hours Viewed (LinkedIn Learning and Organization Content Only)"))

                is_comp = bool(completed_dt is not None or (prog is not None and prog >= 100.0))
                period_dt = last_viewed_dt or completed_dt or started_dt
                dedup_key = f"LINKEDIN|{email}|{content_id}|{started_raw}|{completed_raw}|{last_viewed_raw}"
                if dedup_key in self._seen_activity_keys:
                    continue
                self._seen_activity_keys.add(dedup_key)

                pid = self.resolve_person(email=email)
                if pid is None:
                    self.diagnostics.append({
                        "level": "warning",
                        "file": src_file,
                        "row": row_num,
                        "message": f"Unmatched/ambiguous LinkedIn learner: email={email}",
                    })

                mapped_course_id = prov_content_to_course.get(("linkedin", content_id), content_id)
                self.activities.append(NormalizedActivity(
                    activity_uid=dedup_key,
                    provider="LinkedIn",
                    source_file=src_file,
                    source_row=row_num,
                    person_id=pid,
                    raw_email=email,
                    raw_employee_code="",
                    raw_external_id=clean_str(r.get("Unique User ID")),
                    course_id=mapped_course_id,
                    provider_content_id=content_id,
                    course_title=content_name,
                    grouping_code="",
                    registration_start=started_dt,
                    registration_end=None,
                    last_access_date=last_viewed_dt,
                    completion_date=completed_dt,
                    activity_period_date=period_dt,
                    is_completed=is_comp,
                    progress_percent=prog,
                    observed_hours=obs_hours,
                    estimated_hours=None,
                    request_id="",
                    provenance=f"LinkedIn {src_file} row {row_num} ({last_viewed_raw or completed_raw or started_raw})",
                ))

        # 3. Pluralsight (Pluralsight_CourseSummary_202610.csv) — échelle brute 0..1
        if not df_pluralsight.empty:
            for idx, r in df_pluralsight.iterrows():
                row_num = int(r.get("_source_row") or idx + 2)
                src_file = clean_str(r.get("_source_file")) or "Pluralsight_CourseSummary_202610.csv"
                email = clean_str(r.get("Email")).lower()
                content_id = clean_str(r.get("ContentId"))
                content_name = clean_str(r.get("ContentName"))
                start_dt = parse_date_flex(r.get("StartDate"))
                last_view_dt = parse_date_flex(r.get("LastViewDate"))
                year_val = clean_str(r.get("Year"))
                month_val = clean_str(r.get("Month"))

                raw_comp_frac = parse_float_value(r.get("CompletionPercentage"))
                if raw_comp_frac is not None and (raw_comp_frac < 0.0 or raw_comp_frac > 1.0):
                    self.diagnostics.append({
                        "level": "error",
                        "file": src_file,
                        "row": row_num,
                        "message": f"Rejected out-of-range Pluralsight CompletionPercentage={raw_comp_frac}",
                    })
                    continue

                norm_prog = (raw_comp_frac * 100.0) if raw_comp_frac is not None else None
                is_comp = bool(raw_comp_frac is not None and raw_comp_frac == 1.0)
                comp_dt = last_view_dt if is_comp else None
                obs_hours = parse_hours_value(r.get("TotalHours"))
                est_hours = parse_hours_value(r.get("ContentDuration"))

                dedup_key = f"PLURALSIGHT|{email}|{content_id}|{year_val}|{month_val}"
                if dedup_key in self._seen_activity_keys:
                    continue
                self._seen_activity_keys.add(dedup_key)

                pid = self.resolve_person(email=email)
                if pid is None:
                    self.diagnostics.append({
                        "level": "warning",
                        "file": src_file,
                        "row": row_num,
                        "message": f"Unmatched/ambiguous Pluralsight learner: email={email}",
                    })

                mapped_course_id = prov_content_to_course.get(("pluralsight", content_id), content_id)
                self.activities.append(NormalizedActivity(
                    activity_uid=dedup_key,
                    provider="Pluralsight",
                    source_file=src_file,
                    source_row=row_num,
                    person_id=pid,
                    raw_email=email,
                    raw_employee_code="",
                    raw_external_id="",
                    course_id=mapped_course_id,
                    provider_content_id=content_id,
                    course_title=content_name,
                    grouping_code="",
                    registration_start=start_dt,
                    registration_end=None,
                    last_access_date=last_view_dt,
                    completion_date=comp_dt,
                    activity_period_date=last_view_dt,
                    is_completed=is_comp,
                    progress_percent=norm_prog,
                    observed_hours=obs_hours,
                    estimated_hours=est_hours,
                    request_id="",
                    provenance=f"Pluralsight {src_file} row {row_num}",
                ))

        # 4. Supplementary_Learning_Activity.csv
        supp_file = df_supp.attrs.get("source_file") or "Supplementary_Learning_Activity.csv"
        if not df_supp.empty:
            for idx, r in df_supp.iterrows():
                row_num = idx + 2
                act_id = clean_str(r.get("ActivityID")) or f"SUPP_{row_num}"
                email = clean_str(r.get("EmployeeEmail")).lower()
                prov = canonical_provider(r.get("Provider")) or "Supplementary"
                pcid = clean_str(r.get("ProviderContentID"))
                cid = clean_str(r.get("CourseID")) or prov_content_to_course.get((prov.lower(), pcid), pcid)
                prog = parse_float_value(r.get("ProgressPercent"))
                comp_dt = parse_date_flex(r.get("CompletionDate"))
                act_dt = parse_date_flex(r.get("ActivityDate"))
                obs_hours = parse_hours_value(r.get("Hours"))
                req_id = clean_str(r.get("RequestID"))

                is_comp = bool(comp_dt is not None or (prog is not None and prog >= 100.0))
                dedup_key = f"SUPP|{act_id}"
                if dedup_key in self._seen_activity_keys:
                    continue
                self._seen_activity_keys.add(dedup_key)

                pid = self.resolve_person(email=email)
                if pid is None:
                    self.diagnostics.append({
                        "level": "warning",
                        "file": supp_file,
                        "row": row_num,
                        "message": f"Unmatched/ambiguous Supplementary learner: email={email}",
                    })

                self.activities.append(NormalizedActivity(
                    activity_uid=dedup_key,
                    provider=prov,
                    source_file=supp_file,
                    source_row=row_num,
                    person_id=pid,
                    raw_email=email,
                    raw_employee_code="",
                    raw_external_id="",
                    course_id=cid,
                    provider_content_id=pcid,
                    course_title=cid,
                    grouping_code="",
                    registration_start=act_dt,
                    registration_end=None,
                    last_access_date=act_dt,
                    completion_date=comp_dt,
                    activity_period_date=act_dt,
                    is_completed=is_comp,
                    progress_percent=prog,
                    observed_hours=obs_hours,
                    estimated_hours=None,
                    request_id=req_id,
                    provenance=clean_str(r.get("Provenance")) or f"Supplementary row {row_num}",
                ))

        return self.activities