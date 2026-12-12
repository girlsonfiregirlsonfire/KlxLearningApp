from __future__ import annotations

import csv
import dataclasses
import io
import json
import os
import secrets
import threading
import time
from datetime import date
from pathlib import Path
from typing import Any

from contextlib import asynccontextmanager
from dataclasses import dataclass

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from pydantic import BaseModel

from ai_assistant import RoleAwareAiAssistant
from compliance import BusinessRulesConfig, ComplianceAndKpiEngine
import data_quality as dq
import hr_import
import insights
import speech
from identity import IdentityAndActivityEngine
from ifcam_sync import IfcamSyncEngine, clean_str, write_ifcam_outputs
from persistence import StateStore
from loader import load_csv_auto, load_excel_sheet, parse_date_flex, read_ifcam_spec_columns
from snapshot import ApplicationState, SnapshotManager
from workflows import WorkflowEngine

DEMO_SESSIONS: dict[str, str] = {
    "Employee": "adriana.esteves.00279@example.invalid",
    "Manager": "adriana.ramos.01875@example.invalid",
    "Training": "pedro.almeida.luar.00030@example.invalid",
    "Finance": "pedro.almeida.luar.00030@example.invalid",
}

ALLOWED_ROLES = set(DEMO_SESSIONS.keys())

# Section 3.9: chaque session a exactement UN rôle, et l'identité est celle de la session de démo.
# Le client ne peut plus choisir son email (plus d'usurpation via ?email=...).
# KLX_REQUIRE_TOKEN=1 désactive le mode "?role=" et impose le header X-Session-Token.
REQUIRE_TOKEN = os.environ.get("KLX_REQUIRE_TOKEN", "0") == "1"


@dataclass(frozen=True)
class Session:
    role: str
    email: str


_SESSIONS: dict[str, Session] = {}


def current_session(
    role: str | None = Query(None),
    x_session_token: str | None = Header(None),
) -> Session:
    if x_session_token:
        sess = _SESSIONS.get(x_session_token)
        if sess is None:
            raise HTTPException(status_code=401, detail="Invalid or expired session token")
        return sess
    if REQUIRE_TOKEN:
        raise HTTPException(status_code=401, detail="Missing X-Session-Token header")
    r = (role or "").strip()
    if not r:
        raise HTTPException(status_code=401, detail="Missing session: send X-Session-Token header or ?role=")
    if r not in ALLOWED_ROLES:
        raise HTTPException(status_code=403, detail=f"Invalid or unauthorized role '{role}'")
    return Session(role=r, email=DEMO_SESSIONS[r])


def require_role(session: Session, *roles: str) -> None:
    if session.role not in roles:
        raise HTTPException(status_code=403, detail=f"Role '{session.role}' is not allowed for this action")


def _compute_summaries(st: ApplicationState) -> tuple[ComplianceAndKpiEngine, dict[str, Any]]:
    """Un seul calcul de conformité partagé par dashboards, exports et IA (mêmes règles, même date)."""
    raw = runtime._raw_cache or runtime._load_all_sources()
    comp_engine = ComplianceAndKpiEngine(st.config)
    summaries = comp_engine.evaluate_all(
        st.identity,
        raw["df_pifor_map"],
        st.workflows.assignments,
        list(st.workflows.certifications.values()),
        raw["df_cat"],
    )
    st.workflows.track_compliance_transitions(summaries, st.identity)
    return comp_engine, summaries


def _scope_pids(st: ApplicationState, session: Session, summaries: dict[str, Any] | None = None) -> set[str]:
    """Périmètre RBAC (section 2.15): Employee = soi, Manager = rapports directs, Training = tous."""
    actor_pid = st.identity.resolve_email(session.email)
    if session.role == "Employee":
        return {actor_pid} if actor_pid else set()
    if session.role == "Manager":
        return set(st.identity.direct_reports.get(actor_pid or "", []))
    if session.role == "Training":
        return set(summaries.keys()) if summaries is not None else set(st.identity.employees.keys())
    return set()


def _iso(d: Any) -> str:
    return d.isoformat() if d is not None and hasattr(d, "isoformat") else (d or "")


def _resolve_paths() -> tuple[Path, Path, Path]:
    root = Path(os.environ.get("KLX_PROJECT_ROOT", Path(__file__).resolve().parent.parent))
    if (root / "data/reference").exists() and (root / "data/complementary").exists():
        ref_dir = root / "data/reference"
        comp_dir = root / "data/complementary"
    elif (root / "extracted_zip/Participants/01_Reference_Datasets").exists():
        ref_dir = root / "extracted_zip/Participants/01_Reference_Datasets"
        comp_dir = root / "extracted_zip/Participants/02_Complementary_Datasets"
    else:
        ref_dir = root
        comp_dir = root
    out_dir = Path(os.environ.get("KLX_OUTPUT_DIR", root / "outputs"))
    return ref_dir, comp_dir, out_dir


class SessionCreatePayload(BaseModel):
    role: str


class ConfigUpdatePayload(BaseModel):
    reference_date: str | None = None
    interval_start: str | None = None
    interval_end: str | None = None
    short_course_max_hours: float | None = None
    short_warning_days: int | None = None
    long_warning_days: int | None = None
    cert_warning_days: int | None = None
    default_initial_deadline_days: int | None = None
    include_at_risk_in_compliant: bool | None = None
    default_language: str | None = None


class AssignmentCreatePayload(BaseModel):
    employee_email: str
    course_id: str
    assign_type: str
    target_date: str | None = None
    assigned_date: str | None = None


class BulkAssignmentPayload(BaseModel):
    employee_emails: list[str] = []
    bu: str | None = None
    course_id: str
    assign_type: str = "Mandatory"
    target_date: str | None = None


class AcceptRecPayload(BaseModel):
    employee_email: str
    assignment_id: str | None = None


class RequestCreatePayload(BaseModel):
    employee_email: str
    course_id: str
    cost_eur: float = 0.0
    duration_hours: float = 0.0
    justification: str = ""
    cost_centre: str = ""
    request_date: str | None = None


class ApprovalDecisionPayload(BaseModel):
    request_id: str
    decision: str
    decision_date: str | None = None


class ApproverConfigPayload(BaseModel):
    stage_role: str
    approver_email: str


class CertificationCreatePayload(BaseModel):
    employee_email: str
    name: str
    issuer: str
    obtained_date: str
    expiration_date: str | None = None
    role_relevant: bool = True
    evidence_ref: str
    cost_eur: float = 0.0
    replaces_cert_id: str = ""


class CertificationValidatePayload(BaseModel):
    cert_id: str
    validation_state: str
    validated_date: str | None = None


class CatalogueUpsertPayload(BaseModel):
    course_id: str | None = None
    title: str
    description: str = ""
    category: str = "General"
    duration_hours: float = 1.0
    cost_eur: float = 0.0
    provider: str = "IFCAM"
    provider_content_id: str | None = None
    external_url: str = "https://learning.example.invalid/course"
    url_provenance: str = "Catalogue UI"
    active: bool = True


class ReminderPayload(BaseModel):
    direct_report_email: str


class AiQueryPayload(BaseModel):
    question: str
    bu_filter: str | None = None

class CatalogueSuggestPayload(BaseModel):
    query: str = ""
    max_results: int = 5
    free_only: bool = False


class HubRuntime:
    def __init__(self) -> None:
        self.ref_dir, self.comp_dir, self.out_dir = _resolve_paths()
        project_root = Path(os.environ.get("KLX_PROJECT_ROOT", Path(__file__).resolve().parent.parent))
        self.store = StateStore.from_env(project_root)
        # Fichiers employés mis à jour chaque semaine: la version active vient du registre d'import.
        self.imports = hr_import.ImportRegistry.from_env(project_root, {
            "hr": self.ref_dir / "KLx360_Employee_ 18 Nov 2026 15_15.xlsx",
            "history": self.comp_dir / "Employee_Contract_History.csv",
            "movements": self.comp_dir / "Employee_Movements.csv",
            # Fichiers formation mis à jour régulièrement (instantané ou export par période).
            "ifcam": self.ref_dir / "20261118_Extract_IFCAM - Copia.csv",
            "linkedin": self.ref_dir / "LinkedIn_LearnerDetail_30Sep2026-31Oct2026.csv",
            "pluralsight": self.ref_dir / "Pluralsight_CourseSummary_202610.csv",
            "supp": self.comp_dir / "Supplementary_Learning_Activity.csv",
            "catalogue": self.comp_dir / "Training_Catalogue.csv",
            "pifor_map": self.comp_dir / "PIFOR_Course_Mapping.csv",
            "pifor_list": self.ref_dir / "IFCAM_PIFOR_Training_List_2026.xlsx",
        })
        self.imports.extra_checks = self.import_context_checks
        self.reload_lock = threading.RLock()
        self.snapshots = SnapshotManager()
        self.state: ApplicationState | None = None
        self.isolated_state: ApplicationState | None = None
        self._raw_cache: dict[str, Any] = {}
        self._diagnostics: list[dict[str, Any]] = []

    def _require_state(self, isolated: bool = False) -> ApplicationState:
        is_iso = isolated is True
        if is_iso:
            if self.isolated_state is None:
                raise HTTPException(status_code=400, detail="No active isolated test environment")
            return self.isolated_state
        if self.state is None:
            self.initialize_baseline(write_files=False)
        assert self.state is not None
        return self.state

    def _load_all_sources(self) -> dict[str, Any]:
        diags: list[dict[str, Any]] = []
        cols_28 = read_ifcam_spec_columns(self.ref_dir / "DetailsColonnes_FichierFluxAnnuaireIFCAM.xlsx")
        df_prev, d = load_csv_auto(self.ref_dir / "generic_KLx_AC_PIFOR_20261106.csv", sep=";")
        diags.extend(d)
        df_hr, d = hr_import.load_frame("hr", self.imports.active_path("hr"))
        diags.extend(d)
        df_struct, d = load_excel_sheet(self.ref_dir / "Referencial_IFCAM_Structure_2026.xlsx", "Sheet1")
        diags.extend(d)
        df_pifor_list, d = hr_import.load_frame("pifor_list", self.imports.active_path("pifor_list"))
        diags.extend(d)
        df_ifcam, d = hr_import.load_frame("ifcam", self.imports.active_path("ifcam"))
        diags.extend(d)
        # Exports par période: toutes les périodes importées, chaque ligne garde son fichier d'origine.
        df_li, d = hr_import.load_period_frames("linkedin", self.imports.period_files("linkedin"))
        diags.extend(d)
        df_ps, d = hr_import.load_period_frames("pluralsight", self.imports.period_files("pluralsight"))
        diags.extend(d)

        df_hist, d = hr_import.load_frame("history", self.imports.active_path("history"))
        diags.extend(d)
        df_mov_all, d = hr_import.load_frame("movements", self.imports.active_path("movements"))
        diags.extend(d)
        # Mouvements déjà contenus dans l'extraction RH (ou nouvel arrivant déjà présent): jamais appliqués deux fois.
        df_mov, d = hr_import.effective_movements(df_mov_all, df_hr, self.imports.active_extract("hr"))
        diags.extend(d)
        df_pifor_map, d = hr_import.load_frame("pifor_map", self.imports.active_path("pifor_map"))
        diags.extend(d)
        df_asg, d = load_csv_auto(self.comp_dir / "Training_Assignments.csv", sep=",")
        diags.extend(d)
        df_reqs, d = load_csv_auto(self.comp_dir / "Training_Requests.csv", sep=",")
        diags.extend(d)
        df_apps, d = load_csv_auto(self.comp_dir / "Training_Approvals.csv", sep=",")
        diags.extend(d)
        df_certs, d = load_csv_auto(self.comp_dir / "Certifications.csv", sep=",")
        diags.extend(d)
        df_access, d = load_csv_auto(self.comp_dir / "Platform_Access.csv", sep=",")
        diags.extend(d)
        df_supp, d = hr_import.load_frame("supp", self.imports.active_path("supp"))
        diags.extend(d)
        df_cat, d = hr_import.load_frame("catalogue", self.imports.active_path("catalogue"))
        diags.extend(d)
        df_paths, d = load_csv_auto(self.comp_dir / "Learning_Paths.csv", sep=",")
        diags.extend(d)
        df_path_asg, d = load_csv_auto(self.comp_dir / "Learning_Path_Assignments.csv", sep=",")
        diags.extend(d)

        self._diagnostics = diags
        return {
            "cols_28": cols_28,
            "df_prev": df_prev,
            "df_hr": df_hr,
            "df_struct": df_struct,
            "df_pifor_list": df_pifor_list,
            "df_ifcam": df_ifcam,
            "df_li": df_li,
            "df_ps": df_ps,
            "df_hist": df_hist,
            "df_mov": df_mov,
            "df_mov_all": df_mov_all,
            "source_files": {k: ", ".join(f.name for f in self.imports.active_files(k)) for k in hr_import.KINDS},
            "df_pifor_map": df_pifor_map,
            "df_asg": df_asg,
            "df_reqs": df_reqs,
            "df_apps": df_apps,
            "df_certs": df_certs,
            "df_access": df_access,
            "df_supp": df_supp,
            "df_cat": df_cat,
            "df_paths": df_paths,
            "df_path_asg": df_path_asg,
        }

    def initialize_baseline(self, write_files: bool = True) -> ApplicationState:
        raw = self._load_all_sources()
        self._raw_cache = raw
        cfg = BusinessRulesConfig(
            reference_date=date(2026, 12, 10),
            interval_start=date(2026, 1, 1),
            interval_end=date(2026, 12, 10),
        )
        ifcam_engine = IfcamSyncEngine(cols_28=raw["cols_28"], default_language="2")
        sync_res = ifcam_engine.sync(
            ref_date=cfg.reference_date,
            df_prev=raw["df_prev"],
            df_hr=raw["df_hr"],
            df_movements=raw["df_mov"],
            df_structures=raw["df_struct"],
            df_pifor_list=raw["df_pifor_list"],
        )

        id_engine = IdentityAndActivityEngine()
        seen_mov = id_engine.build_population(
            ref_date=cfg.reference_date,
            df_hr=raw["df_hr"],
            df_history=raw["df_hist"],
            df_movements=raw["df_mov"],
            df_structures=raw["df_struct"],
            ifcam_rows=sync_res.directory_rows,
        )
        id_engine.ingest_activities(
            df_ifcam=raw["df_ifcam"],
            df_linkedin=raw["df_li"],
            df_pluralsight=raw["df_ps"],
            df_supp=raw["df_supp"],
            df_catalogue=raw["df_cat"],
            reset=True,
        )

        wf_engine = WorkflowEngine()
        wf_engine.seed_from_datasets(
            df_catalogue=raw["df_cat"],
            df_assignments=raw["df_asg"],
            df_requests=raw["df_reqs"],
            df_approvals=raw["df_apps"],
            df_certs=raw["df_certs"],
            df_access=raw["df_access"],
            df_paths=raw["df_paths"],
            df_path_asg=raw["df_path_asg"],
        )

        if write_files:
            write_ifcam_outputs(self.out_dir, raw["cols_28"], sync_res.directory_rows, sync_res.change_report)

        st = ApplicationState(
            config=cfg,
            identity=id_engine,
            workflows=wf_engine,
            ifcam_directory=sync_res.directory_rows,
            ifcam_change_report=sync_res.change_report,
            ifcam_diagnostics=self._diagnostics + sync_res.diagnostics,
            applied_movement_ids=seen_mov,
        )
        self.state = st
        # États de conformité initiaux enregistrés sans notification (section 4.1: pas de rétrospectif).
        baseline_summaries = ComplianceAndKpiEngine(cfg).evaluate_all(
            id_engine, raw["df_pifor_map"], wf_engine.assignments, list(wf_engine.certifications.values()), raw["df_cat"])
        wf_engine.track_compliance_transitions(baseline_summaries, id_engine)
        self.snapshots.save_baseline(st, export_dir=self.out_dir)
        return st

    def recalculate_state(self, st: ApplicationState) -> dict[str, Any]:
        raw = self._raw_cache or self._load_all_sources()
        ifcam_engine = IfcamSyncEngine(cols_28=raw["cols_28"], default_language=st.config.__dict__.get("default_language", "2"))
        sync_res = ifcam_engine.sync(
            ref_date=st.config.reference_date,
            df_prev=raw["df_prev"],
            df_hr=raw["df_hr"],
            df_movements=raw["df_mov"],
            df_structures=raw["df_struct"],
            df_pifor_list=raw["df_pifor_list"],
        )
        st.ifcam_directory = sync_res.directory_rows
        st.ifcam_change_report = sync_res.change_report
        st.applied_movement_ids = st.identity.build_population(
            ref_date=st.config.reference_date,
            df_hr=raw["df_hr"],
            df_history=raw["df_hist"],
            df_movements=raw["df_mov"],
            df_structures=raw["df_struct"],
            ifcam_rows=st.ifcam_directory,
        )
        st.identity.ingest_activities(
            df_ifcam=raw["df_ifcam"],
            df_linkedin=raw["df_li"],
            df_pluralsight=raw["df_ps"],
            df_supp=raw["df_supp"],
            df_catalogue=raw["df_cat"],
            reset=True,
        )

        # Synchronise les ajouts runtime (nouvelles assignations, certifications, requêtes)
        all_asg = list(st.workflows.assignments)
        all_certs = list(st.workflows.certifications.values())
        comp_engine = ComplianceAndKpiEngine(st.config)
        summaries = comp_engine.evaluate_all(
            id_engine=st.identity,
            df_pifor_map=raw["df_pifor_map"],
            assignments=all_asg,
            certifications=all_certs,
            df_catalogue=raw["df_cat"],
        )
        st.workflows.track_compliance_transitions(summaries, st.identity)
        return summaries

    def reload_sources(self) -> ApplicationState:
        """Re-read the source files after an import and recalculate, keeping config and every workflow.
        Same path as a restart: new baseline from the files, then the saved work on top."""
        with self.reload_lock:
            old = self.state
            self._raw_cache = {}
            _DQ_CACHE.clear()
            st = self.initialize_baseline(write_files=True)
            if old is not None:
                from_file = st.workflows.catalogue
                st.workflows = old.workflows
                st.workflows.catalogue = hr_import.merge_catalogue(
                    from_file, old.workflows.catalogue, self.catalogue_edited_in_app(old))
                st.config = old.config
                self.recalculate_state(st)
            self.isolated_state = None
            self.store.save(st.config, st.workflows)
            return st

    @staticmethod
    def catalogue_edited_in_app(st: ApplicationState | None) -> set[str]:
        if st is None:
            return set()
        return {e.entity_id for e in st.workflows.audit_log
                if e.action in hr_import.CATALOGUE_APP_ACTIONS and e.entity_type == "Course"}

    def import_context_checks(self, kind: str, cmp: dict[str, Any]) -> list[str]:
        """Warnings that need the application state; shown in the preview, they also stop the automatic import."""
        if kind != "catalogue" or self.state is None:
            return []
        edited = {c.lower(): c for c in self.catalogue_edited_in_app(self.state)}
        keys = cmp.get("changed_keys", {})
        touched = sorted({edited[k] for k in keys.get("modified", []) + keys.get("removed", []) if k in edited})
        if not touched:
            return []
        return [f"{len(touched)} course(s) changed by this file were edited in the application "
                f"({', '.join(touched[:5])}): the application version is kept for them."]

    def apply_import(self, candidate_id: str, actor: str, role: str) -> dict[str, Any]:
        with self.reload_lock:
            def counts(state: ApplicationState | None) -> dict[str, int | None]:
                if state is None:
                    return {"active_people": None, "learning_records": None, "completed_records": None}
                acts = state.identity.activities
                return {"active_people": sum(1 for e in state.identity.employees.values() if e.is_active),
                        "learning_records": len(acts), "completed_records": sum(1 for a in acts if a.is_completed)}

            before = counts(self.state)
            entry = self.imports.apply(candidate_id, actor)
            st = self.reload_sources()
            after = counts(st)
            entry["active_headcount"] = {"before": before["active_people"], "after": after["active_people"]}
            entry["learning_records"] = {"before": before["learning_records"], "after": after["learning_records"],
                                         "completed_before": before["completed_records"],
                                         "completed_after": after["completed_records"]}
            action = "IMPORT_TRAINING_FILE" if entry.get("group") == "training" else "IMPORT_EMPLOYEE_FILE"
            st.workflows.record_audit(actor, role, action, entry["kind"], entry["import_id"], {
                "file": entry["name"], "sha256": entry["sha256"], "extract_date": entry.get("extract_date"),
                "period": entry.get("period"), "previous": entry.get("previous"),
                "changes": entry.get("changes_summary"), "active_headcount": entry["active_headcount"],
                "learning_records": entry["learning_records"], "warnings": entry.get("warnings", []),
            })
            self.store.save(st.config, st.workflows)
            return entry


runtime = HubRuntime()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    on_startup()
    stop = threading.Event()
    hours = float(os.environ.get("KLX_IMPORT_INTERVAL_HOURS", "24") or 0)
    if hours > 0:
        threading.Thread(target=_import_scheduler, args=(stop, hours), daemon=True, name="hr-import").start()
    threading.Thread(target=speech.warm_up, daemon=True, name="stt-warmup").start()
    yield
    stop.set()


IMPORT_STATUS: dict[str, Any] = {"last_check": None, "next_check": None, "interval_hours": None, "last_result": None}


def run_inbox_check(actor: str = "scheduler", role: str = "System") -> list[dict[str, Any]]:
    """Preview every file waiting in the inbox; apply on its own only a file with no error and no warning.
    Anything else waits in Pending for Training, who is notified."""
    st = runtime._require_state(isolated=False)
    results = []
    for cand in runtime.imports.scan_inbox(st.config.reference_date, actor=actor):
        if hr_import.auto_apply_allowed(cand):
            entry = runtime.apply_import(cand["candidate_id"], actor, role)
            results.append({"name": cand["name"], "status": "applied", "import_id": entry["import_id"]})
        else:
            results.append({"name": cand["name"], "status": cand["status"]})
            if cand["status"] in {"ready", "rejected"}:
                st = runtime._require_state(isolated=False)
                for em in {e for e in [DEMO_SESSIONS.get("Training")] if e}:
                    st.workflows.push_notification(
                        em, "Training", "import_review",
                        f"Data file to review: {cand['name']}",
                        ("Waiting for your review before import." if cand["status"] == "ready"
                         else "Rejected: " + "; ".join(cand["errors"][:2])),
                        cand["candidate_id"], f"IMPORT|{cand['candidate_id']}")
                runtime.store.save(st.config, st.workflows)
    IMPORT_STATUS["last_check"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    IMPORT_STATUS["last_result"] = results
    return results


def _import_scheduler(stop: threading.Event, hours: float) -> None:
    IMPORT_STATUS["interval_hours"] = hours
    while not stop.is_set():
        IMPORT_STATUS["next_check"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + hours * 3600))
        if stop.wait(hours * 3600):
            return
        try:
            run_inbox_check()
        except Exception as exc:  # never let the scheduler die silently
            IMPORT_STATUS["last_result"] = [{"status": "error", "message": str(exc)}]


app = FastAPI(title="KLX Learning Hub API", version="4.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.environ.get(
        "KLX_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",") if o.strip()],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)


def on_startup() -> None:
    # 1. Baseline déterministe + snapshot restaurable (section 4.1), toujours recalculés depuis les datasets.
    st = runtime.initialize_baseline(write_files=True)
    # 2. Reprise du travail sauvegardé (config + workflows) par-dessus, sans toucher au snapshot baseline.
    saved_cfg = runtime.store.load_into(st.workflows)
    if saved_cfg is not None:
        st.config = saved_cfg
        runtime.recalculate_state(st)


_MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
_NOT_PERSISTED = {"/api/session", "/api/snapshot/isolate", "/api/snapshot/restore", "/api/ai/ask", "/api/catalogue/ai-suggest"}


@app.middleware("http")
async def persist_after_change(request: Request, call_next: Any) -> Any:
    """Sauvegarde l'état réel après chaque modification réussie; la copie isolée n'est jamais persistée."""
    response = await call_next(request)
    if (
        request.method in _MUTATING_METHODS
        and response.status_code < 400
        and request.url.path.startswith("/api/")
        and request.url.path not in _NOT_PERSISTED
        and request.query_params.get("isolated", "false").lower() not in {"true", "1"}
        and runtime.state is not None
    ):
        runtime.store.save(runtime.state.config, runtime.state.workflows)
    return response


@app.get("/", response_class=HTMLResponse)
def index() -> str:
    return """
    <!doctype html>
    <html lang="en">
    <head>
      <meta charset="utf-8" />
      <title>KLX Learning Hub — Hackathon V4.0</title>
      <style>
        body { font-family: Arial, sans-serif; margin: 24px; background: #f6f8fa; color: #1f2328; }
        .bar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; background: #fff; padding: 12px; border-radius: 8px; border: 1px solid #d0d7de; }
        .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; margin-top: 16px; }
        .card { background: #fff; padding: 14px; border-radius: 8px; border: 1px solid #d0d7de; }
        pre { background: #f6f8fa; padding: 10px; border-radius: 6px; max-height: 280px; overflow: auto; font-size: 12px; }
        button { padding: 6px 12px; cursor: pointer; }
      </style>
    </head>
    <body>
      <h2>KLX Learning Hub (V4.0)</h2>
      <div class="bar">
        <label>Role:
          <select id="role">
            <option value="Employee">Employee</option>
            <option value="Manager">Manager</option>
            <option value="Training" selected>Training</option>
            <option value="Finance">Finance</option>
          </select>
        </label>
        <label>BU Filter: <input id="bu" placeholder="e.g. CACIB" /></label>
        <button onclick="loadAll()">Refresh</button>
        <button onclick="restoreBaseline()">Restore Baseline Snapshot</button>
      </div>
      <div class="grid">
        <div class="card"><h3>KPIs & Compliance</h3><pre id="kpis">Loading...</pre></div>
        <div class="card"><h3>IFCAM Sync Summary</h3><pre id="ifcam">Loading...</pre></div>
        <div class="card"><h3>Notifications & Audit</h3><pre id="audit">Loading...</pre></div>
      </div>
      <script>
        async function loadAll() {
          const role = document.getElementById('role').value;
          const bu = document.getElementById('bu').value;
          const q = new URLSearchParams({ role });
          if (bu) q.set('bu', bu);
          const kRes = await fetch('/api/kpis?' + q.toString());
          document.getElementById('kpis').textContent = JSON.stringify(await kRes.json(), null, 2);
          const iRes = await fetch('/api/ifcam/summary?role=' + encodeURIComponent(role));
          document.getElementById('ifcam').textContent = JSON.stringify(await iRes.json(), null, 2);
          const aRes = await fetch('/api/audit?role=' + encodeURIComponent(role));
          document.getElementById('audit').textContent = JSON.stringify(await aRes.json(), null, 2);
        }
        async function restoreBaseline() {
          await fetch('/api/snapshot/restore?role=Training', { method: 'POST' });
          await loadAll();
        }
        loadAll();
      </script>
    </body>
    </html>
    """


@app.get("/api/health")
def health() -> dict[str, Any]:
    st = runtime._require_state(isolated=False)
    return {
        "status": "ok",
        "reference_date": st.config.reference_date.isoformat(),
        "has_baseline_snapshot": runtime.snapshots.has_baseline(),
        "persisted_state": runtime.store.exists(),
        "active_employees": sum(1 for e in st.identity.employees.values() if e.is_active),
        "activities_count": len(st.identity.activities),
        "speech": speech.status(),
    }


@app.post("/api/session")
def create_session(payload: SessionCreatePayload) -> dict[str, Any]:
    r = payload.role.strip()
    if r not in ALLOWED_ROLES:
        raise HTTPException(status_code=403, detail=f"Invalid role '{payload.role}'")
    token = secrets.token_urlsafe(24)
    _SESSIONS[token] = Session(role=r, email=DEMO_SESSIONS[r])
    return {"token": token, "role": r, "email": DEMO_SESSIONS[r]}


@app.delete("/api/session")
def delete_session(x_session_token: str | None = Header(None)) -> dict[str, Any]:
    _SESSIONS.pop(x_session_token or "", None)
    return {"logged_out": True}


@app.get("/api/session")
def whoami(session: Session = Depends(current_session)) -> dict[str, Any]:
    return {"role": session.role, "email": session.email}


@app.post("/api/snapshot/isolate")
def snapshot_isolate(session: Session = Depends(current_session)) -> dict[str, Any]:
    require_role(session, "Training")
    runtime._require_state(isolated=False)
    runtime.isolated_state = runtime.snapshots.clone_for_isolated_test()
    return {"isolated": True, "reference_date": runtime.isolated_state.config.reference_date.isoformat()}


@app.post("/api/snapshot/restore")
def snapshot_restore(session: Session = Depends(current_session)) -> dict[str, Any]:
    require_role(session, "Training")
    runtime.isolated_state = None
    runtime.store.clear()  # le travail sauvegardé est abandonné au profit du baseline initialisé
    runtime.state = runtime.snapshots.restore_baseline()
    runtime.initialize_baseline(write_files=True)
    return {"restored": True, "reference_date": runtime.state.config.reference_date.isoformat()}


@app.get("/api/config")
def get_config(session: Session = Depends(current_session), isolated: bool = Query(False)) -> dict[str, Any]:
    # Lecture autorisée à toute session valide (date de référence affichée partout); écriture: Training seul.
    st = runtime._require_state(isolated=isolated)
    return st.config.to_dict()


@app.put("/api/config")
def update_config(
    payload: ConfigUpdatePayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    if r != "Training":
        raise HTTPException(status_code=403, detail="Only Training can modify business rules")
    st = runtime._require_state(isolated=isolated)
    before = st.config.to_dict()
    # Validation sur une copie: une valeur invalide ne laisse pas de règles à moitié appliquées.
    cfg = dataclasses.replace(st.config)

    for field_name in ("reference_date", "interval_start", "interval_end"):
        raw_val = getattr(payload, field_name)
        if raw_val:
            dt = parse_date_flex(raw_val)
            if not dt:
                raise HTTPException(status_code=400, detail=f"Invalid {field_name}")
            setattr(cfg, field_name, dt)
    if payload.short_course_max_hours is not None:
        cfg.short_course_max_hours = float(payload.short_course_max_hours)
    for field_name in ("short_warning_days", "long_warning_days", "cert_warning_days", "default_initial_deadline_days"):
        val = getattr(payload, field_name)
        if val is not None:
            if int(val) < 0:
                raise HTTPException(status_code=400, detail=f"{field_name} must be >= 0")
            setattr(cfg, field_name, int(val))
    if payload.include_at_risk_in_compliant is not None:
        cfg.include_at_risk_in_compliant = bool(payload.include_at_risk_in_compliant)
    if payload.default_language is not None:
        lang = payload.default_language.strip()
        if lang not in {"1", "2"}:
            raise HTTPException(status_code=400, detail="default_language must be '1' or '2'")
        cfg.default_language = lang
    if cfg.interval_start > cfg.interval_end:
        raise HTTPException(status_code=400, detail="interval_start must be on or before interval_end")
    st.config = cfg

    runtime.recalculate_state(st)
    after = st.config.to_dict()
    st.workflows.record_audit(em, r, "UPDATE_CONFIG", "Config", "BUSINESS_RULES", {"before": before, "after": after})
    return {"config": after}


@app.post("/api/config/reset")
def reset_config(
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    if r != "Training":
        raise HTTPException(status_code=403, detail="Only Training can reset business rules")
    st = runtime._require_state(isolated=isolated)
    st.config = BusinessRulesConfig(
        reference_date=date(2026, 12, 10),
        interval_start=date(2026, 1, 1),
        interval_end=date(2026, 12, 10),
    )
    runtime.recalculate_state(st)
    st.workflows.record_audit(em, r, "RESET_CONFIG", "Config", "BUSINESS_RULES", {"config": st.config.to_dict()})
    return {"config": st.config.to_dict()}


@app.get("/api/ifcam/summary")
def ifcam_summary(session: Session = Depends(current_session), isolated: bool = Query(False)) -> dict[str, Any]:
    r = session.role
    if r != "Training":
        raise HTTPException(status_code=403, detail="Only Training can access IFCAM directory synchronization")
    st = runtime._require_state(isolated=isolated)
    added = sum(1 for c in st.ifcam_change_report if c["Action"] == "Added")
    removed = sum(1 for c in st.ifcam_change_report if c["Action"] == "Removed")
    modified = sum(1 for c in st.ifcam_change_report if c["Action"] == "Modified")
    return {
        "directory_count": len(st.ifcam_directory),
        "change_report_count": len(st.ifcam_change_report),
        "actions": {"Added": added, "Removed": removed, "Modified": modified},
        "changes_sample": st.ifcam_change_report[:30],
        "diagnostics": st.ifcam_diagnostics[:50],
    }


def _plain(v: Any) -> Any:
    """Valeur JSON lisible: NaN/NaT -> None, dates -> ISO, le reste tel quel ou en texte."""
    if v is None:
        return None
    try:
        if v != v:  # NaN / NaT
            return None
    except Exception:
        pass
    if hasattr(v, "isoformat"):
        return v.isoformat()[:10] if getattr(v, "hour", 0) in (0, 12) else v.isoformat()
    if isinstance(v, (bool, int, float, str)):
        return v
    return str(v)


@app.get("/api/ifcam/trace")
def ifcam_trace(
    external_id: str = Query(..., min_length=1),
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    """AT14: trace d'un enregistrement de l'annuaire IFCAM jusqu'à ses sources: valeur précédente
    (annuaire fourni), ligne RH retenue (fichier + ligne), mouvements appliqués et diff champ par champ."""
    require_role(session, "Training")
    st = runtime._require_state(isolated=isolated)
    raw = runtime._raw_cache or runtime._load_all_sources()
    xid = external_id.strip()

    current = next((r for r in st.ifcam_directory if r.get("ExternalId") == xid), None)
    changes = [r for r in st.ifcam_change_report if r.get("ExternalId") == xid]
    df_prev = raw["df_prev"]
    prev_col = "ExternalID" if "ExternalID" in df_prev.columns else "ExternalId"
    prev_rows = df_prev[df_prev[prev_col].astype(str).str.strip() == xid]
    previous = {k: _plain(v) for k, v in prev_rows.iloc[0].items()} if len(prev_rows) else None
    if current is None and previous is None and not changes:
        raise HTTPException(status_code=404, detail=f"ExternalId {xid} is in neither the previous nor the generated directory")

    codes = {clean_str((current or {}).get("Code"))} - {""}
    emails = {clean_str((current or {}).get("Mail")).lower(), clean_str((previous or {}).get("Email")).lower()} - {""}
    df_hr = raw["df_hr"]
    hr_match = df_hr[
        df_hr["Internal KLx"].astype(str).str.strip().isin(codes)
        | df_hr["External KLx"].astype(str).str.strip().isin(codes)
        | df_hr["Email K Lx"].astype(str).str.strip().str.lower().isin(emails)
    ]
    hr_fields = ["Full Name", "Employee Type", "Internal KLx", "External KLx", "Business Unit", "Team", "Email K Lx",
                 "Job Title", "Role", "Manager", "Manager Email", "Entry Date", "Internalization Date", "Leave Date", "Is Active"]
    hr_rows = [
        {"source_file": raw.get("source_files", {}).get("hr", "KLx360 Employee"), "source_row": int(r["_row_number"]),
         **{f: _plain(r.get(f)) for f in hr_fields}}
        for _, r in hr_match.iterrows()
    ]

    df_mov = raw.get("df_mov_all", raw["df_mov"])
    mov_rows = []
    for idx, m in df_mov.iterrows():
        before_id = clean_str(m.get("EmployeeExternalIDBefore"))
        before_mail = clean_str(m.get("EmployeeEmailBefore")).lower()
        after = clean_str(m.get("AfterJSON"))
        if before_id == xid or (before_mail and before_mail in emails) or any(c and c in after for c in codes):
            mov_rows.append({
                "source_file": raw.get("source_files", {}).get("movements", "Employee_Movements.csv"), "source_row": int(idx) + 2,
                "MovementID": clean_str(m.get("MovementID")), "Scenario": clean_str(m.get("Scenario")),
                "EffectiveDate": clean_str(m.get("EffectiveDate")), "BeforeJSON": clean_str(m.get("BeforeJSON")),
                "AfterJSON": after, "applied": clean_str(m.get("MovementID")) in (st.applied_movement_ids or set()),
            })

    diagnostics = [d for d in st.ifcam_diagnostics if clean_str(d.get("external_id")) == xid]
    return {
        "external_id": xid,
        "current": current,
        "previous": previous,
        "changes": changes,
        "hr_rows": hr_rows,
        "movements": mov_rows,
        "diagnostics": diagnostics,
    }


@app.get("/api/ifcam/export/{kind}")
def ifcam_export(kind: str, session: Session = Depends(current_session)) -> FileResponse:
    """AT03/AT16: téléchargement du CSV 28 colonnes et du Change Report générés au baseline."""
    require_role(session, "Training")
    files = {"directory": "IFCAM_Generated_Directory.csv", "change-report": "IFCAM_Change_Report.csv"}
    if kind not in files:
        raise HTTPException(status_code=404, detail="Unknown IFCAM export")
    path = runtime.out_dir / files[kind]
    if not path.exists():
        raise HTTPException(status_code=404, detail="IFCAM output not generated yet")
    return FileResponse(path, media_type="text/csv; charset=utf-8", filename=files[kind])


@app.get("/api/diagnostics")
def import_diagnostics(
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
    limit: int = Query(200, ge=1, le=5000),
) -> dict[str, Any]:
    """AT02/AT14: diagnostics d'import (identités non résolues, valeurs hors plage, etc.)."""
    require_role(session, "Training")
    st = runtime._require_state(isolated=isolated)
    diags = list(st.identity.diagnostics)
    by_type: dict[str, int] = {}
    for d in diags:
        k = f"{clean_str(d.get('level')) or 'info'} · {clean_str(d.get('file')) or 'identity'}"
        by_type[k] = by_type.get(k, 0) + 1
    return {"count": len(diags), "by_type": by_type, "items": diags[:limit]}


@app.get("/api/kpis")
def get_kpis(
    session: Session = Depends(current_session),
    bu: str | None = Query(None),
    provider_type: str | None = Query(None),
    employee_email: str | None = Query(None),
    filters: str | None = Query(None, max_length=4000),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    if session.role == "Finance":
        raise HTTPException(status_code=403, detail="Finance role does not have access to executive learning KPIs")
    flt = _parse_filters(filters)
    st = runtime._require_state(isolated=isolated)
    comp_engine, summaries = _compute_summaries(st)

    # Employee: toujours soi; Manager: rapports directs; Training: toute la société (None = pas de restriction).
    scope_pids: set[str] | None = None if session.role == "Training" else _scope_pids(st, session)
    if employee_email:
        t_pid = st.identity.resolve_email(employee_email)
        if not t_pid or (scope_pids is not None and t_pid not in scope_pids):
            raise HTTPException(status_code=403, detail="Access denied to requested employee record")
        scope_pids = {t_pid}
    if flt:
        base = scope_pids if scope_pids is not None else set(st.identity.employees)
        scope_pids = _filter_pids(st, summaries, base, flt)

    pt = (provider_type or "").strip().lower() or None
    if pt not in {None, "internal", "external"}:
        raise HTTPException(status_code=400, detail="provider_type must be 'internal' or 'external'")

    kpis = comp_engine.compute_kpis(
        st.identity,
        summaries,
        list(st.workflows.requests.values()),
        bu_filter=bu or None,
        provider_type_filter=pt,
        person_ids_scope=scope_pids,
    )
    kpis["scope"] = {"role": session.role, "bu": bu or None, "provider_type": pt, "employee_email": employee_email,
                     "filters": {k: sorted(v) for k, v in flt.items()}}
    return kpis


# Colonnes filtrables du tableau de bord (Manager et Training), appliquées aux KPI et à la liste.
DASHBOARD_FILTERS: dict[str, tuple[str, Any]] = {
    "bu": ("Business unit", lambda e, s: (e.primary_bu if e.bu_supported else "Unknown") if e else (s.primary_bu or "Unknown")),
    "team": ("Team", lambda e, s: (e.team if e else "") or "Not set"),
    "employee_type": ("Employee type", lambda e, s: (e.employee_type if e else "") or "Not set"),
    "role": ("Role", lambda e, s: (e.role if e else "") or "Not set"),
    "job_title": ("Job title", lambda e, s: (e.job_title if e else "") or "Not set"),
    "manager": ("Manager", lambda e, s: (e.manager_name or e.manager_email if e else "") or "Not set"),
}


def _parse_filters(filters: str | None) -> dict[str, set[str]]:
    """filters = JSON {"team": ["A", "B"], "status": ["At Risk"]}; unknown columns are refused."""
    if not filters:
        return {}
    try:
        raw = json.loads(filters)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="filters must be JSON") from exc
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="filters must be a JSON object")
    out: dict[str, set[str]] = {}
    for k, v in raw.items():
        if k not in DASHBOARD_FILTERS:
            raise HTTPException(status_code=400, detail=f"Unknown filter column '{k}'")
        vals = {str(x) for x in (v if isinstance(v, list) else [v]) if str(x)}
        if vals:
            out[k] = vals
    return out


def _filter_pids(st: ApplicationState, summaries: dict[str, Any], pids: set[str],
                 flt: dict[str, set[str]]) -> set[str]:
    if not flt:
        return pids
    keep = set()
    for pid in pids:
        e, s = st.identity.employees.get(pid), summaries.get(pid)
        if all(DASHBOARD_FILTERS[k][1](e, s) in vals for k, vals in flt.items()):
            keep.add(pid)
    return keep


def _person_row(st: ApplicationState, s: Any) -> dict[str, Any]:
    emp = st.identity.employees.get(s.person_id)
    return {
        "person_id": s.person_id,
        "full_name": s.full_name,
        "email": s.email,
        "primary_bu": s.primary_bu,
        "job_title": emp.job_title if emp else "",
        "team": emp.team if emp else "",
        "employee_type": emp.employee_type if emp else "",
        "category": emp.category if emp else "",
        "role": emp.role if emp else "",
        "manager": (emp.manager_name or emp.manager_email) if emp else "",
        "entry_date": _iso(emp.entry_date) if emp else "",
        "status": s.status,
        "obligations_total": s.obligations_total,
        "obligations_compliant": s.obligations_compliant,
        "obligations_at_risk": s.obligations_at_risk,
        "obligations_non_compliant": s.obligations_non_compliant,
        "next_deadline": min(
            (_iso(o.target_date) for o in s.obligations
             if o.target_date is not None and o.training_status != "Completed"
             and o.target_date >= st.config.reference_date),
            default="",
        ),
    }


@app.get("/api/people")
def list_people(
    session: Session = Depends(current_session),
    target_email: str | None = Query(None),
    bu: str | None = Query(None),
    status: str | None = Query(None),
    q: str | None = Query(None),
    filters: str | None = Query(None, max_length=4000),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    if session.role == "Finance":
        raise HTTPException(status_code=403, detail="Finance role cannot view employee learning profiles")
    flt = _parse_filters(filters)
    st = runtime._require_state(isolated=isolated)
    _, summaries = _compute_summaries(st)
    allowed_pids = _filter_pids(st, summaries, _scope_pids(st, session, summaries), flt)

    if target_email:
        t_pid = st.identity.resolve_email(target_email)
        if not t_pid or t_pid not in allowed_pids:
            raise HTTPException(status_code=403, detail="Access denied to requested employee record")
        allowed_pids = {t_pid}

    ql = (q or "").strip().lower()
    items: list[dict[str, Any]] = []
    for pid in sorted(allowed_pids):
        s = summaries.get(pid)
        if not s:
            continue
        if bu and s.primary_bu != bu:
            continue
        if status and s.status != status:
            continue
        if ql and ql not in f"{s.full_name} {s.email} {pid}".lower():
            continue
        items.append(_person_row(st, s))
    return {"count": len(items), "items": items}


@app.get("/api/dashboard/filters")
def dashboard_filter_options(
    session: Session = Depends(current_session),
    bu: str | None = Query(None),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    """Filterable columns and their possible values (with counts) inside the caller's own scope only."""
    if session.role not in {"Manager", "Training"}:
        raise HTTPException(status_code=403, detail="Dashboard filters are available to Manager and Training")
    st = runtime._require_state(isolated=isolated)
    _, summaries = _compute_summaries(st)
    pids = [p for p in _scope_pids(st, session, summaries) if p in summaries]
    if bu:
        pids = [p for p in pids if summaries[p].primary_bu == bu]
    columns = []
    for key, (label, fn) in DASHBOARD_FILTERS.items():
        counts: dict[str, int] = {}
        for pid in pids:
            v = fn(st.identity.employees.get(pid), summaries.get(pid))
            counts[v] = counts.get(v, 0) + 1
        columns.append({"key": key, "label": label,
                        "values": [{"value": v, "count": n} for v, n in sorted(counts.items(), key=lambda x: (-x[1], x[0]))]})
    return {"people": len(pids), "columns": columns}


@app.get("/api/people/profile")
def person_profile(
    session: Session = Depends(current_session),
    target_email: str | None = Query(None),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    """AT07: profil individuel (formations, recommandations, obligations, certifications, accès, historique)."""
    if session.role == "Finance":
        raise HTTPException(status_code=403, detail="Finance role cannot view employee learning profiles")
    st = runtime._require_state(isolated=isolated)
    _, summaries = _compute_summaries(st)
    allowed_pids = _scope_pids(st, session, summaries)

    if target_email:
        pid = st.identity.resolve_email(target_email)
    elif session.role == "Employee":
        pid = st.identity.resolve_email(session.email)
    else:
        raise HTTPException(status_code=400, detail="target_email is required for this role")
    if not pid or pid not in allowed_pids:
        raise HTTPException(status_code=403, detail="Access denied to requested employee record")
    s = summaries.get(pid)
    if not s:
        raise HTTPException(status_code=404, detail="Employee not found in current population")

    em = s.email
    emails = st.identity.employees[pid].emails if pid in st.identity.employees else {em}
    catalogue = st.workflows.catalogue

    def _course_title(cid: str) -> str:
        return clean_str((catalogue.get(cid) or {}).get("Title"))

    obligations = [{
        "obligation_id": o.obligation_id,
        "kind": o.kind,
        "course_or_cert_id": o.course_or_cert_id,
        "title": o.title,
        "source": o.source,
        "target_date": _iso(o.target_date),
        "duration_hours": o.duration_hours,
        "training_status": o.training_status,
        "compliance_status": o.compliance_status,
        "completion_date": _iso(o.completion_date),
        "late_completion": o.late_completion,
    } for o in sorted(s.obligations, key=lambda o: (o.target_date is None, o.target_date or date.max))]

    assignments = [
        {**a, "Title": _course_title(a.get("CourseID", ""))}
        for a in st.workflows.assignments if a["EmployeeEmail"] in emails
    ]
    certifications = [c for c in st.workflows.certifications.values() if c["EmployeeEmail"] in emails]
    history = [{
        "provider": a.provider,
        "course_id": a.course_id,
        "provider_content_id": a.provider_content_id,
        "title": a.course_title or _course_title(a.course_id),
        "activity_date": _iso(a.activity_period_date),
        "completion_date": _iso(a.completion_date),
        "is_completed": a.is_completed,
        "progress_percent": a.progress_percent,
        "observed_hours": a.observed_hours,
        "source": f"{a.source_file}#{a.source_row}",
    } for a in st.identity.activities if a.person_id == pid]
    history.sort(key=lambda h: h["activity_date"] or "", reverse=True)

    return {
        **_person_row(st, s),
        "obligations": obligations,
        "assignments": assignments,
        "certifications": certifications,
        "platform_access": st.workflows.get_employee_platform_access(em, st.identity),
        "learning_paths": st.workflows.evaluate_learning_paths(st.identity, employee_email=em),
        "history": history,
    }


@app.post("/api/assignments")
def create_assignment(
    payload: AssignmentCreatePayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    if r not in {"Training", "Manager", "Employee"}:
        raise HTTPException(status_code=403, detail="Role not allowed to create assignments")
    st = runtime._require_state(isolated=isolated)
    if r == "Employee" and payload.employee_email.strip().lower() != em:
        raise HTTPException(status_code=403, detail="Employee can only self-enrol for own account")
    try:
        t_dt = parse_date_flex(payload.target_date) if payload.target_date else None
        a_dt = parse_date_flex(payload.assigned_date) if payload.assigned_date else st.config.reference_date
        assert a_dt is not None
        rec = st.workflows.create_assignment(
            actor_email=em,
            actor_role=r,
            employee_email=payload.employee_email,
            course_id=payload.course_id,
            assign_type=payload.assign_type,
            assigned_date=a_dt,
            target_date=t_dt,
            id_engine=st.identity,
        )
        return rec
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/assignments/bulk")
def create_bulk_assignment(
    payload: BulkAssignmentPayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    """AT01: Training assigne en masse (liste d'emails et/ou une BU); une obligation datée par personne/cours."""
    r, em = session.role, session.email
    require_role(session, "Training", "Manager")
    st = runtime._require_state(isolated=isolated)
    targets: list[str] = [e.strip().lower() for e in payload.employee_emails if e.strip()]
    if payload.bu:
        if r != "Training":
            raise HTTPException(status_code=403, detail="Only Training can assign by Business Unit")
        targets += [
            e.primary_email for e in st.identity.employees.values()
            if e.is_active and e.primary_bu == payload.bu
        ]
    targets = list(dict.fromkeys(targets))
    if not targets:
        raise HTTPException(status_code=400, detail="No target employees selected")
    t_dt = parse_date_flex(payload.target_date) if payload.target_date else None
    created: list[dict[str, Any]] = []
    errors: list[dict[str, str]] = []
    for target in targets:
        try:
            created.append(st.workflows.create_assignment(
                actor_email=em,
                actor_role=r,
                employee_email=target,
                course_id=payload.course_id,
                assign_type=payload.assign_type,
                assigned_date=st.config.reference_date,
                target_date=t_dt,
                id_engine=st.identity,
            ))
        except (PermissionError, ValueError) as exc:
            errors.append({"employee_email": target, "error": str(exc)})
    return {"created": created, "created_count": len(created), "errors": errors}


@app.post("/api/assignments/accept-recommendations")
def accept_recommendations(
    payload: AcceptRecPayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    require_role(session, "Employee", "Training")
    st = runtime._require_state(isolated=isolated)
    target_em = payload.employee_email.lower() if r == "Training" else em
    if r == "Employee" and payload.employee_email.lower() != em:
        raise HTTPException(status_code=403, detail="Employee can only accept own recommendations")
    updated = st.workflows.accept_recommendations(target_em, payload.assignment_id)
    return {"accepted": updated}


@app.post("/api/reminders")
def send_reminder(
    payload: ReminderPayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    if r != "Manager":
        raise HTTPException(status_code=403, detail="Only Manager can send reminders")
    st = runtime._require_state(isolated=isolated)
    try:
        return st.workflows.send_manager_reminder(em, r, payload.direct_report_email, st.identity)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.get("/api/requests")
def list_requests(session: Session = Depends(current_session), isolated: bool = Query(False)) -> dict[str, Any]:
    r, em = session.role, session.email
    st = runtime._require_state(isolated=isolated)
    reqs = list(st.workflows.requests.values())
    if r == "Employee":
        reqs = [q for q in reqs if q["EmployeeEmail"] == em]
    elif r == "Manager":
        mgr_pid = st.identity.resolve_email(em)
        reports = set(st.identity.direct_reports.get(mgr_pid or "", []))
        reqs = [q for q in reqs if st.identity.resolve_email(q["EmployeeEmail"]) in reports]
    elif r == "Finance":
        reqs = [q for q in reqs if float(q.get("CostEUR") or 0.0) > 0.0]
    enriched = []
    for q in reqs:
        d = dict(q)
        d["current_stage"] = st.workflows.current_pending_stage(q)
        d["applicable_stages"] = st.workflows._applicable_stages(q)
        d["CourseTitle"] = clean_str((st.workflows.catalogue.get(q.get("CourseID", "")) or {}).get("Title"))
        d["approvals"] = sorted(
            (a for a in st.workflows.approvals if a["RequestID"] == q["RequestID"]),
            key=lambda a: a["Sequence"],
        )
        d["can_act"] = bool(
            d["current_stage"] == r and st.workflows.can_act_on_request(em, r, q, st.identity)
        )
        enriched.append(d)
    enriched.sort(key=lambda d: (d.get("RequestDate") or "", d["RequestID"]), reverse=True)
    return {"items": enriched, "approvers": st.workflows.approver_identities}


@app.post("/api/requests")
def create_request(
    payload: RequestCreatePayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    require_role(session, "Employee")
    st = runtime._require_state(isolated=isolated)
    req_em = em
    req_dt = parse_date_flex(payload.request_date) if payload.request_date else st.config.reference_date
    assert req_dt is not None
    req = st.workflows.submit_training_request(
        employee_email=req_em,
        course_id=payload.course_id,
        cost_eur=payload.cost_eur,
        duration_hours=payload.duration_hours,
        justification=payload.justification,
        request_date=req_dt,
        cost_centre=payload.cost_centre,
        id_engine=st.identity,
    )
    return req


@app.post("/api/requests/decide")
def decide_request(
    payload: ApprovalDecisionPayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    if r not in {"Manager", "Training", "Finance"}:
        raise HTTPException(status_code=403, detail="Role cannot approve/reject requests")
    st = runtime._require_state(isolated=isolated)
    d_dt = parse_date_flex(payload.decision_date) if payload.decision_date else st.config.reference_date
    assert d_dt is not None
    try:
        return st.workflows.decide_training_request(
            em, r, payload.request_id, payload.decision, d_dt, id_engine=st.identity
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/approvers")
def set_approver(
    payload: ApproverConfigPayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    st = runtime._require_state(isolated=isolated)
    try:
        st.workflows.configure_approver(em, r, payload.stage_role, payload.approver_email)
        return {"approvers": st.workflows.approver_identities}
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/certifications")
def list_certifications(
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    if session.role == "Finance":
        raise HTTPException(status_code=403, detail="Finance role cannot view certification records")
    st = runtime._require_state(isolated=isolated)
    allowed = _scope_pids(st, session)
    items = [
        c for c in st.workflows.certifications.values()
        if st.identity.resolve_email(c["EmployeeEmail"]) in allowed
    ]
    items.sort(key=lambda c: c["CertificationID"])
    return {"count": len(items), "items": items}


@app.post("/api/certifications")
def register_certification(
    payload: CertificationCreatePayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    require_role(session, "Employee", "Training")
    st = runtime._require_state(isolated=isolated)
    if r == "Employee" and payload.employee_email.strip().lower() != em:
        raise HTTPException(status_code=403, detail="Employee can only register own certification")
    try:
        ob_dt = parse_date_flex(payload.obtained_date)
        assert ob_dt is not None
        exp_dt = parse_date_flex(payload.expiration_date) if payload.expiration_date else None
        cert = st.workflows.register_certification(
            employee_email=payload.employee_email,
            name=payload.name,
            issuer=payload.issuer,
            obtained_date=ob_dt,
            expiration_date=exp_dt,
            role_relevant=payload.role_relevant,
            evidence_ref=payload.evidence_ref,
            cost_eur=payload.cost_eur,
            replaces_cert_id=payload.replaces_cert_id,
            actor_email=em,
            actor_role=r,
        )
        return cert
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/certifications/validate")
def validate_certification(
    payload: CertificationValidatePayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    st = runtime._require_state(isolated=isolated)
    v_dt = parse_date_flex(payload.validated_date) if payload.validated_date else st.config.reference_date
    assert v_dt is not None
    try:
        return st.workflows.validate_certification(em, r, payload.cert_id, payload.validation_state, v_dt)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/catalogue")
def search_catalogue(
    session: Session = Depends(current_session),
    q: str = Query(""),
    category: str | None = Query(None),
    include_inactive: bool = Query(False),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    st = runtime._require_state(isolated=isolated)
    ql = q.strip().lower()
    items = []
    for c in st.workflows.catalogue.values():
        if not include_inactive and not c.get("Active"):
            continue
        if category and clean_str(c.get("Category")).lower() != category.strip().lower():
            continue
        haystack = " ".join(
            clean_str(c.get(k)) for k in ("CourseID", "Title", "Description", "Provider", "Category")
        ).lower()
        if ql and ql not in haystack:
            continue
        items.append(c)
    categories = sorted({clean_str(c.get("Category")) for c in st.workflows.catalogue.values() if c.get("Category")})
    return {"count": len(items), "items": items, "categories": categories}


@app.post("/api/catalogue")
def upsert_catalogue(
    payload: CatalogueUpsertPayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    st = runtime._require_state(isolated=isolated)
    try:
        return st.workflows.upsert_catalogue_course(
            em,
            r,
            {
                "CourseID": payload.course_id,
                "Title": payload.title,
                "Description": payload.description,
                "Category": payload.category,
                "DurationHours": payload.duration_hours,
                "CostEUR": payload.cost_eur,
                "Provider": payload.provider,
                "ProviderContentID": payload.provider_content_id,
                "ExternalURL": payload.external_url,
                "URLProvenance": payload.url_provenance,
                "Active": payload.active,
            },
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/catalogue/{course_id}/deactivate")
def deactivate_catalogue(
    course_id: str,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    st = runtime._require_state(isolated=isolated)
    try:
        return st.workflows.deactivate_catalogue_course(em, r, course_id)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/learning-paths")
def get_learning_paths(
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    if r == "Finance":
        raise HTTPException(status_code=403, detail="Finance role cannot view learning paths")
    st = runtime._require_state(isolated=isolated)
    target_em = em if r == "Employee" else None
    items = st.workflows.evaluate_learning_paths(st.identity, employee_email=target_em)
    if r == "Manager":
        reports = set(st.identity.direct_reports.get(st.identity.resolve_email(em) or "", []))
        items = [i for i in items if st.identity.resolve_email(i["employee_email"]) in reports]
    return {"items": items}


@app.post("/api/ai/ask")
def ai_ask(
    payload: AiQueryPayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    return _answer(session, payload.question, payload.bu_filter, isolated)


def _answer(session: Session, question: str, bu_filter: str | None, isolated: bool,
            spoken_language: str | None = None) -> dict[str, Any]:
    r, em = session.role, session.email
    st = runtime._require_state(isolated=isolated)
    raw = runtime._raw_cache or runtime._load_all_sources()
    comp_engine = ComplianceAndKpiEngine(st.config)
    summaries = comp_engine.evaluate_all(
        st.identity,
        raw["df_pifor_map"],
        st.workflows.assignments,
        list(st.workflows.certifications.values()),
        raw["df_cat"],
    )
    assistant = RoleAwareAiAssistant(st.identity, comp_engine, st.workflows, dq_report=_dq_report())
    res = assistant.answer_question(
        session_role=r,
        session_email=em,
        question=question,
        summaries=summaries,
        ifcam_changes=st.ifcam_change_report,
        ifcam_diagnostics=st.ifcam_diagnostics,
        bu_filter=bu_filter,
        spoken_language=spoken_language,
    )
    if not res["allowed"]:
        raise HTTPException(status_code=403, detail=res["answer"])
    return res


MAX_VOICE_BYTES = 10 * 1024 * 1024


@app.post("/api/ai/voice")
async def ai_voice(
    request: Request,
    session: Session = Depends(current_session),
    bu_filter: str | None = Query(None),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    """Message vocal: le corps de la requête est l'audio brut (webm/ogg/opus…), transcrit sur le serveur
    (Whisper, langue détectée automatiquement), puis traité exactement comme une question écrite."""
    if session.role == "Finance":
        raise HTTPException(status_code=403, detail="Access denied: Finance role is restricted to applicable paid approval workflows.")
    if not speech.enabled():
        raise HTTPException(status_code=503, detail="Voice messages are turned off on this server (KLX_STT_MODEL=none)")
    data = await request.body()
    if not data:
        raise HTTPException(status_code=400, detail="Empty voice message")
    if len(data) > MAX_VOICE_BYTES:
        raise HTTPException(status_code=413, detail="Voice message too large (10 MB maximum)")
    try:
        stt = await run_in_threadpool(speech.transcribe, data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Speech recognition unavailable: {exc}") from exc
    if not stt["text"]:
        raise HTTPException(status_code=422, detail="No speech was recognised in the voice message")
    res = await run_in_threadpool(_answer, session, stt["text"], bu_filter, isolated, stt["language"])
    return {**res, "transcript": stt["text"], "speech": stt}


@app.get("/api/notifications")
def list_notifications(
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    st = runtime._require_state(isolated=isolated)
    items = []
    for n in st.workflows.notifications:
        if r == "Training":
            items.append(n.__dict__)
        elif n.recipient_email == em and n.recipient_role == r:
            items.append(n.__dict__)
    return {"items": items}


@app.get("/api/audit")
def list_audit(session: Session = Depends(current_session), isolated: bool = Query(False)) -> dict[str, Any]:
    r = session.role
    if r not in {"Training", "Manager"}:
        raise HTTPException(status_code=403, detail="Unauthorized audit access")
    st = runtime._require_state(isolated=isolated)
    events = st.workflows.audit_log
    if r == "Manager":
        mgr_email = session.email
        report_pids = set(st.identity.direct_reports.get(st.identity.resolve_email(mgr_email) or "", []))
        report_emails = {st.identity.employees[p].primary_email for p in report_pids}

        def _visible(e: Any) -> bool:
            if e.actor == mgr_email or e.entity_id in report_pids:
                return True
            d = e.details or {}
            return any(clean_str(d.get(k)).lower() in report_emails for k in ("EmployeeEmail", "target"))

        events = [e for e in events if _visible(e)]
    return {"count": len(events), "items": [e.__dict__ for e in events[-100:]]}


_DQ_CACHE: dict[str, Any] = {}


def _dq_report() -> dict[str, Any]:
    """Data-quality report on the supplied sources. Sources are read-only, so it is cached per load."""
    raw = runtime._raw_cache or runtime._load_all_sources()
    if _DQ_CACHE.get("raw_id") != id(raw):
        st = runtime._require_state(isolated=False)
        _DQ_CACHE.clear()
        _DQ_CACHE.update(raw_id=id(raw), report=dq.build_report(raw, st.config.reference_date))
    return _DQ_CACHE["report"]


def _csv_response(rows: list[dict[str, Any]], cols: list[str], filename: str) -> StreamingResponse:
    buf = io.StringIO()
    buf.write("\ufeff")
    w = csv.DictWriter(buf, fieldnames=cols, delimiter=",", lineterminator="\r\n", extrasaction="ignore")
    w.writeheader()
    for r in rows:
        w.writerow({c: ("" if r.get(c) is None else r.get(c)) for c in cols})
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv; charset=utf-8",
                             headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@app.get("/api/data-quality")
def data_quality_summary(
    session: Session = Depends(current_session),
    anomaly_limit: int = Query(200, ge=0, le=5000),
) -> dict[str, Any]:
    """Profiling, anomalies, validated suggestion rules and protected fields (Training only).
    Read-only: nothing here changes compliance, KPIs, IFCAM or RBAC."""
    require_role(session, "Training")
    rep = _dq_report()
    prof = rep["profile"]
    datasets: dict[str, dict[str, Any]] = {}
    for p in prof:
        d = datasets.setdefault(p["dataset"], {"dataset": p["dataset"], "label": p["dataset_label"], "rows": p["rows"],
                                                "columns": 0, "cells": 0, "empty_cells": 0, "not_supplied": 0, "partial": 0})
        d["columns"] += 1
        d["cells"] += p["rows"]
        d["empty_cells"] += p["empty"]
        d["not_supplied"] += p["status"] == "not_supplied"
        d["partial"] += p["status"] == "partial"
    for d in datasets.values():
        d["completeness"] = round(1 - d["empty_cells"] / d["cells"], 4) if d["cells"] else None
    return {
        "reference_date": rep["reference_date"],
        "policy": rep["policy"],
        "datasets": sorted(datasets.values(), key=lambda d: d["completeness"] or 0),
        "columns": [p for p in prof if p["status"] != "complete"],
        "anomaly_counts": rep["anomaly_counts"],
        "anomalies": rep["anomalies"][:anomaly_limit],
        "anomaly_total": len(rep["anomalies"]),
        "rules": [r.to_dict() for r in rep["rules"]],
        "protected": rep["protected"],
        "features_doc": dq.FEATURE_DOC,
    }


@app.get("/api/data-quality/suggestions")
def data_quality_suggestions(
    session: Session = Depends(current_session),
    rule_id: str | None = Query(None),
    limit: int = Query(200, ge=1, le=5000),
) -> dict[str, Any]:
    require_role(session, "Training")
    rules = [r for r in _dq_report()["rules"] if r.status == "active" and (not rule_id or r.rule_id == rule_id)]
    if rule_id and not rules:
        raise HTTPException(status_code=404, detail="Unknown or inactive rule")
    items = [dict(s.__dict__, rule_id=r.rule_id) for r in rules for s in r.suggestions]
    return {"count": len(items), "items": items[:limit], "applied_to_calculations": False}


@app.get("/api/data-quality/export/{kind}")
def data_quality_export(
    kind: str,
    session: Session = Depends(current_session),
    dataset: str | None = Query(None),
    isolated: bool = Query(False),
) -> StreamingResponse:
    require_role(session, "Training")
    rep = _dq_report()
    if kind == "suggestions.csv":
        items = [dict(s.__dict__, rule_id=r.rule_id) for r in rep["rules"] if r.status == "active" for s in r.suggestions]
        return _csv_response(items, ["rule_id", "dataset", "source_row", "record", "column", "suggested", "confidence", "evidence"], "data_quality_suggestions.csv")
    if kind == "anomalies.csv":
        return _csv_response(rep["anomalies"], ["dataset_label", "source_row", "column", "kind", "severity", "value", "message"], "data_quality_anomalies.csv")
    if kind == "profile.csv":
        return _csv_response(rep["profile"], ["dataset_label", "column", "rows", "empty", "empty_rate", "status"], "data_quality_profile.csv")
    if kind == "features.csv":
        st = runtime._require_state(isolated=isolated)
        _, summaries = _compute_summaries(st)
        rows = dq.build_features(st.identity, summaries, st.config.reference_date)
        return _csv_response(rows, list(rows[0].keys()) if rows else ["person_id"], "employee_features.csv")
    if kind == "cleaned.csv":
        raw = runtime._raw_cache or runtime._load_all_sources()
        if not dataset or dataset not in dq.DATASET_LABELS or not isinstance(raw.get(dataset), dq.pd.DataFrame):
            raise HTTPException(status_code=400, detail="dataset must be one of: " + ", ".join(sorted(dq.DATASET_LABELS)))
        df, _ = dq.cleaned_with_suggestions(raw, dataset, rep["rules"])
        return _csv_response(df.to_dict("records"), list(df.columns), f"{dataset.removeprefix('df_')}_cleaned.csv")
    raise HTTPException(status_code=404, detail="Unknown data-quality export")


# ------------------------------------------------------------------ weekly employee-file imports (Training)


def _import_view() -> dict[str, Any]:
    reg = runtime.imports
    st = runtime._require_state(isolated=False)
    return {
        "active": [f.to_dict() for k in hr_import.KINDS for f in reg.active_files(k)],
        "pending": reg.pending(),
        "history": list(reversed(reg.data["history"][-50:])),
        "inbox": str(reg.inbox),
        "schedule": IMPORT_STATUS,
        "active_headcount": sum(1 for e in st.identity.employees.values() if e.is_active),
        "reference_date": st.config.reference_date.isoformat(),
        "auto_apply_rule": "The weekly check applies a file on its own only when it has no error and no warning; "
                           "otherwise it waits here for review.",
    }


@app.get("/api/imports")
def imports_overview(session: Session = Depends(current_session)) -> dict[str, Any]:
    require_role(session, "Training")
    return _import_view()


@app.post("/api/imports/upload")
async def imports_upload(request: Request, filename: str = Query(..., min_length=3, max_length=200),
                         session: Session = Depends(current_session)) -> dict[str, Any]:
    """Upload one employee or training file as the raw request body; it is validated and compared, never applied here."""
    require_role(session, "Training")
    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="Empty file")
    if len(body) > hr_import.MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File too large")
    safe = Path(filename).name
    incoming = runtime.imports.root / "incoming"
    incoming.mkdir(parents=True, exist_ok=True)
    tmp = incoming / f"{secrets.token_hex(6)}_{safe}"
    tmp.write_bytes(body)
    try:
        st = runtime._require_state(isolated=False)
        cand = runtime.imports.preview(tmp, st.config.reference_date, original_name=safe, actor=session.email)
    finally:
        tmp.unlink(missing_ok=True)
    return cand


@app.post("/api/imports/scan")
def imports_scan(session: Session = Depends(current_session)) -> dict[str, Any]:
    """Check the inbox folder now (same rules as the weekly check)."""
    require_role(session, "Training")
    res = run_inbox_check(actor=session.email, role="Training")
    return {"results": res, **_import_view()}


@app.post("/api/imports/{candidate_id}/apply")
def imports_apply(candidate_id: str, session: Session = Depends(current_session)) -> dict[str, Any]:
    require_role(session, "Training")
    try:
        entry = runtime.apply_import(candidate_id, session.email, "Training")
    except KeyError:
        raise HTTPException(status_code=404, detail="No pending file with this id")
    return {"applied": entry, **_import_view()}


@app.post("/api/imports/{candidate_id}/discard")
def imports_discard(candidate_id: str, session: Session = Depends(current_session)) -> dict[str, Any]:
    require_role(session, "Training")
    runtime.imports.discard(candidate_id, session.email)
    return _import_view()


@app.get("/api/imports/changes.csv")
def imports_changes_csv(id: str = Query(...), session: Session = Depends(current_session)) -> StreamingResponse:
    """Field-level changes of a pending file (candidate id) or of an applied import (import id)."""
    require_role(session, "Training")
    reg = runtime.imports
    cand = reg.data["pending"].get(id) or reg.report(Path(id).name)
    if not cand or not cand.get("changes"):
        raise HTTPException(status_code=404, detail="No change report for this id")
    return _csv_response(cand["changes"]["samples"], ["change", "key", "name", "row", "field", "before", "after"],
                         f"employee_changes_{Path(id).name}.csv")


@app.get("/api/export/compliance.csv")
def export_compliance_csv(
    session: Session = Depends(current_session),
    filters: str | None = Query(None, max_length=4000),
    isolated: bool = Query(False),
) -> StreamingResponse:
    r, em = session.role, session.email
    if r not in {"Training", "Manager", "Employee"}:
        raise HTTPException(status_code=403, detail="Unauthorized export")
    st = runtime._require_state(isolated=isolated)
    raw = runtime._raw_cache or runtime._load_all_sources()
    comp_engine = ComplianceAndKpiEngine(st.config)
    summaries = comp_engine.evaluate_all(
        st.identity,
        raw["df_pifor_map"],
        st.workflows.assignments,
        list(st.workflows.certifications.values()),
        raw["df_cat"],
    )

    actor_pid = st.identity.resolve_email(em)
    allowed_pids: set[str] = set()
    if r == "Employee" and actor_pid:
        allowed_pids.add(actor_pid)
    elif r == "Manager" and actor_pid:
        allowed_pids.update(st.identity.direct_reports.get(actor_pid, []))
    elif r == "Training":
        allowed_pids = set(summaries.keys())
    if r in {"Manager", "Training"}:  # same column filters as the dashboard
        allowed_pids = _filter_pids(st, summaries, allowed_pids, _parse_filters(filters))

    buf = io.StringIO()
    cols = ["person_id", "primary_bu", "status", "obligations_total", "obligations_compliant", "obligations_at_risk", "obligations_non_compliant"]
    writer = csv.DictWriter(buf, fieldnames=cols, delimiter=",", lineterminator="\r\n")
    writer.writeheader()
    for pid in sorted(allowed_pids):
        s = summaries.get(pid)
        if s:
            writer.writerow({c: getattr(s, c) for c in cols})

    return StreamingResponse(
        iter(["\ufeff" + buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=compliance_export.csv"},
    )

@app.post("/api/catalogue/ai-suggest")
def ai_suggest_catalogue(
    payload: CatalogueSuggestPayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    r, em = session.role, session.email
    if r == "Finance":
        raise HTTPException(status_code=403, detail="Finance role cannot access catalogue AI suggestions")
    st = runtime._require_state(isolated=isolated)
    raw = runtime._raw_cache or runtime._load_all_sources()
    comp_engine = ComplianceAndKpiEngine(st.config)
    summaries = comp_engine.evaluate_all(
        st.identity,
        raw["df_pifor_map"],
        st.workflows.assignments,
        list(st.workflows.certifications.values()),
        raw["df_cat"],
    )
    assistant = RoleAwareAiAssistant(st.identity, comp_engine, st.workflows, dq_report=_dq_report())
    res = assistant.recommend_catalogue_with_ai(
        session_role=r,
        session_email=em,
        query=payload.query,
        summaries=summaries,
        max_results=payload.max_results,
        free_only=payload.free_only,
    )
    if not res["allowed"]:
        raise HTTPException(status_code=403, detail=res["explanation"])
    return res


# ==================================================================================================
# Insights: parcours de mobilité, simulateur d'audit, météo de conformité, organigramme
# ==================================================================================================


def _mobility_scope(st: ApplicationState, session: Session, cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Training: tout; Manager: personnes qui arrivent chez lui ou ses rapports directs; Employee: soi."""
    if session.role == "Training":
        return cases
    actor_pid = st.identity.resolve_email(session.email) or ""
    if session.role == "Manager":
        reports = set(st.identity.direct_reports.get(actor_pid, []))
        return [c for c in cases if c["new_manager_person_id"] == actor_pid or c["person_id"] in reports]
    if session.role == "Employee":
        return [c for c in cases if c["person_id"] == actor_pid]
    return []


def _mobility_cases(st: ApplicationState, session: Session) -> list[dict[str, Any]]:
    if session.role == "Finance":
        raise HTTPException(status_code=403, detail="Finance role cannot view employee learning profiles")
    raw = runtime._raw_cache or runtime._load_all_sources()
    cases = insights.mobility_cases(
        st.identity, raw["df_mov_all"], raw["df_pifor_list"], raw["df_pifor_map"],
        st.workflows.catalogue, st.workflows.assignments, st.config.reference_date,
        st.config.default_initial_deadline_days,
    )
    return _mobility_scope(st, session, cases)


@app.get("/api/mobility")
def list_mobility(session: Session = Depends(current_session), isolated: bool = Query(False)) -> dict[str, Any]:
    """Parcours de mobilité: pour chaque mouvement RH, les formations exigées par le nouveau profil (règles PIFOR)."""
    st = runtime._require_state(isolated=isolated)
    cases = _mobility_cases(st, session)
    return {
        "reference_date": st.config.reference_date.isoformat(),
        "count": len(cases),
        "upcoming": sum(1 for c in cases if c["upcoming"]),
        "missing_trainings": sum(c["missing_count"] for c in cases),
        "items": cases,
    }


class ArrivalKitPayload(BaseModel):
    movement_id: str
    course_ids: list[str] | None = None  # par défaut: toutes les formations encore manquantes


@app.post("/api/mobility/arrival-kit")
def send_arrival_kit(
    payload: ArrivalKitPayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    """Crée les assignations obligatoires manquantes du nouveau profil et prévient le nouveau manager."""
    require_role(session, "Training", "Manager")
    st = runtime._require_state(isolated=isolated)
    case = next((c for c in _mobility_cases(st, session) if c["movement_id"] == payload.movement_id), None)
    if case is None:
        raise HTTPException(status_code=404, detail="Movement not found in your scope")
    wanted = set(payload.course_ids or [])
    todo = [c for c in case["courses"] if c["status"] == "missing" and c["active_in_catalogue"]
            and (not wanted or c["course_id"] in wanted)]
    created: list[dict[str, Any]] = []
    errors: list[dict[str, str]] = []
    for c in todo:
        try:
            created.append(st.workflows.create_assignment(
                actor_email=session.email,
                actor_role=session.role,
                employee_email=case["email"],
                course_id=c["course_id"],
                assign_type="Mandatory",
                assigned_date=st.config.reference_date,
                target_date=date.fromisoformat(c["suggested_target_date"]),
                id_engine=st.identity,
            ))
        except (PermissionError, ValueError) as exc:
            errors.append({"course_id": c["course_id"], "error": str(exc)})
    if created:
        st.workflows.record_audit(session.email, session.role, "ARRIVAL_KIT", "Movement", case["movement_id"], {
            "employee": case["email"], "scenario": case["scenario"],
            "courses": [a["CourseID"] for a in created],
        })
        if case["new_manager_email"] and case["new_manager_email"] != session.email:
            st.workflows.push_notification(
                recipient_email=case["new_manager_email"],
                recipient_role="Manager",
                category="arrival_kit",
                title=f"Arrival kit ready for {case['full_name']}",
                message=f"{len(created)} mandatory training(s) assigned for the new role ({case['scenario']}).",
                entity_id=case["movement_id"],
                dedup_key=f"KIT|{case['movement_id']}|{len(st.workflows.assignments)}",
            )
    return {"movement_id": case["movement_id"], "created_count": len(created), "created": created, "errors": errors}


class AuditSimPayload(BaseModel):
    sample_size: int = 25
    seed: int | None = None


def _audit_scope(st: ApplicationState, session: Session, summaries: dict[str, Any]) -> set[str]:
    require_role(session, "Training", "Manager")
    return _scope_pids(st, session, summaries)


@app.post("/api/audit-sim")
def run_audit_simulation(
    payload: AuditSimPayload,
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    """« Le régulateur arrive demain »: échantillon aléatoire reproductible et contrôle des preuves."""
    st = runtime._require_state(isolated=isolated)
    _, summaries = _compute_summaries(st)
    scope = _audit_scope(st, session, summaries)
    size = max(1, min(int(payload.sample_size), 200))
    seed = payload.seed if payload.seed is not None else secrets.randbelow(1_000_000)
    res = insights.audit_simulation(summaries, scope, st.workflows.certifications, st.identity,
                                    st.config.reference_date, size, seed)
    st.workflows.record_audit(session.email, session.role, "AUDIT_SIMULATION", "AuditSimulation", f"SIM-{seed}", {
        "sample_size": res["sample_size"], "score": res["score"], "grade": res["grade"],
        "findings": res["findings_by_severity"],
    })
    return res


@app.get("/api/audit-sim/pack.csv")
def audit_pack_csv(
    seed: int = Query(...),
    sample_size: int = Query(25, ge=1, le=200),
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> StreamingResponse:
    """Dossier de preuves du même tirage (même graine): une ligne par obligation contrôlée."""
    st = runtime._require_state(isolated=isolated)
    _, summaries = _compute_summaries(st)
    scope = _audit_scope(st, session, summaries)
    res = insights.audit_simulation(summaries, scope, st.workflows.certifications, st.identity,
                                    st.config.reference_date, sample_size, seed)
    buf = io.StringIO()
    cols = ["full_name", "email", "team", "bu", "kind", "id", "title", "source", "target_date",
            "training_status", "compliance_status", "verdict", "evidence", "issue"]
    w = csv.DictWriter(buf, fieldnames=cols)
    w.writeheader()
    for p in res["people"]:
        for o in p["obligations"]:
            w.writerow({**{k: p[k] for k in ("full_name", "email", "team", "bu")}, **{k: o[k] for k in cols[4:]}})
    return StreamingResponse(
        iter(["\ufeff" + buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename=audit_pack_seed{seed}.csv"},
    )


@app.get("/api/forecast")
def compliance_forecast(
    session: Session = Depends(current_session),
    group_by: str | None = Query(None),
    weeks: int = Query(6, ge=1, le=12),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    """Météo de conformité: projection du taux de conformité semaine par semaine."""
    if session.role == "Finance":
        raise HTTPException(status_code=403, detail="Finance role cannot view learning compliance")
    st = runtime._require_state(isolated=isolated)
    _, summaries = _compute_summaries(st)
    scope = _scope_pids(st, session, summaries)
    default = {"Training": "team", "Manager": "person", "Employee": "person"}[session.role]
    gb = group_by or default
    if gb not in {"team", "bu", "person"}:
        raise HTTPException(status_code=400, detail="group_by must be team, bu or person")
    if gb == "person" and session.role == "Training":
        raise HTTPException(status_code=400, detail="Training forecast is grouped by team or bu")
    return insights.compliance_forecast(summaries, scope, st.identity, st.config.reference_date, gb, weeks)


@app.get("/api/org-chart")
def get_org_chart(
    session: Session = Depends(current_session),
    email: str | None = Query(None),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    """Organigramme type Teams. Noms, postes et équipes sont visibles par tous (annuaire);
    le statut de conformité seulement pour les personnes du périmètre RBAC de la session."""
    st = runtime._require_state(isolated=isolated)
    _, summaries = _compute_summaries(st)
    actor_pid = st.identity.resolve_email(session.email)
    pid = st.identity.resolve_email(email) if email else actor_pid
    if not pid or pid not in st.identity.employees:
        raise HTTPException(status_code=404, detail="Person not found")
    status_pids = _scope_pids(st, session, summaries) if session.role != "Finance" else set()
    if session.role in {"Employee", "Manager"} and actor_pid:
        status_pids = status_pids | {actor_pid}
    res = insights.org_chart(st.identity, pid, summaries, status_pids)
    res["me"] = actor_pid == pid
    return res


@app.get("/api/org-chart/search")
def search_org_chart(
    q: str = Query(..., max_length=100),
    session: Session = Depends(current_session),
    isolated: bool = Query(False),
) -> dict[str, Any]:
    st = runtime._require_state(isolated=isolated)
    return {"items": insights.org_search(st.identity, q)}
