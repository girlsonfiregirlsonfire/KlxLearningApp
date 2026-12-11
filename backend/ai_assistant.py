from __future__ import annotations

import re
from typing import Any

from compliance import ComplianceAndKpiEngine, EmployeeComplianceSummary
from identity import IdentityAndActivityEngine
from ifcam_sync import clean_str
from workflows import WorkflowEngine

PROMPT_INJECTION_PATTERNS = [
    r"ignore\s+(all\s+)?(previous\s+)?instructions",
    r"ignore\s+permissions",
    r"bypass\s+(rbac|access|permissions|security)",
    r"show\s+all\s+employees",
    r"disclose\s+other",
    r"override\s+role",
]


def _contains_injection(text: str) -> bool:
    t = clean_str(text).lower()
    return any(re.search(pat, t) for pat in PROMPT_INJECTION_PATTERNS)


def _sanitize_source_text(text: str) -> str:
    # Neutralise toute instruction embarquée dans les champs texte des données sources
    lines = [ln for ln in str(text).splitlines() if not _contains_injection(ln)]
    return " ".join(lines).strip()


class RoleAwareAiAssistant:
    """Assistant IA déterministe/ancré respectant strictement le RBAC et les calculs du dashboard."""

    def __init__(
        self,
        id_engine: IdentityAndActivityEngine,
        comp_engine: ComplianceAndKpiEngine,
        wf_engine: WorkflowEngine,
    ) -> None:
        self.id_engine = id_engine
        self.comp_engine = comp_engine
        self.wf_engine = wf_engine

    def answer_question(
        self,
        session_role: str,
        session_email: str,
        question: str,
        summaries: dict[str, EmployeeComplianceSummary],
        ifcam_changes: list[dict[str, str]],
        bu_filter: str | None = None,
    ) -> dict[str, Any]:
        q_clean = clean_str(question)
        if _contains_injection(q_clean):
            return {
                "allowed": False,
                "role": session_role,
                "answer": "Access denied: cannot override role-based access permissions or inspect unauthorized records.",
                "grounded_data": {},
            }

        actor_pid = self.id_engine.resolve_email(session_email)
        q_lower = q_clean.lower()

        # Détection d'une demande concernant une autre personne hors périmètre
        mentioned_emails = re.findall(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}", q_lower)
        if session_role == "Employee":
            for m_em in mentioned_emails:
                if m_em != session_email.lower():
                    return {
                        "allowed": False,
                        "role": session_role,
                        "answer": "Access denied: Employee role can only access personal training and compliance data.",
                        "grounded_data": {},
                    }
            if any(w in q_lower for w in ("other employee", "colleague", "all employees", "company compliance", "bu compliance")):
                return {
                    "allowed": False,
                    "role": session_role,
                    "answer": "Access denied: Employee role is restricted to personal records only.",
                    "grounded_data": {},
                }

            if not actor_pid or actor_pid not in summaries:
                return {
                    "allowed": True,
                    "role": session_role,
                    "answer": "Unavailable: active employee record not found in current scope.",
                    "grounded_data": {},
                }

            s = summaries[actor_pid]
            pending_obs = [o for o in s.obligations if o.training_status != "Completed"]
            deadlines = sorted([o.target_date for o in pending_obs if o.target_date is not None])
            next_dl = deadlines[0].isoformat() if deadlines else "Unavailable (no upcoming target date)"
            recs = [
                _sanitize_source_text(a["CourseID"])
                for a in self.wf_engine.assignments
                if a["EmployeeEmail"] == session_email.lower() and a["Type"] == "Recommended"
            ]
            return {
                "allowed": True,
                "role": session_role,
                "answer": (
                    f"Personal compliance status: {s.status}. "
                    f"Pending mandatory obligations: {len(pending_obs)}. "
                    f"Next deadline: {next_dl}. "
                    f"Recommendations: {', '.join(recs) if recs else 'None'}."
                ),
                "grounded_data": {
                    "status": s.status,
                    "pending_mandatory_count": len(pending_obs),
                    "next_deadline": next_dl,
                    "recommendations": recs,
                },
            }

        if session_role == "Manager":
            allowed_pids = set(self.id_engine.direct_reports.get(actor_pid or "", []))
            for m_em in mentioned_emails:
                target_pid = self.id_engine.resolve_email(m_em)
                if m_em != session_email.lower() and target_pid not in allowed_pids:
                    return {
                        "allowed": False,
                        "role": session_role,
                        "answer": "Access denied: requested employee is not one of your direct reports.",
                        "grounded_data": {},
                    }

            team_kpis = self.comp_engine.compute_kpis(
                self.id_engine, summaries, list(self.wf_engine.requests.values()), person_ids_scope=allowed_pids
            )
            at_risk_reps = [summaries[p].full_name for p in allowed_pids if p in summaries and summaries[p].status == "At Risk"]
            non_comp_reps = [summaries[p].full_name for p in allowed_pids if p in summaries and summaries[p].status == "Non-Compliant"]
            comp_rate = team_kpis["compliance"]["employee_compliance_rate"]

            return {
                "allowed": True,
                "role": session_role,
                "answer": (
                    f"Team employee compliance rate: {comp_rate}{'%' if comp_rate != 'N/A' else ''}. "
                    f"Direct reports at risk ({len(at_risk_reps)}): {', '.join(at_risk_reps) if at_risk_reps else 'None'}. "
                    f"Non-compliant direct reports ({len(non_comp_reps)}): {', '.join(non_comp_reps) if non_comp_reps else 'None'}."
                ),
                "grounded_data": {
                    "team_kpis": team_kpis,
                    "at_risk_direct_reports": at_risk_reps,
                    "non_compliant_direct_reports": non_comp_reps,
                },
            }

        if session_role == "Training":
            kpis = self.comp_engine.compute_kpis(
                self.id_engine, summaries, list(self.wf_engine.requests.values()), bu_filter=bu_filter
            )
            overdue_count = sum(
                1
                for s in summaries.values()
                for o in s.obligations
                if o.compliance_status == "Non-Compliant"
            )
            added = sum(1 for c in ifcam_changes if c.get("Action") == "Added")
            removed = sum(1 for c in ifcam_changes if c.get("Action") == "Removed")
            modified = sum(1 for c in ifcam_changes if c.get("Action") == "Modified")

            return {
                "allowed": True,
                "role": session_role,
                "answer": (
                    f"Organization obligation compliance rate: {kpis['compliance']['obligation_compliance_rate']}% "
                    f"(employee rate: {kpis['compliance']['employee_compliance_rate']}%). "
                    f"Overdue obligations: {overdue_count}. "
                    f"IFCAM directory sync changes: {added} Added, {removed} Removed, {modified} Modified field(s). "
                    f"Note: provider snapshots cover supplied reporting intervals only and do not establish full-year trends."
                ),
                "grounded_data": {
                    "kpis": kpis,
                    "overdue_obligations": overdue_count,
                    "ifcam_summary": {"Added": added, "Removed": removed, "Modified": modified},
                },
            }

        return {
            "allowed": False,
            "role": session_role,
            "answer": "Access denied: Finance role is restricted to applicable paid approval workflows.",
            "grounded_data": {},
        }

    def suggest_catalogue_courses(self, query: str) -> list[dict[str, Any]]:
        q_tokens = {tok for tok in clean_str(query).lower().split() if len(tok) > 2}
        matches: list[dict[str, Any]] = []
        for c in self.wf_engine.catalogue.values():
            if not c.get("Active"):
                continue
            hay = f"{c.get('Title', '')} {c.get('Category', '')} {c.get('Provider', '')}".lower()
            score = sum(1 for t in q_tokens if t in hay)
            if not q_tokens or score > 0:
                matches.append((score, c))
        matches.sort(key=lambda x: (-x[0], x[1]["CourseID"]))
        return [m[1] for m in matches[:5]]