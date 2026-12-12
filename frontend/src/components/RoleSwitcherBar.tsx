import React, { useEffect, useState } from 'react';
import { CalendarDays, FlaskConical, Menu, RefreshCw, RotateCcw, ShieldAlert, UserCircle2 } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { ROLES, Role } from '../types/api';
import { apiFetch } from '../api/client';
import { btn, input } from './ui';

const ROLE_HINT: Record<Role, string> = {
  Employee: 'Own learning',
  Manager: 'Direct reports',
  Training: 'Organization-wide',
  Finance: 'Paid approvals',
};

export const RoleSwitcherBar: React.FC<{ onMenu?: () => void }> = ({ onMenu }) => {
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
    <header className="sticky top-0 z-30 bg-white/85 backdrop-blur-md border-b border-slate-200/80">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-2.5 flex items-center gap-3">
        <button
          onClick={onMenu}
          className="lg:hidden p-2 -ml-1 rounded-xl text-slate-600 hover:bg-slate-100"
          aria-label="Open navigation"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 min-w-0">
          <img src="/klx_logo.jpeg" alt="KLx — Crédit Agricole Group" className="h-8 sm:h-9 w-auto shrink-0" />
          <div className="hidden md:block h-8 w-px bg-slate-200" />
          <div className="hidden md:block min-w-0">
            <h1 className="text-sm font-semibold text-slate-900 leading-tight">Learning Hub</h1>
            <p className="text-[11px] text-klx-gray flex items-center gap-1 whitespace-nowrap">
              <CalendarDays className="w-3 h-3" /> Reference date {refDate || '…'}
            </p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2">
          {session.role === 'Training' && (
            <div className="hidden xl:flex items-center gap-2">
              <input
                value={session.buFilter}
                onChange={(e) => session.setBuFilter(e.target.value)}
                placeholder="BU filter (e.g. CACIB)"
                className={`${input} w-40`}
                aria-label="Business unit filter"
              />
              <button
                onClick={toggleIsolated}
                disabled={busy}
                className={
                  session.isolated
                    ? `${btn.secondary} !bg-amber-500 !text-white !border-amber-600 hover:!bg-amber-600`
                    : btn.secondary
                }
              >
                <FlaskConical className="w-3.5 h-3.5" />
                {session.isolated ? 'Leave isolated copy' : 'Isolated test copy'}
              </button>
              <button onClick={restoreBaseline} disabled={busy} className={btn.secondary} title="Restore the initialized baseline snapshot">
                <RotateCcw className="w-3.5 h-3.5" /> Restore baseline
              </button>
            </div>
          )}

          <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white pl-2.5 pr-1.5 py-1.5 shadow-sm">
            <UserCircle2 className="w-4 h-4 text-brand-700 shrink-0" />
            <span className="hidden sm:inline text-[11px] text-slate-500 whitespace-nowrap">Demo session</span>
            <select
              value={session.role}
              onChange={(e) => session.setRole(e.target.value as Role)}
              className="text-xs font-semibold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
              aria-label="Demo session role"
            >
              {ROLES.map((r) => (
                <option key={r} value={r} title={ROLE_HINT[r]}>
                  {r}
                </option>
              ))}
            </select>
          </label>

          <span
            className="hidden 2xl:block max-w-[15rem] truncate text-xs text-slate-600"
            title="Identity assigned by the server to this demo session"
            data-testid="session-identity"
          >
            {session.sessionError ? <span className="text-rose-700">{session.sessionError}</span> : session.email || '…'}
          </span>

          <button
            onClick={session.triggerRefresh}
            title="Refresh data"
            aria-label="Refresh data"
            className="p-2 rounded-xl text-slate-600 border border-slate-200 bg-white hover:bg-slate-50 active:rotate-180 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {session.role === 'Training' && (
        <div className="xl:hidden border-t border-slate-100 px-3 sm:px-6 py-2 flex flex-wrap items-center gap-2">
          <input
            value={session.buFilter}
            onChange={(e) => session.setBuFilter(e.target.value)}
            placeholder="BU filter (e.g. CACIB)"
            className={`${input} flex-1 min-w-[9rem]`}
            aria-label="Business unit filter"
          />
          <button onClick={toggleIsolated} disabled={busy} className={session.isolated ? `${btn.secondary} !bg-amber-500 !text-white` : btn.secondary}>
            <FlaskConical className="w-3.5 h-3.5" />
            {session.isolated ? 'Leave copy' : 'Test copy'}
          </button>
          <button onClick={restoreBaseline} disabled={busy} className={btn.secondary} aria-label="Restore baseline">
            <RotateCcw className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Restore</span>
          </button>
        </div>
      )}

      {session.isolated && (
        <div className="bg-amber-50 border-t border-amber-200 text-amber-900 px-3 sm:px-6 py-1.5 text-xs flex items-center gap-2 animate-fade-in">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            <strong>Isolated test copy active</strong> for every role: changes (AT01–AT17) do not alter the baseline outputs.
            <span className="hidden sm:inline"> Switch to Training to leave it or restore the baseline.</span>
          </span>
        </div>
      )}
    </header>
  );
};
