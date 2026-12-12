import React, { useEffect, useState } from 'react';
import { BellRing, Download, Users, Clock, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { PersonItem } from '../types/api';
import { StatusBadge } from '../components/StatusBadge';

export const DashboardPage: React.FC = () => {
  const session = useSession();
  const [kpis, setKpis] = useState<any>(null);
  const [people, setPeople] = useState<PersonItem[]>([]);
  const [providerType, setProviderType] = useState<string>('');
  const [error, setError] = useState<string>('');

  useEffect(() => {
    let active = true;
    setError('');
    Promise.all([
      apiFetch('/api/kpis', session, undefined, {
        bu: session.buFilter || undefined,
        provider_type: providerType || undefined,
      }),
      apiFetch('/api/people', session, undefined, {
        bu: session.buFilter || undefined,
      }),
    ])
      .then(([kData, pData]) => {
        if (!active) return;
        setKpis(kData);
        setPeople(pData.items || []);
      })
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [session.role, session.email, session.buFilter, session.isolated, session.refreshTick, providerType]);

  const sendReminder = async (targetEmail: string) => {
    try {
      await apiFetch('/api/reminders', session, {
        method: 'POST',
        body: JSON.stringify({ direct_report_email: targetEmail }),
      });
      alert(`Reminder sent and audited for ${targetEmail}`);
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const downloadCsv = () => {
    const url = `/api/export/compliance.csv?role=${encodeURIComponent(session.role)}&email=${encodeURIComponent(
      session.email
    )}&isolated=${session.isolated}`;
    window.open(url, '_blank');
  };

  if (error) {
    return <div className="bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-xl text-sm">{error}</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            {session.role === 'Employee'
              ? 'My Compliance & Activity Overview'
              : session.role === 'Manager'
              ? 'Team Dashboard (Direct Reports)'
              : 'Executive Learning & Compliance Dashboard'}
          </h2>
          <p className="text-xs text-slate-500">
            Deterministic KPIs & compliance evaluated on reference date
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={providerType}
            onChange={(e) => setProviderType(e.target.value)}
            className="text-xs border border-slate-200 bg-white rounded-lg px-3 py-2"
          >
            <option value="">All Sources (Internal & External)</option>
            <option value="Internal">Internal (IFCAM)</option>
            <option value="External">External (LinkedIn / Pluralsight)</option>
          </select>

          <button
            onClick={downloadCsv}
            className="inline-flex items-center gap-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-2 rounded-lg text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Export Compliance CSV
          </button>
        </div>
      </div>

      {kpis && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
                <span>Employee Compliance Rate</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-bold text-slate-900">
                {kpis.employee_compliance_rate ?? 'N/A'}
                {typeof kpis.employee_compliance_rate === 'number' ? '%' : ''}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Obligation Rate: {kpis.obligation_compliance_rate ?? 'N/A'}%
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
                <span>Total Observed Hours</span>
                <Clock className="w-4 h-4 text-indigo-600" />
              </div>
              <div className="text-2xl font-bold text-slate-900">{kpis.total_training_hours ?? 0} h</div>
              <div className="text-[11px] text-slate-400 mt-1">
                Avg / Active Employee: {kpis.average_training_hours ?? 0} h
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
                <span>Participations / Courses</span>
                <Users className="w-4 h-4 text-sky-600" />
              </div>
              <div className="text-2xl font-bold text-slate-900">
                {kpis.individual_participations ?? 0}{' '}
                <span className="text-sm font-normal text-slate-400">
                  / {kpis.distinct_courses ?? 0} courses
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Active Population: {kpis.active_employees ?? people.length}
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
                <span>Requests Implementation</span>
                <AlertTriangle className="w-4 h-4 text-amber-500" />
              </div>
              <div className="text-2xl font-bold text-slate-900">
                {kpis.implementation_rate ?? 'N/A'}
                {typeof kpis.implementation_rate === 'number' ? '%' : ''}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {kpis.implemented_trainings ?? 0} implemented / {kpis.training_requests ?? 0} requests
              </div>
            </div>
          </div>

          {kpis.compliance_by_bu && Object.keys(kpis.compliance_by_bu).length > 0 && (
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <h3 className="text-sm font-semibold text-slate-800 mb-3">Compliance by Business Unit</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {Object.entries(kpis.compliance_by_bu).map(([buName, stats]: [string, any]) => (
                  <div key={buName} className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex justify-between items-center">
                    <div>
                      <div className="text-xs font-bold text-slate-800">{buName}</div>
                      <div className="text-[11px] text-slate-500">
                        Concerned: {stats.concerned_employees ?? stats.denominator ?? 0}
                      </div>
                    </div>
                    <div className="text-sm font-bold text-indigo-700">
                      {stats.employee_compliance_rate ?? stats.rate ?? 'N/A'}
                      {typeof (stats.employee_compliance_rate ?? stats.rate) === 'number' ? '%' : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">
            Authorized Employee Compliance ({people.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <th className="py-2.5 px-4 font-medium">Employee</th>
                <th className="py-2.5 px-4 font-medium">Primary BU</th>
                <th className="py-2.5 px-4 font-medium">Compliance Status</th>
                <th className="py-2.5 px-4 font-medium">Obligations (C / Risk / Non-C)</th>
                {session.role === 'Manager' && <th className="py-2.5 px-4 font-medium text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {people.slice(0, 100).map((p) => (
                <tr key={p.person_id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4">
                    <div className="font-medium text-slate-900">{p.full_name}</div>
                    <div className="text-[11px] text-slate-400">{p.email}</div>
                  </td>
                  <td className="py-2.5 px-4 text-slate-700">{p.primary_bu || 'Unknown'}</td>
                  <td className="py-2.5 px-4">
                    <StatusBadge status={p.status} />
                  </td>
                  <td className="py-2.5 px-4 text-slate-700">
                    <span className="font-semibold">{p.obligations_total}</span> total (
                    <span className="text-emerald-700">{p.obligations_compliant}</span> /{' '}
                    <span className="text-amber-700">{p.obligations_at_risk}</span> /{' '}
                    <span className="text-rose-700">{p.obligations_non_compliant}</span>)
                  </td>
                  {session.role === 'Manager' && (
                    <td className="py-2.5 px-4 text-right">
                      <button
                        onClick={() => sendReminder(p.email)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 font-medium"
                      >
                        <BellRing className="w-3 h-3" />
                        Remind
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
