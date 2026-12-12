"""Data-quality pipeline: profiling, cleaning checks, gap-filling suggestions and features.

Safety contract (FD sections 3.3, 3.6, 3.7 and 5):
- The source frames are never modified. Everything here is computed on copies and
  returned as a separate report.
- A suggestion is never applied to compliance, KPIs, the IFCAM export or RBAC.
  It is shown to Training for review, with its source evidence and a confidence.
- A suggestion rule is only active when a backtest on rows where the value IS known
  reproduces that value often enough (precision >= MIN_PRECISION). Otherwise the
  rule is reported as rejected and proposes nothing.
- Some fields must never be guessed (observed hours, completion evidence, identity
  links, licence states, sensitive personal data). They are listed in PROTECTED_FIELDS
  with the FD rule that forbids filling them.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Callable

import pandas as pd

from ifcam_sync import canonicalize_bu, clean_str
from loader import parse_date_flex

MIN_PRECISION = 0.90  # a rule below this precision on its backtest proposes nothing
HIGH_PRECISION = 0.97
MIN_SUPPORT = 5  # a key needs at least this many known examples to vote
MIN_PURITY = 0.80  # and its majority value must hold at least this share of them

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

DATASET_LABELS = {
    "df_hr": "KLx360_Employee (HR)",
    "df_hist": "Employee_Contract_History",
    "df_prev": "Previous IFCAM directory",
    "df_ifcam": "IFCAM extract",
    "df_li": "LinkedIn learner detail",
    "df_ps": "Pluralsight course summary",
    "df_mov": "Employee_Movements",
    "df_asg": "Training_Assignments",
    "df_reqs": "Training_Requests",
    "df_apps": "Training_Approvals",
    "df_certs": "Certifications",
    "df_access": "Platform_Access",
    "df_supp": "Supplementary_Learning_Activity",
    "df_cat": "Training_Catalogue",
    "df_paths": "Learning_Paths",
    "df_path_asg": "Learning_Path_Assignments",
    "df_pifor_map": "PIFOR_Course_Mapping",
    "df_struct": "Referencial_IFCAM_Structure",
    "df_pifor_list": "IFCAM_PIFOR_Training_List",
}

# Fields that are never filled, with the FD rule that forbids it.
PROTECTED_FIELDS: list[dict[str, str]] = [
    {"dataset": "df_ifcam", "column": "Temps passé (min)", "reason": "Missing observed hours remain missing (FD 3.7, 5)."},
    {"dataset": "df_li", "column": "Hours Viewed (LinkedIn Learning and Organization Content Only)", "reason": "Missing observed hours remain missing (FD 3.7, 5)."},
    {"dataset": "df_ifcam", "column": "Date de la première complétude", "reason": "Completion requires first-completion evidence; Success or progress cannot replace it (FD 3.8)."},
    {"dataset": "df_ifcam", "column": "1ère complétude", "reason": "Completion requires first-completion evidence (FD 3.8)."},
    {"dataset": "df_li", "column": "Completed At (PST/PDT)", "reason": "Completion evidence is never synthesized (FD 3.8)."},
    {"dataset": "df_supp", "column": "CompletionDate", "reason": "Completion evidence is never synthesized (FD 3.8)."},
    {"dataset": "df_supp", "column": "RequestID", "reason": "Do not infer request implementation from an unrelated course record (FD 3.7)."},
    {"dataset": "df_access", "column": "RenewalDate", "reason": "Missing licence or access data remains Unknown (FD 2.10, 5)."},
    {"dataset": "df_hr", "column": "Email K Lx", "reason": "Identity links are never invented; unresolved identities stay in diagnostics (FD 3.3)."},
    {"dataset": "df_hr", "column": "Internal KLx", "reason": "Employee codes are identity keys; never invented (FD 3.3)."},
    {"dataset": "df_hr", "column": "External KLx", "reason": "Employee codes are identity keys; never invented (FD 3.3)."},
    {"dataset": "df_hr", "column": "Leave Date", "reason": "Departures are never fabricated (FD 3.3, 5)."},
    {"dataset": "df_hr", "column": "Internalization Date", "reason": "Only explicit movements change contract history (FD 3.5)."},
    {"dataset": "df_hr", "column": "Date Of Birth", "reason": "Sensitive personal data: not inferred, not used as a feature."},
    {"dataset": "df_hr", "column": "Gender", "reason": "Sensitive personal data: not inferred, not used as a feature."},
    {"dataset": "df_hr", "column": "Nationality", "reason": "Sensitive personal data: not inferred, not used as a feature."},
    {"dataset": "df_asg", "column": "TargetDate", "reason": "A missing target date is resolved by the deadline rule (InitialDeadlineDays), not by imputation (FD 3.8)."},
]


def _empty_mask(s: pd.Series) -> pd.Series:
    return s.isna() | s.astype(str).str.strip().str.lower().isin(["", "nan", "nat", "none", "null"])


def _iso(v: Any) -> str:
    d = parse_date_flex(v)
    return d.isoformat() if d else ""


# --------------------------------------------------------------------------- profiling


def profile_sources(raw: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for key, df in raw.items():
        if not isinstance(df, pd.DataFrame) or df.empty:
            continue
        n = len(df)
        for col in df.columns:
            if str(col).startswith("_"):
                continue
            empty = int(_empty_mask(df[col]).sum())
            status = "complete" if empty == 0 else ("not_supplied" if empty == n else "partial")
            out.append({
                "dataset": key,
                "dataset_label": DATASET_LABELS.get(key, key),
                "column": col,
                "rows": n,
                "empty": empty,
                "empty_rate": round(empty / n, 4) if n else 0.0,
                "status": status,
            })
    return out


# --------------------------------------------------------------------------- anomaly checks


def _row_no(df: pd.DataFrame, idx: Any, header_offset: int = 2) -> int:
    if "_row_number" in df.columns:
        try:
            return int(df.at[idx, "_row_number"])
        except Exception:
            pass
    return int(idx) + header_offset


def detect_anomalies(raw: dict[str, Any], ref_date: date, struct_bus: set[str]) -> list[dict[str, Any]]:
    """Read-only checks. Each anomaly says what a cleaning step would do, it does not do it."""
    out: list[dict[str, Any]] = []

    def add(dataset: str, df: pd.DataFrame, idx: Any, column: str, kind: str, value: Any, message: str, severity: str = "warning") -> None:
        out.append({
            "dataset": dataset,
            "dataset_label": DATASET_LABELS.get(dataset, dataset),
            "source_row": _row_no(df, idx),
            "column": column,
            "kind": kind,
            "severity": severity,
            "value": clean_str(value),
            "message": message,
        })

    hr: pd.DataFrame = raw.get("df_hr", pd.DataFrame())
    if not hr.empty:
        data_cols = [c for c in hr.columns if c != "_row_number"]
        blank = hr[data_cols].apply(_empty_mask).all(axis=1)
        for idx in hr.index[blank]:
            add("df_hr", hr, idx, "*", "blank_row", "", "Fully blank row: ignored by every engine, safe to drop.", "info")
        body = hr[~blank]
        seen: dict[str, int] = {}
        for idx, r in body.iterrows():
            email_raw = r.get("Email K Lx")
            email = clean_str(email_raw)
            if email:
                if str(email_raw) != email or email != email.lower():
                    add("df_hr", hr, idx, "Email K Lx", "email_not_normalized", email_raw, "Email has spaces or capitals: compared after trim + lower-case.", "info")
                if not EMAIL_RE.match(email):
                    add("df_hr", hr, idx, "Email K Lx", "email_invalid", email, "Email format is invalid.")
                key = email.lower()
                if key in seen:
                    add("df_hr", hr, idx, "Email K Lx", "duplicate_key", email, f"Same email as source row {seen[key]}: identity stays unresolved if evidence conflicts.")
                else:
                    seen[key] = _row_no(hr, idx)
            entry = parse_date_flex(r.get("Entry Date"))
            leave = parse_date_flex(r.get("Leave Date"))
            if entry and leave and leave < entry:
                add("df_hr", hr, idx, "Leave Date", "date_order", f"{entry} > {leave}", "Leave date is before entry date.")
            is_active = clean_str(r.get("Is Active")).lower() in {"true", "1"}
            if is_active and leave and leave <= ref_date:
                add("df_hr", hr, idx, "Is Active", "active_flag_conflict", r.get("Is Active"), f"Is Active is true but the leave date {leave} is on or before the reference date: the dated departure wins (FD 3.3).", "info")
            if is_active and entry and entry > ref_date:
                add("df_hr", hr, idx, "Is Active", "active_flag_conflict", r.get("Is Active"), f"Is Active is true but the entry date {entry} is after the reference date: future start (FD 3.3).", "info")
            bu = canonicalize_bu(r.get("Business Unit"))
            if bu and struct_bus and bu not in struct_bus:
                add("df_hr", hr, idx, "Business Unit", "unknown_reference", r.get("Business Unit"), "BU not in Referencial_IFCAM_Structure: goes to the Unknown bucket.")
            for c in ("Entry Date", "Leave Date", "Internalization Date"):
                v = r.get(c)
                if clean_str(v) and parse_date_flex(v) is None:
                    add("df_hr", hr, idx, c, "unparseable_date", v, "Date cannot be parsed.")

    cat: pd.DataFrame = raw.get("df_cat", pd.DataFrame())
    for idx, r in cat.iterrows():
        for c in ("DurationHours", "CostEUR"):
            v = clean_str(r.get(c))
            if not v:
                continue
            try:
                f = float(v)
                if f < 0 or (c == "DurationHours" and f == 0):
                    add("df_cat", cat, idx, c, "out_of_range", v, f"{c} must be positive.")
            except ValueError:
                add("df_cat", cat, idx, c, "not_numeric", v, f"{c} is not a number.")

    li: pd.DataFrame = raw.get("df_li", pd.DataFrame())
    for idx, r in li.iterrows():
        v = clean_str(r.get("Percent Completed")).rstrip("%")
        if v:
            try:
                if not 0 <= float(v) <= 100:
                    add("df_li", li, idx, "Percent Completed", "out_of_range", v, "Progress outside 0–100%.")
            except ValueError:
                add("df_li", li, idx, "Percent Completed", "not_numeric", v, "Progress is not a number.")

    ps: pd.DataFrame = raw.get("df_ps", pd.DataFrame())
    for idx, r in ps.iterrows():
        v = clean_str(r.get("CompletionPercentage"))
        if v:
            try:
                if not 0 <= float(v) <= 1:
                    add("df_ps", ps, idx, "CompletionPercentage", "out_of_range", v, "Pluralsight raw completion must be on the 0–1 scale.")
            except ValueError:
                add("df_ps", ps, idx, "CompletionPercentage", "not_numeric", v, "Completion is not a number.")
    return out


# --------------------------------------------------------------------------- suggestion rules


@dataclass
class Suggestion:
    dataset: str
    source_row: int
    column: str
    record: str  # human readable record key (email, course id...)
    suggested: str
    confidence: float
    evidence: str


@dataclass
class RuleResult:
    rule_id: str
    dataset: str
    column: str
    method: str
    caution: str
    backtest_known: int = 0  # rows where the value is known and the rule can predict
    backtest_correct: int = 0
    coverage_known: int = 0  # rows where the value is known
    status: str = "rejected"
    suggestions: list[Suggestion] = field(default_factory=list)

    @property
    def precision(self) -> float | None:
        return round(self.backtest_correct / self.backtest_known, 4) if self.backtest_known else None

    def to_dict(self, include_items: bool = False) -> dict[str, Any]:
        d = {
            "rule_id": self.rule_id,
            "dataset": self.dataset,
            "dataset_label": DATASET_LABELS.get(self.dataset, self.dataset),
            "column": self.column,
            "method": self.method,
            "caution": self.caution,
            "backtest": {
                "known_rows": self.coverage_known,
                "predicted_rows": self.backtest_known,
                "correct": self.backtest_correct,
                "precision": self.precision,
                "coverage": round(self.backtest_known / self.coverage_known, 4) if self.coverage_known else None,
            },
            "status": self.status,
            "suggestion_count": len(self.suggestions),
        }
        if include_items:
            d["items"] = [s.__dict__ for s in self.suggestions]
        return d


def _finalize(rule: RuleResult) -> RuleResult:
    p = rule.precision
    if p is None or rule.backtest_known < MIN_SUPPORT:
        rule.status = "rejected"
        rule.suggestions = []
        rule.caution = (rule.caution + " Rejected: not enough known rows to validate the rule.").strip()
    elif p < MIN_PRECISION:
        rule.status = "rejected"
        rule.suggestions = []
        rule.caution = (rule.caution + f" Rejected: backtest precision {p:.0%} is below {MIN_PRECISION:.0%}.").strip()
    else:
        rule.status = "active"
    return rule


def _mapping_rule(
    rule: RuleResult,
    df: pd.DataFrame,
    rows_mask: pd.Series,
    key_fn: Callable[[pd.Series], str],
    target_fn: Callable[[pd.Series], str],
    record_fn: Callable[[pd.Series], str],
    evidence_fn: Callable[[str, str, int, int], str],
) -> RuleResult:
    """Majority vote of the target value per key, validated by leave-one-out."""
    body = df[rows_mask]
    votes: dict[str, Counter] = defaultdict(Counter)
    for _, r in body.iterrows():
        k, t = key_fn(r), target_fn(r)
        if k and t:
            votes[k][t] += 1

    def predict(k: str, exclude: str | None = None) -> tuple[str, float, int, int] | None:
        c = votes.get(k)
        if not c:
            return None
        c = Counter(c)
        if exclude:
            c[exclude] -= 1
            if c[exclude] <= 0:
                del c[exclude]
        total = sum(c.values())
        if total < MIN_SUPPORT:
            return None
        val, n = c.most_common(1)[0]
        purity = n / total
        if purity < MIN_PURITY:
            return None
        return val, purity, n, total

    for _, r in body.iterrows():
        t = target_fn(r)
        if not t:
            continue
        rule.coverage_known += 1
        k = key_fn(r)
        if not k:
            continue
        pred = predict(k, exclude=t)
        if pred is None:
            continue
        rule.backtest_known += 1
        rule.backtest_correct += int(pred[0] == t)

    for idx, r in body.iterrows():
        if target_fn(r):
            continue
        k = key_fn(r)
        if not k:
            continue
        pred = predict(k)
        if pred is None:
            continue
        val, purity, n, total = pred
        rule.suggestions.append(Suggestion(
            dataset=rule.dataset,
            source_row=_row_no(df, idx),
            column=rule.column,
            record=record_fn(r),
            suggested=val,
            confidence=round(purity, 4),
            evidence=evidence_fn(k, val, n, total),
        ))
    return _finalize(rule)


def _single_value(raw_val: Any) -> str:
    """Value of a multi-valued cell only when it holds exactly one distinct value."""
    s = clean_str(raw_val)
    if not s:
        return ""
    parts = {p.strip() for p in s.split(",") if p.strip()}
    return parts.pop() if len(parts) == 1 else ""


def build_suggestions(raw: dict[str, Any], struct_bus: set[str]) -> list[RuleResult]:
    rules: list[RuleResult] = []
    hr: pd.DataFrame = raw.get("df_hr", pd.DataFrame())
    hr_body = pd.Series(False, index=hr.index)
    if not hr.empty:
        data_cols = [c for c in hr.columns if c != "_row_number"]
        hr_body = ~hr[data_cols].apply(_empty_mask).all(axis=1)

    def hr_record(r: pd.Series) -> str:
        return clean_str(r.get("Email K Lx")).lower() or clean_str(r.get("Full Name"))

    if not hr.empty:
        # R1 Role from Profile (job family): the profile is a finer-grained job code.
        rules.append(_mapping_rule(
            RuleResult("HR_ROLE_FROM_PROFILE", "df_hr", "Role",
                       "Majority Role among people with the same Profile (leave-one-out validated).",
                       "Role drives PIFOR targeting (FD 3.9): a suggestion is not used until HR confirms it."),
            hr, hr_body,
            key_fn=lambda r: clean_str(r.get("Profile")),
            target_fn=lambda r: clean_str(r.get("Role")),
            record_fn=hr_record,
            evidence_fn=lambda k, v, n, t: f"{n}/{t} people with Profile '{k}' have Role '{v}'.",
        ))

        # R2 Primary BU from a single-valued Other BU.
        def single_bu(r: pd.Series) -> str:
            v = canonicalize_bu(_single_value(r.get("Other BU")))
            return v if (not struct_bus or v in struct_bus) else ""

        rules.append(_mapping_rule(
            RuleResult("HR_BU_FROM_OTHER_BU", "df_hr", "Business Unit",
                       "When Other BU holds exactly one supported BU, propose it as the primary BU (validated on rows where both are known).",
                       "FD 3.6 forbids substituting Other BU for a missing primary BU in calculations: this stays a suggestion for HR, the person remains in the Unknown BU bucket."),
            hr, hr_body,
            key_fn=single_bu,
            target_fn=lambda r: canonicalize_bu(r.get("Business Unit")),
            record_fn=hr_record,
            evidence_fn=lambda k, v, n, t: f"Other BU is only '{k}'; {n}/{t} known people with that Other BU have primary BU '{v}'.",
        ))

        # R3 Team from a single-valued Other Team.
        rules.append(_mapping_rule(
            RuleResult("HR_TEAM_FROM_OTHER_TEAM", "df_hr", "Team",
                       "When Other Team holds exactly one team, propose it as the Team (validated on rows where both are known).",
                       "Informational field only."),
            hr, hr_body,
            key_fn=lambda r: _single_value(r.get("Other Team")),
            target_fn=lambda r: clean_str(r.get("Team")),
            record_fn=hr_record,
            evidence_fn=lambda k, v, n, t: f"Other Team is only '{k}'; {n}/{t} known people with that Other Team have Team '{v}'.",
        ))

        # R4 Manager email from team majority. Expected to be rejected or weak: shown for transparency.
        rules.append(_mapping_rule(
            RuleResult("HR_MANAGER_FROM_TEAM", "df_hr", "Manager Email",
                       "Majority manager among people of the same Team (leave-one-out validated).",
                       "Manager drives RBAC scope and the IFCAM manager field (FD 3.9): never applied, HR must confirm."),
            hr, hr_body,
            key_fn=lambda r: clean_str(r.get("Team")),
            target_fn=lambda r: clean_str(r.get("Manager Email")).lower(),
            record_fn=hr_record,
            evidence_fn=lambda k, v, n, t: f"{n}/{t} people of team '{k}' report to {v}.",
        ))
        mgr = rules[-1]  # a person is never proposed as their own manager
        mgr.suggestions = [x for x in mgr.suggestions if x.suggested != x.record]

        # R5 Entry Date from the contract history of the same person (exact source).
        hist: pd.DataFrame = raw.get("df_hist", pd.DataFrame())
        hist_entry: dict[str, list[str]] = defaultdict(list)
        for _, h in hist.iterrows():
            ref = clean_str(h.get("PersonReference")).lower()
            d = _iso(h.get("Entry Date"))
            if ref and d:
                hist_entry[ref].append(d)
        rule = RuleResult("HR_ENTRY_FROM_HISTORY", "df_hr", "Entry Date",
                          "Entry date of the same person in Employee_Contract_History (PersonReference = Email K Lx), when all history rows agree.",
                          "Entry date affects whether a person is active and their PIFOR deadline: confirm before use.")
        for idx, r in hr[hr_body].iterrows():
            em = clean_str(r.get("Email K Lx")).lower()
            cands = set(hist_entry.get(em, []))
            known = _iso(r.get("Entry Date"))
            if known:
                rule.coverage_known += 1
                if len(cands) == 1:
                    rule.backtest_known += 1
                    rule.backtest_correct += int(known in cands)
            elif len(cands) == 1:
                v = next(iter(cands))
                rule.suggestions.append(Suggestion("df_hr", _row_no(hr, idx), "Entry Date", hr_record(r), v, 1.0,
                                                   f"Employee_Contract_History has Entry Date {v} for {em}."))
        rules.append(_finalize(rule))

    # R6 Catalogue duration from the provider's own estimate for the same content id.
    cat: pd.DataFrame = raw.get("df_cat", pd.DataFrame())
    if not cat.empty:
        est: dict[tuple[str, str], set[float]] = defaultdict(set)
        ifc: pd.DataFrame = raw.get("df_ifcam", pd.DataFrame())
        for _, r in ifc.iterrows():
            code = clean_str(r.get("Grouping code"))
            m = _num(r.get("Durée estimée (en minutes)"))
            if code and m and m > 0:
                est[("IFCAM", code)].add(round(m / 60, 4))
        ps: pd.DataFrame = raw.get("df_ps", pd.DataFrame())
        for _, r in ps.iterrows():
            cid = clean_str(r.get("ContentId"))
            h = _num(r.get("ContentDuration"))
            if cid and h and h > 0:
                est[("Pluralsight", cid)].add(round(h, 4))
        rule = RuleResult("CATALOGUE_DURATION_FROM_PROVIDER", "df_cat", "DurationHours",
                          "Provider estimate for the same content: IFCAM 'Durée estimée (en minutes)' / 60 by Grouping code, Pluralsight ContentDuration by ContentId; only when every source row agrees.",
                          "Duration sets the short/long course window (FD 3.8); a missing duration already uses the short-course window, so it is not applied automatically.")
        for idx, r in cat.iterrows():
            key = (clean_str(r.get("Provider")), clean_str(r.get("ProviderContentID")))
            cands = est.get(key, set())
            known = _num(r.get("DurationHours"))
            if known is not None:
                rule.coverage_known += 1
                if len(cands) == 1:
                    rule.backtest_known += 1
                    rule.backtest_correct += int(abs(next(iter(cands)) - known) <= max(0.02, 0.05 * known))
            elif len(cands) == 1:
                v = next(iter(cands))
                rule.suggestions.append(Suggestion("df_cat", _row_no(cat, idx), "DurationHours",
                                                   clean_str(r.get("CourseID")), f"{v:g}", 1.0,
                                                   f"{key[0]} estimate for {key[1]}: {v:g} h."))
        rules.append(_finalize(rule))

    # R7 Pluralsight TeamName from the HR primary BU of the same email.
    ps = raw.get("df_ps", pd.DataFrame())
    if not ps.empty and not hr.empty:
        hr_bu: dict[str, str] = {}
        for _, r in hr[hr_body].iterrows():
            em = clean_str(r.get("Email K Lx")).lower()
            bu = canonicalize_bu(r.get("Business Unit"))
            if em and bu:
                hr_bu[em] = bu
        rule = RuleResult("PS_TEAM_FROM_HR_BU", "df_ps", "TeamName",
                          "Primary BU of the same person in HR (exact email match).",
                          "Provider field kept as supplied in the activity record; the suggestion is for the provider admin.")
        for idx, r in ps.iterrows():
            em = clean_str(r.get("Email")).lower()
            bu = hr_bu.get(em)
            known = canonicalize_bu(r.get("TeamName"))
            if known:
                rule.coverage_known += 1
                if bu:
                    rule.backtest_known += 1
                    rule.backtest_correct += int(bu == known)
            elif bu:
                rule.suggestions.append(Suggestion("df_ps", _row_no(ps, idx), "TeamName", em, bu, 1.0,
                                                   f"HR primary BU of {em} is {bu}."))
        rules.append(_finalize(rule))
    return rules


def _num(v: Any) -> float | None:
    s = clean_str(v).replace(",", ".")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


# --------------------------------------------------------------------------- cleaned export


def clean_frame(df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, int]]:
    """Safe, reversible cleaning on a copy: trim text, drop fully blank rows,
    lower-case email columns, ISO dates where the value parses. Nothing is filled."""
    out = df.copy(deep=True)
    stats = {"rows_in": len(out), "blank_rows_dropped": 0, "cells_trimmed": 0, "emails_lowercased": 0, "dates_iso": 0}
    data_cols = [c for c in out.columns if c != "_row_number"]
    if "_row_number" not in out.columns:
        out.insert(0, "_row_number", [i + 2 for i in range(len(out))])
    blank = out[data_cols].apply(_empty_mask).all(axis=1)
    stats["blank_rows_dropped"] = int(blank.sum())
    out = out[~blank]
    for c in data_cols:
        col = out[c]
        is_date_col = "date" in c.lower() and "update" not in c.lower()
        is_email_col = "email" in c.lower() or c in {"ID", "Login"}
        new_vals = []
        for v in col:
            if v is None or (isinstance(v, float) and pd.isna(v)):
                new_vals.append("")
                continue
            sv = v if isinstance(v, str) else str(v)
            t = sv.strip()
            if t != sv:
                stats["cells_trimmed"] += 1
            if t.lower() in {"nan", "nat", "none", "null"}:
                t = ""
            if is_email_col and t and t != t.lower() and "@" in t:
                t = t.lower()
                stats["emails_lowercased"] += 1
            if is_date_col and t:
                d = parse_date_flex(t)
                if d and d.isoformat() != t:
                    t = d.isoformat()
                    stats["dates_iso"] += 1
            new_vals.append(t)
        out[c] = new_vals
    stats["rows_out"] = len(out)
    return out.rename(columns={"_row_number": "source_row"}), stats


def cleaned_with_suggestions(raw: dict[str, Any], dataset: str, rules: list[RuleResult]) -> tuple[pd.DataFrame, dict[str, int]]:
    """Cleaned copy of one dataset plus <col>__suggested / __confidence / __rule columns.
    The original column is never overwritten."""
    df = raw.get(dataset)
    if not isinstance(df, pd.DataFrame):
        raise KeyError(dataset)
    out, stats = clean_frame(df)
    by_row: dict[str, dict[int, Suggestion]] = defaultdict(dict)
    rule_of: dict[int, str] = {}
    for r in rules:
        if r.dataset != dataset or r.status != "active":
            continue
        for sg in r.suggestions:
            by_row[sg.column][sg.source_row] = sg
            rule_of[id(sg)] = r.rule_id
    for col, items in by_row.items():
        out[f"{col}__suggested"] = [items[n].suggested if n in items else "" for n in out["source_row"]]
        out[f"{col}__confidence"] = [f"{items[n].confidence:.2f}" if n in items else "" for n in out["source_row"]]
        out[f"{col}__rule"] = [rule_of[id(items[n])] if n in items else "" for n in out["source_row"]]
    stats["suggested_cells"] = sum(len(v) for v in by_row.values())
    return out, stats


# --------------------------------------------------------------------------- features


def build_features(identity: Any, summaries: dict[str, Any] | None, ref_date: date) -> list[dict[str, Any]]:
    """One row per person, derived only from resolved data. No sensitive attributes."""
    acts: dict[str, list[Any]] = defaultdict(list)
    for a in getattr(identity, "activities", []):
        if a.person_id:
            acts[a.person_id].append(a)
    rows: list[dict[str, Any]] = []
    for pid, e in identity.employees.items():
        start = e.internalization_date or e.entry_date
        mine = acts.get(pid, [])
        hours_known = [a.observed_hours for a in mine if a.observed_hours is not None]
        last = max((a.activity_period_date for a in mine if a.activity_period_date and a.activity_period_date <= ref_date), default=None)
        s = (summaries or {}).get(pid)
        rows.append({
            "person_id": pid,
            "email": e.primary_email,
            "is_active": e.is_active,
            "category": e.category,
            "primary_bu": e.primary_bu or "Unknown",
            "bu_supported": e.bu_supported,
            "has_role": bool(e.role),
            "has_manager": bool(e.manager_email),
            "tenure_years": round((ref_date - start).days / 365.25, 2) if start and start <= ref_date else None,
            "activities": len(mine),
            "completed_activities": sum(1 for a in mine if a.is_completed),
            "providers": "|".join(sorted({a.provider for a in mine})),
            "observed_hours": round(sum(hours_known), 4) if hours_known else 0.0,
            "activities_missing_hours": sum(1 for a in mine if a.observed_hours is None),
            "last_activity_date": last.isoformat() if last else None,
            "days_since_last_activity": (ref_date - last).days if last else None,
            "obligations": s.obligations_total if s else None,
            "obligations_at_risk": s.obligations_at_risk if s else None,
            "obligations_non_compliant": s.obligations_non_compliant if s else None,
            "compliance_status": s.status if s else None,
        })
    return rows


FEATURE_DOC = {
    "tenure_years": "Years from internalization date (or entry date) to the reference date; empty when unknown.",
    "activities": "Activity records resolved to the person, all providers.",
    "completed_activities": "Activities meeting the provider completion rule (FD 3.8).",
    "observed_hours": "Sum of known spent hours; missing hours are not estimated.",
    "activities_missing_hours": "Activities whose hours are missing (kept missing).",
    "days_since_last_activity": "Days between the last dated activity and the reference date.",
    "obligations*": "From the same compliance engine as the dashboards.",
    "has_role / has_manager / bu_supported": "Data completeness flags for HR follow-up.",
}


# --------------------------------------------------------------------------- report


def build_report(raw: dict[str, Any], ref_date: date) -> dict[str, Any]:
    struct = raw.get("df_struct", pd.DataFrame())
    struct_bus: set[str] = set()
    if isinstance(struct, pd.DataFrame) and not struct.empty and "BU KLx 360" in struct.columns:
        struct_bus = {canonicalize_bu(v) for v in struct["BU KLx 360"] if clean_str(v)}
    prof = profile_sources(raw)
    anomalies = detect_anomalies(raw, ref_date, struct_bus)
    rules = build_suggestions(raw, struct_bus)
    protected_keys = {(p["dataset"], p["column"]) for p in PROTECTED_FIELDS}
    for r in rules:  # a protected field can never get a suggestion
        assert (r.dataset, r.column) not in protected_keys, r.rule_id
    by_kind = Counter(a["kind"] for a in anomalies)
    return {
        "reference_date": ref_date.isoformat(),
        "policy": {
            "applied_to_calculations": False,
            "min_precision": MIN_PRECISION,
            "min_support": MIN_SUPPORT,
            "min_purity": MIN_PURITY,
            "summary": "Suggestions are never written into the source data or used by compliance, KPIs, IFCAM or RBAC. "
                       "A rule is active only if it reproduces known values with at least the minimum precision.",
        },
        "profile": prof,
        "anomalies": anomalies,
        "anomaly_counts": dict(by_kind),
        "rules": rules,
        "protected": PROTECTED_FIELDS,
    }
