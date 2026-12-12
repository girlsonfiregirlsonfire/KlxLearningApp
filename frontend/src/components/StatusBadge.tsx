import React from 'react';

const GREEN = 'bg-emerald-100 text-emerald-800 border-emerald-200';
const AMBER = 'bg-amber-100 text-amber-800 border-amber-200';
const RED = 'bg-rose-100 text-rose-800 border-rose-200';
const SKY = 'bg-sky-100 text-sky-800 border-sky-200';
const GREY = 'bg-slate-100 text-slate-600 border-slate-200';

// Libellés exacts produits par le backend (sections 3.6, 2.8, 2.9, 2.11, 2.17).
const STYLES: Record<string, string> = {
  Compliant: GREEN,
  Completed: GREEN,
  Approved: GREEN,
  Validated: GREEN,
  Active: GREEN,
  Accepted: GREEN,
  'At Risk': AMBER,
  Pending: AMBER,
  Recommended: SKY,
  'In Progress': SKY,
  'Non-Compliant': RED,
  'Not Completed': RED,
  Rejected: RED,
  Inactive: RED,
  'Validation Error': RED,
  Unresolved: 'bg-purple-100 text-purple-800 border-purple-200',
  'Not Applicable': GREY,
  'Not Started': GREY,
  Unknown: GREY,
};

export const StatusBadge: React.FC<{ status?: string | null }> = ({ status }) => {
  const label = status || 'N/A';
  const cls = STYLES[label] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap ${cls}`}>
      {label}
    </span>
  );
};
