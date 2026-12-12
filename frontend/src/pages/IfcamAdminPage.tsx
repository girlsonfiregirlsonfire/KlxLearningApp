import React, { useEffect, useState } from 'react';
import { RefreshCw, Sliders, FileSpreadsheet, History } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { BusinessRulesConfig } from '../types/api';

export const IfcamAdminPage: React.FC = () => {
  const session = useSession();
  const [ifcam, setIfcam] = useState<any>(null);
  const [config, setConfig] = useState<BusinessRulesConfig | null>(null);
  const [audit, setAudit] = useState<any[]>([]);

  const loadAll = () => {
    if (session.role === 'Training') {
      apiFetch('/api/ifcam/summary', session).then(setIfcam).catch(console.error);
      apiFetch('/api/config', session).then(setConfig).catch(console.error);
    }
    apiFetch('/api/audit', session)
      .then((res) => setAudit(res.items || []))
      .catch(console.error);
  };

  useEffect(() => {
    loadAll();
  }, [session.role, session.isolated, session.refreshTick]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    try {
      const res = await apiFetch('/api/config', session, {
        method: 'PUT',
        body: JSON.stringify(config),
      });
      setConfig(res.config);
      alert('Business rules updated and metrics recalculated!');
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const handleResetConfig = async () => {
    try {
      const res = await apiFetch('/api/config/reset', session, { method: 'POST' });
      setConfig(res.config);
      alert('Defaults restored!');
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  return (
    <div className="space-y-6">
      {/* Configurable Business Rules (AT05) */}
      {session.role === 'Training' && config && (
        <form onSubmit={handleSaveConfig} className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-900">Configurable Business Rules (AT05)</h3>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleResetConfig}
                className="text-xs px-3 py-1.5 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Restore Defaults
              </button>
              <button
                type="submit"
                className="text-xs px-3 py-1.5 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700"
              >
                Save & Recalculate
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-500">Reference Date</span>
              <input
                type="date"
                value={config.reference_date}
                onChange={(e) => setConfig({ ...config, reference_date: e.target.value })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Short Warning (days)</span>
              <input
                type="number"
                value={config.short_warning_days}
                onChange={(e) => setConfig({ ...config, short_warning_days: Number(e.target.value) })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Long Warning (days)</span>
              <input
                type="number"
                value={config.long_warning_days}
                onChange={(e) => setConfig({ ...config, long_warning_days: Number(e.target.value) })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Cert Warning (days)</span>
              <input
                type="number"
                value={config.cert_warning_days}
                onChange={(e) => setConfig({ ...config, cert_warning_days: Number(e.target.value) })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
              />
            </label>
          </div>
        </form>
      )}

      {/* IFCAM Directory Sync (AT03) */}
      {session.role === 'Training' && ifcam && (
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-slate-900">IFCAM Directory Synchronization (AT03)</h3>
            </div>
            <div className="flex gap-3 text-xs">
              <span className="px-2.5 py-1 rounded bg-slate-100 font-semibold">
                Export Rows: {ifcam.directory_count}
              </span>
              <span className="px-2.5 py-1 rounded bg-emerald-50 text-emerald-800 font-semibold">
                Added: {ifcam.actions?.Added ?? 0}
              </span>
              <span className="px-2.5 py-1 rounded bg-amber-50 text-amber-800 font-semibold">
                Modified: {ifcam.actions?.Modified ?? 0}
              </span>
              <span className="px-2.5 py-1 rounded bg-rose-50 text-rose-800 font-semibold">
                Removed: {ifcam.actions?.Removed ?? 0}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 px-3">ExternalId</th>
                  <th className="py-2 px-3">Action</th>
                  <th className="py-2 px-3">Field</th>
                  <th className="py-2 px-3">Before</th>
                  <th className="py-2 px-3">After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(ifcam.changes_sample || []).map((c: any, idx: number) => (
                  <tr key={idx}>
                    <td className="py-1.5 px-3 font-mono">{c.ExternalId}</td>
                    <td className="py-1.5 px-3 font-semibold">{c.Action}</td>
                    <td className="py-1.5 px-3">{c.Field}</td>
                    <td className="py-1.5 px-3 text-slate-500 max-w-xs truncate">{c.Before}</td>
                    <td className="py-1.5 px-3 text-slate-800 max-w-xs truncate">{c.After}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Audit Trail (AT14) */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-3">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-slate-600" />
          <h3 className="text-sm font-bold text-slate-900">Audit Trail ({audit.length})</h3>
        </div>
        <div className="overflow-x-auto max-h-64">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 px-3">Time</th>
                <th className="py-2 px-3">Actor</th>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 px-3">Entity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {audit.slice().reverse().map((a: any, idx: number) => (
                <tr key={idx}>
                  <td className="py-1.5 px-3 text-slate-500">{a.timestamp}</td>
                  <td className="py-1.5 px-3">{a.actor_email} ({a.actor_role})</td>
                  <td className="py-1.5 px-3 font-semibold">{a.action}</td>
                  <td className="py-1.5 px-3 font-mono">{a.entity_type} #{a.entity_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
