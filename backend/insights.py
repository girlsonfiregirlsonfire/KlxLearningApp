"""Fonctions « insight » construites sur le calcul de conformité partagé (mêmes règles, même date de référence).

- mobility_cases     : parcours de mobilité — formations exigées par le nouveau profil (règles PIFOR) et kit d'arrivée.
- audit_simulation   : simulateur d'audit — échantillon aléatoire reproductible et dossier de preuves.
- compliance_forecast: météo de conformité — projection sur N semaines à partir des échéances et du comportement passé.
- org_chart          : organigramme (chaîne hiérarchique, personne, rapports directs) avec genre pour les avatars.

Aucune de ces fonctions ne modifie l'état: les actions (kit d'arrivée, trace d'audit) sont faites par l'API.
"""
from __future__ import annotations

import random
from datetime import date, timedelta
from typing import Any

import pandas as pd

from compliance import EmployeeComplianceSummary, ObligationRecord
from identity import EmployeeRecord, IdentityAndActivityEngine
from ifcam_sync import IfcamSyncEngine, canonicalize_bu, clean_record, clean_str, resolve_category
from loader import parse_date_flex, parse_json_cell

# --------------------------------------------------------------------------------------------------
# Outils communs
# --------------------------------------------------------------------------------------------------


def _iso(d: date | None) -> str:
    return d.isoformat() if d else ""


def _course_index(df_pifor_map: pd.DataFrame, default_days: int) -> dict[str, list[dict[str, Any]]]:
    """PIFORCode -> [{course_id, provider_content_id, deadline_days}] (même crosswalk que le moteur)."""
    out: dict[str, list[dict[str, Any]]] = {}
    if df_pifor_map is None or df_pifor_map.empty:
        return out
    for _, r in df_pifor_map.iterrows():
        code, cid = clean_str(r.get("PIFORCode")), clean_str(r.get("CourseID"))
        if not code or not cid:
            continue
        try:
            days = int(float(clean_str(r.get("InitialDeadlineDays")) or default_days))
        except ValueError:
            days = default_days
        out.setdefault(code, []).append({
            "course_id": cid,
            "provider_content_id": clean_str(r.get("ProviderContentID")),
            "deadline_days": days,
        })
    return out


def _completed_courses(id_engine: IdentityAndActivityEngine, pid: str, ref: date) -> dict[str, dict[str, Any]]:
    """course_id / provider_content_id -> meilleure preuve de complétion (la plus ancienne, <= date de référence)."""
    out: dict[str, dict[str, Any]] = {}
    for a in id_engine.activities:
        if a.person_id != pid or not a.is_completed:
            continue
        c_dt = a.completion_date or a.activity_period_date
        if c_dt is not None and c_dt > ref:
            continue
        ev = {
            "provider": a.provider,
            "completion_date": _iso(c_dt),
            "has_date": c_dt is not None,
            "source": f"{a.source_file}#{a.source_row}",
        }
        for key in (a.course_id, a.provider_content_id):
            if key and (key not in out or (ev["completion_date"] and ev["completion_date"] < (out[key]["completion_date"] or "9999"))):
                out[key] = ev
    return out


# --------------------------------------------------------------------------------------------------
# 1. Parcours de mobilité
# --------------------------------------------------------------------------------------------------

PROFILE_FIELDS = ("Employee Type", "Business Unit", "Role", "Team", "Job Title", "Manager", "Manager Email")
SKIPPED_SCENARIOS = {"Departure", "Unchanged"}


def _profile_of(emp: EmployeeRecord) -> dict[str, Any]:
    return {
        "Employee Type": emp.employee_type,
        "Business Unit": emp.business_unit_raw,
        "Role": emp.role,
        "Team": emp.team,
        "Job Title": emp.job_title,
        "Manager": emp.manager_name,
        "Manager Email": emp.manager_email,
    }


def _pifor_codes(profile: dict[str, Any], df_pifor_list: pd.DataFrame) -> list[str]:
    engine = IfcamSyncEngine(cols_28=[])
    codes = engine.resolve_pifor_string(
        resolve_category(profile),
        canonicalize_bu(profile.get("Business Unit")),
        profile.get("Role"),
        df_pifor_list,
        [],
        clean_str(profile.get("Full Name")) or "mobility",
    )
    return [c for c in codes.split("|") if c]


def mobility_cases(
    id_engine: IdentityAndActivityEngine,
    df_movements: pd.DataFrame,
    df_pifor_list: pd.DataFrame,
    df_pifor_map: pd.DataFrame,
    catalogue: dict[str, dict[str, Any]],
    assignments: list[dict[str, Any]],
    ref: date,
    default_deadline_days: int,
) -> list[dict[str, Any]]:
    """Pour chaque mouvement RH: profil avant/après, formations du nouveau profil et ce qui manque encore."""
    if df_movements is None or df_movements.empty:
        return []
    by_code = _course_index(df_pifor_map, default_deadline_days)
    cases: list[dict[str, Any]] = []
    for _, mv in df_movements.iterrows():
        mv_id = clean_str(mv.get("MovementID"))
        scenario = clean_str(mv.get("Scenario"))
        if not mv_id or scenario in SKIPPED_SCENARIOS:
            continue
        before_json = clean_record(parse_json_cell(mv.get("BeforeJSON"), "Employee_Movements.csv", mv_id, []))
        after_json = clean_record(parse_json_cell(mv.get("AfterJSON"), "Employee_Movements.csv", mv_id, []))
        eff = parse_date_flex(mv.get("EffectiveDate"))
        if scenario == "New Joiner":
            email = clean_str(after_json.get("Email K Lx") or after_json.get("Email")).lower()
        else:
            email = clean_str(mv.get("EmployeeEmailBefore")).lower()
        pid = id_engine.resolve_email(email)
        emp = id_engine.employees.get(pid or "")
        if emp is None:
            continue

        # Profil courant (mouvement déjà appliqué si sa date est passée), puis avant/après explicites.
        current = _profile_of(emp)
        after = {**current, **{k: v for k, v in after_json.items() if k in PROFILE_FIELDS}}
        before = None if scenario == "New Joiner" else {
            **after, **{k: v for k, v in before_json.items() if k in PROFILE_FIELDS}
        }
        after_codes = _pifor_codes(after, df_pifor_list)
        before_codes = _pifor_codes(before, df_pifor_list) if before is not None else []
        new_codes = [c for c in after_codes if c not in before_codes]
        dropped = [c for c in before_codes if c not in after_codes]

        done = _completed_courses(id_engine, emp.person_id, ref)
        emails = emp.emails | {emp.primary_email}
        assigned = {
            clean_str(a.get("CourseID")) for a in assignments
            if clean_str(a.get("EmployeeEmail")).lower() in emails and clean_str(a.get("Type")) == "Mandatory"
        }
        start = max(ref, eff) if eff else ref
        courses: list[dict[str, Any]] = []
        seen: set[str] = set()
        for code in after_codes:
            for entry in by_code.get(code, []):
                cid = entry["course_id"]
                if cid in seen:
                    continue
                seen.add(cid)
                c = catalogue.get(cid) or {}
                proof = done.get(cid) or (done.get(entry["provider_content_id"]) if entry["provider_content_id"] else None)
                status = "completed" if proof else "assigned" if cid in assigned else "missing"
                courses.append({
                    "pifor_code": code,
                    "course_id": cid,
                    "title": clean_str(c.get("Title")) or cid,
                    "duration_hours": c.get("DurationHours"),
                    "is_new_requirement": code in new_codes,
                    "status": status,
                    "completed_on": proof["completion_date"] if proof else "",
                    "suggested_target_date": _iso(start + timedelta(days=entry["deadline_days"])),
                    "active_in_catalogue": bool(c.get("Active")),
                })
        courses.sort(key=lambda x: (not x["is_new_requirement"], {"missing": 0, "assigned": 1, "completed": 2}[x["status"]], x["course_id"]))
        total = len(courses)
        n_done = sum(1 for c in courses if c["status"] == "completed")
        missing = [c for c in courses if c["status"] == "missing"]
        new_mgr_email = clean_str(after.get("Manager Email")).lower()
        new_mgr_pid = id_engine.resolve_email(new_mgr_email)
        cases.append({
            "movement_id": mv_id,
            "scenario": scenario,
            "effective_date": _iso(eff),
            "upcoming": bool(eff and eff > ref),
            "person_id": emp.person_id,
            "full_name": emp.full_name,
            "email": emp.primary_email,
            "gender": emp.gender,
            "before": {k: clean_str(before.get(k)) for k in PROFILE_FIELDS} if before else None,
            "after": {k: clean_str(after.get(k)) for k in PROFILE_FIELDS},
            "new_manager_email": new_mgr_email,
            "new_manager_name": clean_str(after.get("Manager")),
            "new_manager_person_id": new_mgr_pid or "",
            "pifor_before": before_codes,
            "pifor_after": after_codes,
            "new_requirements": new_codes,
            "no_longer_required": dropped,
            "courses": courses,
            "readiness_percent": round(100.0 * n_done / total, 2) if total else None,
            "missing_count": len(missing),
            "missing_hours": round(sum(float(c["duration_hours"] or 0) for c in missing), 2),
            "new_missing_count": sum(1 for c in missing if c["is_new_requirement"]),
        })
    cases.sort(key=lambda c: (-c["new_missing_count"], -c["missing_count"], c["effective_date"], c["movement_id"]))
    return cases


# --------------------------------------------------------------------------------------------------
# 2. Simulateur d'audit
# --------------------------------------------------------------------------------------------------

SEVERITY_ORDER = {"critical": 0, "major": 1, "minor": 2}


def _grade(score: float) -> tuple[str, str]:
    if score >= 95:
        return "A", "Audit-ready: the sample is fully evidenced."
    if score >= 85:
        return "B", "Likely to pass, with a few observations to fix."
    if score >= 70:
        return "C", "At risk: the auditor would raise findings."
    return "D", "Would fail: major evidence gaps in the sample."


def _check_obligation(
    o: ObligationRecord,
    proofs: dict[str, dict[str, Any]],
    certs: dict[str, dict[str, Any]],
) -> tuple[str, dict[str, Any] | None, str]:
    """-> (verdict ready|weak|gap, constat éventuel, preuve lisible)."""
    target = _iso(o.target_date)
    if o.kind == "certification":
        cert = certs.get(o.course_or_cert_id) or {}
        evidence = clean_str(cert.get("EvidenceReference"))
        if o.compliance_status == "Non-Compliant":
            return "gap", {"severity": "critical", "issue": f"Certification expired on {target or 'unknown date'}"}, evidence
        if not evidence:
            return "gap", {"severity": "major", "issue": "Validated certification without an evidence reference"}, ""
        if o.compliance_status == "At Risk":
            return "weak", {"severity": "minor", "issue": f"Certification expires on {target}"}, evidence
        return "ready", None, evidence

    proof = proofs.get(o.course_or_cert_id)
    if o.training_status == "Completed":
        if proof is None or not proof["has_date"]:
            return "weak", {"severity": "minor", "issue": "Completion recorded without a dated provider record"}, (proof or {}).get("source", "")
        ev = f"{proof['provider']} · {proof['source']} · completed {proof['completion_date']}"
        if o.late_completion:
            late = ""
            if o.target_date and o.completion_date:
                late = f" ({(o.completion_date - o.target_date).days} days late)"
            return "weak", {"severity": "major", "issue": f"Completed after the deadline {target}{late}"}, ev
        return "ready", None, ev
    if o.compliance_status == "Non-Compliant":
        return "gap", {"severity": "critical", "issue": f"Overdue since {target or 'unknown date'}: no completion evidence"}, ""
    if o.compliance_status == "At Risk":
        return "weak", {"severity": "minor", "issue": f"Due on {target}, {o.training_status.lower()}"}, ""
    return "ready", None, "Not yet due"


def audit_simulation(
    summaries: dict[str, EmployeeComplianceSummary],
    scope_pids: set[str],
    certifications: dict[str, dict[str, Any]],
    id_engine: IdentityAndActivityEngine,
    ref: date,
    sample_size: int,
    seed: int,
) -> dict[str, Any]:
    """Tirage reproductible (même graine = même échantillon) parmi les personnes avec au moins une obligation."""
    population = sorted(p for p in scope_pids if p in summaries and summaries[p].obligations_total > 0)
    rng = random.Random(seed)
    sample = sorted(rng.sample(population, min(sample_size, len(population))))
    people: list[dict[str, Any]] = []
    findings: list[dict[str, Any]] = []
    tally = {"ready": 0, "weak": 0, "gap": 0}
    for pid in sample:
        s = summaries[pid]
        emp = id_engine.employees.get(pid)
        proofs = _completed_courses(id_engine, pid, ref)
        rows = []
        for o in sorted(s.obligations, key=lambda o: (o.target_date is None, o.target_date or date.max)):
            verdict, finding, evidence = _check_obligation(o, proofs, certifications)
            tally[verdict] += 1
            rows.append({
                "kind": o.kind,
                "id": o.course_or_cert_id,
                "title": o.title,
                "source": o.source,
                "target_date": _iso(o.target_date),
                "training_status": o.training_status,
                "compliance_status": o.compliance_status,
                "verdict": verdict,
                "evidence": evidence,
                "issue": finding["issue"] if finding else "",
            })
            if finding:
                findings.append({**finding, "person": s.full_name, "email": s.email, "obligation": f"{o.course_or_cert_id} · {o.title}"})
        worst = min((SEVERITY_ORDER[f["severity"]] for f in findings if f["email"] == s.email), default=9)
        people.append({
            "person_id": pid,
            "full_name": s.full_name,
            "email": s.email,
            "gender": emp.gender if emp else "",
            "team": emp.team if emp else "",
            "bu": s.primary_bu,
            "status": s.status,
            "verdict": "gap" if worst <= 1 else "weak" if worst == 2 else "ready",
            "obligations": rows,
        })
    total = sum(tally.values())
    score = round(100.0 * (tally["ready"] + 0.5 * tally["weak"]) / total, 1) if total else None
    grade, verdict_text = _grade(score) if score is not None else ("N/A", "Nobody in scope has an obligation to audit.")
    findings.sort(key=lambda f: (SEVERITY_ORDER[f["severity"]], f["person"]))
    return {
        "seed": seed,
        "reference_date": ref.isoformat(),
        "population": len(population),
        "sample_size": len(sample),
        "obligations_checked": total,
        "tally": tally,
        "score": score,
        "grade": grade,
        "verdict": verdict_text,
        "findings_by_severity": {k: sum(1 for f in findings if f["severity"] == k) for k in SEVERITY_ORDER},
        "findings": findings,
        "people": people,
    }


# --------------------------------------------------------------------------------------------------
# 3. Météo de conformité
# --------------------------------------------------------------------------------------------------

PRIOR_WEIGHT = 5  # lissage bayésien: une petite équipe tend vers la moyenne de l'organisation


def weather_of(rate: float | None) -> str:
    if rate is None:
        return "none"
    if rate >= 90:
        return "sunny"
    if rate >= 80:
        return "partly"
    if rate >= 65:
        return "rain"
    return "storm"


def compliance_forecast(
    summaries: dict[str, EmployeeComplianceSummary],
    scope_pids: set[str],
    id_engine: IdentityAndActivityEngine,
    ref: date,
    group_by: str,
    weeks: int,
) -> dict[str, Any]:
    """Projection hebdomadaire du taux de conformité des obligations, par groupe.

    Une obligation non terminée dont l'échéance tombe dans la semaine sera manquée avec la probabilité
    (1 - taux de complétion à temps du groupe), taux observé sur les obligations déjà terminées.
    """
    pids = [p for p in scope_pids if p in summaries and summaries[p].obligations_total > 0]

    def key_of(pid: str) -> str:
        emp = id_engine.employees.get(pid)
        if group_by == "person":
            return summaries[pid].full_name or pid
        if group_by == "bu":
            return summaries[pid].primary_bu or "Unknown"
        return (emp.team if emp else "") or "Not set"

    def on_time_stats(obs: list[ObligationRecord]) -> tuple[int, int, list[int]]:
        done = [o for o in obs if o.training_status == "Completed" and o.target_date is not None and o.kind == "training"]
        late_days = [(o.completion_date - o.target_date).days for o in done if o.late_completion and o.completion_date]
        return sum(1 for o in done if not o.late_completion), len(done), late_days

    all_obs = [o for p in pids for o in summaries[p].obligations]
    on0, n0, _ = on_time_stats(all_obs)
    p0 = on0 / n0 if n0 else 0.8

    groups: dict[str, list[str]] = {}
    for p in pids:
        groups.setdefault(key_of(p), []).append(p)

    def project(name: str, members: list[str]) -> dict[str, Any]:
        obs = [o for p in members for o in summaries[p].obligations]
        on, n, late_days = on_time_stats(obs)
        p_on_time = (on + PRIOR_WEIGHT * p0) / (n + PRIOR_WEIGHT)
        total = len(obs)
        non_now = sum(1 for o in obs if o.compliance_status == "Non-Compliant")
        now_rate = round(100.0 * (total - non_now) / total, 2) if total else None
        expected_miss = 0.0
        series = []
        for w in range(weeks):
            start, end = ref + timedelta(days=7 * w), ref + timedelta(days=7 * (w + 1))
            due = [o for o in obs if o.training_status != "Completed" and o.compliance_status != "Non-Compliant"
                   and o.target_date is not None and start < o.target_date <= end]
            expected_miss += len(due) * (1 - p_on_time)
            rate = round(100.0 * (total - non_now - expected_miss) / total, 2) if total else None
            series.append({
                "week": w + 1,
                "start": start.isoformat(),
                "end": end.isoformat(),
                "deadlines": len(due),
                "people_due": len({o.person_id for o in due}),
                "projected_rate": rate,
                "weather": weather_of(rate),
            })
        peak = max(series, key=lambda s: s["deadlines"]) if series else None
        avg = sum(s["deadlines"] for s in series) / len(series) if series else 0
        storm_week = peak if peak and peak["deadlines"] >= 3 and peak["deadlines"] >= 2 * max(avg, 1) else None
        final = series[-1]["projected_rate"] if series else now_rate
        trend = round(final - now_rate, 2) if final is not None and now_rate is not None else None
        if storm_week:
            headline = (f"Deadline peak: {storm_week['deadlines']} trainings due between {storm_week['start']} and "
                        f"{storm_week['end']} for {storm_week['people_due']} people. On-time completion here: "
                        f"{round(100 * p_on_time)}%.")
        elif trend is not None and trend <= -5:
            headline = f"Compliance is expected to drop {abs(trend)} points in {weeks} weeks unless pending trainings are finished on time."
        elif now_rate is not None and now_rate < 65:
            headline = "Already stormy: overdue trainings must be cleared before new deadlines arrive."
        else:
            headline = "Stable: no deadline peak ahead."
        return {
            "group": name,
            "people": len(members),
            "obligations": total,
            "current_rate": now_rate,
            "current_weather": weather_of(now_rate),
            "on_time_rate": round(100.0 * p_on_time, 1),
            "on_time_observed": n,
            "avg_days_late": round(sum(late_days) / len(late_days), 1) if late_days else None,
            "forecast": series,
            "final_rate": final,
            "final_weather": weather_of(final),
            "trend": trend,
            "storm_week": storm_week["week"] if storm_week else None,
            "headline": headline,
        }

    rows = [project(k, v) for k, v in groups.items()]
    rank = {"storm": 0, "rain": 1, "partly": 2, "sunny": 3, "none": 4}
    rows.sort(key=lambda r: (rank[r["final_weather"]], r["final_rate"] if r["final_rate"] is not None else 101, -r["people"]))
    return {
        "reference_date": ref.isoformat(),
        "group_by": group_by,
        "weeks": weeks,
        "organization_on_time_rate": round(100.0 * p0, 1),
        "overall": project("Whole scope", pids) if pids else None,
        "groups": rows,
        "method": ("For each week, every unfinished training due that week counts as missed with probability "
                   "(1 - on-time rate of the group). The on-time rate is observed on trainings already completed, "
                   f"smoothed toward the scope average with a weight of {PRIOR_WEIGHT} trainings."),
    }


# --------------------------------------------------------------------------------------------------
# 4. Organigramme
# --------------------------------------------------------------------------------------------------


def _node(emp: EmployeeRecord, id_engine: IdentityAndActivityEngine, status: str | None) -> dict[str, Any]:
    return {
        "person_id": emp.person_id,
        "full_name": emp.full_name,
        "email": emp.primary_email,
        "job_title": emp.job_title,
        "team": emp.team,
        "bu": emp.primary_bu,
        "gender": emp.gender,
        "is_active": emp.is_active,
        "reports_count": len(id_engine.direct_reports.get(emp.person_id, [])),
        "status": status,
    }


def org_chart(
    id_engine: IdentityAndActivityEngine,
    focus_pid: str,
    summaries: dict[str, EmployeeComplianceSummary],
    status_pids: set[str],
    max_reports: int = 300,
) -> dict[str, Any]:
    """Chaîne des managers jusqu'au sommet, la personne, ses pairs (nombre) et ses rapports directs.

    Le statut de conformité n'est donné que pour les personnes du périmètre RBAC (status_pids).
    """
    def status(pid: str) -> str | None:
        return summaries[pid].status if pid in status_pids and pid in summaries else None

    emp = id_engine.employees[focus_pid]
    chain: list[dict[str, Any]] = []
    seen = {focus_pid}
    cur = emp
    while cur.manager_email and len(chain) < 15:
        mgr_pid = id_engine.resolve_email(cur.manager_email)
        if not mgr_pid or mgr_pid in seen or mgr_pid not in id_engine.employees:
            break
        seen.add(mgr_pid)
        cur = id_engine.employees[mgr_pid]
        chain.append(_node(cur, id_engine, status(mgr_pid)))
    chain.reverse()

    reports_pids = sorted(id_engine.direct_reports.get(focus_pid, []),
                          key=lambda p: id_engine.employees[p].full_name.lower())
    peers = 0
    if chain:
        peers = max(0, len(id_engine.direct_reports.get(chain[-1]["person_id"], [])) - 1)
    return {
        "chain": chain,
        "focus": _node(emp, id_engine, status(focus_pid)),
        "peers_count": peers,
        "reports_total": len(reports_pids),
        "reports": [_node(id_engine.employees[p], id_engine, status(p)) for p in reports_pids[:max_reports]],
    }


def org_search(id_engine: IdentityAndActivityEngine, q: str, limit: int = 15) -> list[dict[str, Any]]:
    ql = clean_str(q).lower()
    if len(ql) < 2:
        return []
    hits = [e for e in id_engine.employees.values()
            if e.is_active and (ql in e.full_name.lower() or ql in e.primary_email)]
    hits.sort(key=lambda e: (not e.full_name.lower().startswith(ql), e.full_name.lower()))
    return [{"full_name": e.full_name, "email": e.primary_email, "job_title": e.job_title,
             "team": e.team, "gender": e.gender} for e in hits[:limit]]
