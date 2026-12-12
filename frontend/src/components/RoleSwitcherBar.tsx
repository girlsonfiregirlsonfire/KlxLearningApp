import React, { useState } from 'react';
import { ShieldAlert, RotateCcw, FlaskConical, RefreshCw } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { Role } from '../types/api';
import { apiFetch } from '../api/client';

export const RoleSwitcherBar: React.FC = () => {
  const session = useSession();
  const [busy, setBusy] = useState(false);

  const toggleIsolated = async () => {
    setBusy(true);
    try {
      if (!session.isolated) {
        await apiFetch('/api/snapshot/isolate', { ...session, role: 'Training' }, { method: 'POST' });
        session.setIsolated(true);
      } else {
        session.setIsolated(false);
      }
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const restoreBaseline = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/snapshot/restore', { ...session, role: 'Training', isolated: false }, { method: 'POST' });
      session.setIsolated(false);
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <header className="bg-white border-b border-slate-200 px-6 py-3 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-20">
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white font-bold flex items-center justify-center text-sm">
          KLX
        </div>
        <div>
          <h1 className="text-sm font-bold text-slate-900 leading-tight">KLX Learning Hub</h1>
          <p className="text-xs text-slate-500">Hackathon V4.0 — Training & Intelligence</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200">
          <span className="text-xs font-medium text-slate-500">Role:</span>
          <select
            value={session.role}
            onChange={(e) => {
              session.setRole(e.target.value as Role);
              session.triggerRefresh();
            }}
            className="text-xs font-semibold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
          >
            <option value="Employee">Employee</option>
            <option value="Manager">Manager</option>
            <option value="Training">Training</option>
            <option value="Finance">Finance</option>
          </select>
        </div>

        <input
          type="text"
          value={session.email}
          onChange={(e) => session.setEmail(e.target.value)}
          placeholder="Actor email"
          className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 w-60 text-slate-700 bg-slate-50"
        />

        {session.role === 'Training' && (
          <input
            type="text"
            value={session.buFilter}
            onChange={(e) => {
              session.setBuFilter(e.target.value);
              session.triggerRefresh();
            }}
            placeholder="BU Filter (e.g. CACIB)"
            className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 w-40 text-slate-700"
          />
        )}

        <button
          onClick={toggleIsolated}
          disabled={busy}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
            session.isolated
              ? 'bg-amber-500 text-white border-amber-600 shadow-sm'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <FlaskConical className="w-3.5 h-3.5" />
          {session.isolated ? 'Isolated Test ON' : 'Isolate Copy'}
        </button>

        <button
          onClick={restoreBaseline}
          disabled={busy}
          title="Restore Baseline Snapshot"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Restore Baseline
        </button>

        <button
          onClick={session.triggerRefresh}
          title="Refresh data"
          className="p-1.5 rounded-lg text-slate-600 border border-slate-200 hover:bg-slate-50"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {session.isolated && (
        <div className="w-full bg-amber-50 border border-amber-200 text-amber-900 px-3 py-1.5 rounded-md text-xs flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            <strong>Isolated Test Mode Active:</strong> Mutations (AT01–AT17) run on an isolated clone without altering baseline outputs.
          </span>
        </div>
      )}
    </header>
  );
};
