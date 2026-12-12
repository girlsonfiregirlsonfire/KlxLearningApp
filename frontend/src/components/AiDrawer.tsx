import React, { useEffect, useRef, useState } from 'react';
import { Bot, Loader2, Mic, Send, Square, Volume2, X, Sparkles } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch, apiUpload } from '../api/client';
import { AiAnswer } from '../types/api';

const SUGGESTIONS: Record<string, string[]> = {
  Employee: [
    'What is my personal compliance status?',
    'chnowa el formations elli lazem na3mlhom?',
    'Qual é o meu próximo prazo?',
    'Quelles formations dois-je encore faire ?',
  ],
  Manager: [
    'What is my team compliance rate?',
    'شكون فالإكيب متاعي اللي في خطر؟',
    'Quais membros da minha equipe estão em risco?',
  ],
  Training: [
    'What is the BU compliance breakdown?',
    'Résume les changements de l’annuaire IFCAM.',
    'قداش من فورماسيون متأخرة في الشركة؟',
  ],
  Finance: ['What is my access scope?'],
};

/** Langue détectée par le backend -> code BCP 47 pour la lecture à voix haute. */
const SPEECH_LANG: Record<string, string> = {
  'ar-TN': 'ar-TN',
  ar: 'ar-SA',
  fr: 'fr-FR',
  en: 'en-US',
  'pt-BR': 'pt-BR',
  'pt-PT': 'pt-PT',
};

const LANG_TAG: Record<string, string> = {
  'ar-TN': 'Tounsi',
  ar: 'العربية',
  fr: 'Français',
  en: 'English',
  'pt-BR': 'Português BR',
  'pt-PT': 'Português PT',
};

const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
// MediaRecorder existe dans Firefox, Chrome, Edge et Safari: l'audio est transcrit par le serveur.
// Le micro n'est accessible que sur une page sûre (https ou localhost): sinon navigator.mediaDevices est absent.
const secureContext = typeof window !== 'undefined' && window.isSecureContext;
const canRecord = secureContext && typeof (window as any).MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
const recordUnavailable = !secureContext
  ? 'Voice needs a secure page: open the app on https:// or http://localhost.'
  : 'This browser cannot record audio.';
const MAX_SECONDS = 60;

function pickMime(): string {
  const MR: any = (window as any).MediaRecorder;
  return ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/ogg', 'audio/mp4'].find((t) => MR.isTypeSupported?.(t)) || '';
}

/** Message clair selon l'erreur du micro (noms d'erreur standard, identiques dans Firefox et Chrome). */
function micError(e: any): string {
  switch (e?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access was refused. Allow it from the microphone icon in the address bar, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone was found. Plug one in or check the system sound settings.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The microphone is busy or blocked by the system. Close other apps using it and try again.';
    default:
      return `The microphone could not be started${e?.message ? `: ${e.message}` : '.'}`;
  }
}

/** Les voix de synthèse peuvent se charger après le premier appel (liste vide): on les attend un court instant. */
function loadVoices(synth: SpeechSynthesis): Promise<SpeechSynthesisVoice[]> {
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(synth.getVoices());
    synth.addEventListener('voiceschanged', done, { once: true });
    window.setTimeout(done, 1000);
  });
}

async function speak(text: string, lang: string) {
  if (!canSpeak) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const voices = await loadVoices(synth);
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  // Voix la plus proche: même code (ar-TN), sinon même langue (ar-*), sinon celle du navigateur.
  const base = lang.split('-')[0];
  u.voice = voices.find((v) => v.lang === lang) || voices.find((v) => v.lang.toLowerCase().startsWith(base)) || null;
  synth.speak(u);
}

interface Turn {
  q: string;
  a: string;
  error?: boolean;
  meta?: string;
  lang?: string;
  voice?: boolean;
}

export const AiDrawer: React.FC = () => {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<Turn[]>([]);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [micReady, setMicReady] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const recRef = useRef<{ rec: MediaRecorder; stream: MediaStream; timer: number } | null>(null);
  const startingRef = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);

  // Une conversation appartient à une session: on ne garde jamais les réponses d'un autre rôle à l'écran.
  useEffect(() => setHistory([]), [session.role, session.isolated]);
  useEffect(() => endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), [history, loading]);
  useEffect(
    () => () => {
      const r = recRef.current;
      if (r) {
        window.clearInterval(r.timer);
        r.stream.getTracks().forEach((t) => t.stop());
      }
    },
    []
  );

  const ask = async (qText: string, voice = false) => {
    if (!qText.trim()) return;
    setLoading(true);
    setQuestion('');
    try {
      const res = await apiFetch<AiAnswer>('/api/ai/ask', session, {
        method: 'POST',
        body: JSON.stringify({ question: qText, bu_filter: session.buFilter || null }),
      });
      const meta = res.llm_used
        ? `LLM${res.model ? ` (${res.model})` : ''} • grounded in ${res.grounded_data?.scope || 'authorized data'}`
        : `Deterministic answer • ${res.grounded_data?.scope || 'authorized data'}`;
      setHistory((prev) => [...prev, { q: qText, a: res.answer, meta, lang: res.language, voice }]);
      const sl = res.language ? SPEECH_LANG[res.language] : undefined;
      // On répond à voix haute quand la question était vocale (seulement si la réponse est dans sa langue).
      if (voice && sl && res.llm_used) speak(res.answer, sl);
    } catch (e: any) {
      setHistory((prev) => [...prev, { q: qText, a: e.message, error: true, voice }]);
    } finally {
      setLoading(false);
    }
  };

  const sendVoice = async (blob: Blob) => {
    setTranscribing(true);
    setVoiceError('');
    try {
      const res = await apiUpload<AiAnswer & { transcript: string }>('/api/ai/voice', session, blob, { bu_filter: session.buFilter || undefined });
      const meta = res.llm_used
        ? `LLM${res.model ? ` (${res.model})` : ''} • grounded in ${res.grounded_data?.scope || 'authorized data'}`
        : `Deterministic answer • ${res.grounded_data?.scope || 'authorized data'}`;
      setHistory((prev) => [...prev, { q: res.transcript, a: res.answer, meta, lang: res.language, voice: true }]);
      const sl = res.language ? SPEECH_LANG[res.language] : undefined;
      if (sl && res.llm_used) speak(res.answer, sl);
    } catch (e: any) {
      setVoiceError(e.message);
    } finally {
      setTranscribing(false);
    }
  };

  const stopRecording = () => recRef.current?.rec.state === 'recording' && recRef.current.rec.stop();

  const toggleMic = async () => {
    if (listening) {
      stopRecording();
      return;
    }
    // Un second clic pendant la demande d'autorisation du micro ne doit pas ouvrir un second enregistrement.
    if (startingRef.current) return;
    startingRef.current = true;
    setVoiceError('');
    if (canSpeak) window.speechSynthesis.cancel();
    let stream: MediaStream;
    try {
      // Gain automatique demandé explicitement: sous Firefox, sans lui, la voix peut être trop faible pour être reconnue.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (e: any) {
      startingRef.current = false;
      setVoiceError(micError(e));
      return;
    }
    const mime = pickMime();
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch {
      rec = new MediaRecorder(stream);
    }
    const parts: Blob[] = [];
    let started = 0;
    // Le micro peut mettre jusqu'à ~2 s à produire du son (premier enregistrement sous Firefox): ce qui est dit
    // avant serait perdu. On n'invite donc à parler qu'à l'arrivée du premier morceau d'audio.
    rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      parts.push(e.data);
      if (!started) {
        started = Date.now();
        setMicReady(true);
      }
    };
    rec.onerror = (e: any) => {
      setVoiceError(`Recording failed${e?.error?.message ? `: ${e.error.message}` : '.'}`);
      if (rec.state === 'recording') rec.stop();
    };
    rec.onstop = () => {
      const r = recRef.current;
      if (r) window.clearInterval(r.timer);
      stream.getTracks().forEach((t) => t.stop());
      recRef.current = null;
      setListening(false);
      setMicReady(false);
      const blob = new Blob(parts, { type: rec.mimeType || mime || 'audio/webm' });
      if (blob.size > 0) sendVoice(blob);
    };
    setSeconds(0);
    setMicReady(false);
    const timer = window.setInterval(() => {
      if (!started) return;
      const s = Math.floor((Date.now() - started) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS) rec.state === 'recording' && rec.stop();
    }, 250);
    recRef.current = { rec, stream, timer };
    // Petits morceaux: le premier arrive dès que le micro produit du son, et l'audio est déjà collecté
    // si l'enregistrement s'arrête brusquement.
    rec.start(250);
    startingRef.current = false;
    setListening(true);
  };

  // Section 2.15: Finance n'a pas accès à l'assistant (refusé par l'API); on n'affiche donc pas le lanceur.
  if (session.role === 'Finance') return null;

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        aria-label="AI Learning Assistant"
        className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 bg-gradient-to-r from-brand-700 to-brand-600 hover:to-brand-700 text-white p-3.5 sm:px-5 sm:py-3 rounded-full shadow-lg shadow-brand-900/25 flex items-center gap-2 text-sm font-medium z-30 transition hover:-translate-y-0.5"
      >
        <Bot className="w-5 h-5" />
        <span className="hidden sm:inline">AI Learning Assistant</span>
      </button>
    );
  }

  return (
    <div className="fixed inset-x-2 bottom-2 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-[28rem] bg-white border border-slate-200 rounded-3xl shadow-2xl flex flex-col overflow-hidden z-30 max-h-[85vh] animate-pop">
      <div className="bg-gradient-to-r from-brand-800 to-brand-600 text-white px-4 py-3 flex items-center justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4" />
            <span className="text-sm font-semibold">AI Assistant ({session.role})</span>
          </div>
          <p className="text-[10px] text-brand-100 mt-0.5">Tounsi · العربية · Français · English · Português — text or voice</p>
        </div>
        <button onClick={() => setOpen(false)} className="p-1 rounded-lg text-brand-100 hover:text-white hover:bg-white/10" aria-label="Close assistant">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap gap-1.5">
        {(SUGGESTIONS[session.role] || []).map((s, idx) => (
          <button
            key={idx}
            dir="auto"
            onClick={() => ask(s)}
            className="text-[11px] bg-white border border-slate-200 hover:border-brand-300 hover:bg-brand-50 text-slate-700 px-2.5 py-1 rounded-full text-left transition"
          >
            {s}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-[200px]">
        {history.length === 0 && (
          <p className="text-xs text-slate-400 text-center mt-8">
            Ask a question grounded in your authorized {session.role} data scope, in your own language.
            {canRecord ? ' Tap the microphone to speak.' : ''}
          </p>
        )}
        {history.map((item, i) => (
          <div key={i} className="space-y-1.5">
            <div dir="auto" className="bg-brand-700 text-white text-xs px-3 py-2 rounded-2xl rounded-br-md ml-8 w-fit max-w-[85%] ms-auto">
              {item.voice && <Mic className="inline w-3 h-3 mr-1 -mt-0.5 opacity-80" aria-label="Voice message" />}
              {item.q}
            </div>
            <div
              className={`text-xs px-3 py-2 rounded-2xl rounded-bl-md mr-6 whitespace-pre-wrap ${
                item.error ? 'bg-rose-50 text-rose-800 border border-rose-200' : 'bg-slate-100 text-slate-800'
              }`}
            >
              <div dir="auto" className={item.lang?.startsWith('ar') ? 'text-[13px] leading-relaxed' : ''}>
                {item.a}
              </div>
              {item.meta && (
                <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-500">
                  <span className="min-w-0 flex-1">{item.meta}</span>
                  {item.lang && <span className="shrink-0 bg-white border border-slate-200 rounded-full px-1.5">{LANG_TAG[item.lang] || item.lang}</span>}
                  {canSpeak && !item.error && (
                    <button
                      onClick={() => speak(item.a, SPEECH_LANG[item.lang || 'en'] || 'en-US')}
                      className="shrink-0 p-0.5 rounded hover:bg-white hover:text-brand-700"
                      aria-label="Read the answer aloud"
                      title="Read aloud"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {loading && <div className="text-xs text-slate-400 animate-pulse">Analyzing authorized records...</div>}
        <div ref={endRef} />
      </div>

      {(listening || transcribing || voiceError) && (
        <div
          className={`px-3 py-1.5 text-[11px] border-t flex items-center gap-2 ${
            voiceError ? 'bg-rose-50 text-rose-800 border-rose-200' : listening ? 'bg-rose-50/60 text-rose-700 border-rose-100' : 'bg-brand-50 text-brand-800 border-brand-100'
          }`}
          aria-live="polite"
        >
          {voiceError ? (
            voiceError
          ) : listening && !micReady ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin" /> Starting the microphone… wait for “Speak now”.
            </>
          ) : listening ? (
            <>
              <span className="w-2 h-2 rounded-full bg-rose-600 animate-pulse" />
              Speak now · {seconds}s / {MAX_SECONDS}s — any language, tap the square to send.
            </>
          ) : (
            <>
              <Loader2 className="w-3 h-3 animate-spin" /> Transcribing your voice message…
            </>
          )}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="p-2.5 border-t border-slate-200 flex gap-2 bg-white items-center"
      >
        <input
          type="text"
          dir="auto"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={listening ? 'Recording…' : 'Ask in Tounsi, العربية, français, English, português…'}
          className="flex-1 min-w-0 text-xs border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:border-brand-600"
        />
        {canRecord ? (
          <button
            type="button"
            onClick={toggleMic}
            disabled={loading || transcribing}
            className={`p-2 rounded-lg transition ${listening ? 'bg-rose-600 text-white animate-pulse' : 'bg-slate-100 text-slate-700 hover:bg-brand-50 hover:text-brand-700'} disabled:opacity-50`}
            aria-label={listening ? 'Stop and send the voice message' : 'Send a voice message'}
            title={listening ? 'Stop and send' : 'Voice message'}
          >
            {transcribing ? <Loader2 className="w-4 h-4 animate-spin" /> : listening ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setVoiceError(recordUnavailable)}
            className="p-2 rounded-lg text-slate-300"
            aria-label="Voice messages unavailable"
            title={recordUnavailable}
          >
            <Mic className="w-4 h-4" />
          </button>
        )}
        <button type="submit" disabled={loading || listening || transcribing} className="bg-brand-700 text-white p-2 rounded-lg hover:bg-brand-800 disabled:opacity-50" aria-label="Send">
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
