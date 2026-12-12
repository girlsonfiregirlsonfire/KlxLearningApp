"""Transcription des messages vocaux de l'assistant, sur le serveur (Whisper via faster-whisper, CPU).

Fonctionne avec tous les navigateurs (Firefox compris): le navigateur enregistre l'audio (MediaRecorder),
le serveur le transcrit. La langue est détectée automatiquement, limitée aux langues de l'assistant.
L'audio reste sur la machine: aucun service externe.

KLX_STT_MODEL: tiny | base | small (défaut) | medium | none (désactive les vocaux).
"""
from __future__ import annotations

import io
import os
import threading
import time
from typing import Any

# Langues que l'assistant sait traiter (codes Whisper). Le tunisien est détecté comme « ar ».
ALLOWED_LANGS = ("ar", "fr", "en", "pt")
MAX_SECONDS = 60
SAMPLE_RATE = 16000
TARGET_PEAK = 0.9  # niveau visé après normalisation
MAX_GAIN = 20.0  # au-delà, ce n'est plus une voix faible mais du bruit
NO_SPEECH_MAX = 0.6  # second essai sans VAD: seuils pour écarter les segments inventés
MIN_AVG_LOGPROB = -1.0

# Amorce par langue: oriente l'orthographe (derja en lettres arabes, vocabulaire de l'application).
INITIAL_PROMPTS = {
    "ar": "شنوة الفورماسيونات اللي لازمني نعملهم؟ برشا، توا، باش، متاعي، الديدلاين، الكونفورميتي، الإكيب.",
    "fr": "Formations obligatoires, conformité, échéance, équipe, manager.",
    "en": "Mandatory trainings, compliance, deadline, team, manager.",
    "pt": "Formações obrigatórias, treinamentos, conformidade, prazo, equipe.",
}

_LOCK = threading.Lock()
_MODEL: Any = None
_ERROR = ""


def model_name() -> str:
    return (os.environ.get("KLX_STT_MODEL") or "small").strip()


def enabled() -> bool:
    return model_name().lower() not in {"", "none", "off"}


def _get_model() -> Any:
    global _MODEL, _ERROR
    if _MODEL is not None:
        return _MODEL
    with _LOCK:
        if _MODEL is None:
            try:
                from faster_whisper import WhisperModel

                _MODEL = WhisperModel(model_name(), device="cpu", compute_type="int8",
                                      cpu_threads=max(1, (os.cpu_count() or 2)))
                _ERROR = ""
            except Exception as exc:  # paquet absent, modèle non téléchargeable…
                _ERROR = f"{type(exc).__name__}: {exc}"
                raise
    return _MODEL


def warm_up() -> None:
    """Chargé en arrière-plan au démarrage: le premier vocal n'attend pas le chargement du modèle."""
    if enabled():
        try:
            _get_model()
        except Exception:
            pass


def status() -> dict[str, Any]:
    return {"enabled": enabled(), "model": model_name(), "loaded": _MODEL is not None, "error": _ERROR}


def decode(data: bytes):
    """Audio compressé -> numpy float32 mono 16 kHz (PyAV; decode_audio de faster-whisper ne suit pas av>=19)."""
    import av
    import numpy as np

    chunks = []
    with av.open(io.BytesIO(data), mode="r") as container:
        stream = next((s for s in container.streams if s.type == "audio"), None)
        if stream is None:
            raise ValueError("The voice message contains no audio track")
        resampler = av.AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return (np.concatenate(chunks).astype(np.float32) / 32768.0)


def normalize(audio):
    """Ramène le pic à TARGET_PEAK: un micro faible (gain automatique moindre sous Firefox) reste audible
    pour la détection de voix. Le gain est plafonné pour ne pas amplifier un simple bruit de fond."""
    import numpy as np

    peak = float(np.max(np.abs(audio))) if len(audio) else 0.0
    if peak <= 0.0:
        return audio
    gain = min(TARGET_PEAK / peak, MAX_GAIN)
    return np.clip(audio * gain, -1.0, 1.0).astype(np.float32)


def transcribe(data: bytes) -> dict[str, Any]:
    """Audio (webm/ogg/opus, wav, mp3…) -> {text, language, language_probability, duration_s, latency_s}."""
    t0 = time.perf_counter()
    try:
        audio = decode(data)
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"Unreadable audio: {exc}") from exc
    duration = len(audio) / SAMPLE_RATE
    if duration > MAX_SECONDS + 1:
        raise ValueError(f"Voice messages are limited to {MAX_SECONDS} seconds")
    if duration < 0.3:
        return {"text": "", "language": "", "language_probability": 0.0, "duration_s": round(duration, 2),
                "latency_s": round(time.perf_counter() - t0, 2)}
    audio = normalize(audio)
    model = _get_model()
    _, _, probs = model.detect_language(audio)
    allowed = [(lang, p) for lang, p in probs if lang in ALLOWED_LANGS]
    lang, prob = max(allowed, key=lambda x: x[1]) if allowed else ("en", 0.0)

    def run(vad: bool) -> str:
        segments, _ = model.transcribe(
            audio,
            language=lang,
            beam_size=1,
            temperature=0.0,
            condition_on_previous_text=False,
            without_timestamps=True,
            vad_filter=vad,
            initial_prompt=INITIAL_PROMPTS.get(lang),
        )
        # Sans VAD, Whisper peut « entendre » du texte dans un bruit: on ne garde que les segments sûrs.
        kept = [s for s in segments if vad or (s.no_speech_prob < NO_SPEECH_MAX and s.avg_logprob > MIN_AVG_LOGPROB)]
        return " ".join(s.text.strip() for s in kept).strip()

    text = run(vad=True)
    if not text:
        # Le filtre de silence peut écarter une voix faible (micro peu sensible, Firefox): second essai sans lui.
        text = run(vad=False)
    return {
        "text": text,
        "language": lang,
        "language_probability": round(float(prob), 3),
        "duration_s": round(duration, 2),
        "latency_s": round(time.perf_counter() - t0, 2),
    }
