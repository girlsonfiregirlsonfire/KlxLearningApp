import React from 'react';

const STYLES: Record<string, string> = {
  Compliant: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  Completed: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  Approved: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  Validated: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  Active: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  'At Risk': 'bg-amber-100 text-amber-800 border-amber-200',
  Pending: 'bg-amber-100 text-amber-800 border-amber-200',
  'In Progress': 'bg-sky-100 text-sky-800 border-sky-200',
  'Non-Compliant': 'bg-rose-100 text-rose-800 border-rose-200',
  'Not Completed': 'bg-rose-100 text-rose-800 border-rose-200',
  Rejected: 'bg-rose-100 text-rose-800 border-rose-200',
  Inactive: 'bg-rose-100 text-rose-800 border-rose-200',
  Unresolved: 'bg-purple-100 text-purple-800 border-purple-200',
  'Not Applicable': 'bg-slate-100 text-slate-600 border-slate-200',
  'Not Started': 'bg-slate-100 text-slate-600 border-slate-200',
  Unknown: 'bg-slate-100 text-slate-600 border-slate-200',
};

export const StatusBadge: React.FC<{ status?: string | null }> = ({ status }) => {
  const label = status || 'N/A';
  const cls = STYLES[label] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${cls}`}>
      {label}
    </span>
  );
};
