import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, X, XCircle } from 'lucide-react';
import { Rate } from '../types/api';
import { useSession } from '../context/SessionContext';

/** Section 3.4: taux affichés à 2 décimales, "N/A" pour un dénominateur nul (jamais 0%). */
export const fmtRate = (v: Rate | null | undefined): string =>
  typeof v === 'number' ? `${v.toFixed(2)}%` : 'N/A';

/** Section 3.4: heures (KPI) affichées à 4 décimales; une valeur manquante reste manquante. */
export const fmtHours = (v: number | string | null | undefined): string =>
  typeof v === 'number' ? `${v.toFixed(4)} h` : v === 'N/A' ? 'N/A' : '—';

/** Durée d'un cours (catalogue): lisible, au plus 2 décimales. */
export const fmtDuration = (v: number | null | undefined): string =>
  typeof v === 'number' ? `${Number(v.toFixed(2))} h` : '—';

export const fmtEur = (v: number | null | undefined): string =>
  typeof v === 'number' && v > 0 ? `€${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : 'Free';

export const PageHeader: React.FC<{ title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }> = ({
  title,
  subtitle,
  actions,
}) => (
  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
    <div className="min-w-0">
      <h2 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h2>
      {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

export const Card: React.FC<{
  title?: React.ReactNode;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
}> = ({ title, icon, actions, children, className = '', id }) => (
  <section id={id} className={`min-w-0 bg-white rounded-2xl border border-slate-200/80 shadow-sm ${className}`}>
    {(title || actions) && (
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          {icon}
          {title}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    )}
    <div className="p-4 sm:p-5">{children}</div>
  </section>
);

/** Indicateur clé: valeur, contexte et, si fourni, une jauge 0–100 (part du numérateur). */
export const Stat: React.FC<{
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
  meter?: number | null;
  tone?: 'brand' | 'good' | 'warn' | 'bad';
}> = ({ label, value, hint, icon, meter, tone = 'brand' }) => {
  const bar = { brand: 'bg-brand-500', good: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-rose-500' }[tone];
  return (
    <div className="group relative overflow-hidden bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-sm transition hover:shadow-md hover:-translate-y-0.5">
      <span className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand-500 to-brand-300 opacity-0 transition group-hover:opacity-100" />
      <div className="flex items-center justify-between gap-2 text-slate-500 text-xs mb-2">
        <span className="font-medium">{label}</span>
        {icon && <span className="grid place-items-center w-8 h-8 rounded-xl bg-slate-50">{icon}</span>}
      </div>
      <div className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">{value}</div>
      {typeof meter === 'number' && (
        <div className="mt-3 h-1.5 rounded-full bg-slate-100 overflow-hidden" aria-hidden>
          <div className={`h-full rounded-full ${bar} transition-[width] duration-700`} style={{ width: `${Math.min(100, Math.max(0, meter))}%` }} />
        </div>
      )}
      {hint && <div className="text-[11px] leading-snug text-slate-500 mt-2">{hint}</div>}
    </div>
  );
};

export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-24' }) => (
  <div className={`animate-pulse rounded-2xl bg-slate-200/70 ${className}`} />
);

export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-xs text-slate-500 py-6 text-center">{children}</p>
);

export const ErrorBox: React.FC<{ message: string }> = ({ message }) => (
  <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl text-xs">
    <XCircle className="w-4 h-4 shrink-0" /> {message}
  </div>
);

export const Th: React.FC<{ children?: React.ReactNode; right?: boolean }> = ({ children, right }) => (
  <th className={`py-2.5 px-3 font-medium whitespace-nowrap ${right ? 'text-right' : ''}`}>{children}</th>
);

export const Table: React.FC<{ head: React.ReactNode; children: React.ReactNode; maxH?: string }> = ({
  head,
  children,
  maxH,
}) => (
  <div className={`-mx-4 sm:mx-0 overflow-auto ${maxH || ''}`}>
    <table className="w-full min-w-[560px] text-left text-xs border-collapse">
      <thead className="sticky top-0 z-[1] bg-slate-50/95 backdrop-blur border-b border-slate-200 text-slate-500">
        <tr>{head}</tr>
      </thead>
      <tbody className="divide-y divide-slate-100">{children}</tbody>
    </table>
  </div>
);

export const Modal: React.FC<{ title: React.ReactNode; onClose: () => void; children: React.ReactNode }> = ({
  title,
  onClose,
  children,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  // Rendered in <body>: an animated (transformed) page wrapper would otherwise trap position:fixed.
  return createPortal(
    <div
      className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm flex items-end sm:items-start justify-center sm:p-4 overflow-y-auto animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-slate-50 w-full sm:max-w-5xl sm:my-8 rounded-t-3xl sm:rounded-2xl shadow-2xl max-h-[92vh] sm:max-h-none overflow-y-auto animate-pop"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-white rounded-t-3xl sm:rounded-t-2xl">
          <div className="text-sm font-semibold text-slate-900 min-w-0 truncate">{title}</div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 sm:p-5">{children}</div>
      </div>
    </div>,
    document.body
  );
};

const base = 'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl text-xs font-medium transition active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none';
export const btn = {
  primary: `${base} px-3.5 py-2 bg-brand-700 text-white shadow-sm hover:bg-brand-800`,
  secondary: `${base} px-3.5 py-2 bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 hover:border-slate-300`,
  success: `${base} px-3 py-1.5 bg-emerald-600 text-white hover:bg-emerald-700`,
  danger: `${base} px-3 py-1.5 bg-rose-600 text-white hover:bg-rose-700`,
};

export const input =
  'text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white transition placeholder:text-slate-400 focus:outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15';

export const Toasts: React.FC = () => {
  const { toasts } = useSession();
  return (
    <div className="fixed z-50 bottom-4 inset-x-4 sm:inset-x-auto sm:bottom-auto sm:top-20 sm:right-6 sm:w-80 space-y-2" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-start gap-2 text-xs px-3.5 py-2.5 rounded-xl shadow-lg border bg-white animate-pop ${
            t.kind === 'error' ? 'border-rose-200 text-rose-900' : 'border-emerald-200 text-slate-800'
          }`}
        >
          {t.kind === 'error' ? (
            <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
};
