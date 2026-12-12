import React, { useEffect, useState } from 'react';
import { FlaskConical, RefreshCw, RotateCcw, ShieldAlert } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { ROLES, Role } from '../types/api';
import { apiFetch } from '../api/client';
import { btn, input } from './ui';

export const RoleSwitcherBar: React.FC = () => {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [refDate, setRefDate] = useState('');

  useEffect(() => {
    apiFetch<{ reference_date: string }>('/api/config', session)
      .then((c) => setRefDate(c.reference_date))
      .catch(() => setRefDate(''));
  }, [session.role, session.isolated, session.refreshTick]);

  // Section 4.1: Training clone le snapshot initial pour les tests; les autres sessions lisent la même copie isolée.
  const toggleIsolated = async () => {
    setBusy(true);
    try {
      if (!session.isolated) {
        await apiFetch('/api/snapshot/isolate', { role: 'Training', isolated: false }, { method: 'POST' });
        session.setIsolated(true);
        session.notify('Isolated test copy created from the baseline snapshot');
      } else {
        session.setIsolated(false);
        session.notify('Back to the baseline state');
      }
      session.triggerRefresh();
    } catch (e: any) {
      session.notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const restoreBaseline = async () => {
    if (!window.confirm('Discard the isolated copy and reload the initialized baseline?')) return;
    setBusy(true);
    try {
      await apiFetch('/api/snapshot/restore', { role: 'Training', isolated: false }, { method: 'POST' });
      session.setIsolated(false);
      session.notify('Baseline restored and outputs regenerated');
      session.triggerRefresh();
    } catch (e: any) {
      session.notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <header className="bg-white border-b border-slate-200 px-6 py-3 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-20">
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white font-bold flex items-center justify-center text-sm">KLX</div>
        <div>
          <h1 className="text-sm font-bold text-slate-900 leading-tight">KLX Learning Hub</h1>
          <p className="text-xs text-slate-500">Reference date {refDate || '…'}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200">
          <span className="text-xs font-medium text-slate-500">Demo session:</span>
          <select
            value={session.role}
            onChange={(e) => session.setRole(e.target.value as Role)}
            className="text-xs font-semibold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <span className="text-xs text-slate-600 px-2" title="Identity assigned by the server to this demo session">
          {session.sessionError ? <span className="text-rose-700">{session.sessionError}</span> : session.email || '…'}
        </span>

        {session.role === 'Training' && (
          <>
            <input
              value={session.buFilter}
              onChange={(e) => session.setBuFilter(e.target.value)}
              placeholder="BU filter (e.g. CACIB)"
              className={`${input} w-40`}
            />
            <button
              onClick={toggleIsolated}
              disabled={busy}
              className={
                session.isolated
                  ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-500 text-white border border-amber-600'
                  : btn.secondary
              }
            >
              <FlaskConical className="w-3.5 h-3.5" />
              {session.isolated ? 'Leave isolated copy' : 'Isolated test copy'}
            </button>
            <button onClick={restoreBaseline} disabled={busy} className={btn.secondary} title="Restore the initialized baseline snapshot">
              <RotateCcw className="w-3.5 h-3.5" /> Restore baseline
            </button>
          </>
        )}

        <button onClick={session.triggerRefresh} title="Refresh data" className="p-1.5 rounded-lg text-slate-600 border border-slate-200 hover:bg-slate-50">
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {session.isolated && (
        <div className="w-full bg-amber-50 border border-amber-200 text-amber-900 px-3 py-1.5 rounded-md text-xs flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            <strong>Isolated test copy active</strong> for every role: changes (AT01–AT17) do not alter the baseline outputs.
            Switch to Training to leave it or restore the baseline.
          </span>
        </div>
      )}
    </header>
  );
};
