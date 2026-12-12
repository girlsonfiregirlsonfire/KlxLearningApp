from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Any

import pandas as pd

from identity import IdentityAndActivityEngine, canonical_provider, parse_float_value
from ifcam_sync import clean_str
from loader import parse_bool_flex, parse_date_flex

APPROVAL_SEQUENCE = ["Manager", "Training", "Finance"]

_ASSIGNMENT_TYPES = {
    "mandatory": "Mandatory",
    "recommended": "Recommended",
    "recommendation": "Recommended",  # libellé utilisé par Training_Assignments.csv
    "voluntary": "Voluntary",
}


def normalize_assignment_type(raw: Any) -> str:
    s = clean_str(raw)
    return _ASSIGNMENT_TYPES.get(s.lower(), s)


@dataclass
class AuditEvent:
    event_id: str
    timestamp: str
    actor: str
    role: str
    action: str
    entity_type: str
    entity_id: str
    details: dict[str, Any] = field(default_factory=dict)


@dataclass
class NotificationItem:
    notification_id: str
    created_at: str
    recipient_email: str
    recipient_role: str
    category: str
    title: str
    message: str
    entity_id: str
    dedup_key: str
    read: bool = False


class WorkflowEngine:
    """Gère les workflows métier, RBAC, notifications post-initialisation et audit trail."""

    def __init__(self) -> None:
        self.initialized: bool = False
        self.catalogue: dict[str, dict[str, Any]] = {}
        self.assignments: list[dict[str, Any]] = []
        self.requests: dict[str, dict[str, Any]] = {}
        self.approvals: list[dict[str, Any]] = []
        self.certifications: dict[str, dict[str, Any]] = {}
        self.platform_access: dict[tuple[str, str], dict[str, Any]] = {}
        self.learning_paths: dict[str, dict[str, Any]] = {}
        self.path_assignments: list[dict[str, Any]] = []
        self.approver_identities: dict[str, str] = {
            "Manager": "adriana.ramos.01875@example.invalid",
            "Training": "pedro.almeida.luar.00030@example.invalid",
            "Finance": "pedro.almeida.luar.00030@example.invalid",
        }
        self.notifications: list[NotificationItem] = []
        self._seen_notif_keys: set[str] = set()
        self.audit_log: list[AuditEvent] = []
        # Dernier état de conformité connu par obligation (AT06: notifier une transition, une seule fois).
        self.obligation_states: dict[str, str] = {}

    def record_audit(
        self,
        actor: str,
        role: str,
        action: str,
        entity_type: str,
        entity_id: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        ev = AuditEvent(
            event_id=f"AUD-{len(self.audit_log) + 1:06d}",
            timestamp=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
            actor=actor,
            role=role,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            details=details or {},
        )
        self.audit_log.append(ev)

    def push_notification(
        self,
        recipient_email: str,
        recipient_role: str,
        category: str,
        title: str,
        message: str,
        entity_id: str,
        dedup_key: str,
    ) -> None:
        # Aucune notification rétrospective lors du premier chargement de baseline
        if not self.initialized:
            return
        if dedup_key in self._seen_notif_keys:
            return
        self._seen_notif_keys.add(dedup_key)
        self.notifications.append(NotificationItem(
            notification_id=f"NOTIF-{len(self.notifications) + 1:06d}",
            created_at=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
            recipient_email=recipient_email.lower(),
            recipient_role=recipient_role,
            category=category,
            title=title,
            message=message,
            entity_id=entity_id,
            dedup_key=dedup_key,
        ))

    def seed_from_datasets(
        self,
        df_catalogue: pd.DataFrame,
        df_assignments: pd.DataFrame,
        df_requests: pd.DataFrame,
        df_approvals: pd.DataFrame,
        df_certs: pd.DataFrame,
        df_access: pd.DataFrame,
        df_paths: pd.DataFrame,
        df_path_asg: pd.DataFrame,
    ) -> None:
        self.initialized = False
        self.catalogue.clear()
        self.assignments.clear()
        self.requests.clear()
        self.approvals.clear()
        self.certifications.clear()
        self.platform_access.clear()
        self.learning_paths.clear()
        self.path_assignments.clear()

        if not df_catalogue.empty:
            for _, r in df_catalogue.iterrows():
                cid = clean_str(r.get("CourseID"))
                if not cid:
                    continue
                self.catalogue[cid] = {
                    "CourseID": cid,
                    "Provider": clean_str(r.get("Provider")),
                    "ProviderContentID": clean_str(r.get("ProviderContentID")),
                    "Title": clean_str(r.get("Title")),
                    "Description": clean_str(r.get("Description")),
                    "Category": clean_str(r.get("Category")),
                    "DurationHours": parse_float_value(r.get("DurationHours")),
                    "CostEUR": parse_float_value(r.get("CostEUR")) or 0.0,
                    "Active": parse_bool_flex(r.get("Active")),
                    "ExternalURL": clean_str(r.get("ExternalURL")),
                    "URLProvenance": clean_str(r.get("URLProvenance")),
                }

        if not df_assignments.empty:
            for _, r in df_assignments.iterrows():
                a_type = normalize_assignment_type(r.get("Type"))
                self.assignments.append({
                    "AssignmentID": clean_str(r.get("AssignmentID")),
                    "EmployeeEmail": clean_str(r.get("EmployeeEmail")).lower(),
                    "CourseID": clean_str(r.get("CourseID")),
                    "Type": a_type,
                    "SourceType": clean_str(r.get("Type")),
                    "AssignedDate": clean_str(r.get("AssignedDate")),
                    "TargetDate": clean_str(r.get("TargetDate")),
                    "Status": "Recommended" if a_type == "Recommended" else "Accepted",
                    "Provenance": clean_str(r.get("Provenance")),
                })

        if not df_approvals.empty:
            for _, r in df_approvals.iterrows():
                self.approvals.append({
                    "ApprovalID": clean_str(r.get("ApprovalID")),
                    "RequestID": clean_str(r.get("RequestID")),
                    "Sequence": int(parse_float_value(r.get("Sequence")) or 1),
                    "Role": clean_str(r.get("Role")),
                    "Decision": clean_str(r.get("Decision")),
                    "DecisionDate": clean_str(r.get("DecisionDate")),
                    "Provenance": clean_str(r.get("Provenance")),
                })

        if not df_requests.empty:
            for _, r in df_requests.iterrows():
                rid = clean_str(r.get("RequestID"))
                if not rid:
                    continue
                cost = parse_float_value(r.get("CostEUR")) or 0.0
                req_obj = {
                    "RequestID": rid,
                    "EmployeeEmail": clean_str(r.get("EmployeeEmail")).lower(),
                    "CourseID": clean_str(r.get("CourseID")),
                    "RequestDate": clean_str(r.get("RequestDate")),
                    "CostEUR": cost,
                    "Currency": clean_str(r.get("Currency")) or "EUR",
                    "State": clean_str(r.get("State")) or "Pending",
                    "Justification": clean_str(r.get("Justification")),
                    "Provenance": clean_str(r.get("Provenance")),
                }
                req_obj["State"] = self._derive_request_state(req_obj)
                self.requests[rid] = req_obj

        if not df_certs.empty:
            for _, r in df_certs.iterrows():
                cid = clean_str(r.get("CertificationID"))
                if not cid:
                    continue
                self.certifications[cid] = {
                    "CertificationID": cid,
                    "EmployeeEmail": clean_str(r.get("EmployeeEmail")).lower(),
                    "Name": clean_str(r.get("Name")),
                    "Issuer": clean_str(r.get("Issuer")),
                    "ObtainedDate": clean_str(r.get("ObtainedDate")),
                    "ExpirationDate": clean_str(r.get("ExpirationDate")),
                    "RoleRelevant": parse_bool_flex(r.get("RoleRelevant")),
                    "ValidationState": clean_str(r.get("ValidationState")) or "Pending",
                    "EvidenceReference": clean_str(r.get("EvidenceReference")),
                    "CostEUR": parse_float_value(r.get("CostEUR")) or 0.0,
                    "ReplacesCertificationID": "",
                    "Provenance": clean_str(r.get("Provenance")),
                }

        if not df_access.empty:
            for _, r in df_access.iterrows():
                em = clean_str(r.get("EmployeeEmail")).lower()
                prov = canonical_provider(r.get("Provider"))
                if em and prov:
                    self.platform_access[(em, prov.lower())] = {
                        "AccessID": clean_str(r.get("AccessID")),
                        "EmployeeEmail": em,
                        "Provider": prov,
                        "State": clean_str(r.get("State")) or "Unknown",
                        "RenewalDate": clean_str(r.get("RenewalDate")),
                        "Provenance": clean_str(r.get("Provenance")),
                    }

        if not df_paths.empty:
            for _, r in df_paths.iterrows():
                pid = clean_str(r.get("PathID"))
                if not pid:
                    continue
                p_obj = self.learning_paths.setdefault(pid, {
                    "PathID": pid,
                    "PathName": clean_str(r.get("PathName")) or pid,
                    "Modules": [],
                })
                p_obj["Modules"].append({
                    "ModuleID": clean_str(r.get("ModuleID")),
                    "CourseID": clean_str(r.get("CourseID")),
                    "Mandatory": parse_bool_flex(r.get("Mandatory")),
                    "Sequence": int(parse_float_value(r.get("Sequence")) or 1),
                })

        if not df_path_asg.empty:
            for _, r in df_path_asg.iterrows():
                self.path_assignments.append({
                    "PathAssignmentID": clean_str(r.get("PathAssignmentID")),
                    "EmployeeEmail": clean_str(r.get("EmployeeEmail")).lower(),
                    "PathID": clean_str(r.get("PathID")),
                    "AssignedDate": clean_str(r.get("AssignedDate")),
                    "TargetDate": clean_str(r.get("TargetDate")),
                    "Provenance": clean_str(r.get("Provenance")),
                })

        self.initialized = True
        self.record_audit("system", "Training", "BASELINE_INITIALIZED", "System", "INIT", {"initialized": True})

    def _applicable_stages(self, req: dict[str, Any]) -> list[str]:
        cost = float(req.get("CostEUR") or 0.0)
        return ["Manager", "Training", "Finance"] if cost > 0.0 else ["Manager", "Training"]

    def _derive_request_state(self, req: dict[str, Any]) -> str:
        rid = req["RequestID"]
        stages = self._applicable_stages(req)
        req_apps = [a for a in self.approvals if a["RequestID"] == rid]
        if any(clean_str(a.get("Decision")).lower() == "rejected" for a in req_apps):
            return "Rejected"
        approved_roles = {
            clean_str(a.get("Role"))
            for a in req_apps
            if clean_str(a.get("Decision")).lower() == "approved"
        }
        if all(st in approved_roles for st in stages):
            return "Approved"
        return "Pending"

    def current_pending_stage(self, req: dict[str, Any]) -> str | None:
        if req.get("State") != "Pending":
            return None
        rid = req["RequestID"]
        stages = self._applicable_stages(req)
        approved_roles = {
            clean_str(a.get("Role"))
            for a in self.approvals
            if a["RequestID"] == rid and clean_str(a.get("Decision")).lower() == "approved"
        }
        for st in stages:
            if st not in approved_roles:
                return st
        return None

    def stage_recipient(self, req: dict[str, Any], stage: str, id_engine: IdentityAndActivityEngine | None) -> str:
        """Le Manager d'étape est le manager RH direct du demandeur; Training/Finance sont configurés par Training."""
        if stage == "Manager" and id_engine is not None:
            req_pid = id_engine.resolve_email(req.get("EmployeeEmail"))
            for mgr_pid, reports in id_engine.direct_reports.items():
                if req_pid and req_pid in reports:
                    return id_engine.employees[mgr_pid].primary_email
            return ""
        return self.approver_identities.get(stage, "")

    def can_act_on_request(
        self,
        actor_email: str,
        actor_role: str,
        req: dict[str, Any],
        id_engine: IdentityAndActivityEngine | None,
    ) -> bool:
        if actor_role == "Manager":
            if id_engine is None:
                return False
            mgr_pid = id_engine.resolve_email(actor_email)
            req_pid = id_engine.resolve_email(req.get("EmployeeEmail"))
            return bool(mgr_pid and req_pid and req_pid in id_engine.direct_reports.get(mgr_pid, []))
        if actor_role in {"Training", "Finance"}:
            return clean_str(self.approver_identities.get(actor_role)).lower() == clean_str(actor_email).lower()
        return False

    # --- AT01: Assignations, recommandations et inscription volontaire ---
    def create_assignment(
        self,
        actor_email: str,
        actor_role: str,
        employee_email: str,
        course_id: str,
        assign_type: str,  # Mandatory | Recommended | Voluntary
        assigned_date: date,
        target_date: date | None,
        id_engine: IdentityAndActivityEngine,
    ) -> dict[str, Any]:
        course = self.catalogue.get(course_id)
        if not course or not course.get("Active"):
            raise ValueError(f"Course '{course_id}' does not exist or is inactive")

        t_norm = normalize_assignment_type(assign_type)
        emp_pid = id_engine.resolve_email(employee_email)
        actor_pid = id_engine.resolve_email(actor_email)
        if not emp_pid:
            raise ValueError(f"Unknown employee '{employee_email}'")
        if not id_engine.employees[emp_pid].is_active:
            raise ValueError(f"Employee '{employee_email}' is not active on the reference date")

        if t_norm == "Mandatory":
            if target_date is None:
                raise ValueError("Mandatory assignments require a target date")
            if actor_role == "Manager":
                if emp_pid not in id_engine.direct_reports.get(actor_pid or "", []):
                    raise PermissionError("Manager can only assign mandatory courses to direct reports")
            elif actor_role != "Training":
                raise PermissionError("Only Training or direct Manager can create mandatory assignments")
        elif t_norm == "Recommended":
            if actor_role == "Manager":
                if emp_pid not in id_engine.direct_reports.get(actor_pid or "", []):
                    raise PermissionError("Manager can only recommend courses to direct reports")
            elif actor_role != "Training":
                raise PermissionError("Only Training or direct Manager can recommend courses")
        elif t_norm == "Voluntary":
            if actor_pid != emp_pid:
                raise PermissionError("Voluntary enrolment is self-service only")
            if float(course.get("CostEUR") or 0.0) > 0.0:
                raise ValueError("Paid courses require a training request approval workflow")
        else:
            raise ValueError(f"Unsupported assignment type '{assign_type}'")

        asg_id = f"ASG-{len(self.assignments) + 1:05d}"
        rec = {
            "AssignmentID": asg_id,
            "EmployeeEmail": employee_email.lower(),
            "CourseID": course_id,
            "Type": t_norm,
            "AssignedDate": assigned_date.isoformat(),
            "TargetDate": target_date.isoformat() if target_date else "",
            "Status": "Recommended" if t_norm == "Recommended" else "Accepted",
            "Provenance": f"UI/API by {actor_email}",
        }
        self.assignments.append(rec)
        self.record_audit(actor_email, actor_role, "CREATE_ASSIGNMENT", "Assignment", asg_id, rec)
        self.push_notification(
            recipient_email=employee_email,
            recipient_role="Employee",
            category=f"assignment_{t_norm.lower()}",
            title=f"New {t_norm} training: {course['Title']}",
            message=f"{t_norm} assignment for {course_id}",
            entity_id=asg_id,
            dedup_key=f"ASG|{asg_id}",
        )
        return rec

    def accept_recommendations(self, employee_email: str, assignment_id: str | None = None) -> list[dict[str, Any]]:
        em = employee_email.lower()
        updated: list[dict[str, Any]] = []
        for a in self.assignments:
            if a["EmployeeEmail"] == em and a["Type"] == "Recommended" and a["Status"] == "Recommended":
                if assignment_id is None or a["AssignmentID"] == assignment_id:
                    a["Status"] = "Accepted"
                    updated.append(a)
                    self.record_audit(em, "Employee", "ACCEPT_RECOMMENDATION", "Assignment", a["AssignmentID"], a)
        return updated

    # --- AT09: Budget & Approbation séquentielle ---
    def configure_approver(self, actor_email: str, actor_role: str, stage_role: str, approver_email: str) -> None:
        if actor_role != "Training":
            raise PermissionError("Only Training can configure approver identities")
        if stage_role not in APPROVAL_SEQUENCE:
            raise ValueError(f"Invalid approval role '{stage_role}'")
        self.approver_identities[stage_role] = approver_email.lower()
        self.record_audit(actor_email, actor_role, "SET_APPROVER", "Config", stage_role, {"approver": approver_email})

    def submit_training_request(
        self,
        employee_email: str,
        course_id: str,
        cost_eur: float,
        duration_hours: float,
        justification: str,
        request_date: date,
        cost_centre: str = "",
        id_engine: IdentityAndActivityEngine | None = None,
    ) -> dict[str, Any]:
        rid = f"REQ-{len(self.requests) + 1:05d}"
        req = {
            "RequestID": rid,
            "EmployeeEmail": employee_email.lower(),
            "CourseID": course_id,
            "RequestDate": request_date.isoformat(),
            "CostEUR": float(cost_eur),
            "DurationHours": float(duration_hours),
            "CostCentre": cost_centre,
            "Currency": "EUR",
            "State": "Pending",
            "Justification": justification,
            "Provenance": "Application submission",
        }
        self.requests[rid] = req
        self.record_audit(employee_email, "Employee", "SUBMIT_REQUEST", "Request", rid, req)
        next_stage = self.current_pending_stage(req)
        if next_stage:
            self.push_notification(
                recipient_email=self.stage_recipient(req, next_stage, id_engine),
                recipient_role=next_stage,
                category="pending_approval",
                title=f"Pending approval ({next_stage}): {rid}",
                message=f"Request {rid} awaiting {next_stage} decision",
                entity_id=rid,
                dedup_key=f"REQ_STAGE|{rid}|{next_stage}",
            )
        return req

    def decide_training_request(
        self,
        actor_email: str,
        actor_role: str,
        request_id: str,
        decision: str,  # Approved | Rejected
        decision_date: date,
        id_engine: IdentityAndActivityEngine | None = None,
    ) -> dict[str, Any]:
        req = self.requests.get(request_id)
        if not req:
            raise ValueError(f"Unknown request '{request_id}'")
        if req["State"] != "Pending":
            raise ValueError(f"Request '{request_id}' is already finalized ({req['State']})")

        expected_stage = self.current_pending_stage(req)
        if actor_role != expected_stage:
            raise PermissionError(f"Out-of-sequence approval: expected '{expected_stage}', got '{actor_role}'")
        if not self.can_act_on_request(actor_email, actor_role, req, id_engine):
            raise PermissionError(f"'{actor_email}' is not the authorized {actor_role} approver for '{request_id}'")

        dec_norm = decision.strip().capitalize()
        if dec_norm not in {"Approved", "Rejected"}:
            raise ValueError("Decision must be Approved or Rejected")

        app_id = f"APP-{len(self.approvals) + 1:05d}"
        app_rec = {
            "ApprovalID": app_id,
            "RequestID": request_id,
            "Sequence": APPROVAL_SEQUENCE.index(actor_role) + 1,
            "Role": actor_role,
            "Decision": dec_norm,
            "DecisionDate": decision_date.isoformat(),
            "Provenance": f"Decided by {actor_email}",
        }
        self.approvals.append(app_rec)
        req["State"] = self._derive_request_state(req)
        self.record_audit(actor_email, actor_role, f"REQUEST_{dec_norm.upper()}", "Request", request_id, app_rec)

        if req["State"] == "Pending":
            nxt = self.current_pending_stage(req)
            if nxt:
                self.push_notification(
                    recipient_email=self.stage_recipient(req, nxt, id_engine),
                    recipient_role=nxt,
                    category="pending_approval",
                    title=f"Pending approval ({nxt}): {request_id}",
                    message=f"Request {request_id} moved to {nxt}",
                    entity_id=request_id,
                    dedup_key=f"REQ_STAGE|{request_id}|{nxt}",
                )
        else:
            if req["State"] == "Approved":
                self._create_assignment_from_request(req, decision_date)
            self.push_notification(
                recipient_email=req["EmployeeEmail"],
                recipient_role="Employee",
                category=f"request_{req['State'].lower()}",
                title=f"Request {request_id} {req['State']}",
                message=f"Your request {request_id} was {req['State']}",
                entity_id=request_id,
                dedup_key=f"REQ_FINAL|{request_id}|{req['State']}",
            )
        return req

    def _create_assignment_from_request(self, req: dict[str, Any], decision_date: date) -> None:
        """AT09: une demande approuvée produit une inscription (hors conformité); un rejet n'en produit aucune."""
        rid = req["RequestID"]
        # Une demande de certification payante (CourseID hors catalogue) n'ouvre pas d'inscription.
        if req.get("CourseID") not in self.catalogue:
            return
        if any(a.get("RequestID") == rid for a in self.assignments):
            return
        asg_id = f"ASG-{len(self.assignments) + 1:05d}"
        rec = {
            "AssignmentID": asg_id,
            "EmployeeEmail": req["EmployeeEmail"],
            "CourseID": req["CourseID"],
            "Type": "Voluntary",
            "AssignedDate": decision_date.isoformat(),
            "TargetDate": "",
            "Status": "Accepted",
            "RequestID": rid,
            "Provenance": f"Approved request {rid}",
        }
        self.assignments.append(rec)
        self.record_audit("system", "Training", "CREATE_ASSIGNMENT_FROM_REQUEST", "Assignment", asg_id, rec)

    # --- AT08: Certifications & Renouvellements ---
    def register_certification(
        self,
        employee_email: str,
        name: str,
        issuer: str,
        obtained_date: date,
        expiration_date: date | None,
        role_relevant: bool,
        evidence_ref: str,
        cost_eur: float = 0.0,
        replaces_cert_id: str = "",
        actor_email: str | None = None,
        actor_role: str = "Employee",
    ) -> dict[str, Any]:
        if not clean_str(evidence_ref):
            raise ValueError("EvidenceReference is mandatory for certification registration")
        cid = f"CERT-{len(self.certifications) + 1:05d}"
        cert = {
            "CertificationID": cid,
            "EmployeeEmail": employee_email.lower(),
            "Name": name,
            "Issuer": issuer,
            "ObtainedDate": obtained_date.isoformat(),
            "ExpirationDate": expiration_date.isoformat() if expiration_date else "",
            "RoleRelevant": bool(role_relevant),
            "ValidationState": "Pending",
            "EvidenceReference": evidence_ref,
            "CostEUR": float(cost_eur),
            "ReplacesCertificationID": replaces_cert_id,
            "Provenance": "Employee registration",
        }
        self.certifications[cid] = cert
        self.record_audit(actor_email or employee_email, actor_role, "REGISTER_CERTIFICATION", "Certification", cid, cert)
        return cert

    def validate_certification(
        self,
        actor_email: str,
        actor_role: str,
        cert_id: str,
        validation_state: str,  # Validated | Rejected
        validated_date: date,
    ) -> dict[str, Any]:
        if actor_role != "Training":
            raise PermissionError("Only Training can validate or reject certifications")
        cert = self.certifications.get(cert_id)
        if not cert:
            raise ValueError(f"Unknown certification '{cert_id}'")
        v_norm = validation_state.strip().capitalize()
        if v_norm not in {"Validated", "Rejected"}:
            raise ValueError("ValidationState must be Validated or Rejected")
        cert["ValidationState"] = v_norm
        cert["ValidatedDate"] = validated_date.isoformat()
        self.record_audit(actor_email, actor_role, "VALIDATE_CERTIFICATION", "Certification", cert_id, cert)
        return cert

    # --- AT10: Catalogue ---
    def upsert_catalogue_course(
        self,
        actor_email: str,
        actor_role: str,
        course_data: dict[str, Any],
    ) -> dict[str, Any]:
        if actor_role != "Training":
            raise PermissionError("Only Training can manage catalogue entries")
        cid = clean_str(course_data.get("CourseID")) or f"CRS-{len(self.catalogue) + 1:05d}"
        active = parse_bool_flex(course_data.get("Active", True))
        provider = clean_str(course_data.get("Provider"))
        url = clean_str(course_data.get("ExternalURL"))
        if not clean_str(course_data.get("Title")):
            raise ValueError("Catalogue entries require a Title")
        if active and (not provider or not url):
            raise ValueError("Active catalogue entries require Provider and ExternalURL")
        before = dict(self.catalogue[cid]) if cid in self.catalogue else None
        entry = {
            "CourseID": cid,
            "Provider": provider,
            "ProviderContentID": clean_str(course_data.get("ProviderContentID")) or clean_str((before or {}).get("ProviderContentID")) or cid,
            "Title": clean_str(course_data.get("Title")),
            "Description": clean_str(course_data.get("Description")),
            "Category": clean_str(course_data.get("Category")),
            "DurationHours": parse_float_value(course_data.get("DurationHours")) or 0.0,
            "CostEUR": parse_float_value(course_data.get("CostEUR")) or 0.0,
            "Active": active,
            "ExternalURL": url,
            "URLProvenance": clean_str(course_data.get("URLProvenance")) or "Catalogue entry",
        }
        self.catalogue[cid] = entry
        self.record_audit(
            actor_email, actor_role, "UPDATE_CATALOGUE" if before else "CREATE_CATALOGUE", "Course", cid,
            {"before": before, "after": entry},
        )
        return entry

    def deactivate_catalogue_course(self, actor_email: str, actor_role: str, course_id: str) -> dict[str, Any]:
        if actor_role != "Training":
            raise PermissionError("Only Training can deactivate catalogue entries")
        entry = self.catalogue.get(course_id)
        if not entry:
            raise ValueError(f"Unknown course '{course_id}'")
        entry["Active"] = False
        self.record_audit(actor_email, actor_role, "DEACTIVATE_CATALOGUE", "Course", course_id, entry)
        return entry

    # --- AT06: Notifications de transition risque / retard ---
    def track_compliance_transitions(self, summaries: dict[str, Any], id_engine: IdentityAndActivityEngine) -> int:
        """Compare chaque obligation à son dernier état connu et notifie l'employé et son manager direct
        quand elle passe à At Risk ou Non-Compliant. Le premier calcul ne fait qu'enregistrer les états
        (pas de notification rétrospective); une transition déjà notifiée ne l'est pas deux fois."""
        before = len(self.notifications)
        for s in summaries.values():
            emp = id_engine.employees.get(s.person_id)
            mgr_email = ""
            if emp and emp.manager_email:
                mgr_pid = id_engine.resolve_email(emp.manager_email)
                if mgr_pid and s.person_id in id_engine.direct_reports.get(mgr_pid, []):
                    mgr_email = emp.manager_email
            for ob in s.obligations:
                prev = self.obligation_states.get(ob.obligation_id)
                cur = ob.compliance_status
                self.obligation_states[ob.obligation_id] = cur
                if prev is None or prev == cur or cur not in ("At Risk", "Non-Compliant"):
                    continue
                due = ob.target_date.isoformat() if ob.target_date else "no date"
                label = "is at risk" if cur == "At Risk" else "is overdue"
                category = "status_at_risk" if cur == "At Risk" else "status_overdue"
                key = f"TRANSITION|{ob.obligation_id}|{cur}|{due}"
                self.push_notification(s.email, "Employee", category, f"Mandatory {ob.kind} {label}",
                                       f"'{ob.title}' {label} (target date {due}).", ob.obligation_id, f"{key}|E")
                if mgr_email:
                    self.push_notification(mgr_email, "Manager", category, f"Direct report {ob.kind} {label}",
                                           f"{s.full_name}: '{ob.title}' {label} (target date {due}).",
                                           ob.obligation_id, f"{key}|M")
        return len(self.notifications) - before

    # --- AT07: Rappel Manager ---
    def send_manager_reminder(
        self,
        manager_email: str,
        actor_role: str,
        direct_report_email: str,
        id_engine: IdentityAndActivityEngine,
    ) -> dict[str, Any]:
        if actor_role != "Manager":
            raise PermissionError("Only Manager can send direct-report reminders")
        mgr_pid = id_engine.resolve_email(manager_email)
        rep_pid = id_engine.resolve_email(direct_report_email)
        if not mgr_pid or not rep_pid or rep_pid not in id_engine.direct_reports.get(mgr_pid, []):
            raise PermissionError("Reminder target is not an authorized direct report")
        rem_key = f"REM|{mgr_pid}|{rep_pid}|{len(self.notifications) + 1}"
        self.push_notification(
            recipient_email=direct_report_email,
            recipient_role="Employee",
            category="manager_reminder",
            title="Training deadline reminder from your Manager",
            message=f"Manager {manager_email} sent a reminder regarding your pending mandatory training.",
            entity_id=rep_pid,
            dedup_key=rem_key,
        )
        self.record_audit(manager_email, actor_role, "SEND_REMINDER", "Employee", rep_pid, {"target": direct_report_email})
        return {"status": "sent", "to": direct_report_email}

    # --- AT11: Visibilité des accès plateformes ---
    def get_employee_platform_access(
        self,
        employee_email: str,
        id_engine: IdentityAndActivityEngine,
    ) -> list[dict[str, Any]]:
        em = employee_email.lower()
        pid = id_engine.resolve_email(em)
        activity_providers: set[str] = set()
        if pid:
            for a in id_engine.activities:
                if a.person_id == pid and a.provider:
                    activity_providers.add(canonical_provider(a.provider))

        known_providers = {"IFCAM", "LinkedIn", "Pluralsight"} | activity_providers
        for (p_em, _), rec in self.platform_access.items():
            if p_em == em:
                known_providers.add(rec["Provider"])

        result: list[dict[str, Any]] = []
        for prov in sorted(known_providers):
            fixture = self.platform_access.get((em, prov.lower()))
            entitlement_state = fixture["State"] if fixture else "Unknown"
            has_activity = any(ap.lower() == prov.lower() for ap in activity_providers)
            result.append({
                "provider": prov,
                "activity_association": has_activity,
                "entitlement_state": entitlement_state,
                "renewal_date": fixture.get("RenewalDate", "") if fixture else "",
            })
        return result

    # --- AT17: Learning Paths & Modules ---
    def evaluate_learning_paths(
        self,
        id_engine: IdentityAndActivityEngine,
        employee_email: str | None = None,
    ) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        for pa in self.path_assignments:
            em = pa["EmployeeEmail"]
            if employee_email and em != employee_email.lower():
                continue
            path_def = self.learning_paths.get(pa["PathID"])
            if not path_def:
                continue
            pid = id_engine.resolve_email(em)
            p_acts = [a for a in id_engine.activities if a.person_id == pid] if pid else []

            modules = sorted(path_def["Modules"], key=lambda m: m["Sequence"])
            if len(modules) == 0:
                results.append({
                    "path_assignment_id": pa["PathAssignmentID"],
                    "path_id": pa["PathID"],
                    "path_name": path_def["PathName"],
                    "employee_email": em,
                    "progress_percent": "N/A",
                    "status": "Validation Error",
                    "error": "Zero-module path definition",
                })
                continue

            mandatory_mods = [m for m in modules if m["Mandatory"]]
            completed_mandatory = 0
            mod_details: list[dict[str, Any]] = []

            for m in modules:
                cid = m["CourseID"]
                evidences = [a for a in p_acts if a.course_id == cid and a.is_completed]
                is_mod_done = len(evidences) > 0
                if m["Mandatory"] and is_mod_done:
                    completed_mandatory += 1
                mod_details.append({
                    "module_id": m["ModuleID"],
                    "course_id": cid,
                    "mandatory": m["Mandatory"],
                    "completed": is_mod_done,
                    "evidence_count": len(evidences),
                })

            den = len(mandatory_mods)
            if den == 0:
                prog: float | str = "N/A"
                st = "Validation Error"
            else:
                prog = round((completed_mandatory / den) * 100.0, 2)
                if completed_mandatory == 0:
                    st = "Not Started"
                elif completed_mandatory < den:
                    st = "In Progress"
                else:
                    st = "Completed"

            results.append({
                "path_assignment_id": pa["PathAssignmentID"],
                "path_id": pa["PathID"],
                "path_name": path_def["PathName"],
                "employee_email": em,
                "mandatory_completed": completed_mandatory,
                "mandatory_total": den,
                "progress_percent": prog,
                "status": st,
                "modules": mod_details,
            })
        return results