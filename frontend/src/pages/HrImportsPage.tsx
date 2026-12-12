import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, Download, FileSpreadsheet, FolderInput, History, Trash2, Upload, XCircle } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiDownload, apiFetch } from '../api/client';
import { Card, Empty, PageHeader, Skeleton, Table, Th, btn } from '../components/ui';

interface ActiveFile {
  kind: string;
  label: string;
  name: string;
  extract_date: string | null;
  imported_at: string;
  import_id: string;
  group: 'employee' | 'training';
  mode: 'snapshot' | 'period';
  period: string | null;
}
interface Changes {
  added: number;
  removed: number;
  modified: number;
  unchanged: number;
  modified_fields: Record<string, number>;
  samples: { key: string; change: string; name: string; row: number; field: string; before: string; after: string }[];
  reconciliation: { rows_in_file: number; rows_with_key: number; blank_rows: number; rows_without_key: number; duplicate_key_rows: number; accounted: boolean };
}
interface Candidate {
  candidate_id: string;
  name: string;
  kind: string | null;
  label?: string;
  status: 'ready' | 'rejected' | 'duplicate';
  extract_date?: string;
  extract_date_source?: string;
  period?: string;
  group?: string;
  received_at: string;
  received_by: string;
  errors: string[];
  warnings: string[];
  rows?: number;
  changes?: Changes;
  replaces?: { name: string; extract_date: string | null } | null;
}
interface HistoryEntry {
  name: string;
  label?: string;
  status: string;
  import_id?: string;
  extract_date?: string;
  received_at: string;
  applied_at?: string;
  applied_by?: string;
  received_by?: string;
  errors?: string[];
  changes_summary?: { added: number; removed: number; modified: number; unchanged: number; accounted: boolean; rows_in_file: number } | null;
}
interface Overview {
  active: ActiveFile[];
  pending: Candidate[];
  history: HistoryEntry[];
  inbox: string;
  schedule: { last_check: string | null; next_check: string | null; interval_hours: number | null; last_result: unknown };
  active_headcount: number;
  reference_date: string;
  auto_apply_rule: string;
}

const fmtTime = (s?: string | null) => (s ? s.replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC') : '—');

const StatusPill: React.FC<{ status: string }> = ({ status }) => {
  const map: Record<string, string> = {
    ready: 'bg-brand-50 text-brand-800 border-brand-200',
    applied: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    rejected: 'bg-rose-50 text-rose-800 border-rose-200',
    duplicate: 'bg-slate-100 text-slate-600 border-slate-200',
    discarded: 'bg-slate-100 text-slate-600 border-slate-200',
  };
  const label: Record<string, string> = { ready: 'To review', applied: 'Imported', rejected: 'Rejected', duplicate: 'Already imported', discarded: 'Discarded' };
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${map[status] || map.duplicate}`}>{label[status] || status}</span>;
};

const CandidateCard: React.FC<{ c: Candidate; onApply?: () => void; onDiscard?: () => void; onCsv?: () => void; busy?: boolean; discardLabel?: string }> = ({ c, onApply, onDiscard, onCsv, busy, discardLabel = 'Discard' }) => {
  const ch = c.changes;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-brand-700 shrink-0" />
            <span className="font-semibold text-slate-900 break-all">{c.name}</span>
            <StatusPill status={c.status} />
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {c.label || 'Unknown file'} · extract {c.extract_date || '—'}
            {c.period ? ` · period ${c.period.replace('..', ' → ')}` : ''}
            {c.extract_date_source && !c.period ? ` (from ${c.extract_date_source})` : ''} · received {fmtTime(c.received_at)}
            {c.replaces ? ` · replaces ${c.replaces.name}` : c.period && c.status === 'ready' ? ' · new period, added to the ones already imported' : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onCsv && ch && (
            <button className={btn.secondary} onClick={onCsv}>
              <Download className="w-3.5 h-3.5" /> Changes CSV
            </button>
          )}
          {onDiscard && (
            <button className={btn.secondary} onClick={onDiscard} disabled={busy}>
              <Trash2 className="w-3.5 h-3.5" /> {discardLabel}
            </button>
          )}
          {onApply && c.status === 'ready' && (
            <button className={btn.primary} onClick={onApply} disabled={busy}>
              <CheckCircle2 className="w-3.5 h-3.5" /> {busy ? 'Importing…' : 'Import this file'}
            </button>
          )}
        </div>
      </div>

      {c.errors.length > 0 && (
        <ul className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 space-y-1">
          {c.errors.map((e, i) => (
            <li key={i} className="flex gap-2"><XCircle className="w-4 h-4 shrink-0" /> {e}</li>
          ))}
        </ul>
      )}
      {c.warnings.length > 0 && (
        <ul className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
          {c.warnings.map((e, i) => (
            <li key={i} className="flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /> {e}</li>
          ))}
        </ul>
      )}

      {ch && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            {[
              ['Added', ch.added, 'text-emerald-700'],
              ['Removed', ch.removed, 'text-rose-700'],
              ['Modified', ch.modified, 'text-amber-700'],
              ['Unchanged', ch.unchanged, 'text-slate-600'],
            ].map(([l, v, tone]) => (
              <div key={l as string} className="rounded-xl bg-slate-50 py-2">
                <div className={`text-xl font-semibold tabular-nums ${tone}`}>{v as number}</div>
                <div className="text-[11px] text-slate-500">{l as string}</div>
              </div>
            ))}
          </div>
          <p className={`flex items-center gap-1.5 text-xs ${ch.reconciliation.accounted ? 'text-emerald-700' : 'text-rose-700'}`}>
            {ch.reconciliation.accounted ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
            {ch.reconciliation.rows_in_file} rows in the file: {ch.reconciliation.rows_with_key} people/records compared,{' '}
            {ch.reconciliation.blank_rows} blank, {ch.reconciliation.rows_without_key} without key, {ch.reconciliation.duplicate_key_rows} repeated
            {ch.reconciliation.accounted ? ' — every row is accounted for.' : ' — some rows are not accounted for.'}
          </p>
          {Object.keys(ch.modified_fields).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(ch.modified_fields).map(([f, n]) => (
                <span key={f} className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] text-amber-900">
                  {f} · {n}
                </span>
              ))}
            </div>
          )}
          {ch.samples.length > 0 && (
            <Table maxH="max-h-72" head={<><Th>Change</Th><Th>Person / record</Th><Th>Field</Th><Th>Before</Th><Th>After</Th></>}>
              {ch.samples.slice(0, 100).map((s, i) => (
                <tr key={i} className="align-top">
                  <td className="py-1.5 px-3 font-medium">{s.change}</td>
                  <td className="py-1.5 px-3">
                    <div className="text-slate-800">{s.name || s.key}</div>
                    <div className="text-[11px] text-slate-500 break-all">{s.key} · row {s.row}</div>
                  </td>
                  <td className="py-1.5 px-3">{s.field === '*' ? 'whole record' : s.field}</td>
                  <td className="py-1.5 px-3 text-slate-500 break-all">{s.before || '—'}</td>
                  <td className="py-1.5 px-3 text-slate-900 break-all">{s.after || '—'}</td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </div>
  );
};

export const HrImportsPage: React.FC = () => {
  const session = useSession();
  const [ov, setOv] = useState<Overview | null>(null);
  const [lastUpload, setLastUpload] = useState<Candidate | null>(null);
  const [busy, setBusy] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () =>
    apiFetch<Overview>('/api/imports', session)
      .then(setOv)
      .catch((e) => session.notify(e.message, 'error'));

  useEffect(() => {
    load();
  }, [session.role, session.refreshTick]);

  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    for (const f of Array.from(files)) {
      setBusy('upload');
      try {
        const c = await apiFetch<Candidate>('/api/imports/upload', session, { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream' } }, { filename: f.name });
        setLastUpload(c.status === 'ready' ? null : c);
        session.notify(c.status === 'ready' ? `${f.name}: ready to review` : `${f.name}: ${c.status}`, c.status === 'rejected' ? 'error' : 'success');
      } catch (e: any) {
        session.notify(e.message, 'error');
      }
    }
    setBusy('');
    if (fileRef.current) fileRef.current.value = '';
    load();
  };

  const act = async (id: string, what: 'apply' | 'discard') => {
    setBusy(id);
    try {
      const res = await apiFetch<
        Overview & {
          applied?: {
            group?: string;
            active_headcount: { before: number; after: number };
            learning_records?: { before: number; after: number; completed_before: number; completed_after: number };
          };
        }
      >(`/api/imports/${id}/${what}`, session, { method: 'POST' });
      setOv(res);
      const a = res.applied;
      if (a)
        session.notify(
          a.group === 'training' && a.learning_records
            ? `Imported: learning records ${a.learning_records.before} → ${a.learning_records.after}, completed ${a.learning_records.completed_before} → ${a.learning_records.completed_after}. Dashboards are recalculated.`
            : `Imported: active people ${a.active_headcount.before} → ${a.active_headcount.after}. Dashboards are recalculated.`
        );
      session.triggerRefresh();
    } catch (e: any) {
      session.notify(e.message, 'error');
    }
    setBusy('');
  };

  const scan = async () => {
    setBusy('scan');
    try {
      const res = await apiFetch<Overview & { results: { name: string; status: string }[] }>('/api/imports/scan', session, { method: 'POST' });
      setOv(res);
      session.notify(res.results.length ? res.results.map((r) => `${r.name}: ${r.status}`).join(' · ') : 'The inbox is empty.');
    } catch (e: any) {
      session.notify(e.message, 'error');
    }
    setBusy('');
  };

  if (!ov)
    return (
      <div className="space-y-4">
        <Skeleton className="h-16" />
        <div className="grid sm:grid-cols-3 gap-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>
        <Skeleton className="h-64" />
      </div>
    );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Data imports"
        subtitle={`Weekly update of the employee and training files · ${ov.active_headcount} active people at ${ov.reference_date}`}
        actions={
          <>
            <button className={btn.secondary} onClick={scan} disabled={!!busy}>
              <FolderInput className="w-3.5 h-3.5" /> {busy === 'scan' ? 'Checking…' : 'Check inbox now'}
            </button>
            <button className={btn.primary} onClick={() => fileRef.current?.click()} disabled={!!busy}>
              <Upload className="w-3.5 h-3.5" /> {busy === 'upload' ? 'Uploading…' : 'Upload files'}
            </button>
            <input ref={fileRef} type="file" accept=".xlsx,.csv" multiple hidden onChange={(e) => uploadFiles(e.target.files)} />
          </>
        }
      />

      {(['employee', 'training'] as const).map((g) => {
        const kinds = Array.from(new Set(ov.active.filter((a) => a.group === g).map((a) => a.kind)));
        return (
          <section key={g} className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{g === 'employee' ? 'Employee files' : 'Training files'} · in use</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {kinds.map((k) => {
                const files = ov.active.filter((a) => a.kind === k);
                const a = files[files.length - 1];
                return (
                  <div key={k} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm min-w-0">
                    <div className="text-xs font-medium text-slate-500">
                      {a.label}
                      {a.mode === 'period' ? ` · ${files.length} period${files.length > 1 ? 's' : ''}` : ''}
                    </div>
                    {a.mode === 'period' ? (
                      <ul className="mt-1 space-y-1">
                        {files.map((f) => (
                          <li key={f.period || f.name} className="text-sm">
                            <span className="font-semibold text-slate-900">{(f.period || '').replace('..', ' → ')}</span>
                            <div className="text-[11px] text-slate-500 break-all">
                              {f.name} · {f.import_id === 'initial' ? 'supplied dataset' : `imported ${fmtTime(f.imported_at)}`}
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <>
                        <div className="mt-1 text-sm font-semibold text-slate-900 break-all">{a.name}</div>
                        <div className="mt-2 text-[11px] text-slate-500">
                          Extract date: <span className="text-slate-800">{a.extract_date || 'not in the file name'}</span>
                          <br />
                          {a.import_id === 'initial' ? 'Supplied dataset (no weekly import yet)' : `Imported ${fmtTime(a.imported_at)}`}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      <div className="flex items-start gap-3 rounded-2xl border border-brand-200 bg-brand-50/70 p-4 text-xs text-brand-900">
        <CalendarClock className="w-5 h-5 shrink-0 text-brand-700" />
        <div className="space-y-1">
          <div>
            <strong>Automatic check</strong>{' '}
            {ov.schedule.interval_hours ? `every ${ov.schedule.interval_hours} h` : 'is off on this server'} of the inbox folder{' '}
            <code className="rounded bg-white/70 px-1">{ov.inbox}</code>. Last check: {fmtTime(ov.schedule.last_check)} · next: {fmtTime(ov.schedule.next_check)}.
          </div>
          <div>{ov.auto_apply_rule} Movements already contained in the HR extract are never applied twice.</div>
          <div>
            LinkedIn and Pluralsight exports cover a period (in the file name): a new period is added, a file for a period already imported replaces
            that period, an overlapping period is refused. Assignments, requests, approvals and certifications are managed in the application and are not
            imported from files.
          </div>
        </div>
      </div>

      <Card title={`Waiting for review (${ov.pending.length})`} icon={<AlertTriangle className="w-4 h-4 text-amber-600" />}>
        {lastUpload && (
          <div className="mb-3">
            <CandidateCard c={lastUpload} discardLabel="Close" onDiscard={() => setLastUpload(null)} />
          </div>
        )}
        {ov.pending.length === 0 ? (
          <Empty>No file waiting. Upload the new employee or training files, or drop them in the inbox folder.</Empty>
        ) : (
          <div className="space-y-3">
            {ov.pending.map((c) => (
              <CandidateCard
                key={c.candidate_id}
                c={c}
                busy={busy === c.candidate_id}
                onApply={() => act(c.candidate_id, 'apply')}
                onDiscard={() => act(c.candidate_id, 'discard')}
                onCsv={() => apiDownload('/api/imports/changes.csv', session, `changes_${c.candidate_id}.csv`, { id: c.candidate_id }).catch((e) => session.notify(e.message, 'error'))}
              />
            ))}
          </div>
        )}
      </Card>

      <Card title="Import history" icon={<History className="w-4 h-4 text-brand-700" />}>
        {ov.history.length === 0 ? (
          <Empty>No import yet.</Empty>
        ) : (
          <Table maxH="max-h-96" head={<><Th>When</Th><Th>File</Th><Th>Status</Th><Th>Changes</Th><Th>By</Th><Th></Th></>}>
            {ov.history.map((h, i) => (
              <tr key={i} className="align-top">
                <td className="py-2 px-3 whitespace-nowrap">{fmtTime(h.applied_at || h.received_at)}</td>
                <td className="py-2 px-3">
                  <div className="font-medium text-slate-800 break-all">{h.name}</div>
                  <div className="text-[11px] text-slate-500">{h.label || ''} {h.extract_date ? `· extract ${h.extract_date}` : ''}</div>
                </td>
                <td className="py-2 px-3"><StatusPill status={h.status} /></td>
                <td className="py-2 px-3 text-slate-600">
                  {h.changes_summary
                    ? `+${h.changes_summary.added} / −${h.changes_summary.removed} / ~${h.changes_summary.modified}${h.changes_summary.accounted ? ' · all rows accounted' : ''}`
                    : h.errors?.[0] || '—'}
                </td>
                <td className="py-2 px-3 text-slate-500 break-all">{h.applied_by || h.received_by || '—'}</td>
                <td className="py-2 px-3 text-right">
                  {h.status === 'applied' && h.import_id && (
                    <button className={btn.secondary} onClick={() => apiDownload('/api/imports/changes.csv', session, `changes_${h.import_id}.csv`, { id: h.import_id! }).catch((e) => session.notify(e.message, 'error'))}>
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
};
