import React, { useEffect, useState } from 'react';
import { ArrowRight, CalendarClock, CheckCircle2, Clock, Compass, Gift, Sparkles } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { MobilityCase, MobilityProfile, MobilityResponse } from '../types/api';
import { Avatar } from '../components/Avatar';
import { Card, ErrorBox, PageHeader, Skeleton, Stat, btn, fmtDuration } from '../components/ui';

const FIELDS: (keyof MobilityProfile)[] = ['Employee Type', 'Business Unit', 'Team', 'Job Title', 'Role', 'Manager'];

const COURSE_STYLE = {
  missing: 'bg-rose-50 text-rose-800 border-rose-200',
  assigned: 'bg-sky-50 text-sky-800 border-sky-200',
  completed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};
const COURSE_LABEL = { missing: 'To do', assigned: 'Assigned', completed: 'Done' };

const Ring: React.FC<{ value: number | null }> = ({ value }) => {
  const v = value ?? 0;
  const r = 26;
  const c = 2 * Math.PI * r;
  const color = v >= 80 ? '#10b981' : v >= 40 ? '#f59e0b' : '#e11d48';
  return (
    <div className="relative w-16 h-16 shrink-0" role="img" aria-label={`Ready: ${value === null ? 'N/A' : `${v}%`}`}>
      <svg viewBox="0 0 64 64" className="w-16 h-16 -rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="#e2e8f0" strokeWidth="7" />
        <circle cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} className="transition-all duration-700" />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-[13px] font-semibold tabular-nums text-slate-900">
        {value === null ? 'N/A' : `${Math.round(v)}%`}
      </span>
    </div>
  );
};

const daysBetween = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);

const CaseCard: React.FC<{ c: MobilityCase; refDate: string; canSend: boolean; onSent: () => void }> = ({ c, refDate, canSend, onSent }) => {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const changed = c.before ? FIELDS.filter((f) => (c.before![f] || '') !== (c.after[f] || '')) : [];
  const toSend = c.courses.filter((x) => x.status === 'missing' && x.active_in_catalogue).length;
  const visible = showAll ? c.courses : c.courses.slice(0, 6);

  const send = async () => {
    setBusy(true);
    try {
      const r = await apiFetch<{ created_count: number; errors: { error: string }[] }>('/api/mobility/arrival-kit', session, {
        method: 'POST',
        body: JSON.stringify({ movement_id: c.movement_id }),
      });
      if (r.created_count) session.notify(`Arrival kit sent: ${r.created_count} training(s) assigned to ${c.full_name}`);
      if (r.errors.length) session.notify(r.errors[0].error, 'error');
      onSent();
    } catch (e: any) {
      session.notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col md:flex-row gap-5">
        <div className="md:w-72 shrink-0 space-y-3">
          <div className="flex items-center gap-3">
            <Avatar name={c.full_name} gender={c.gender} size={52} />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 truncate">{c.full_name}</p>
              <p className="text-[11px] text-slate-500 truncate">{c.email}</p>
              <div className="flex flex-wrap gap-1 mt-1">
                <span className="text-[10px] font-medium bg-brand-50 text-brand-800 border border-brand-100 rounded-full px-2 py-0.5">{c.scenario}</span>
                {c.upcoming ? (
                  <span className="text-[10px] font-medium bg-violet-50 text-violet-800 border border-violet-200 rounded-full px-2 py-0.5">
                    Starts in {daysBetween(refDate, c.effective_date)} days
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-500 rounded-full px-2 py-0.5 bg-slate-100">Since {c.effective_date}</span>
                )}
              </div>
            </div>
          </div>
          {c.before === null ? (
            <p className="text-[11px] text-slate-600 bg-slate-50 rounded-xl p-2.5">
              New joiner in <b>{c.after['Business Unit'] || '—'}</b> · {c.after['Job Title'] || 'job title not set'} · manager {c.after.Manager || '—'}
            </p>
          ) : changed.length ? (
            <div className="space-y-1">
              {changed.map((f) => (
                <div key={f} className="text-[11px]">
                  <span className="text-slate-500">{f}</span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate line-through text-slate-400" title={c.before![f]}>{c.before![f] || '—'}</span>
                    <ArrowRight className="w-3 h-3 shrink-0 text-brand-600" />
                    <span className="truncate font-medium text-slate-800" title={c.after[f]}>{c.after[f] || '—'}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">No change to the training profile fields.</p>
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-4">
            <Ring value={c.readiness_percent} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900">
                {c.missing_count === 0 ? 'Ready for the new role' : `${c.missing_count} training(s) still to do · ${fmtDuration(c.missing_hours)}`}
              </p>
              <p className="text-[11px] text-slate-500">
                {c.new_requirements.length
                  ? `${c.new_requirements.length} new requirement(s) come with this move (${c.new_requirements.join(', ')}).`
                  : 'No new PIFOR requirement with this move.'}
                {c.no_longer_required.length > 0 && ` No longer required: ${c.no_longer_required.join(', ')}.`}
              </p>
              {c.new_manager_name && <p className="text-[11px] text-slate-500">New manager: {c.new_manager_name}</p>}
            </div>
            {canSend && toSend > 0 && (
              <button className={btn.primary} onClick={send} disabled={busy}>
                <Gift className="w-3.5 h-3.5" /> {busy ? 'Sending…' : `Send arrival kit (${toSend})`}
              </button>
            )}
          </div>
          <ul className="mt-4 grid sm:grid-cols-2 gap-2">
            {visible.map((x) => (
              <li key={x.course_id} className={`flex items-start gap-2 rounded-xl border px-2.5 py-2 ${COURSE_STYLE[x.status]}`}>
                {x.status === 'completed' ? <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" /> : x.status === 'assigned' ? <CalendarClock className="w-3.5 h-3.5 mt-0.5 shrink-0" /> : <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0" />}
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-medium truncate" title={x.title}>{x.title}</p>
                  <p className="text-[10px] opacity-80">
                    {x.course_id} · {x.pifor_code} · {COURSE_LABEL[x.status]}
                    {x.status === 'completed' && x.completed_on ? ` on ${x.completed_on}` : ''}
                    {x.status === 'missing' ? ` · due ${x.suggested_target_date}` : ''}
                  </p>
                </div>
                {x.is_new_requirement && (
                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold uppercase bg-violet-600 text-white rounded-full px-1.5 py-0.5">
                    <Sparkles className="w-2.5 h-2.5" /> New
                  </span>
                )}
              </li>
            ))}
          </ul>
          {c.courses.length > 6 && (
            <button className="text-[11px] text-brand-700 hover:underline mt-2" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Show less' : `Show all ${c.courses.length} trainings`}
            </button>
          )}
        </div>
      </div>
    </Card>
  );
};

export const MobilityPage: React.FC = () => {
  const session = useSession();
  const [data, setData] = useState<MobilityResponse | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const canSend = session.role === 'Training' || session.role === 'Manager';

  useEffect(() => {
    let active = true;
    setError('');
    apiFetch<MobilityResponse>('/api/mobility', session)
      .then((r) => active && setData(r))
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [session.role, session.isolated, session.refreshTick, tick]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={session.role === 'Employee' ? 'My new role checklist' : 'Mobility paths'}
        subtitle="When someone joins, moves team or changes role, the app reads the weekly movements file, applies the PIFOR rules to the new profile and lists the trainings the new role requires."
      />
      {error && <ErrorBox message={error} />}
      {!data && !error && <Skeleton className="h-64" />}
      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Stat label="Movements in scope" value={data.count} icon={<Compass className="w-4 h-4 text-brand-700" />} />
            <Stat label="Starting soon" value={data.upcoming} hint="Effective after the reference date: prepare the kit before day one" icon={<CalendarClock className="w-4 h-4 text-violet-600" />} />
            <Stat label="Trainings still to do" value={data.missing_trainings} tone="warn" icon={<Clock className="w-4 h-4 text-amber-600" />} />
          </div>
          {data.items.length === 0 && (
            <Card>
              <p className="text-xs text-slate-500 text-center py-6">No job movement in your scope in the current movements file.</p>
            </Card>
          )}
          {data.items.map((c) => (
            <CaseCard key={c.movement_id} c={c} refDate={data.reference_date} canSend={canSend} onSent={() => setTick((t) => t + 1)} />
          ))}
        </>
      )}
    </div>
  );
};
