import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, FileSpreadsheet, History, Sliders } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiDownload, apiFetch } from '../api/client';
import { AuditEvent, BusinessRulesConfig, IfcamSummary } from '../types/api';
import { Card, Empty, Table, Th, btn, input } from '../components/ui';

/** AT05: toutes les règles éditables de la section 3.4; la séquence d'approbation et le schéma de sortie restent fixes. */
const RulesForm: React.FC = () => {
  const session = useSession();
  const [config, setConfig] = useState<BusinessRulesConfig | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch<BusinessRulesConfig>('/api/config', session)
      .then(setConfig)
      .catch((e) => session.notify(e.message, 'error'));
  }, [session.isolated, session.refreshTick]);

  if (!config) return null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<{ config: BusinessRulesConfig }>('/api/config', session, {
        method: 'PUT',
        body: JSON.stringify(config),
      });
      setConfig(res.config);
      session.notify('Business rules saved — statuses, dashboards and AI recalculated');
      session.triggerRefresh();
    } catch (err: any) {
      session.notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ config: BusinessRulesConfig }>('/api/config/reset', session, { method: 'POST' });
      setConfig(res.config);
      session.notify('Default parameters restored');
      session.triggerRefresh();
    } catch (err: any) {
      session.notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const num = (key: keyof BusinessRulesConfig, label: string, step = '1') => (
    <label className="space-y-1">
      <span className="text-slate-500">{label}</span>
      <input
        type="number"
        min={0}
        step={step}
        value={config[key] as number}
        onChange={(e) => setConfig({ ...config, [key]: Number(e.target.value) })}
        className={`${input} w-full`}
      />
    </label>
  );
  const day = (key: keyof BusinessRulesConfig, label: string) => (
    <label className="space-y-1">
      <span className="text-slate-500">{label}</span>
      <input
        type="date"
        required
        value={config[key] as string}
        onChange={(e) => setConfig({ ...config, [key]: e.target.value })}
        className={`${input} w-full`}
      />
    </label>
  );

  return (
    <Card
      title={`Configurable business rules (AT05)${session.isolated ? ' — isolated copy' : ''}`}
      icon={<Sliders className="w-4 h-4 text-indigo-600" />}
      actions={
        <>
          <button type="button" onClick={reset} disabled={busy} className={btn.secondary}>
            Restore defaults
          </button>
          <button type="submit" form="rules-form" disabled={busy} className={btn.primary}>
            Save & recalculate
          </button>
        </>
      }
    >
      <form id="rules-form" onSubmit={save} className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        {day('reference_date', 'Reference date')}
        {day('interval_start', 'Reporting interval start')}
        {day('interval_end', 'Reporting interval end')}
        {num('short_course_max_hours', 'Short course max (hours)', '0.5')}
        {num('short_warning_days', 'Short-course warning (days)')}
        {num('long_warning_days', 'Long-course warning (days)')}
        {num('cert_warning_days', 'Certification warning (days)')}
        {num('default_initial_deadline_days', 'Initial deadline (days)')}
        <label className="space-y-1">
          <span className="text-slate-500">Default IFCAM language</span>
          <select
            value={config.default_language}
            onChange={(e) => setConfig({ ...config, default_language: e.target.value })}
            className={`${input} w-full`}
          >
            <option value="2">2 — English</option>
            <option value="1">1</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-slate-700 col-span-2 sm:col-span-3 sm:pt-5">
          <input
            type="checkbox"
            checked={config.include_at_risk_in_compliant}
            onChange={(e) => setConfig({ ...config, include_at_risk_in_compliant: e.target.checked })}
          />
          Count At Risk as compliant in rates (shown separately in status breakdown)
        </label>
      </form>
      <p className="text-[11px] text-slate-500 mt-3">
        Fixed by design: approval sequence Manager → Training → Finance and the IFCAM 28-column output schema. Every change
        is audited with before/after values.
      </p>
    </Card>
  );
};

const IfcamPanel: React.FC = () => {
  const session = useSession();
  const [ifcam, setIfcam] = useState<IfcamSummary | null>(null);
  const [diag, setDiag] = useState<{ count: number; by_type: Record<string, number>; items: any[] } | null>(null);
  const [actionFilter, setActionFilter] = useState('');

  useEffect(() => {
    Promise.all([
      apiFetch<IfcamSummary>('/api/ifcam/summary', session),
      apiFetch('/api/diagnostics', session, undefined, { limit: 300 }),
    ])
      .then(([s, d]) => {
        setIfcam(s);
        setDiag(d);
      })
      .catch((e) => session.notify(e.message, 'error'));
  }, [session.isolated, session.refreshTick]);

  const download = (kind: 'directory' | 'change-report', name: string) =>
    apiDownload(`/api/ifcam/export/${kind}`, session, name).catch((e) => session.notify(e.message, 'error'));

  const changes = useMemo(
    () => (ifcam?.changes_sample || []).filter((c) => !actionFilter || c.Action === actionFilter),
    [ifcam, actionFilter]
  );

  if (!ifcam) return null;

  return (
    <>
      <Card
        title="IFCAM directory synchronization (AT03)"
        icon={<FileSpreadsheet className="w-4 h-4 text-emerald-600" />}
        actions={
          <>
            <button onClick={() => download('directory', 'IFCAM_Generated_Directory.csv')} className={btn.secondary}>
              <Download className="w-3.5 h-3.5" /> 28-column directory CSV
            </button>
            <button onClick={() => download('change-report', 'IFCAM_Change_Report.csv')} className={btn.secondary}>
              <Download className="w-3.5 h-3.5" /> Change report CSV
            </button>
          </>
        }
      >
        <div className="flex flex-wrap gap-2 text-xs mb-3">
          <span className="px-2.5 py-1 rounded bg-slate-100 font-semibold">Directory rows: {ifcam.directory_count}</span>
          <span className="px-2.5 py-1 rounded bg-slate-100 font-semibold">Change report rows: {ifcam.change_report_count}</span>
          {(['Added', 'Modified', 'Removed'] as const).map((a) => (
            <button
              key={a}
              onClick={() => setActionFilter(actionFilter === a ? '' : a)}
              className={`px-2.5 py-1 rounded font-semibold border ${
                actionFilter === a ? 'border-indigo-400 ring-1 ring-indigo-300' : 'border-transparent'
              } ${a === 'Added' ? 'bg-emerald-50 text-emerald-800' : a === 'Modified' ? 'bg-amber-50 text-amber-800' : 'bg-rose-50 text-rose-800'}`}
            >
              {a}: {ifcam.actions[a]}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-slate-500 mb-2">
          Showing the first {ifcam.changes_sample.length} change rows; download the CSV for the full report.
        </p>
        <Table
          maxH="max-h-72"
          head={
            <>
              <Th>ExternalId</Th>
              <Th>Action</Th>
              <Th>Field</Th>
              <Th>Before</Th>
              <Th>After</Th>
            </>
          }
        >
          {changes.map((c, i) => (
            <tr key={i}>
              <td className="py-1.5 px-3 font-mono">{c.ExternalId}</td>
              <td className="py-1.5 px-3 font-semibold">{c.Action}</td>
              <td className="py-1.5 px-3">{c.Field}</td>
              <td className="py-1.5 px-3 text-slate-500 max-w-xs truncate" title={c.Before}>
                {c.Before}
              </td>
              <td className="py-1.5 px-3 max-w-xs truncate" title={c.After}>
                {c.After}
              </td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="Import & synchronization diagnostics (AT02 / AT14)" icon={<AlertTriangle className="w-4 h-4 text-amber-500" />}>
        <div className="flex flex-wrap gap-2 text-xs mb-3">
          <span className="px-2.5 py-1 rounded bg-slate-100">IFCAM sync exceptions: {ifcam.diagnostics.length}</span>
          {diag &&
            Object.entries(diag.by_type).map(([k, v]) => (
              <span key={k} className="px-2.5 py-1 rounded bg-amber-50 text-amber-900">
                {k}: {v}
              </span>
            ))}
        </div>
        <Table
          maxH="max-h-64"
          head={
            <>
              <Th>Level</Th>
              <Th>Source</Th>
              <Th>Message</Th>
            </>
          }
        >
          {[...ifcam.diagnostics, ...(diag?.items || [])].map((d, i) => (
            <tr key={i}>
              <td className="py-1.5 px-3">{d.level || d.severity || 'info'}</td>
              <td className="py-1.5 px-3 font-mono text-[11px]">
                {d.file || d.source || 'IFCAM sync'}
                {d.row !== undefined ? `#${d.row}` : ''}
              </td>
              <td className="py-1.5 px-3">{d.message || JSON.stringify(d)}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
};

const AuditTrail: React.FC = () => {
  const session = useSession();
  const [audit, setAudit] = useState<{ count: number; items: AuditEvent[] }>({ count: 0, items: [] });
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ count: number; items: AuditEvent[] }>('/api/audit', session)
      .then(setAudit)
      .catch((e) => session.notify(e.message, 'error'));
  }, [session.role, session.isolated, session.refreshTick]);

  return (
    <Card
      title={`Audit trail (${audit.count} event(s)${audit.count > audit.items.length ? `, latest ${audit.items.length} shown` : ''})`}
      icon={<History className="w-4 h-4 text-slate-600" />}
    >
      {audit.items.length === 0 ? (
        <Empty>No audit events in your scope.</Empty>
      ) : (
        <Table
          maxH="max-h-96"
          head={
            <>
              <Th>Time (UTC)</Th>
              <Th>Actor</Th>
              <Th>Action</Th>
              <Th>Entity</Th>
              <Th right>Details</Th>
            </>
          }
        >
          {audit.items
            .slice()
            .reverse()
            .map((a) => (
              <React.Fragment key={a.event_id}>
                <tr>
                  <td className="py-1.5 px-3 text-slate-500 whitespace-nowrap">{a.timestamp.replace('T', ' ').slice(0, 19)}</td>
                  <td className="py-1.5 px-3">
                    {a.actor} <span className="text-slate-400">({a.role})</span>
                  </td>
                  <td className="py-1.5 px-3 font-semibold">{a.action}</td>
                  <td className="py-1.5 px-3 font-mono">
                    {a.entity_type} #{a.entity_id}
                  </td>
                  <td className="py-1.5 px-3 text-right">
                    <button onClick={() => setOpen(open === a.event_id ? null : a.event_id)} className="text-indigo-600 hover:underline">
                      {open === a.event_id ? 'Hide' : 'Show'}
                    </button>
                  </td>
                </tr>
                {open === a.event_id && (
                  <tr>
                    <td colSpan={5} className="px-3 pb-2">
                      <pre className="bg-slate-50 border border-slate-200 rounded p-2 text-[11px] overflow-auto max-h-60">
                        {JSON.stringify(a.details, null, 2)}
                      </pre>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
        </Table>
      )}
    </Card>
  );
};

export const IfcamAdminPage: React.FC = () => {
  const { role } = useSession();
  return (
    <div className="space-y-6">
      {role === 'Training' && <RulesForm />}
      {role === 'Training' && <IfcamPanel />}
      <AuditTrail />
    </div>
  );
};
