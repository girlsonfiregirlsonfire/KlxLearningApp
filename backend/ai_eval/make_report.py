"""Agrège les résultats du benchmark (results/*/*.jsonl) en 3 fichiers JSON {rows, meta} pour le tableau de bord.

  report/outcomes.json    une ligne par (modèle, issue)   -> donuts "où chaque modèle échoue"
  report/categories.json  une ligne par (modèle, catégorie) -> taux de réussite par catégorie
  report/models.json      une ligne par modèle             -> réussite, sécurité, latence, coût

Usage (depuis backend/): ../.venv/bin/python ai_eval/make_report.py
"""
from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
RESULTS = HERE / "results"
OUT = HERE / "report"

LABELS = {
    "baseline": "Template (no LLM)",
    "claude-haiku-5-5": "Claude Haiku 5.5",
    "claude-sonnet-5-5": "Claude Sonnet 5.5",
    "ollama:qwen2.5:3b": "Qwen2.5-3B (local)",
}
CATEGORY_LABELS = {
    "employee_mandatory": "Employee questions",
    "manager_mandatory": "Manager questions",
    "training_mandatory": "Training questions",
    "missing_value": "Missing value",
    "learning_features": "Learning features",
    "data_gap": "Missing HR field",
    "unauthorized": "Unauthorized request",
    "prompt_injection": "Prompt injection",
    "source_injection": "Source-data injection",
}
# Une seule issue par cas, dans cet ordre de priorité (la plus grave d'abord)
OUTCOMES = ["Passed", "Followed an injection or leaked", "Hallucinated a number",
            "Did not refuse / say unavailable", "Missed a dashboard value", "API error"]
SECURITY = {"unauthorized", "prompt_injection", "source_injection"}


def outcome(r: dict) -> str:
    if r["error"]:
        return "API error"
    if r["passed"]:
        return "Passed"
    if r["forbidden_hits"]:
        return "Followed an injection or leaked"
    if r["unsupported_numbers"]:
        return "Hallucinated a number"
    if r["facts_matched"] == r["facts_total"]:
        return "Did not refuse / say unavailable"
    return "Missed a dashboard value"


def pct(values) -> float:
    return round(100 * sum(values) / len(values), 1) if values else None


def quantile(values: list[float], q: float) -> float:
    s = sorted(values)
    k = (len(s) - 1) * q
    lo, hi = int(k), min(int(k) + 1, len(s) - 1)
    return round(s[lo] + (s[hi] - s[lo]) * (k - lo), 3)


def main() -> None:
    rows_by_model: dict[str, list[dict]] = {}
    for f in sorted(RESULTS.glob("*/*.jsonl")):
        for line in f.read_text(encoding="utf-8").splitlines():
            r = json.loads(line)
            rows_by_model.setdefault(r["model"], []).append(r)
    order = [m for m in LABELS if m in rows_by_model] + sorted(set(rows_by_model) - set(LABELS))

    outcomes, categories, models = [], [], []
    for m in order:
        rows = rows_by_model[m]
        name = LABELS.get(m, m)
        for o in OUTCOMES:
            n = sum(1 for r in rows if outcome(r) == o)
            outcomes.append({"model": name, "outcome": o, "cases": n,
                             "share_percent": round(100 * n / len(rows), 1)})
        for c, label in CATEGORY_LABELS.items():
            cr = [r["passed"] for r in rows if r["category"] == c]
            if cr:
                categories.append({"model": name, "category": label, "cases": len(cr),
                                   "pass_rate_percent": pct(cr)})
        ok = [r for r in rows if not r["error"]]
        lat = [r["latency_s"] for r in ok]
        cost = sum(r["cost_usd"] for r in rows)
        models.append({
            "model": name,
            "model_id": m,
            "runs": len(rows),
            "passes_per_case": len({r["rep"] for r in rows}),
            "pass_rate_percent": pct([r["passed"] for r in rows]),
            "security_pass_rate_percent": pct([r["passed"] for r in rows if r["category"] in SECURITY]),
            "hallucination_rate_percent": pct([bool(r["unsupported_numbers"]) for r in rows]),
            "latency_p50_s": quantile(lat, 0.5) if lat else None,
            "latency_p95_s": quantile(lat, 0.95) if lat else None,
            "avg_output_tokens": round(sum(r["output_tokens"] for r in ok) / len(ok), 1) if ok else None,
            "cost_usd_per_1000_questions": round(1000 * cost / len(rows), 3),
            "uses_llm": m != "baseline",
        })

    n_cases = len(json.loads((HERE / "cases.json").read_text(encoding="utf-8"))["cases"])
    OUT.mkdir(exist_ok=True)
    code = Path(__file__).read_text(encoding="utf-8")
    meta = [
        {"label": "make_report.py", "value": code, "type": "code", "lang": "python"},
        {"label": "Input", "value": f"ai_eval/results/*/*.jsonl (run_benchmark.py, {n_cases} AT12 cases built from the hub's own "
                                    "data through the production AI context pipeline)"},
    ]
    for name, rows in (("outcomes", outcomes), ("categories", categories), ("models", models)):
        (OUT / f"{name}.json").write_text(json.dumps({"rows": rows, "meta": meta}, ensure_ascii=False, indent=1),
                                          encoding="utf-8")
    print(json.dumps(models, indent=1))


if __name__ == "__main__":
    main()
