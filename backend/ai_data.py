"""ETL for the data sent to the AI assistant.

Extract: authorized context from assistant_context (same engine as the dashboards).
Transform:
  - text preprocessing on every string (control characters, whitespace, Unicode NFC,
    embedded instructions removed, length capped);
  - search preprocessing for catalogue matching (accent folding, FR/EN stop words, light stemming);
  - feature engineering per person (activity counts, observed hours, missing hours, recency);
  - data-gap flags: which profile fields are missing, with a validated suggestion labelled
    "unconfirmed" when the data-quality pipeline has one.
Load: the cleaned context is what the model receives.

Safety: compliance figures, rates and statuses are never recomputed or filled here. A suggestion
is only shown as unconfirmed text next to a missing field; it never replaces a value.
"""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from datetime import date
from typing import Any, Callable

MAX_TEXT = 200
_CTRL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f​-‏  ﻿]")
_WS = re.compile(r"\s+")

STOP_WORDS = {
    # English
    "the", "and", "for", "with", "from", "into", "your", "you", "are", "how", "what", "about", "this", "that",
    "course", "courses", "training", "learn", "learning", "introduction", "intro", "using", "use", "via",
    # French
    "les", "des", "une", "pour", "avec", "dans", "sur", "par", "aux", "est", "qui", "que", "son", "ses",
    "formation", "formations", "cours",
}


def clean_text(value: Any, is_injection: Callable[[str], bool] | None = None, max_len: int = MAX_TEXT) -> str:
    """Preprocess one free-text value before it reaches the model."""
    if value is None:
        return ""
    s = unicodedata.normalize("NFC", str(value))
    s = _CTRL.sub(" ", s)
    if is_injection is not None:
        s = " ".join(ln for ln in s.splitlines() if not is_injection(ln))
    s = _WS.sub(" ", s).strip()
    if len(s) > max_len:
        s = s[: max_len - 1].rstrip() + "…"
    return s


def clean_context(obj: Any, is_injection: Callable[[str], bool] | None = None) -> Any:
    """Apply clean_text to every string of a context, keeping keys, numbers, booleans and None."""
    if isinstance(obj, dict):
        return {k: clean_context(v, is_injection) for k, v in obj.items()}
    if isinstance(obj, list):
        return [clean_context(v, is_injection) for v in obj]
    if isinstance(obj, str):
        return clean_text(obj, is_injection)
    return obj


def fold(text: str) -> str:
    """Lower-case, accents removed: 'Sécurité' -> 'securite'."""
    s = unicodedata.normalize("NFKD", str(text or ""))
    return "".join(ch for ch in s if not unicodedata.combining(ch)).lower()


def _stem(tok: str) -> str:
    for suf in ("ations", "ation", "ment", "ing", "ies", "es", "s"):
        if len(tok) - len(suf) >= 4 and tok.endswith(suf):
            return tok[: -len(suf)]
    return tok


# French/English equivalents for common catalogue terms (folded, stemmed form -> shared key).
SYNONYMS = {
    "securite": "security", "cybersecurite": "cybersecurity", "donnee": "data", "donnees": "data",
    "conformite": "compliance", "gestion": "management", "manag": "management", "risque": "risk",
    "projet": "project", "fraude": "fraud", "blanchiment": "laundering", "protection": "protection", "developpement": "development",
    "informatique": "computer", "reseau": "network", "nuage": "cloud", "intelligence": "intelligence",
}


def search_tokens(text: str) -> set[str]:
    """Tokens used for matching: folded, 3+ characters, stop words removed, lightly stemmed,
    French terms mapped to their English equivalent."""
    toks = re.findall(r"[a-z0-9]{3,}", fold(text))
    out: set[str] = set()
    for t in toks:
        if t in STOP_WORDS:
            continue
        st = _stem(t)
        out.add(_stem(SYNONYMS.get(t, SYNONYMS.get(st, st))))
    return out


# --------------------------------------------------------------------------- features


def person_features(identity: Any, pid: str, ref_date: date) -> dict[str, Any]:
    """Engineered learning-activity features for one person (no sensitive attributes)."""
    mine = [a for a in identity.activities if a.person_id == pid]
    hours = [a.observed_hours for a in mine if a.observed_hours is not None]
    dated = [a.activity_period_date for a in mine if a.activity_period_date and a.activity_period_date <= ref_date]
    last = max(dated) if dated else None
    by_provider: dict[str, int] = defaultdict(int)
    for a in mine:
        by_provider[a.provider] += 1
    return {
        "activities": len(mine),
        "completed_activities": sum(1 for a in mine if a.is_completed),
        "observed_hours": round(sum(hours), 2) if hours else 0.0,
        "activities_with_missing_hours": sum(1 for a in mine if a.observed_hours is None),
        "activities_by_provider": dict(sorted(by_provider.items())),
        "last_activity_date": last.isoformat() if last else None,
        "days_since_last_activity": (ref_date - last).days if last else None,
        "note": "Observed hours count only supplied hours; missing hours are not estimated.",
    }


_GAP_FIELDS = (
    ("Role", "role"),
    ("Business Unit", "primary_bu"),
    ("Manager Email", "manager_email"),
    ("Team", "team"),
)


def profile_data_gaps(emp: Any, suggestions_by_email: dict[str, dict[str, dict[str, Any]]]) -> list[dict[str, Any]]:
    """Missing profile fields of one person, with an unconfirmed validated suggestion when available."""
    out: list[dict[str, Any]] = []
    email = (emp.primary_email or "").lower()
    for column, attr in _GAP_FIELDS:
        if getattr(emp, attr, ""):
            continue
        gap: dict[str, Any] = {"field": column, "status": "not recorded in HR data"}
        sg = suggestions_by_email.get(email, {}).get(column)
        if sg and column != "Manager Email":  # a manager is never named from a guess
            gap["unconfirmed_suggestion"] = sg["suggested"]
            gap["suggestion_basis"] = sg["evidence"]
            gap["suggestion_status"] = "to be confirmed by HR; not used in any calculation"
        out.append(gap)
    return out


def index_suggestions(rules: list[Any]) -> dict[str, dict[str, dict[str, Any]]]:
    """email -> column -> suggestion, for validated HR rules only."""
    idx: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    for r in rules:
        if getattr(r, "status", "") != "active" or r.dataset != "df_hr":
            continue
        for s in r.suggestions:
            idx[s.record.lower()][s.column] = {"suggested": s.suggested, "evidence": s.evidence, "confidence": s.confidence}
    return idx


def data_quality_brief(report: dict[str, Any]) -> dict[str, Any]:
    """Organization-level data-quality summary for the Training context (counts only)."""
    rules = report.get("rules", [])
    active = [r for r in rules if r.status == "active"]
    return {
        "anomalies_reported": len(report.get("anomalies", [])),
        "validated_fill_rules": len(active),
        "rejected_fill_rules": len(rules) - len(active),
        "suggestions_awaiting_review": sum(len(r.suggestions) for r in active),
        "note": "Suggestions are never applied to compliance, KPIs, IFCAM or access rights.",
    }
