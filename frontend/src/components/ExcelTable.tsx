import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownAZ, ArrowUpAZ, ArrowDown01, ArrowUp01, Filter, FilterX, Search } from 'lucide-react';

/**
 * Tableau avec filtre « façon Excel » sur chaque colonne: tri croissant / décroissant, recherche,
 * (Tout sélectionner), une case par valeur avec son nombre de lignes, (Vides).
 *
 * Les valeurs sont lues dans les cellules elles-mêmes (texte affiché), donc chaque tableau de l'application
 * en profite sans changer son code. Comme dans Excel, la liste d'une colonne ne propose que les valeurs
 * encore visibles avec les filtres des autres colonnes.
 */

const BLANK = '(Blanks)';
const MAX_VALUES = 1000;

/** Texte affiché d'un nœud React (cellule). Les badges sans enfants exposent leur valeur par props. */
export function nodeText(n: React.ReactNode): string {
  if (n === null || n === undefined || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(nodeText).filter(Boolean).join(' ');
  if (React.isValidElement(n)) {
    const p: any = n.props;
    const inner = nodeText(p.children);
    if (inner) return inner;
    for (const k of ['status', 'label', 'value', 'v', 'name', 'text', 'title']) {
      if (typeof p[k] === 'string' || typeof p[k] === 'number') return String(p[k]);
    }
  }
  return '';
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

function asNumber(s: string): number | null {
  const t = s.replace(/[%€h\s,]/g, '').replace(/^\((.*)\)$/, '$1');
  if (!t || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

interface Row {
  key: React.Key;
  nodes: React.ReactNode[]; // ligne principale + lignes rattachées (détails dépliés)
  cells: string[] | null; // null = ligne hors grille (ex. « aucun résultat »): toujours affichée
}

function toRows(children: React.ReactNode, cols: number): Row[] {
  const out: Row[] = [];
  React.Children.toArray(children).forEach((child, i) => {
    if (!React.isValidElement(child)) return;
    const el = child as React.ReactElement<any>;
    const trs = el.type === React.Fragment ? React.Children.toArray(el.props.children).filter(React.isValidElement) : [el];
    const main = trs[0] as React.ReactElement<any> | undefined;
    if (!main) return;
    const tds = React.Children.toArray(main.props.children).filter(React.isValidElement) as React.ReactElement<any>[];
    const grid = tds.length === cols && !tds.some((td) => (td.props.colSpan || 1) > 1);
    out.push({
      key: el.key ?? i,
      nodes: el.type === React.Fragment ? [<React.Fragment key={el.key ?? i}>{el.props.children}</React.Fragment>] : [el],
      cells: grid ? tds.map((td) => clean(nodeText(td.props.children))) : null,
    });
  });
  return out;
}

interface HeadCol {
  el: React.ReactElement<any>;
  label: string;
}

function toHead(head: React.ReactNode): HeadCol[] {
  const flat: React.ReactElement<any>[] = [];
  const walk = (n: React.ReactNode) =>
    React.Children.toArray(n).forEach((c) => {
      if (!React.isValidElement(c)) return;
      const e = c as React.ReactElement<any>;
      if (e.type === React.Fragment) walk(e.props.children);
      else flat.push(e);
    });
  walk(head);
  return flat.map((el) => ({ el, label: clean(nodeText(el.props.children)) }));
}

type Sort = { col: number; dir: 'asc' | 'desc' } | null;

const FilterMenu: React.FC<{
  label: string;
  values: { value: string; count: number }[];
  selected: Set<string> | undefined;
  numeric: boolean;
  sort: 'asc' | 'desc' | null;
  onSort: (d: 'asc' | 'desc' | null) => void;
  onChange: (s: Set<string> | undefined) => void;
}> = ({ label, values, selected, numeric, sort, onSort, onChange }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const active = selected !== undefined;

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const width = 260;
    setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const away = () => setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', away);
    window.addEventListener('scroll', away, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('resize', away);
      window.removeEventListener('scroll', away, true);
    };
  }, [open]);

  const shown = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return values.filter((v) => !ql || v.value.toLowerCase().includes(ql)).slice(0, MAX_VALUES);
  }, [values, q]);

  const isChecked = (v: string) => !selected || selected.has(v);
  const allShownChecked = shown.every((v) => isChecked(v.value));

  const toggle = (v: string) => {
    const base = selected ? new Set(selected) : new Set(values.map((x) => x.value));
    base.has(v) ? base.delete(v) : base.add(v);
    onChange(base.size === values.length && values.every((x) => base.has(x.value)) ? undefined : base);
  };

  const toggleAll = () => {
    const base = selected ? new Set(selected) : new Set(values.map((x) => x.value));
    if (allShownChecked) shown.forEach((v) => base.delete(v.value));
    else shown.forEach((v) => base.add(v.value));
    onChange(values.every((x) => base.has(x.value)) ? undefined : base);
  };

  const only = (v: string) => onChange(new Set([v]));
  const SortUp = numeric ? ArrowDown01 : ArrowDownAZ;
  const SortDown = numeric ? ArrowUp01 : ArrowUpAZ;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className={`inline-flex items-center justify-center w-5 h-5 rounded-md border transition ${
          active || sort
            ? 'bg-brand-700 border-brand-700 text-white'
            : 'bg-white border-slate-200 text-slate-400 hover:text-brand-700 hover:border-brand-300'
        }`}
        aria-label={`Filter and sort ${label}`}
        aria-expanded={open}
        title={`Filter ${label}`}
      >
        {sort === 'asc' && !active ? <SortUp className="w-3 h-3" /> : sort === 'desc' && !active ? <SortDown className="w-3 h-3" /> : <Filter className="w-3 h-3" />}
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={`Filter ${label}`}
            className="fixed z-50 w-[260px] rounded-xl border border-slate-200 bg-white shadow-2xl text-xs text-slate-700 animate-pop font-normal normal-case tracking-normal"
            style={{ top: pos.top, left: pos.left }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-1.5 border-b border-slate-100">
              <button className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 ${sort === 'asc' ? 'text-brand-800 font-semibold' : ''}`} onClick={() => onSort(sort === 'asc' ? null : 'asc')}>
                <SortUp className="w-3.5 h-3.5" /> {numeric ? 'Sort smallest to largest' : 'Sort A to Z'}
              </button>
              <button className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 ${sort === 'desc' ? 'text-brand-800 font-semibold' : ''}`} onClick={() => onSort(sort === 'desc' ? null : 'desc')}>
                <SortDown className="w-3.5 h-3.5" /> {numeric ? 'Sort largest to smallest' : 'Sort Z to A'}
              </button>
              <button
                disabled={!active}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 disabled:opacity-40"
                onClick={() => onChange(undefined)}
              >
                <FilterX className="w-3.5 h-3.5" /> Clear filter from “{label}”
              </button>
            </div>
            <div className="p-2">
              <div className="relative mb-1.5">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search"
                  className="w-full text-xs border border-slate-200 rounded-lg pl-7 pr-2 py-1.5 focus:outline-none focus:border-brand-500"
                />
              </div>
              <div className="max-h-60 overflow-y-auto border border-slate-100 rounded-lg py-1">
                <label className="flex items-center gap-2 px-2 py-1 hover:bg-slate-50 cursor-pointer font-medium">
                  <input type="checkbox" className="accent-brand-700" checked={allShownChecked} onChange={toggleAll} />
                  {q ? '(Select all search results)' : '(Select all)'}
                </label>
                {shown.map((v) => (
                  <div key={v.value} className="group flex items-center gap-2 px-2 py-1 hover:bg-slate-50">
                    <label className="flex flex-1 min-w-0 items-center gap-2 cursor-pointer">
                      <input type="checkbox" className="accent-brand-700" checked={isChecked(v.value)} onChange={() => toggle(v.value)} />
                      <span dir="auto" className={`flex-1 truncate ${v.value === BLANK ? 'italic text-slate-400' : ''}`} title={v.value}>
                        {v.value}
                      </span>
                    </label>
                    <button className="hidden group-hover:inline text-[10px] text-brand-700 hover:underline" onClick={() => only(v.value)}>
                      only
                    </button>
                    <span className="tabular-nums text-[10px] text-slate-400">{v.count}</span>
                  </div>
                ))}
                {shown.length === 0 && <p className="px-2 py-2 text-slate-400">No value matches.</p>}
                {values.length > MAX_VALUES && !q && <p className="px-2 py-1 text-[10px] text-slate-400">First {MAX_VALUES} values: search to find others.</p>}
              </div>
            </div>
            <div className="flex justify-end gap-1.5 px-2 pb-2">
              <button className="px-3 py-1.5 rounded-lg bg-brand-700 text-white hover:bg-brand-800" onClick={() => setOpen(false)}>
                OK
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export const ExcelTable: React.FC<{
  head: React.ReactNode;
  children: React.ReactNode;
  maxH?: string;
  /** Lignes affichées par page; « Show more » pour la suite (le filtre porte toujours sur toutes les lignes). */
  pageSize?: number;
  /** false: tableau simple, sans filtres. */
  filters?: boolean;
}> = ({ head, children, maxH, pageSize, filters = true }) => {
  const cols = useMemo(() => toHead(head), [head]);
  const rows = useMemo(() => toRows(children, cols.length), [children, cols.length]);
  const [sel, setSel] = useState<Record<number, Set<string> | undefined>>({});
  const [sort, setSort] = useState<Sort>(null);
  const [limit, setLimit] = useState(pageSize || Infinity);
  const headSig = cols.map((c) => c.label).join('|');

  // Nouvelles colonnes (changement de rôle, de mode…): on repart sans filtre.
  useEffect(() => {
    setSel({});
    setSort(null);
  }, [headSig]);
  useEffect(() => setLimit(pageSize || Infinity), [pageSize]);

  const val = (cells: string[], c: number) => cells[c] || BLANK;
  const passes = (r: Row, except?: number) =>
    !r.cells || Object.entries(sel).every(([k, s]) => Number(k) === except || !s || s.has(val(r.cells!, Number(k))));

  const numericCol = useMemo(
    () => cols.map((_, c) => {
      const vals = rows.filter((r) => r.cells && r.cells[c]).map((r) => r.cells![c]);
      return vals.length > 0 && vals.every((v) => asNumber(v) !== null);
    }),
    [rows, cols]
  );

  const visible = useMemo(() => {
    let out = rows.filter((r) => passes(r));
    if (sort) {
      const grid = out.filter((r) => r.cells);
      const other = out.filter((r) => !r.cells);
      const num = numericCol[sort.col];
      grid.sort((a, b) => {
        const x = a.cells![sort.col] || '';
        const y = b.cells![sort.col] || '';
        if (!x && y) return 1; // vides toujours en bas, comme Excel
        if (x && !y) return -1;
        const d = num ? (asNumber(x)! - asNumber(y)!) : x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
        return sort.dir === 'asc' ? d : -d;
      });
      out = [...grid, ...other];
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sel, sort, numericCol]);

  const valuesFor = (c: number) => {
    const counts = new Map<string, number>();
    rows.forEach((r) => {
      if (r.cells && passes(r, c)) counts.set(val(r.cells, c), (counts.get(val(r.cells, c)) || 0) + 1);
    });
    // Valeurs cochées mais disparues avec les autres filtres: gardées pour pouvoir les décocher.
    sel[c]?.forEach((v) => counts.has(v) || counts.set(v, 0));
    const num = numericCol[c];
    return [...counts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) =>
        a.value === BLANK ? 1 : b.value === BLANK ? -1 : num ? asNumber(a.value)! - asNumber(b.value)! : a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: 'base' })
      );
  };

  const gridRows = rows.filter((r) => r.cells).length;
  const shownGrid = visible.filter((r) => r.cells).length;
  const nActive = Object.values(sel).filter(Boolean).length;
  const paged = visible.slice(0, limit);

  return (
    <div>
      {filters && (nActive > 0 || sort) && (
        <div className="flex flex-wrap items-center gap-2 mb-2 text-[11px] text-slate-600">
          <Filter className="w-3.5 h-3.5 text-brand-700" />
          <span>
            {shownGrid} of {gridRows} rows
            {nActive > 0 && ` · filtered on ${cols.filter((_, c) => sel[c]).map((c) => c.label).join(', ')}`}
            {sort && ` · sorted by ${cols[sort.col]?.label} (${sort.dir === 'asc' ? 'ascending' : 'descending'})`}
          </span>
          <button
            className="text-brand-700 hover:underline"
            onClick={() => {
              setSel({});
              setSort(null);
            }}
          >
            Clear all
          </button>
        </div>
      )}
      <div className={`-mx-4 sm:mx-0 overflow-auto ${maxH || ''}`}>
        <table className="w-full min-w-[560px] text-left text-xs border-collapse">
          <thead className="sticky top-0 z-[1] bg-slate-50/95 backdrop-blur border-b border-slate-200 text-slate-500">
            <tr>
              {cols.map((c, i) =>
                filters && c.label && gridRows > 0
                  ? React.cloneElement(c.el, {
                      key: i,
                      menu: (
                        <FilterMenu
                          label={c.label}
                          values={valuesFor(i)}
                          selected={sel[i]}
                          numeric={numericCol[i]}
                          sort={sort?.col === i ? sort.dir : null}
                          onSort={(d) => setSort(d ? { col: i, dir: d } : null)}
                          onChange={(s) => setSel((prev) => ({ ...prev, [i]: s }))}
                        />
                      ),
                    })
                  : React.cloneElement(c.el, { key: i })
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {paged.flatMap((r) => r.nodes)}
            {gridRows > 0 && shownGrid === 0 && (
              <tr>
                <td colSpan={cols.length} className="py-6 text-center text-slate-400">
                  No row matches the column filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {visible.length > limit && (
        <button
          onClick={() => setLimit((n) => n + (pageSize || 100))}
          className="mt-3 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium px-3.5 py-2 bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
        >
          Show more ({visible.length - limit} remaining)
        </button>
      )}
    </div>
  );
};
