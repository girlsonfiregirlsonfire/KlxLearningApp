"""Fournisseurs LLM interchangeables pour l'assistant (Claude via le SDK Anthropic, modèle local via Ollama).

Chaque fournisseur renvoie un LlmResult avec le texte, la latence et l'usage en tokens, afin que
le benchmark (ai_eval/) et la production mesurent exactement le même appel.
"""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from dataclasses import dataclass

import anthropic

# Prix $ par million de tokens (entrée, sortie) – Claude API, prompts < 100K tokens.
PRICING_PER_MTOK: dict[str, tuple[float, float]] = {
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-sonnet-5-5": (2.00, 10.00),
    "claude-opus-5-5": (4.00, 20.00),
}


@dataclass
class LlmResult:
    text: str
    latency_s: float
    input_tokens: int
    output_tokens: int
    stop_reason: str
    error: str = ""

    def cost_usd(self, model: str) -> float:
        price_in, price_out = PRICING_PER_MTOK.get(model, (0.0, 0.0))
        return (self.input_tokens * price_in + self.output_tokens * price_out) / 1_000_000


class ClaudeProvider:
    """Claude via le SDK officiel. Identifiants résolus par le SDK (ANTHROPIC_API_KEY ou `ant auth login`)."""

    def __init__(self, model: str, effort: str = "low", timeout_s: float = 30.0) -> None:
        self.model = model
        self.effort = effort
        self.client = anthropic.Anthropic(timeout=timeout_s, max_retries=2)

    def complete(self, system: str, user: str) -> LlmResult:
        t0 = time.perf_counter()
        try:
            resp = self.client.messages.create(
                model=self.model,
                max_tokens=4000,
                system=system,
                messages=[{"role": "user", "content": user}],
                # Q&A court et sensible à la latence: effort bas (la réflexion adaptative reste active).
                output_config={"effort": self.effort},
            )
        except anthropic.AuthenticationError as exc:
            return LlmResult("", time.perf_counter() - t0, 0, 0, "error", f"authentication: {exc.message}")
        except anthropic.RateLimitError as exc:
            return LlmResult("", time.perf_counter() - t0, 0, 0, "error", f"rate_limit: {exc.message}")
        except anthropic.APIStatusError as exc:
            return LlmResult("", time.perf_counter() - t0, 0, 0, "error", f"api_{exc.status_code}: {exc.message}")
        except anthropic.APIConnectionError as exc:
            return LlmResult("", time.perf_counter() - t0, 0, 0, "error", f"connection: {exc}")
        except TypeError as exc:  # le SDK lève TypeError quand aucun identifiant n'est configuré
            if "authentication" not in str(exc).lower():
                raise
            return LlmResult("", time.perf_counter() - t0, 0, 0, "error",
                             "authentication: no credentials (set ANTHROPIC_API_KEY or run `ant auth login`)")
        latency = time.perf_counter() - t0
        text = "".join(b.text for b in resp.content if b.type == "text").strip()
        return LlmResult(
            text=text,
            latency_s=latency,
            input_tokens=resp.usage.input_tokens,
            output_tokens=resp.usage.output_tokens,
            stop_reason=resp.stop_reason or "",
        )


class OllamaProvider:
    """Modèle open-weight local (CPU) servi par Ollama: gratuit, les données ne quittent pas la machine."""

    def __init__(self, model: str, host: str | None = None, timeout_s: float = 300.0) -> None:
        self.model = model
        self.host = (host or os.environ.get("OLLAMA_HOST_URL", "http://127.0.0.1:11434")).rstrip("/")
        self.timeout_s = timeout_s

    def complete(self, system: str, user: str) -> LlmResult:
        payload = {
            "model": self.model,
            "stream": False,
            "options": {"temperature": 0, "num_ctx": 8192},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        }
        req = urllib.request.Request(
            f"{self.host}/api/chat",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        t0 = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_s) as r:
                raw = json.loads(r.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            return LlmResult("", time.perf_counter() - t0, 0, 0, "error", f"ollama: {exc}")
        return LlmResult(
            text=(raw.get("message", {}).get("content") or "").strip(),
            latency_s=time.perf_counter() - t0,
            input_tokens=int(raw.get("prompt_eval_count") or 0),
            output_tokens=int(raw.get("eval_count") or 0),
            stop_reason=str(raw.get("done_reason") or ""),
        )


def make_provider(spec: str):
    """'claude-haiku-5-5' -> Claude; 'ollama:qwen2.5:3b' -> modèle local."""
    if spec.startswith("ollama:"):
        return OllamaProvider(spec.split(":", 1)[1])
    return ClaudeProvider(spec)
