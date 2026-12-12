from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

import pandas as pd

from identity import EmployeeRecord, IdentityAndActivityEngine, NormalizedActivity, parse_float_value
from ifcam_sync import clean_str
from loader import parse_bool_flex, parse_date_flex


@dataclass
class BusinessRulesConfig:
    reference_date: date = date(2026, 12, 10)
    interval_start: date = date(2026, 1, 1)
    interval_end: date = date(2026, 12, 10)
    short_course_max_hours: float = 20.0
    short_warning_days: int = 15
    long_warning_days: int = 30
    cert_warning_days: int = 60
    default_initial_deadline_days: int = 30
    include_at_risk_in_compliant: bool = True
    default_language: str = "2"  # Section 3.4: langue IFCAM par défaut (2 = English)

    def to_dict(self) -> dict[str, Any]:
        return {
            "reference_date": self.reference_date.isoformat(),
            "interval_start": self.interval_start.isoformat(),
            "interval_end": self.interval_end.isoformat(),
            "short_course_max_hours": self.short_course_max_hours,
            "short_warning_days": self.short_warning_days,
            "long_warning_days": self.long_warning_days,
            "cert_warning_days": self.cert_warning_days,
            "default_initial_deadline_days": self.default_initial_deadline_days,
            "include_at_risk_in_compliant": self.include_at_risk_in_compliant,
            "default_language": self.default_language,
        }


@dataclass
class ObligationRecord:
    obligation_id: str
    person_id: str
    employee_email: str
    kind: str  # "training" | "certification"
    course_or_cert_id: str
    title: str
    source: str
    target_date: date | None
    duration_hours: float | None
    training_status: str  # Completed | Not Completed | In Progress | Not Started
    compliance_status: str  # Compliant | At Risk | Non-Compliant
    completion_date: date | None
    late_completion: bool


@dataclass
class EmployeeComplianceSummary:
    person_id: str
    full_name: str
    email: str
    primary_bu: str
    is_active: bool
    bu_supported: bool
    status: str  # Non-Compliant | Unresolved | At Risk | Compliant | Not Applicable
    obligations_total: int
    obligations_compliant: int
    obligations_at_risk: int
    obligations_non_compliant: int
    obligations: list[ObligationRecord] = field(default_factory=list)


class ComplianceAndKpiEngine:
    """Calcule la conformité (obligations, certifications, employés, BU, société) et les KPIs."""

    def __init__(self, config: BusinessRulesConfig | None = None) -> None:
        self.config = config or BusinessRulesConfig()

    def _window_for_hours(self, duration_hours: float | None) -> int:
        if duration_hours is None or duration_hours <= self.config.short_course_max_hours:
            return self.config.short_warning_days
        return self.config.long_warning_days

    def _eval_training_obligation(
        self,
        target_date: date | None,
        duration_hours: float | None,
        completion_date: date | None,
        max_progress: float,
    ) -> tuple[str, str, bool]:
        ref = self.config.reference_date
        if completion_date is not None and completion_date <= ref:
            late = bool(target_date is not None and completion_date > target_date)
            return "Completed", "Compliant", late

        if target_date is not None and target_date < ref:
            return "Not Completed", "Non-Compliant", False

        t_status = "In Progress" if max_progress > 0.0 else "Not Started"
        if target_date is None:
            return t_status, "Compliant", False

        warn_days = self._window_for_hours(duration_hours)
        if target_date - timedelta(days=warn_days) <= ref <= target_date:
            return t_status, "At Risk", False
        return t_status, "Compliant", False

    def _eval_cert_obligation(self, expiry_date: date | None) -> tuple[str, str]:
        ref = self.config.reference_date
        if expiry_date is None:
            return "Completed", "Compliant"
        if expiry_date < ref:
            return "Not Completed", "Non-Compliant"
        if expiry_date - timedelta(days=self.config.cert_warning_days) <= ref <= expiry_date:
            return "Completed", "At Risk"
        return "Completed", "Compliant"

    def evaluate_all(
        self,
        id_engine: IdentityAndActivityEngine,
        df_pifor_map: pd.DataFrame,
        assignments: list[dict[str, Any]],
        certifications: list[dict[str, Any]],
        df_catalogue: pd.DataFrame,
    ) -> dict[str, EmployeeComplianceSummary]:
        ref = self.config.reference_date

        # Durée catalogue par CourseID
        course_dur: dict[str, float | None] = {}
        course_title: dict[str, str] = {}
        if not df_catalogue.empty:
            for _, cr in df_catalogue.iterrows():
                cid = clean_str(cr.get("CourseID"))
                if cid:
                    course_dur[cid] = parse_float_value(cr.get("DurationHours"))
                    course_title[cid] = clean_str(cr.get("Title")) or cid

        # Crosswalk PIFORCode -> (CourseID, ProviderContentID, InitialDeadlineDays)
        pifor_to_courses: dict[str, list[dict[str, Any]]] = {}
        if not df_pifor_map.empty:
            for _, pr in df_pifor_map.iterrows():
                pcode = clean_str(pr.get("PIFORCode"))
                cid = clean_str(pr.get("CourseID"))
                pcid = clean_str(pr.get("ProviderContentID"))
                dl_days_raw = parse_float_value(pr.get("InitialDeadlineDays"))
                dl_days = int(dl_days_raw) if dl_days_raw is not None else self.config.default_initial_deadline_days
                if pcode and cid:
                    pifor_to_courses.setdefault(pcode, []).append({
                        "course_id": cid,
                        "provider_content_id": pcid,
                        "deadline_days": dl_days,
                    })

        # Index des activités par personne et cours/code
        acts_by_person: dict[str, list[NormalizedActivity]] = {}
        for act in id_engine.activities:
            if act.person_id:
                acts_by_person.setdefault(act.person_id, []).append(act)

        # Obligations fusionnées par (person_id, course_id)
        merged_training_obs: dict[tuple[str, str], dict[str, Any]] = {}

        def register_training_ob(
            pid: str,
            cid: str,
            target_dt: date | None,
            source_label: str,
            pcid_hint: str = "",
        ) -> None:
            key = (pid, cid)
            existing = merged_training_obs.get(key)
            if existing is None:
                merged_training_obs[key] = {
                    "person_id": pid,
                    "course_id": cid,
                    "pcid_hint": pcid_hint,
                    "target_date": target_dt,
                    "sources": [source_label],
                }
            else:
                if source_label not in existing["sources"]:
                    existing["sources"].append(source_label)
                if pcid_hint and not existing["pcid_hint"]:
                    existing["pcid_hint"] = pcid_hint
                if target_dt is not None:
                    if existing["target_date"] is None or target_dt < existing["target_date"]:
                        existing["target_date"] = target_dt

        # 1. Obligations PIFOR pour chaque employé actif avec BU supportée
        for pid, emp in id_engine.employees.items():
            if not emp.is_active or not emp.bu_supported:
                continue
            p_acts = acts_by_person.get(pid, [])
            for pcode in emp.pifor_codes:
                for entry in pifor_to_courses.get(pcode, []):
                    cid = entry["course_id"]
                    pcid = entry["provider_content_id"]
                    dl_days = entry["deadline_days"]

                    # Cherche la plus ancienne End of registration IFCAM valide pour ce cours/code
                    earliest_reg_end: date | None = None
                    for a in p_acts:
                        if a.provider == "IFCAM" and (a.course_id == cid or (pcid and a.provider_content_id == pcid)):
                            if a.registration_end is not None:
                                if earliest_reg_end is None or a.registration_end < earliest_reg_end:
                                    earliest_reg_end = a.registration_end

                    if earliest_reg_end is not None:
                        t_date = earliest_reg_end
                    else:
                        base_dt = emp.internalization_date or emp.entry_date
                        t_date = (base_dt + timedelta(days=dl_days)) if base_dt is not None else None

                    register_training_ob(pid, cid, t_date, f"PIFOR:{pcode}", pcid_hint=pcid)

        # 2. Assignations obligatoires (Training_Assignments.csv + actions UI/API)
        for asg in assignments:
            a_type = clean_str(asg.get("Type")).lower()
            if a_type != "mandatory":
                continue
            em = clean_str(asg.get("EmployeeEmail")).lower()
            pid = clean_str(asg.get("person_id")) or id_engine.resolve_email(em) or ""
            cid = clean_str(asg.get("CourseID"))
            t_dt = parse_date_flex(asg.get("TargetDate"))
            if pid and cid and pid in id_engine.employees and id_engine.employees[pid].is_active:
                register_training_ob(pid, cid, t_dt, f"Assignment:{clean_str(asg.get('AssignmentID'))}")

        # 3. Certifications validées et pertinentes pour le rôle (avec gestion de chaîne de renouvellement)
        certs_by_id: dict[str, dict[str, Any]] = {}
        for c in certifications:
            cid = clean_str(c.get("CertificationID"))
            if cid:
                certs_by_id[cid] = c

        superseded_cert_ids: set[str] = set()
        for c in certifications:
            replaces_id = clean_str(c.get("ReplacesCertificationID"))
            if not replaces_id:
                continue
            role_rel = parse_bool_flex(c.get("RoleRelevant"))
            val_state = clean_str(c.get("ValidationState")).lower()
            val_dt = parse_date_flex(c.get("ValidatedDate")) or parse_date_flex(c.get("ObtainedDate"))
            if role_rel and val_state == "validated" and (val_dt is None or val_dt <= ref):
                superseded_cert_ids.add(replaces_id)

        active_cert_obs: dict[str, list[ObligationRecord]] = {}
        for c in certifications:
            cert_id = clean_str(c.get("CertificationID"))
            if cert_id in superseded_cert_ids:
                continue
            role_rel = parse_bool_flex(c.get("RoleRelevant"))
            val_state = clean_str(c.get("ValidationState")).lower()
            if not role_rel or val_state != "validated":
                continue
            em = clean_str(c.get("EmployeeEmail")).lower()
            pid = clean_str(c.get("person_id")) or id_engine.resolve_email(em) or ""
            if not pid or pid not in id_engine.employees or not id_engine.employees[pid].is_active:
                continue

            exp_dt = parse_date_flex(c.get("ExpirationDate"))
            t_st, c_st = self._eval_cert_obligation(exp_dt)
            ob = ObligationRecord(
                obligation_id=f"CERT-{cert_id}",
                person_id=pid,
                employee_email=id_engine.employees[pid].primary_email,
                kind="certification",
                course_or_cert_id=cert_id,
                title=clean_str(c.get("Name")) or cert_id,
                source="Certification",
                target_date=exp_dt,
                duration_hours=None,
                training_status=t_st,
                compliance_status=c_st,
                completion_date=parse_date_flex(c.get("ObtainedDate")),
                late_completion=False,
            )
            active_cert_obs.setdefault(pid, []).append(ob)

        # Assemblage par employé
        obs_by_person: dict[str, list[ObligationRecord]] = {}
        for (pid, cid), item in merged_training_obs.items():
            emp = id_engine.employees[pid]
            pcid = item["pcid_hint"]
            p_acts = acts_by_person.get(pid, [])

            earliest_comp: date | None = None
            max_prog = 0.0
            for a in p_acts:
                if a.course_id == cid or (pcid and a.provider_content_id == pcid):
                    if a.progress_percent is not None and a.progress_percent > max_prog:
                        max_prog = a.progress_percent
                    if a.is_completed:
                        c_dt = a.completion_date or a.activity_period_date
                        if c_dt is not None and c_dt <= ref:
                            if earliest_comp is None or c_dt < earliest_comp:
                                earliest_comp = c_dt
                        elif c_dt is None:
                            # Complétion sans date explicite mais evidence présente
                            if earliest_comp is None:
                                earliest_comp = ref

            dur = course_dur.get(cid)
            t_st, c_st, late = self._eval_training_obligation(
                item["target_date"], dur, earliest_comp, max_prog
            )
            ob = ObligationRecord(
                obligation_id=f"TRN-{pid}-{cid}",
                person_id=pid,
                employee_email=emp.primary_email,
                kind="training",
                course_or_cert_id=cid,
                title=course_title.get(cid, cid),
                source=",".join(item["sources"]),
                target_date=item["target_date"],
                duration_hours=dur,
                training_status=t_st,
                compliance_status=c_st,
                completion_date=earliest_comp,
                late_completion=late,
            )
            obs_by_person.setdefault(pid, []).append(ob)

        for pid, c_obs in active_cert_obs.items():
            obs_by_person.setdefault(pid, []).extend(c_obs)

        summaries: dict[str, EmployeeComplianceSummary] = {}
        for pid, emp in id_engine.employees.items():
            if not emp.is_active:
                continue
            p_obs = obs_by_person.get(pid, [])
            n_comp = sum(1 for o in p_obs if o.compliance_status == "Compliant")
            n_risk = sum(1 for o in p_obs if o.compliance_status == "At Risk")
            n_non = sum(1 for o in p_obs if o.compliance_status == "Non-Compliant")

            # Précédence stricte section 3.6 :
            # Non-Compliant > Unresolved (BU manquante/non supportée) > At Risk > Compliant > Not Applicable
            if n_non > 0:
                emp_status = "Non-Compliant"
            elif not emp.bu_supported:
                emp_status = "Unresolved"
            elif n_risk > 0:
                emp_status = "At Risk"
            elif len(p_obs) > 0:
                emp_status = "Compliant"
            else:
                emp_status = "Not Applicable"

            summaries[pid] = EmployeeComplianceSummary(
                person_id=pid,
                full_name=emp.full_name,
                email=emp.primary_email,
                primary_bu=emp.primary_bu if emp.bu_supported else "Unknown",
                is_active=emp.is_active,
                bu_supported=emp.bu_supported,
                status=emp_status,
                obligations_total=len(p_obs),
                obligations_compliant=n_comp,
                obligations_at_risk=n_risk,
                obligations_non_compliant=n_non,
                obligations=p_obs,
            )

        return summaries

    @staticmethod
    def _rate(num: int, den: int) -> float | str:
        if den <= 0:
            return "N/A"
        return round((num / den) * 100.0, 2)

    def compute_kpis(
        self,
        id_engine: IdentityAndActivityEngine,
        summaries: dict[str, EmployeeComplianceSummary],
        requests: list[dict[str, Any]],
        bu_filter: str | None = None,
        provider_type_filter: str | None = None,  # "internal" | "external" | None
        person_ids_scope: set[str] | None = None,
    ) -> dict[str, Any]:
        start_dt = self.config.interval_start
        end_dt = self.config.interval_end
        ref_dt = self.config.reference_date

        # Population active dans le périmètre
        scoped_active_pids: set[str] = set()
        for pid, emp in id_engine.employees.items():
            if not emp.is_active:
                continue
            if person_ids_scope is not None and pid not in person_ids_scope:
                continue
            bu_label = emp.primary_bu if emp.bu_supported else "Unknown"
            if bu_filter and bu_label != bu_filter:
                continue
            scoped_active_pids.add(pid)

        # Sélection des activités dans l'intervalle inclusif
        interval_acts: list[NormalizedActivity] = []
        missing_date_acts = 0
        for act in id_engine.activities:
            if not act.person_id or act.person_id not in scoped_active_pids:
                continue
            if provider_type_filter == "internal" and act.provider.upper() != "IFCAM":
                continue
            if provider_type_filter == "external" and act.provider.upper() == "IFCAM":
                continue
            if act.activity_period_date is None:
                missing_date_acts += 1
                continue
            if start_dt <= act.activity_period_date <= end_dt:
                interval_acts.append(act)

        # Total Training Hours & Average Training Hours
        known_hours = [a.observed_hours for a in interval_acts if a.observed_hours is not None]
        missing_hours_count = sum(1 for a in interval_acts if a.observed_hours is None)
        total_hours_raw = sum(known_hours)
        total_hours = round(total_hours_raw, 4)
        avg_hours = round(total_hours_raw / len(scoped_active_pids), 4) if scoped_active_pids else "N/A"

        # Distinct courses & Individual participations
        distinct_courses = {(a.provider.lower(), a.provider_content_id or a.course_id) for a in interval_acts}
        distinct_participations = {(a.person_id, a.course_id or a.provider_content_id) for a in interval_acts}

        # Training Status breakdown sur les activités de l'intervalle
        status_counts = {"Completed": 0, "Not Completed": 0, "In Progress": 0, "Not Started": 0}
        for a in interval_acts:
            if a.is_completed or (a.completion_date is not None and a.completion_date <= ref_dt):
                status_counts["Completed"] += 1
            elif a.registration_end is not None and a.registration_end < ref_dt:
                status_counts["Not Completed"] += 1
            elif (a.progress_percent is not None and a.progress_percent > 0) or (a.observed_hours is not None and a.observed_hours > 0):
                status_counts["In Progress"] += 1
            else:
                status_counts["Not Started"] += 1

        # Demandes & Implementation Rate
        scoped_reqs: list[dict[str, Any]] = []
        for r in requests:
            em = clean_str(r.get("EmployeeEmail")).lower()
            pid = id_engine.resolve_email(em)
            if not pid or pid not in scoped_active_pids:
                continue
            req_dt = parse_date_flex(r.get("RequestDate"))
            if req_dt is not None and not (start_dt <= req_dt <= end_dt):
                continue
            scoped_reqs.append(r)

        approved_reqs = [r for r in scoped_reqs if clean_str(r.get("State")) == "Approved"]
        linked_req_ids = {
            a.request_id
            for a in id_engine.activities
            if a.request_id
            and (
                a.is_completed
                or (a.progress_percent is not None and a.progress_percent > 0)
                or (a.observed_hours is not None and a.observed_hours > 0)
            )
        }
        implemented_reqs = [r for r in approved_reqs if clean_str(r.get("RequestID")) in linked_req_ids]

        # Conformité (Obligation, Employee, Training)
        scoped_summaries = [summaries[pid] for pid in scoped_active_pids if pid in summaries]
        all_obs = [ob for s in scoped_summaries for ob in s.obligations]
        trn_obs = [ob for ob in all_obs if ob.kind == "training"]

        ob_num = sum(1 for o in all_obs if o.compliance_status in {"Compliant", "At Risk"})
        ob_den = len(all_obs)

        trn_num = sum(1 for o in trn_obs if o.compliance_status in {"Compliant", "At Risk"})
        trn_den = len(trn_obs)

        concerned_emps = [s for s in scoped_summaries if s.status not in {"Unresolved", "Not Applicable"}]
        emp_num = sum(1 for s in concerned_emps if s.status != "Non-Compliant")
        emp_den = len(concerned_emps)

        # Compliance by BU (somme des numérateurs/dénominateurs, avec bucket Unknown)
        by_bu: dict[str, dict[str, Any]] = {}
        for s in scoped_summaries:
            b = s.primary_bu
            slot = by_bu.setdefault(b, {
                "bu": b,
                "active_employees": 0,
                "concerned_employees": 0,
                "compliant_employees": 0,
                "obligations_total": 0,
                "obligations_compliant": 0,
            })
            slot["active_employees"] += 1
            if s.status not in {"Unresolved", "Not Applicable"}:
                slot["concerned_employees"] += 1
                if s.status != "Non-Compliant":
                    slot["compliant_employees"] += 1
            slot["obligations_total"] += s.obligations_total
            slot["obligations_compliant"] += (s.obligations_compliant + s.obligations_at_risk)

        for b, slot in by_bu.items():
            slot["employee_compliance_rate"] = self._rate(slot["compliant_employees"], slot["concerned_employees"])
            slot["obligation_compliance_rate"] = self._rate(slot["obligations_compliant"], slot["obligations_total"])

        return {
            "reference_date": ref_dt.isoformat(),
            "interval": {"start": start_dt.isoformat(), "end": end_dt.isoformat()},
            "active_headcount": len(scoped_active_pids),
            "training_requests": len(scoped_reqs),
            "approved_requests": len(approved_reqs),
            "implemented_trainings": len(implemented_reqs),
            "implementation_rate": self._rate(len(implemented_reqs), len(approved_reqs)),
            "training_status_counts": status_counts,
            "total_training_hours": total_hours,
            "average_training_hours": avg_hours,
            "missing_hours_records": missing_hours_count,
            "missing_date_records_excluded": missing_date_acts,
            "distinct_courses": len(distinct_courses),
            "individual_participations": len(distinct_participations),
            "compliance": {
                "obligation_compliance_rate": self._rate(ob_num, ob_den),
                "obligation_numerator": ob_num,
                "obligation_denominator": ob_den,
                "training_compliance_rate": self._rate(trn_num, trn_den),
                "training_numerator": trn_num,
                "training_denominator": trn_den,
                "employee_compliance_rate": self._rate(emp_num, emp_den),
                "employee_numerator": emp_num,
                "employee_denominator": emp_den,
                "by_bu": list(by_bu.values()),
            },
        }