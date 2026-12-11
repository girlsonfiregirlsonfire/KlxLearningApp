from __future__ import annotations

import copy
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from compliance import BusinessRulesConfig
from identity import IdentityAndActivityEngine
from workflows import WorkflowEngine


@dataclass
class ApplicationState:
    config: BusinessRulesConfig
    identity: IdentityAndActivityEngine
    workflows: WorkflowEngine
    ifcam_directory: list[dict[str, str]]
    ifcam_change_report: list[dict[str, str]]
    ifcam_diagnostics: list[dict[str, Any]]
    applied_movement_ids: set[str]


class SnapshotManager:
    """Sauvegarde, clone en isolation et restaure l'état initial (Section 4.1)."""

    def __init__(self) -> None:
        self._baseline_snapshot: ApplicationState | None = None

    def save_baseline(self, state: ApplicationState, export_dir: Path | None = None) -> None:
        self._baseline_snapshot = copy.deepcopy(state)
        if export_dir is not None:
            export_dir.mkdir(parents=True, exist_ok=True)
            meta = {
                "config": state.config.to_dict(),
                "active_employees": sum(1 for e in state.identity.employees.values() if e.is_active),
                "activities_count": len(state.identity.activities),
                "ifcam_rows": len(state.ifcam_directory),
                "change_report_rows": len(state.ifcam_change_report),
                "applied_movements": sorted(state.applied_movement_ids),
            }
            (export_dir / "baseline_snapshot_meta.json").write_text(
                json.dumps(meta, indent=2, ensure_ascii=False),
                encoding="utf-8",
            )

    def has_baseline(self) -> bool:
        return self._baseline_snapshot is not None

    def clone_for_isolated_test(self) -> ApplicationState:
        if self._baseline_snapshot is None:
            raise RuntimeError("No baseline snapshot saved yet")
        return copy.deepcopy(self._baseline_snapshot)

    def restore_baseline(self) -> ApplicationState:
        if self._baseline_snapshot is None:
            raise RuntimeError("No baseline snapshot saved yet")
        return copy.deepcopy(self._baseline_snapshot)