import React, { useState } from 'react';

/** Couleurs de statut (réservées aux états; toujours accompagnées d'un libellé, jamais la couleur seule). */
export const STATUS_COLOR: Record<string, string> = {
  Compliant: '#10b981',
  Completed: '#10b981',
  'At Risk': '#f59e0b',
  'In Progress': '#3bb4e5',
  'Non-Compliant': '#e11d48',
  'Not Completed': '#e11d48',
  Unresolved: '#8b5cf6',
  'Not Applicable': '#94a3b8',
  'Not Started': '#94a3b8',
};

export interface Slice {
  label: string;
  value: number;
  color?: string;
}

/** Anneau part-du-tout (≤ 6 segments), avec total au centre, survol et légende chiffrée. */
export const Donut: React.FC<{ data: Slice[]; centerLabel: string; size?: number; onSelect?: (label: string) => void; selected?: string }> = ({
  data,
  centerLabel,
  size = 168,
  onSelect,
  selected,
}) => {
  const [hover, setHover] = useState<string | null>(null);
  const items = data.filter((d) => d.value > 0);
  const total = items.reduce((s, d) => s + d.value, 0);
  const r = size / 2 - 10;
  const stroke = 22;
  const circ = 2 * Math.PI * r;
  const gap = items.length > 1 ? 3 : 0;
  let offset = 0;
  const focus = hover ?? selected ?? null;
  const focused = items.find((d) => d.label === focus);

  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="shrink-0 -rotate-90"
        role="img"
        aria-label={`${centerLabel}: ${items.map((d) => `${d.label} ${d.value}`).join(', ')}`}
      >
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#f1f5f9" strokeWidth={stroke} />
        {total > 0 &&
          items.map((d) => {
            const len = (d.value / total) * circ;
            const dash = Math.max(0, len - gap);
            const el = (
              <circle
                key={d.label}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={d.color || STATUS_COLOR[d.label] || '#3bb4e5'}
                strokeWidth={focus === d.label ? stroke + 6 : stroke}
                strokeDasharray={`${dash} ${circ - dash}`}
                strokeDashoffset={-offset}
                className={`transition-all duration-300 ${onSelect ? 'cursor-pointer' : ''}`}
                opacity={focus && focus !== d.label ? 0.35 : 1}
                onMouseEnter={() => setHover(d.label)}
                onMouseLeave={() => setHover(null)}
                onClick={() => onSelect?.(d.label)}
              >
                <title>{`${d.label}: ${d.value} (${((100 * d.value) / total).toFixed(1)}%)`}</title>
              </circle>
            );
            offset += len;
            return el;
          })}
        <g className="rotate-90" style={{ transformOrigin: 'center' }}>
          <text x="50%" y="47%" textAnchor="middle" className="fill-slate-900 text-[22px] font-semibold tabular-nums">
            {focused ? focused.value : total}
          </text>
          <text x="50%" y="60%" textAnchor="middle" className="fill-slate-500 text-[10px]">
            {focused ? focused.label : centerLabel}
          </text>
        </g>
      </svg>
      <ul className="w-full space-y-1.5 text-xs">
        {items.map((d) => (
          <li key={d.label}>
            <button
              type="button"
              onMouseEnter={() => setHover(d.label)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect?.(d.label)}
              className={`w-full flex items-center gap-2 rounded-lg px-2 py-1 text-left transition hover:bg-slate-50 ${
                selected === d.label ? 'bg-slate-100' : ''
              } ${onSelect ? '' : 'cursor-default'}`}
            >
              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: d.color || STATUS_COLOR[d.label] || '#3bb4e5' }} />
              <span className="flex-1 text-slate-700">{d.label}</span>
              <span className="font-semibold tabular-nums text-slate-900">{d.value}</span>
              <span className="w-12 text-right tabular-nums text-slate-400">{total ? ((100 * d.value) / total).toFixed(1) : '0.0'}%</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export interface Bar {
  label: string;
  value: number | null; // null = N/A (dénominateur nul)
  hint?: string;
  color?: string;
}

/** Barres horizontales triées, une seule teinte, valeur écrite au bout de la barre. */
export const BarList: React.FC<{
  data: Bar[];
  max?: number;
  format?: (v: number) => string;
  onSelect?: (label: string) => void;
  selected?: string;
}> = ({ data, max, format = (v) => String(v), onSelect, selected }) => {
  const top = max ?? Math.max(1, ...data.map((d) => d.value ?? 0));
  return (
    <ul className="space-y-1">
      {data.map((d) => {
        const pct = d.value == null ? 0 : (100 * d.value) / top;
        return (
          <li key={d.label}>
            <button
              type="button"
              onClick={() => onSelect?.(d.label)}
              title={d.hint ? `${d.label}: ${d.value == null ? 'N/A' : format(d.value)} — ${d.hint}` : undefined}
              className={`group w-full grid grid-cols-[minmax(5rem,9rem)_1fr_4.5rem] items-center gap-3 rounded-lg px-2 py-1 text-xs text-left transition ${
                onSelect ? 'hover:bg-brand-50 cursor-pointer' : 'cursor-default'
              } ${selected === d.label ? 'bg-brand-50 ring-1 ring-brand-200' : ''}`}
            >
              <span className="truncate font-medium text-slate-700">{d.label || 'Unknown'}</span>
              <span className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <span
                  className="block h-full rounded-full transition-[width] duration-700 group-hover:brightness-95"
                  style={{ width: `${pct}%`, background: d.color || 'var(--color-brand-500)' }}
                />
              </span>
              <span className="text-right tabular-nums text-slate-900">{d.value == null ? 'N/A' : format(d.value)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};
