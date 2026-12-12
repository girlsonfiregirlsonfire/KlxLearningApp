import React from 'react';
import { X } from 'lucide-react';
import { Rate } from '../types/api';
import { useSession } from '../context/SessionContext';

/** Section 3.4: taux affichés à 2 décimales, "N/A" pour un dénominateur nul (jamais 0%). */
export const fmtRate = (v: Rate | null | undefined): string =>
  typeof v === 'number' ? `${v.toFixed(2)}%` : 'N/A';

/** Section 3.4: heures affichées à 4 décimales; une valeur manquante reste manquante. */
export const fmtHours = (v: number | string | null | undefined): string =>
  typeof v === 'number' ? `${v.toFixed(4)} h` : v === 'N/A' ? 'N/A' : '—';

export const fmtEur = (v: number | null | undefined): string =>
  typeof v === 'number' && v > 0 ? `€${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : 'Free';

export const Card: React.FC<{
  title?: React.ReactNode;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, icon, actions, children, className = '' }) => (
  <section className={`bg-white rounded-xl border border-slate-200 ${className}`}>
    {(title || actions) && (
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          {icon}
          {title}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    )}
    <div className="p-4">{children}</div>
  </section>
);

export const Stat: React.FC<{ label: string; value: React.ReactNode; hint?: React.ReactNode; icon?: React.ReactNode }> = ({
  label,
  value,
  hint,
  icon,
}) => (
  <div className="bg-white p-4 rounded-xl border border-slate-200">
    <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
      <span>{label}</span>
      {icon}
    </div>
    <div className="text-2xl font-bold text-slate-900 tabular-nums">{value}</div>
    {hint && <div className="text-[11px] text-slate-500 mt-1">{hint}</div>}
  </div>
);

export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-xs text-slate-500 py-4 text-center">{children}</p>
);

export const ErrorBox: React.FC<{ message: string }> = ({ message }) => (
  <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-lg text-xs">{message}</div>
);

export const Th: React.FC<{ children?: React.ReactNode; right?: boolean }> = ({ children, right }) => (
  <th className={`py-2 px-3 font-medium ${right ? 'text-right' : ''}`}>{children}</th>
);

export const Table: React.FC<{ head: React.ReactNode; children: React.ReactNode; maxH?: string }> = ({
  head,
  children,
  maxH,
}) => (
  <div className={`overflow-auto ${maxH || ''}`}>
    <table className="w-full text-left text-xs border-collapse">
      <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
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
}) => (
  <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
    <div
      className="bg-slate-50 rounded-2xl shadow-2xl w-full max-w-5xl my-8"
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
    >
      <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 bg-white rounded-t-2xl">
        <div className="text-sm font-bold text-slate-900">{title}</div>
        <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 text-slate-500" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-5">{children}</div>
    </div>
  </div>
);

export const btn = {
  primary: 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50',
  secondary:
    'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:opacity-50',
  success: 'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50',
  danger: 'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50',
};

export const input = 'text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:border-indigo-500';

export const Toasts: React.FC = () => {
  const { toasts } = useSession();
  return (
    <div className="fixed top-20 right-6 z-50 space-y-2 w-80">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`text-xs px-3 py-2 rounded-lg shadow-lg border ${
            t.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
};
