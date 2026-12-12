import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Filter, Search, X } from 'lucide-react';
import { input } from './ui';

export interface FilterColumn {
  key: string;
  label: string;
  values: { value: string; count: number }[];
}
export type ColumnFilterState = Record<string, string[]>;

/** JSON sent to the API (`filters=`), empty when nothing is selected. */
export const filtersParam = (f: ColumnFilterState): string => {
  const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => v.length));
  return Object.keys(clean).length ? JSON.stringify(clean) : '';
};

const ColumnMenu: React.FC<{
  col: FilterColumn;
  selected: string[];
  onChange: (v: string[]) => void;
}> = ({ col, selected, onChange }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const shown = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return col.values.filter((v) => !ql || v.value.toLowerCase().includes(ql));
  }, [col.values, q]);

  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  const active = selected.length > 0;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs transition ${
          active ? 'border-brand-300 bg-brand-50 text-brand-900 font-semibold' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
        }`}
      >
        {col.label}
        {active && <span className="rounded-full bg-brand-700 px-1.5 text-[10px] leading-4 text-white">{selected.length}</span>}
        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
      </button>
      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          aria-label={col.label}
          className="absolute left-0 z-30 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-2 shadow-xl animate-fade-in"
        >
          {col.values.length > 8 && (
            <div className="relative mb-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${col.label.toLowerCase()}`} className={`${input} w-full pl-8`} />
            </div>
          )}
          <div className="max-h-64 overflow-y-auto">
            {shown.map((v) => (
              <label key={v.value} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-slate-50">
                <input type="checkbox" checked={selected.includes(v.value)} onChange={() => toggle(v.value)} className="accent-brand-700" />
                <span className={`flex-1 truncate ${v.value === 'Not set' ? 'italic text-slate-500' : 'text-slate-800'}`} title={v.value}>
                  {v.value}
                </span>
                <span className="tabular-nums text-[11px] text-slate-400">{v.count}</span>
              </label>
            ))}
            {!shown.length && <p className="px-2 py-3 text-xs text-slate-400">No value matches.</p>}
          </div>
          {active && (
            <button type="button" onClick={() => onChange([])} className="mt-1 w-full rounded-lg px-2 py-1.5 text-left text-xs text-brand-800 hover:bg-brand-50">
              Clear {col.label.toLowerCase()}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

/** One dropdown per filterable column (only columns with a choice), plus chips of what is applied. */
export const ColumnFilters: React.FC<{
  columns: FilterColumn[];
  value: ColumnFilterState;
  onChange: (v: ColumnFilterState) => void;
  people?: number;
}> = ({ columns, value, onChange, people }) => {
  const usable = columns.filter((c) => c.values.length > 1 || (value[c.key] || []).length);
  const chips = Object.entries(value).flatMap(([k, vals]) => vals.map((v) => ({ k, v, label: columns.find((c) => c.key === k)?.label || k })));
  const set = (k: string, vals: string[]) => onChange({ ...value, [k]: vals });

  return (
    <div className="rounded-2xl border border-slate-200 bg-white/80 p-3 shadow-sm space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 mr-1">
          <Filter className="w-3.5 h-3.5 text-brand-700" /> Filter by
        </span>
        {usable.map((c) => (
          <ColumnMenu key={c.key} col={c} selected={value[c.key] || []} onChange={(v) => set(c.key, v)} />
        ))}
        {typeof people === 'number' && <span className="ml-auto text-[11px] text-slate-400">{people} people in your scope</span>}
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map(({ k, v, label }) => (
            <span key={`${k}:${v}`} className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11px] text-brand-900">
              <span className="text-brand-700/70">{label}:</span> {v}
              <button onClick={() => set(k, (value[k] || []).filter((x) => x !== v))} aria-label={`Remove ${label} ${v}`}>
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          <button onClick={() => onChange({})} className="text-[11px] text-slate-500 underline-offset-2 hover:underline ml-1">
            Clear all
          </button>
        </div>
      )}
    </div>
  );
};
