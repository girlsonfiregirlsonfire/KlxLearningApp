import React, { useEffect, useMemo, useState } from 'react';
import { Cloud, CloudLightning, CloudRain, CloudSun, Info, Search, Sun } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { ForecastGroup, ForecastResponse, Weather } from '../types/api';
import { Card, ErrorBox, PageHeader, Skeleton, btn, input } from '../components/ui';

export const WEATHER: Record<Weather, { label: string; icon: React.FC<{ className?: string }>; tone: string; bg: string }> = {
  sunny: { label: 'Sunny', icon: Sun, tone: 'text-amber-500', bg: 'from-amber-50 to-sky-50' },
  partly: { label: 'Partly cloudy', icon: CloudSun, tone: 'text-sky-500', bg: 'from-sky-50 to-slate-50' },
  rain: { label: 'Rain', icon: CloudRain, tone: 'text-blue-600', bg: 'from-blue-50 to-slate-100' },
  storm: { label: 'Storm', icon: CloudLightning, tone: 'text-violet-600', bg: 'from-violet-50 to-slate-100' },
  none: { label: 'No data', icon: Cloud, tone: 'text-slate-400', bg: 'from-slate-50 to-slate-50' },
};

export const WeatherIcon: React.FC<{ w: Weather; className?: string }> = ({ w, className = 'w-5 h-5' }) => {
  const W = WEATHER[w];
  return (
    <span role="img" aria-label={W.label} title={W.label} className="inline-flex">
      <W.icon className={`${className} ${W.tone}`} />
    </span>
  );
};

const pct = (v: number | null) => (v === null ? 'N/A' : `${v.toFixed(1)}%`);
const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

const WeekStrip: React.FC<{ g: ForecastGroup; big?: boolean }> = ({ g, big }) => (
  <div className={`grid gap-1.5 ${big ? 'grid-cols-3 sm:grid-cols-6' : 'grid-cols-6'}`} style={big ? undefined : { gridTemplateColumns: `repeat(${g.forecast.length}, minmax(0, 1fr))` }}>
    {g.forecast.map((w) => (
      <div
        key={w.week}
        className={`rounded-xl text-center ${big ? 'bg-white/70 border border-white p-2.5' : 'p-1'} ${
          g.storm_week === w.week ? 'ring-2 ring-violet-400/60 bg-violet-50' : ''
        }`}
        title={`${w.start} → ${w.end}: ${w.deadlines} deadline(s) for ${w.people_due} people, forecast ${pct(w.projected_rate)}`}
      >
        {big && <p className="text-[10px] font-medium text-slate-500">Week {w.week}</p>}
        <WeatherIcon w={w.weather} className={big ? 'w-7 h-7 mx-auto my-1' : 'w-4 h-4 mx-auto'} />
        <p className={`${big ? 'text-sm' : 'text-[10px]'} font-semibold tabular-nums text-slate-800`}>{pct(w.projected_rate)}</p>
        {big && (
          <>
            <p className="text-[10px] text-slate-500">{shortDate(w.end)}</p>
            <p className={`text-[10px] mt-0.5 ${w.deadlines ? 'text-slate-700' : 'text-slate-400'}`}>{w.deadlines} due</p>
          </>
        )}
      </div>
    ))}
  </div>
);

export const ForecastPage: React.FC = () => {
  const session = useSession();
  const isTraining = session.role === 'Training';
  const [groupBy, setGroupBy] = useState<string>('');
  const [weeks, setWeeks] = useState(6);
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(25);
  const [open, setOpen] = useState<string | null>(null);
  const [showMethod, setShowMethod] = useState(false);

  useEffect(() => setGroupBy(''), [session.role]);

  useEffect(() => {
    let active = true;
    setError('');
    apiFetch<ForecastResponse>('/api/forecast', session, undefined, { group_by: groupBy || undefined, weeks })
      .then((r) => active && setData(r))
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [session.role, session.isolated, session.refreshTick, groupBy, weeks]);

  const groups = useMemo(() => {
    const f = q.trim().toLowerCase();
    return (data?.groups || []).filter((g) => !f || g.group.toLowerCase().includes(f));
  }, [data, q]);

  const counts = useMemo(() => {
    const c: Record<Weather, number> = { sunny: 0, partly: 0, rain: 0, storm: 0, none: 0 };
    (data?.groups || []).forEach((g) => (c[g.final_weather] += 1));
    return c;
  }, [data]);

  const o = data?.overall;
  const unit = data?.group_by === 'person' ? 'person' : data?.group_by === 'bu' ? 'business unit' : 'team';
  const options = isTraining
    ? [['team', 'By team'], ['bu', 'By business unit']]
    : session.role === 'Manager'
      ? [['person', 'By direct report'], ['team', 'By team']]
      : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Compliance weather"
        subtitle="A forecast, not just a status: which teams will slip in the coming weeks, based on upcoming deadlines and how on time they usually finish."
        actions={
          <>
            {options.length > 0 && (
              <select className={input} value={groupBy || data?.group_by || ''} onChange={(e) => setGroupBy(e.target.value)} aria-label="Group by">
                {options.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            )}
            <select className={input} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} aria-label="Weeks ahead">
              {[4, 6, 8, 12].map((w) => (
                <option key={w} value={w}>
                  {w} weeks ahead
                </option>
              ))}
            </select>
          </>
        }
      />
      {error && <ErrorBox message={error} />}
      {!data && !error && <Skeleton className="h-64" />}

      {o && (
        <section className={`rounded-3xl border border-slate-200/80 shadow-sm p-5 sm:p-6 bg-gradient-to-br ${WEATHER[o.final_weather].bg}`}>
          <div className="flex flex-col lg:flex-row gap-6">
            <div className="lg:w-72 shrink-0">
              <p className="text-xs font-medium text-slate-500">
                {session.role === 'Employee' ? 'Your forecast' : session.role === 'Manager' ? 'Your team' : 'Whole organisation'} · from {data!.reference_date}
              </p>
              <div className="flex items-center gap-4 mt-3">
                <WeatherIcon w={o.final_weather} className="w-16 h-16" />
                <div>
                  <p className="text-3xl font-semibold tabular-nums text-slate-900">{pct(o.final_rate)}</p>
                  <p className="text-xs text-slate-600">
                    in {data!.weeks} weeks · today {pct(o.current_rate)}
                    {o.trend !== null && o.trend !== 0 && (
                      <span className={o.trend < 0 ? 'text-rose-700' : 'text-emerald-700'}> ({o.trend > 0 ? '+' : ''}{o.trend} pts)</span>
                    )}
                  </p>
                </div>
              </div>
              <p className="text-sm text-slate-800 mt-4 leading-snug">{o.headline}</p>
              <div className="flex flex-wrap gap-2 mt-3 text-[11px] text-slate-600">
                <span className="bg-white/80 rounded-full px-2 py-0.5">On time: {o.on_time_rate}%</span>
                {o.avg_days_late !== null && <span className="bg-white/80 rounded-full px-2 py-0.5">Late by {o.avg_days_late} days on average</span>}
                <span className="bg-white/80 rounded-full px-2 py-0.5">{o.obligations} trainings tracked</span>
              </div>
            </div>
            <div className="flex-1 min-w-0">
              <WeekStrip g={o} big />
              {!isTraining && session.role !== 'Manager' ? null : (
                <div className="flex flex-wrap gap-2 mt-4">
                  {(['storm', 'rain', 'partly', 'sunny'] as Weather[]).map((w) => (
                    <span key={w} className="inline-flex items-center gap-1.5 bg-white/80 rounded-full px-2.5 py-1 text-[11px] text-slate-700">
                      <WeatherIcon w={w} className="w-3.5 h-3.5" /> {counts[w]} {unit}
                      {counts[w] === 1 ? '' : 's'} {WEATHER[w].label.toLowerCase()}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {data && data.groups.length > 1 && (
        <Card
          title={`Forecast by ${unit}, worst first`}
          actions={
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find a ${unit}…`} className={`${input} pl-8 w-56`} />
            </div>
          }
        >
          <div className="divide-y divide-slate-100 -my-2">
            {groups.slice(0, limit).map((g) => (
              <div key={g.group} className="py-2.5">
                <button className="w-full grid grid-cols-12 items-center gap-3 text-left" onClick={() => setOpen(open === g.group ? null : g.group)}>
                  <div className="col-span-12 sm:col-span-4 min-w-0 flex items-center gap-2.5">
                    <WeatherIcon w={g.final_weather} className="w-6 h-6" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate" title={g.group}>{g.group}</p>
                      <p className="text-[11px] text-slate-500">
                        {g.people} {g.people === 1 ? 'person' : 'people'} · today {pct(g.current_rate)} → {pct(g.final_rate)}
                      </p>
                    </div>
                  </div>
                  <div className="col-span-12 sm:col-span-8">
                    <WeekStrip g={g} />
                  </div>
                </button>
                {open === g.group && (
                  <div className="mt-2 ml-8 text-xs text-slate-700 bg-slate-50 rounded-xl p-3 animate-fade-in">
                    <p>{g.headline}</p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      On-time rate {g.on_time_rate}% (observed on {g.on_time_observed} completed trainings)
                      {g.avg_days_late !== null ? ` · late completions arrive ${g.avg_days_late} days after the deadline on average` : ''}.
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
          {groups.length > limit && (
            <div className="text-center mt-4">
              <button className={btn.secondary} onClick={() => setLimit(limit + 25)}>
                Show more ({groups.length - limit} left)
              </button>
            </div>
          )}
        </Card>
      )}

      {data && (
        <div className="text-[11px] text-slate-500">
          <button className="inline-flex items-center gap-1 hover:text-slate-700" onClick={() => setShowMethod(!showMethod)}>
            <Info className="w-3.5 h-3.5" /> How is the forecast calculated?
          </button>
          {showMethod && <p className="mt-1 max-w-3xl">{data.method}</p>}
        </div>
      )}
    </div>
  );
};
