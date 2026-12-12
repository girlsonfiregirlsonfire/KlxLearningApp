import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Database, Download, Eye, Lock, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiDownload, apiFetch } from '../api/client';
import { BarList } from '../components/charts';
import { Card, Empty, Modal, PageHeader, Skeleton, Stat, Table, Th, btn } from '../components/ui';

interface DatasetSummary {
  dataset: string;
  label: string;
  rows: number;
  columns: number;
  completeness: number | null;
  not_supplied: number;
  partial: number;
}
interface ColumnProfile {
  dataset: string;
  dataset_label: string;
  column: string;
  rows: number;
  empty: number;
  empty_rate: number;
  status: 'partial' | 'not_supplied';
}
interface Anomaly {
  dataset_label: string;
  source_row: number;
  column: string;
  kind: string;
  severity: string;
  value: string;
  message: string;
}
interface Rule {
  rule_id: string;
  dataset: string;
  dataset_label: string;
  column: string;
  method: string;
  caution: string;
  backtest: { known_rows: number; predicted_rows: number; correct: number; precision: number | null; coverage: number | null };
  status: 'active' | 'rejected';
  suggestion_count: number;
}
interface Suggestion {
  rule_id: string;
  source_row: number;
  record: string;
  column: string;
  suggested: string;
  confidence: number;
  evidence: string;
}
interface Report {
  reference_date: string;
  policy: { applied_to_calculations: boolean; min_precision: number; summary: string };
  datasets: DatasetSummary[];
  columns: ColumnProfile[];
  anomaly_counts: Record<string, number>;
  anomaly_total: number;
  anomalies: Anomaly[];
  rules: Rule[];
  protected: { dataset: string; column: string; reason: string }[];
  features_doc: Record<string, string>;
}

const pct = (v: number | null | undefined, d = 1) => (v == null ? 'N/A' : `${(v * 100).toFixed(d)}%`);

const ANOMALY_LABEL: Record<string, string> = {
  blank_row: 'Blank rows',
  date_order: 'Leave before entry',
  email_invalid: 'Invalid email',
  email_not_normalized: 'Email not normalized',
  duplicate_key: 'Duplicate key',
  active_flag_conflict: 'Active flag conflict',
  unknown_reference: 'Unknown BU',
  unparseable_date: 'Unreadable date',
  out_of_range: 'Out of range',
  not_numeric: 'Not numeric',
};

const RuleStatus: React.FC<{ r: Rule }> = ({ r }) =>
  r.status === 'active' ? (
    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
      <ShieldCheck className="w-3 h-3" /> Validated
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
      <Lock className="w-3 h-3" /> Rejected
    </span>
  );

export const DataQualityPage: React.FC = () => {
  const session = useSession();
  const [rep, setRep] = useState<Report | null>(null);
  const [dataset, setDataset] = useState('');
  const [anomalyKind, setAnomalyKind] = useState('');
  const [openRule, setOpenRule] = useState<Rule | null>(null);
  const [items, setItems] = useState<Suggestion[] | null>(null);
  const [itemsTotal, setItemsTotal] = useState(0);

  useEffect(() => {
    let active = true;
    apiFetch<Report>('/api/data-quality', session, {}, { anomaly_limit: 1000 })
      .then((r) => {
        if (!active) return;
        setRep(r);
        setDataset((d) => d || r.datasets[0]?.dataset || '');
      })
      .catch((e) => active && session.notify(e.message, 'error'));
    return () => {
      active = false;
    };
  }, [session.role, session.refreshTick]);

  useEffect(() => {
    if (!openRule) return;
    setItems(null);
    apiFetch<{ count: number; items: Suggestion[] }>('/api/data-quality/suggestions', session, {}, { rule_id: openRule.rule_id, limit: 500 })
      .then((r) => {
        setItems(r.items);
        setItemsTotal(r.count);
      })
      .catch((e) => session.notify(e.message, 'error'));
  }, [openRule]);

  const download = (kind: string, name: string, params?: Record<string, string>) =>
    apiDownload(`/api/data-quality/export/${kind}`, session, name, params).catch((e) => session.notify(e.message, 'error'));

  const cols = useMemo(() => (rep?.columns || []).filter((c) => c.dataset === dataset), [rep, dataset]);
  const anomalies = useMemo(() => (rep?.anomalies || []).filter((a) => !anomalyKind || a.kind === anomalyKind), [rep, anomalyKind]);

  if (!rep)
    return (
      <div className="space-y-4">
        <Skeleton className="h-16" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-72" />
      </div>
    );

  const active = rep.rules.filter((r) => r.status === 'active');
  const suggestionTotal = active.reduce((n, r) => n + r.suggestion_count, 0);
  const allCells = rep.datasets.reduce((n, d) => n + d.rows * d.columns, 0);
  const filled = rep.datasets.reduce((n, d) => n + (d.completeness ?? 0) * d.rows * d.columns, 0);
  const current = rep.datasets.find((d) => d.dataset === dataset);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Data quality"
        subtitle={`ETL checks on the supplied sources · reference date ${rep.reference_date}`}
        actions={
          <>
            <button className={btn.secondary} onClick={() => download('suggestions.csv', 'data_quality_suggestions.csv')}>
              <Download className="w-3.5 h-3.5" /> Suggestions
            </button>
            <button className={btn.secondary} onClick={() => download('anomalies.csv', 'data_quality_anomalies.csv')}>
              <Download className="w-3.5 h-3.5" /> Anomalies
            </button>
            <button className={btn.secondary} onClick={() => download('features.csv', 'employee_features.csv')}>
              <Download className="w-3.5 h-3.5" /> Employee features
            </button>
          </>
        }
      />

      <div className="flex items-start gap-3 rounded-2xl border border-brand-200 bg-brand-50/70 p-4 text-xs text-brand-900">
        <ShieldCheck className="w-5 h-5 shrink-0 text-brand-700" />
        <div>
          <strong>Suggestions only, never applied.</strong> {rep.policy.summary} A rule is validated when it reproduces at least{' '}
          {pct(rep.policy.min_precision, 0)} of the values already known.
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Overall completeness" value={pct(allCells ? filled / allCells : null)} meter={allCells ? (100 * filled) / allCells : 0} icon={<Database className="w-4 h-4 text-brand-700" />} hint={`${rep.datasets.length} source files`} />
        <Stat label="Anomalies found" value={rep.anomaly_total} tone="warn" icon={<AlertTriangle className="w-4 h-4 text-amber-600" />} hint="Reported, not corrected in the sources" />
        <Stat label="Validated rules" value={`${active.length}/${rep.rules.length}`} tone="good" meter={(100 * active.length) / Math.max(1, rep.rules.length)} icon={<ShieldCheck className="w-4 h-4 text-emerald-600" />} hint="Rules failing the backtest propose nothing" />
        <Stat label="Suggested values" value={suggestionTotal} icon={<Sparkles className="w-4 h-4 text-brand-700" />} hint="Waiting for HR / Training review" />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Card title="Completeness by source" icon={<Database className="w-4 h-4 text-brand-700" />}>
          <BarList
            data={rep.datasets.map((d) => ({ label: d.label, value: d.completeness == null ? null : d.completeness * 100, hint: `${d.rows} rows · ${d.columns} columns` }))}
            max={100}
            format={(v) => `${v.toFixed(1)}%`}
            selected={current?.label}
            onSelect={(label) => setDataset(rep.datasets.find((d) => d.label === label)?.dataset || '')}
          />
          <p className="mt-3 text-[11px] text-slate-500">Click a source to see its empty columns.</p>
        </Card>

        <Card
          title={current ? `Empty columns · ${current.label}` : 'Empty columns'}
          icon={<Wand2 className="w-4 h-4 text-brand-700" />}
          actions={
            current && (
              <button className={btn.secondary} onClick={() => download('cleaned.csv', `${dataset}_cleaned.csv`, { dataset })}>
                <Download className="w-3.5 h-3.5" /> Cleaned CSV
              </button>
            )
          }
        >
          {cols.length === 0 ? (
            <Empty>Every column of this source is complete.</Empty>
          ) : (
            <Table maxH="max-h-80" head={<><Th>Column</Th><Th right>Empty</Th><Th>Share empty</Th><Th>Status</Th></>}>
              {cols.map((c) => (
                <tr key={c.column} className="hover:bg-slate-50/70">
                  <td className="py-2 px-3 font-medium text-slate-800">{c.column}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{c.empty}</td>
                  <td className="py-2 px-3 w-40">
                    <div className="flex items-center gap-2">
                      <span className="h-1.5 flex-1 rounded-full bg-slate-100 overflow-hidden">
                        <span className="block h-full rounded-full bg-amber-400" style={{ width: `${c.empty_rate * 100}%` }} />
                      </span>
                      <span className="tabular-nums text-slate-600 w-10 text-right">{pct(c.empty_rate, 0)}</span>
                    </div>
                  </td>
                  <td className="py-2 px-3 text-slate-600">{c.status === 'not_supplied' ? 'Not supplied' : 'Partial'}</td>
                </tr>
              ))}
            </Table>
          )}
          <p className="mt-3 text-[11px] text-slate-500">
            The cleaned CSV trims text, drops blank rows, lower-cases emails and writes dates as yyyy-mm-dd. Original values are kept; suggestions go in separate <code>__suggested</code> columns.
          </p>
        </Card>
      </div>

      <Card title="Gap-filling rules" icon={<Sparkles className="w-4 h-4 text-brand-700" />}>
        <Table head={<><Th>Target</Th><Th>Method</Th><Th>Backtest precision</Th><Th right>Coverage</Th><Th>Status</Th><Th right>Suggestions</Th></>}>
          {rep.rules.map((r) => (
            <tr key={r.rule_id} className="align-top hover:bg-slate-50/70">
              <td className="py-2.5 px-3">
                <div className="font-semibold text-slate-900">{r.column}</div>
                <div className="text-[11px] text-slate-500">{r.dataset_label}</div>
              </td>
              <td className="py-2.5 px-3 text-slate-600 max-w-md">{r.method}</td>
              <td className="py-2.5 px-3 w-44">
                <div className="flex items-center gap-2">
                  <span className="h-1.5 flex-1 rounded-full bg-slate-100 overflow-hidden">
                    <span
                      className={`block h-full rounded-full ${r.status === 'active' ? 'bg-emerald-500' : 'bg-rose-400'}`}
                      style={{ width: `${(r.backtest.precision ?? 0) * 100}%` }}
                    />
                  </span>
                  <span className="tabular-nums w-12 text-right">{pct(r.backtest.precision)}</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {r.backtest.correct}/{r.backtest.predicted_rows} known values found
                </div>
              </td>
              <td className="py-2.5 px-3 text-right tabular-nums">{pct(r.backtest.coverage, 0)}</td>
              <td className="py-2.5 px-3"><RuleStatus r={r} /></td>
              <td className="py-2.5 px-3 text-right">
                {r.status === 'active' && r.suggestion_count > 0 ? (
                  <button className={btn.secondary} onClick={() => setOpenRule(r)}>
                    <Eye className="w-3.5 h-3.5" /> {r.suggestion_count}
                  </button>
                ) : (
                  <span className="text-slate-400 tabular-nums">{r.suggestion_count}</span>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card title={`Anomalies (${rep.anomaly_total})`} icon={<AlertTriangle className="w-4 h-4 text-amber-600" />}>
          <div className="flex flex-wrap gap-1.5 mb-3">
            <button onClick={() => setAnomalyKind('')} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border ${!anomalyKind ? 'bg-brand-700 text-white border-brand-700' : 'bg-white text-slate-600 border-slate-200'}`}>
              All
            </button>
            {Object.entries(rep.anomaly_counts).map(([k, v]) => (
              <button key={k} onClick={() => setAnomalyKind(k)} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border ${anomalyKind === k ? 'bg-brand-700 text-white border-brand-700' : 'bg-white text-slate-600 border-slate-200'}`}>
                {ANOMALY_LABEL[k] || k} · {v}
              </button>
            ))}
          </div>
          {anomalies.length === 0 ? (
            <Empty>No anomaly.</Empty>
          ) : (
            <Table maxH="max-h-80" pageSize={200} head={<><Th>Source · row</Th><Th>Column</Th><Th>Finding</Th></>}>
              {anomalies.map((a, i) => (
                <tr key={i}>
                  <td className="py-2 px-3 whitespace-nowrap">
                    <div className="font-medium text-slate-800">{a.dataset_label}</div>
                    <div className="text-[11px] text-slate-500">row {a.source_row}</div>
                  </td>
                  <td className="py-2 px-3">{a.column}</td>
                  <td className="py-2 px-3 text-slate-600">
                    {a.message}
                    {a.value && <span className="ml-1 font-mono text-[11px] text-slate-500">({a.value})</span>}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card title="Never filled automatically" icon={<Lock className="w-4 h-4 text-slate-500" />}>
          <ul className="divide-y divide-slate-100 text-xs max-h-96 overflow-auto -my-2">
            {rep.protected.map((p) => (
              <li key={`${p.dataset}-${p.column}`} className="py-2">
                <div className="font-semibold text-slate-800">{p.column}</div>
                <div className="text-slate-500">{p.reason}</div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="Feature engineering · employee features" icon={<Wand2 className="w-4 h-4 text-brand-700" />}
        actions={<button className={btn.secondary} onClick={() => download('features.csv', 'employee_features.csv')}><Download className="w-3.5 h-3.5" /> CSV</button>}>
        <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
          {Object.entries(rep.features_doc).map(([k, v]) => (
            <div key={k}>
              <dt className="font-mono text-[11px] font-semibold text-brand-800">{k}</dt>
              <dd className="text-slate-600">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-[11px] text-slate-500">One row per person, computed from resolved data with the same engine as the dashboards. No birth date, gender or nationality.</p>
      </Card>

      {openRule && (
        <Modal title={`${openRule.column} · ${openRule.dataset_label}`} onClose={() => setOpenRule(null)}>
          <div className="space-y-3 text-xs">
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0" /> {openRule.caution}
            </div>
            {!items ? (
              <Skeleton className="h-40" />
            ) : (
              <>
                <p className="text-slate-500">
                  {itemsTotal} suggestion{itemsTotal > 1 ? 's' : ''}
                  {itemsTotal > items.length ? `, first ${items.length} shown (download the CSV for all)` : ''}.
                </p>
                <Table maxH="max-h-[55vh]" head={<><Th>Record</Th><Th>Suggested</Th><Th right>Confidence</Th><Th>Evidence</Th></>}>
                  {items.map((s, i) => (
                    <tr key={i} className="align-top">
                      <td className="py-2 px-3">
                        <div className="font-medium text-slate-800 break-all">{s.record}</div>
                        <div className="text-[11px] text-slate-500">row {s.source_row}</div>
                      </td>
                      <td className="py-2 px-3 font-semibold text-brand-800">{s.suggested}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{pct(s.confidence, 0)}</td>
                      <td className="py-2 px-3 text-slate-600">{s.evidence}</td>
                    </tr>
                  ))}
                </Table>
              </>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
};
