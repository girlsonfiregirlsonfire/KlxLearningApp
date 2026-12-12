import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, BellRing, Building2, CheckCircle2, Clock, Download, FileText, GraduationCap, PieChart, Search, ShieldCheck, Users, X } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiDownload, apiFetch } from '../api/client';
import { KpiResponse, PersonItem } from '../types/api';
import { StatusBadge } from '../components/StatusBadge';
import { ProfileView } from '../components/ProfileView';
import { Card, ErrorBox, Modal, PageHeader, Skeleton, Stat, Table, Th, btn, fmtHours, fmtRate, input } from '../components/ui';
import { BarList, Donut, STATUS_COLOR } from '../components/charts';
import { ColumnFilterState, ColumnFilters, FilterColumn, filtersParam } from '../components/ColumnFilters';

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
  const [buMetric, setBuMetric] = useState<'obligation' | 'employee'>('obligation');
  const [error, setError] = useState('');
  const [colFilters, setColFilters] = useState<ColumnFilterState>({});
  const [filterCols, setFilterCols] = useState<FilterColumn[]>([]);
  const [scopeCount, setScopeCount] = useState<number | undefined>();
  const canFilter = session.role === 'Manager' || session.role === 'Training';
  const fp = filtersParam(colFilters);

  // Le filtre employé et les filtres de colonnes appartiennent à la session courante.
  useEffect(() => {
    setEmployeeFilter('');
    setColFilters({});
    setDrill(null);
  }, [session.role]);

  // Valeurs possibles de chaque colonne, limitées au périmètre du rôle (rapports directs pour un Manager).
  useEffect(() => {
    if (!canFilter) {
      setFilterCols([]);
      return;
    }
    let active = true;
    apiFetch<{ people: number; columns: FilterColumn[] }>('/api/dashboard/filters', session, undefined, { bu: session.buFilter })
      .then((r) => {
        if (!active) return;
        setFilterCols(r.columns);
        setScopeCount(r.people);
      })
      .catch(() => active && setFilterCols([]));
    return () => {
      active = false;
    };
  }, [session.role, session.buFilter, session.isolated, session.refreshTick, canFilter]);

  useEffect(() => {
    let active = true;
    setError('');
    Promise.all([
      apiFetch<KpiResponse>('/api/kpis', session, undefined, {
        bu: session.buFilter,
        provider_type: providerType,
        employee_email: employeeFilter,
        filters: fp,
      }),
      apiFetch<{ items: PersonItem[] }>('/api/people', session, undefined, { bu: session.buFilter, filters: fp }),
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
  }, [session.role, session.buFilter, session.isolated, session.refreshTick, providerType, employeeFilter, fp]);

  const filteredPeople = useMemo(() => {
    const q = search.trim().toLowerCase();
    return people.filter(
      (p) =>
        (!statusFilter || p.status === statusFilter) &&
        (!q || `${p.full_name} ${p.email} ${p.person_id} ${p.team || ''} ${p.job_title || ''}`.toLowerCase().includes(q))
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
    apiDownload('/api/export/compliance.csv', session, 'compliance_export.csv', { filters: fp }).catch((e) =>
      session.notify(e.message, 'error')
    );

  if (error) return <ErrorBox message={error} />;

  const c = kpis?.compliance;
  const title =
    session.role === 'Employee'
      ? 'My compliance & activity'
      : session.role === 'Manager'
      ? 'Team dashboard'
      : 'Executive learning & compliance';
  const pct = (n: number, d: number) => (d > 0 ? (100 * n) / d : null);

  // Répartition part-du-tout: employés par statut (Manager/Training), ou ses propres obligations (Employee).
  const statusSlices =
    session.role === 'Employee'
      ? people[0]
        ? [
            { label: 'Compliant', value: people[0].obligations_compliant },
            { label: 'At Risk', value: people[0].obligations_at_risk },
            { label: 'Non-Compliant', value: people[0].obligations_non_compliant },
          ]
        : []
      : STATUSES.map((s) => ({ label: s, value: people.filter((p) => p.status === s).length }));

  const buBars = (c?.by_bu || [])
    .map((b) => {
      const v = buMetric === 'employee' ? b.employee_compliance_rate : b.obligation_compliance_rate;
      return {
        label: b.bu || 'Unknown',
        value: typeof v === 'number' ? v : null,
        hint:
          buMetric === 'employee'
            ? `${b.compliant_employees}/${b.concerned_employees} employees • ${b.active_employees} active`
            : `${b.obligations_compliant}/${b.obligations_total} obligations • ${b.active_employees} active`,
      };
    })
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));

  const trainingBars = kpis
    ? Object.entries(kpis.training_status_counts).map(([k, v]) => ({ label: k, value: v as number, color: STATUS_COLOR[k] }))
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        subtitle={
          kpis
            ? `Reference date ${kpis.reference_date} • activity interval ${kpis.interval.start} → ${kpis.interval.end} • ${kpis.active_headcount} active employee(s) in scope${session.buFilter ? ` • BU ${session.buFilter}` : ''}${fp ? ' • column filters applied' : ''}`
            : 'Loading…'
        }
        actions={
          <>
            <select value={providerType} onChange={(e) => setProviderType(e.target.value)} className={input} aria-label="Learning source">
              <option value="">All sources</option>
              <option value="internal">Internal (IFCAM)</option>
              <option value="external">External (LinkedIn, Pluralsight, supplementary)</option>
            </select>
            {employeeFilter && (
              <span className="inline-flex items-center gap-1 text-xs bg-brand-50 text-brand-900 border border-brand-200 rounded-xl px-2.5 py-2">
                {employeeFilter}
                <button onClick={() => setEmployeeFilter('')} aria-label="Clear employee filter">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {session.buFilter && session.role === 'Training' && (
              <span className="inline-flex items-center gap-1 text-xs bg-brand-50 text-brand-900 border border-brand-200 rounded-xl px-2.5 py-2">
                BU {session.buFilter}
                <button onClick={() => session.setBuFilter('')} aria-label="Clear BU filter">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            <button onClick={downloadCsv} className={btn.secondary}>
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
          </>
        }
      />

      {canFilter && filterCols.length > 0 && (
        <ColumnFilters columns={filterCols} value={colFilters} onChange={setColFilters} people={scopeCount} />
      )}

      {!kpis || !c ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-64 sm:col-span-3" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Stat
              label="Employee compliance rate"
              icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
              value={fmtRate(c.employee_compliance_rate)}
              meter={pct(c.employee_numerator, c.employee_denominator)}
              tone="good"
              hint={`${c.employee_numerator} / ${c.employee_denominator} concerned employees with no Non-Compliant obligation`}
            />
            <Stat
              label="Obligation compliance rate"
              icon={<ShieldCheck className="w-4 h-4 text-brand-700" />}
              value={fmtRate(c.obligation_compliance_rate)}
              meter={pct(c.obligation_numerator, c.obligation_denominator)}
              hint={`${c.obligation_numerator} / ${c.obligation_denominator} obligations (At Risk counted as compliant)`}
            />
            <Stat
              label="Training compliance rate"
              icon={<GraduationCap className="w-4 h-4 text-brand-700" />}
              value={fmtRate(c.training_compliance_rate)}
              meter={pct(c.training_numerator, c.training_denominator)}
              hint={`${c.training_numerator} / ${c.training_denominator} training obligations`}
            />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat
              label="Observed training hours"
              icon={<Clock className="w-4 h-4 text-brand-700" />}
              value={fmtHours(kpis.total_training_hours)}
              hint={`Avg per active employee ${fmtHours(kpis.average_training_hours)} • ${kpis.missing_hours_records} record(s) with missing hours`}
            />
            <Stat
              label="Participations"
              icon={<Users className="w-4 h-4 text-brand-700" />}
              value={kpis.individual_participations}
              hint={`${kpis.distinct_courses} distinct courses`}
            />
            <Stat
              label="Training requests"
              icon={<FileText className="w-4 h-4 text-amber-600" />}
              value={kpis.training_requests}
              hint={`${kpis.approved_requests} approved • ${kpis.implemented_trainings} implemented`}
            />
            <Stat
              label="Implementation rate"
              icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
              value={fmtRate(kpis.implementation_rate)}
              meter={typeof kpis.implementation_rate === 'number' ? kpis.implementation_rate : null}
              tone="good"
              hint={`${kpis.implemented_trainings} / ${kpis.approved_requests} approved requests with linked evidence`}
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
            <Card
              title={session.role === 'Employee' ? 'My obligations by status' : 'Employees by compliance status'}
              icon={<PieChart className="w-4 h-4 text-brand-700" />}
              className="xl:col-span-2"
            >
              <Donut
                data={statusSlices}
                centerLabel={session.role === 'Employee' ? 'obligations' : 'employees'}
                selected={session.role === 'Employee' ? undefined : statusFilter}
                onSelect={
                  session.role === 'Employee'
                    ? undefined
                    : (s) => {
                        setStatusFilter(statusFilter === s ? '' : s);
                        document.getElementById('people-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }
                }
              />
              {session.role !== 'Employee' && <p className="mt-3 text-[11px] text-slate-400">Click a status to filter the employee list.</p>}
            </Card>

            <Card title="Activity records by training status" icon={<BarChart3 className="w-4 h-4 text-brand-700" />} className="xl:col-span-3">
              <BarList data={trainingBars} />
              {kpis.missing_date_records_excluded > 0 && (
                <p className="mt-3 text-[11px] text-slate-500">
                  {kpis.missing_date_records_excluded} undated record(s) excluded from interval totals.
                </p>
              )}
            </Card>
          </div>

          {c.by_bu.length > 1 && (
            <Card
              title="Compliance by business unit"
              icon={<Building2 className="w-4 h-4 text-brand-700" />}
              actions={
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs" role="tablist">
                  {(['obligation', 'employee'] as const).map((m) => (
                    <button
                      key={m}
                      role="tab"
                      aria-selected={buMetric === m}
                      onClick={() => setBuMetric(m)}
                      className={`px-3 py-1.5 rounded-lg transition ${buMetric === m ? 'bg-white shadow-sm font-semibold text-slate-900' : 'text-slate-500'}`}
                    >
                      {m === 'obligation' ? 'Obligation rate' : 'Employee rate'}
                    </button>
                  ))}
                </div>
              }
            >
              <BarList
                data={buBars}
                max={100}
                format={(v) => `${v.toFixed(2)}%`}
                selected={session.buFilter}
                onSelect={session.role === 'Training' ? (bu) => session.setBuFilter(bu === session.buFilter ? '' : bu) : undefined}
              />
              {session.role === 'Training' && <p className="mt-3 text-[11px] text-slate-400">Click a business unit to filter the whole dashboard.</p>}
            </Card>
          )}
        </>
      )}

      <Card
        id="people-card"
        title={`Authorized employees (${filteredPeople.length})`}
        actions={
          <>
            <div className="relative flex-1 sm:flex-none">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, team, title"
                className={`${input} pl-8 w-full sm:w-56`}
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
              {canFilter && <Th>Team</Th>}
              {canFilter && <Th>Job title</Th>}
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
                  <div className="font-medium text-brand-800 hover:underline">{p.full_name}</div>
                  <div className="text-[11px] text-slate-500">{p.email}</div>
                </button>
              </td>
              <td className="py-2 px-3">{p.primary_bu || 'Unknown'}</td>
              {canFilter && <td className="py-2 px-3">{p.team || <span className="text-slate-400">—</span>}</td>}
              {canFilter && <td className="py-2 px-3">{p.job_title || <span className="text-slate-400">—</span>}</td>}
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
