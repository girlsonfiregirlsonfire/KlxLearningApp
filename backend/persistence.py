"""Persistance de l'état métier entre redémarrages (AT05: « persist the change … reload the application »).

Seul ce qui ne peut pas être recalculé à partir des datasets est sauvegardé:
la configuration des règles métier et l'état des workflows (catalogue, assignations, demandes,
approbations, certifications, notifications, audit, approbateurs). La population, les activités
et l'annuaire IFCAM sont toujours recalculés depuis les fichiers sources.

Le fichier est un JSON lisible, écrit de façon atomique (fichier temporaire + os.replace).
La copie de test isolée (section 4.1) n'est jamais persistée.
"""
from __future__ import annotations

import json
import os
import threading
from dataclasses import asdict
from datetime import date
from pathlib import Path
from typing import Any

from compliance import BusinessRulesConfig
from loader import parse_date_flex
from workflows import AuditEvent, NotificationItem, WorkflowEngine

STATE_VERSION = 1
_DATE_FIELDS = ("reference_date", "interval_start", "interval_end")
_LOCK = threading.Lock()


def _config_to_json(cfg: BusinessRulesConfig) -> dict[str, Any]:
    return cfg.to_dict()


def _config_from_json(data: dict[str, Any]) -> BusinessRulesConfig:
    cfg = BusinessRulesConfig()
    for key, value in data.items():
        if not hasattr(cfg, key):
            continue
        if key in _DATE_FIELDS:
            parsed = parse_date_flex(value)
            if isinstance(parsed, date):
                setattr(cfg, key, parsed)
        else:
            setattr(cfg, key, value)
    return cfg


def _workflows_to_json(wf: WorkflowEngine) -> dict[str, Any]:
    return {
        "catalogue": wf.catalogue,
        "assignments": wf.assignments,
        "requests": wf.requests,
        "approvals": wf.approvals,
        "certifications": wf.certifications,
        # Les clés (email, provider) ne sont pas sérialisables en JSON: on stocke une liste.
        "platform_access": list(wf.platform_access.values()),
        "learning_paths": wf.learning_paths,
        "path_assignments": wf.path_assignments,
        "approver_identities": wf.approver_identities,
        "notifications": [asdict(n) for n in wf.notifications],
        "seen_notif_keys": sorted(wf._seen_notif_keys),
        "obligation_states": wf.obligation_states,
        "audit_log": [asdict(e) for e in wf.audit_log],
    }


def _workflows_from_json(wf: WorkflowEngine, data: dict[str, Any]) -> None:
    wf.catalogue = data["catalogue"]
    wf.assignments = data["assignments"]
    wf.requests = data["requests"]
    wf.approvals = data["approvals"]
    wf.certifications = data["certifications"]
    wf.platform_access = {
        (rec["EmployeeEmail"], rec["Provider"].lower()): rec for rec in data["platform_access"]
    }
    wf.learning_paths = data["learning_paths"]
    wf.path_assignments = data["path_assignments"]
    wf.approver_identities = data["approver_identities"]
    wf.notifications = [NotificationItem(**n) for n in data["notifications"]]
    wf._seen_notif_keys = set(data["seen_notif_keys"])
    wf.obligation_states = dict(data.get("obligation_states", {}))
    wf.audit_log = [AuditEvent(**e) for e in data["audit_log"]]
    wf.initialized = True


class StateStore:
    """Sauvegarde/chargement de l'état de travail. Désactivable avec KLX_PERSIST=0."""

    def __init__(self, path: Path, enabled: bool = True) -> None:
        self.path = path
        self.enabled = enabled

    @classmethod
    def from_env(cls, project_root: Path) -> "StateStore":
        enabled = os.environ.get("KLX_PERSIST", "1") != "0"
        state_dir = Path(os.environ.get("KLX_STATE_DIR", project_root / "state"))
        return cls(state_dir / "app_state.json", enabled=enabled)

    def exists(self) -> bool:
        return self.enabled and self.path.exists()

    def save(self, config: BusinessRulesConfig, workflows: WorkflowEngine) -> None:
        if not self.enabled:
            return
        payload = {
            "version": STATE_VERSION,
            "config": _config_to_json(config),
            "workflows": _workflows_to_json(workflows),
        }
        with _LOCK:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False, default=str), encoding="utf-8")
            os.replace(tmp, self.path)

    def load_into(self, workflows: WorkflowEngine) -> BusinessRulesConfig | None:
        """Recharge les workflows sauvegardés et renvoie la config; None si aucun état valide."""
        if not self.exists():
            return None
        with _LOCK:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        if data.get("version") != STATE_VERSION:
            return None
        _workflows_from_json(workflows, data["workflows"])
        return _config_from_json(data["config"])

    def clear(self) -> None:
        with _LOCK:
            if self.path.exists():
                self.path.unlink()
