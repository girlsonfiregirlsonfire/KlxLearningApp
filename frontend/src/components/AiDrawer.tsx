import React, { useEffect, useState } from 'react';
import { Bot, Send, X, Sparkles } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { AiAnswer } from '../types/api';

const SUGGESTIONS: Record<string, string[]> = {
  Employee: [
    'What is my personal compliance status?',
    'What are my pending mandatory trainings and next deadline?',
    'What courses are recommended for me?',
  ],
  Manager: [
    'What is my team compliance rate?',
    'Which direct reports are at risk or non-compliant?',
  ],
  Training: [
    'What is the BU compliance breakdown?',
    'Summarize the IFCAM directory changes and exceptions.',
    'Which employees have overdue training?',
  ],
  Finance: [
    'What is my access scope?',
  ],
};

export const AiDrawer: React.FC = () => {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<{ q: string; a: string; error?: boolean; meta?: string }[]>([]);

  // Une conversation appartient à une session: on ne garde jamais les réponses d'un autre rôle à l'écran.
  useEffect(() => setHistory([]), [session.role, session.isolated]);

  const ask = async (qText: string) => {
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
      setHistory((prev) => [...prev, { q: qText, a: res.answer, meta }]);
    } catch (e: any) {
      setHistory((prev) => [...prev, { q: qText, a: e.message, error: true }]);
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-6 right-6 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-3 rounded-full shadow-lg flex items-center gap-2 text-sm font-medium z-30"
      >
        <Bot className="w-5 h-5" />
        AI Learning Assistant
      </button>
    );
  }

  return (
    <div className="fixed bottom-6 right-6 w-96 max-w-[92vw] bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden z-30 max-h-[80vh]">
      <div className="bg-indigo-600 text-white px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4" />
          <span className="text-sm font-semibold">AI Assistant ({session.role})</span>
        </div>
        <button onClick={() => setOpen(false)} className="text-indigo-100 hover:text-white">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap gap-1.5">
        {(SUGGESTIONS[session.role] || []).map((s, idx) => (
          <button
            key={idx}
            onClick={() => ask(s)}
            className="text-[11px] bg-white border border-slate-200 hover:border-indigo-300 text-slate-700 px-2 py-1 rounded-md text-left"
          >
            {s}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-[200px]">
        {history.length === 0 && (
          <p className="text-xs text-slate-400 text-center mt-8">
            Ask a question grounded in your authorized {session.role} data scope.
          </p>
        )}
        {history.map((item, i) => (
          <div key={i} className="space-y-1.5">
            <div className="bg-indigo-50 text-indigo-950 text-xs p-2.5 rounded-lg ml-6">
              {item.q}
            </div>
            <div
              className={`text-xs p-2.5 rounded-lg mr-4 whitespace-pre-wrap ${
                item.error
                  ? 'bg-rose-50 text-rose-800 border border-rose-200'
                  : 'bg-slate-100 text-slate-800'
              }`}
            >
              {item.a}
              {item.meta && <div className="mt-1.5 text-[10px] text-slate-500">{item.meta}</div>}
            </div>
          </div>
        ))}
        {loading && <div className="text-xs text-slate-400 animate-pulse">Analyzing authorized records...</div>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="p-2.5 border-t border-slate-200 flex gap-2 bg-white"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about compliance, deadlines..."
          className="flex-1 text-xs border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:border-indigo-500"
        />
        <button
          type="submit"
          disabled={loading}
          className="bg-indigo-600 text-white p-2 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
