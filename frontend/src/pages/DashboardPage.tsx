import React, { useEffect, useMemo, useState } from 'react';
import { BellRing, CheckCircle2, Clock, Download, Search, Users, AlertTriangle, X } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiDownload, apiFetch } from '../api/client';
import { KpiResponse, PersonItem } from '../types/api';
import { StatusBadge } from '../components/StatusBadge';
import { ProfileView } from '../components/ProfileView';
import { Card, ErrorBox, Modal, Stat, Table, Th, btn, fmtHours, fmtRate, input } from '../components/ui';

const STATUSES = ['Non-Compliant', 'At Risk', 'Compliant', 'Unresolved', 'Not Applicable'];

export const DashboardPage: React.FC = () => {
  const session = useSession();
  const [kpis, setKpis] = useState<KpiResponse | null>(null);
  const [people, setPeople] = useState<PersonItem[]>([]);
  const [providerType, setProviderType] = useState('');
  const [employeeFilter, setEmployeeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [drill, setDrill] = useState<PersonItem | null>(null);
  const [limit, setLimit] = useState(50);
  const [error, setError] = useState('');

  // Le filtre employé appartient à la session courante.
  useEffect(() => {
    setEmployeeFilter('');
    setDrill(null);
  }, [session.role]);

  useEffect(() => {
    let active = true;
    setError('');
    Promise.all([
      apiFetch<KpiResponse>('/api/kpis', session, undefined, {
        bu: session.buFilter,
        provider_type: providerType,
        employee_email: employeeFilter,
      }),
      apiFetch<{ items: PersonItem[] }>('/api/people', session, undefined, { bu: session.buFilter }),
    ])
      .then(([k, p]) => {
        if (!active) return;
        setKpis(k);
        setPeople(p.items);
      })
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [session.role, session.buFilter, session.isolated, session.refreshTick, providerType, employeeFilter]);

  const filteredPeople = useMemo(() => {
    const q = search.trim().toLowerCase();
    return people.filter(
      (p) =>
        (!statusFilter || p.status === statusFilter) &&
        (!q || `${p.full_name} ${p.email} ${p.person_id}`.toLowerCase().includes(q))
    );
  }, [people, search, statusFilter]);

  const sendReminder = async (p: PersonItem) => {
    try {
      await apiFetch('/api/reminders', session, {
        method: 'POST',
        body: JSON.stringify({ direct_report_email: p.email }),
      });
      session.notify(`Reminder sent to ${p.full_name} (audited)`);
      session.triggerRefresh();
    } catch (e: any) {
      session.notify(e.message, 'error');
    }
  };

  const downloadCsv = () =>
    apiDownload('/api/export/compliance.csv', session, 'compliance_export.csv').catch((e) =>
      session.notify(e.message, 'error')
    );

  if (error) return <ErrorBox message={error} />;

  const c = kpis?.compliance;
  const title =
    session.role === 'Employee'
      ? 'My compliance & activity'
      : session.role === 'Manager'
      ? 'Team dashboard (direct reports)'
      : 'Executive learning & compliance dashboard';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">{title}</h2>
          {kpis && (
            <p className="text-xs text-slate-500">
              Reference date {kpis.reference_date} • activity interval {kpis.interval.start} → {kpis.interval.end} • active
              headcount in scope: {kpis.active_headcount}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select value={providerType} onChange={(e) => setProviderType(e.target.value)} className={input}>
            <option value="">All sources (internal + external)</option>
            <option value="internal">Internal (IFCAM)</option>
            <option value="external">External (LinkedIn, Pluralsight, supplementary)</option>
          </select>
          {employeeFilter && (
            <span className="inline-flex items-center gap-1 text-xs bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-lg px-2 py-1.5">
              Employee: {employeeFilter}
              <button onClick={() => setEmployeeFilter('')} aria-label="Clear employee filter">
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          <button onClick={downloadCsv} className={btn.secondary}>
            <Download className="w-3.5 h-3.5" /> Export compliance CSV
          </button>
        </div>
      </div>

      {kpis && c && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Stat
              label="Employee compliance rate"
              icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
              value={fmtRate(c.employee_compliance_rate)}
              hint={`${c.employee_numerator} / ${c.employee_denominator} concerned employees with no Non-Compliant obligation`}
            />
            <Stat
              label="Obligation compliance rate"
              icon={<CheckCircle2 className="w-4 h-4 text-indigo-600" />}
              value={fmtRate(c.obligation_compliance_rate)}
              hint={`${c.obligation_numerator} / ${c.obligation_denominator} obligations (At Risk counted as compliant)`}
            />
            <Stat
              label="Training compliance rate"
              icon={<CheckCircle2 className="w-4 h-4 text-sky-600" />}
              value={fmtRate(c.training_compliance_rate)}
              hint={`${c.training_numerator} / ${c.training_denominator} training obligations`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat
              label="Total observed training hours"
              icon={<Clock className="w-4 h-4 text-indigo-600" />}
              value={fmtHours(kpis.total_training_hours)}
              hint={`Average per active employee: ${fmtHours(kpis.average_training_hours)} • ${kpis.missing_hours_records} record(s) with missing hours`}
            />
            <Stat
              label="Individual participations"
              icon={<Users className="w-4 h-4 text-sky-600" />}
              value={kpis.individual_participations}
              hint={`${kpis.distinct_courses} distinct courses`}
            />
            <Stat
              label="Training requests"
              icon={<AlertTriangle className="w-4 h-4 text-amber-500" />}
              value={kpis.training_requests}
              hint={`${kpis.approved_requests} approved • ${kpis.implemented_trainings} implemented`}
            />
            <Stat
              label="Implementation rate"
              icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
              value={fmtRate(kpis.implementation_rate)}
              hint={`${kpis.implemented_trainings} / ${kpis.approved_requests} approved requests with linked evidence`}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card title="Training status (activity records in interval)">
              <div className="space-y-2">
                {Object.entries(kpis.training_status_counts).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between text-xs">
                    <StatusBadge status={k} />
                    <span className="font-semibold tabular-nums">{v}</span>
                  </div>
                ))}
                {kpis.missing_date_records_excluded > 0 && (
                  <p className="text-[11px] text-slate-500">
                    {kpis.missing_date_records_excluded} undated record(s) excluded from interval totals.
                  </p>
                )}
              </div>
            </Card>

            {c.by_bu.length > 0 && (
              <Card title="Compliance by business unit" className="lg:col-span-2">
                <Table
                  maxH="max-h-64"
                  head={
                    <>
                      <Th>BU</Th>
                      <Th right>Active</Th>
                      <Th right>Employee rate</Th>
                      <Th right>Obligation rate</Th>
                    </>
                  }
                >
                  {c.by_bu
                    .slice()
                    .sort((a, b) => a.bu.localeCompare(b.bu))
                    .map((b) => (
                      <tr
                        key={b.bu}
                        className={session.role === 'Training' ? 'hover:bg-indigo-50 cursor-pointer' : ''}
                        onClick={() => session.role === 'Training' && session.setBuFilter(b.bu === session.buFilter ? '' : b.bu)}
                        title={session.role === 'Training' ? 'Click to filter the dashboard on this BU' : undefined}
                      >
                        <td className="py-1.5 px-3 font-semibold">{b.bu || 'Unknown'}</td>
                        <td className="py-1.5 px-3 text-right tabular-nums">{b.active_employees}</td>
                        <td className="py-1.5 px-3 text-right tabular-nums">
                          {fmtRate(b.employee_compliance_rate)}{' '}
                          <span className="text-slate-400">
                            ({b.compliant_employees}/{b.concerned_employees})
                          </span>
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums">
                          {fmtRate(b.obligation_compliance_rate)}{' '}
                          <span className="text-slate-400">
                            ({b.obligations_compliant}/{b.obligations_total})
                          </span>
                        </td>
                      </tr>
                    ))}
                </Table>
              </Card>
            )}
          </div>
        </>
      )}

      <Card
        title={`Authorized employees (${filteredPeople.length})`}
        actions={
          <>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, ID"
                className={`${input} pl-8 w-56`}
              />
            </div>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={input}>
              <option value="">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </>
        }
      >
        <Table
          head={
            <>
              <Th>Employee</Th>
              <Th>Primary BU</Th>
              <Th>Compliance status</Th>
              <Th>Obligations (C / At risk / Non-C)</Th>
              <Th>Next deadline</Th>
              <Th right>Actions</Th>
            </>
          }
        >
          {filteredPeople.slice(0, limit).map((p) => (
            <tr key={p.person_id} className="hover:bg-slate-50">
              <td className="py-2 px-3">
                <button onClick={() => setDrill(p)} className="text-left">
                  <div className="font-medium text-indigo-700 hover:underline">{p.full_name}</div>
                  <div className="text-[11px] text-slate-500">{p.email}</div>
                </button>
              </td>
              <td className="py-2 px-3">{p.primary_bu || 'Unknown'}</td>
              <td className="py-2 px-3">
                <StatusBadge status={p.status} />
              </td>
              <td className="py-2 px-3">
                <b>{p.obligations_total}</b> (<span className="text-emerald-700">{p.obligations_compliant}</span> /{' '}
                <span className="text-amber-700">{p.obligations_at_risk}</span> /{' '}
                <span className="text-rose-700">{p.obligations_non_compliant}</span>)
              </td>
              <td className="py-2 px-3">{p.next_deadline || '—'}</td>
              <td className="py-2 px-3 text-right whitespace-nowrap space-x-1.5">
                {session.role !== 'Employee' && (
                  <button onClick={() => setEmployeeFilter(p.email)} className={btn.secondary} title="Filter KPIs on this employee">
                    KPIs
                  </button>
                )}
                {session.role === 'Manager' && (
                  <button onClick={() => sendReminder(p)} className={btn.secondary}>
                    <BellRing className="w-3 h-3 text-amber-600" /> Remind
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Table>
        {filteredPeople.length > limit && (
          <button onClick={() => setLimit((n) => n + 100)} className={`${btn.secondary} mt-3`}>
            Show more ({filteredPeople.length - limit} remaining)
          </button>
        )}
      </Card>

      {drill && (
        <Modal title={`Learning profile — ${drill.full_name}`} onClose={() => setDrill(null)}>
          <ProfileView targetEmail={drill.email} />
        </Modal>
      )}
    </div>
  );
};
