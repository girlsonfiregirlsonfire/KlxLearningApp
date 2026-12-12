import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronUp, Home, Network, Search, Users } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { OrgChartResponse, OrgNode, OrgSearchItem } from '../types/api';
import { Avatar } from '../components/Avatar';
import { StatusBadge } from '../components/StatusBadge';
import { STATUS_COLOR } from '../components/charts';
import { Card, ErrorBox, PageHeader, Skeleton, btn, input } from '../components/ui';

/** Point de statut sur l'avatar (comme la présence dans Teams), seulement si le statut est visible. */
const StatusDot: React.FC<{ status: string | null }> = ({ status }) =>
  status ? (
    <span
      className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-white"
      style={{ background: STATUS_COLOR[status] || '#94a3b8' }}
      title={status}
    />
  ) : null;

const PersonCard: React.FC<{
  node: OrgNode;
  onOpen: (email: string) => void;
  variant?: 'chain' | 'focus' | 'report';
}> = ({ node, onOpen, variant = 'report' }) => {
  const focus = variant === 'focus';
  const size = focus ? 72 : variant === 'chain' ? 40 : 44;
  return (
    <button
      onClick={() => !focus && onOpen(node.email)}
      disabled={focus}
      className={`group relative w-full text-left bg-white border rounded-2xl transition ${
        focus
          ? 'border-brand-400 ring-4 ring-brand-500/15 shadow-md p-5 cursor-default'
          : 'border-slate-200 hover:border-brand-300 hover:shadow-md hover:-translate-y-0.5 p-3'
      }`}
      aria-label={focus ? node.full_name : `Open ${node.full_name} in the org chart`}
    >
      {focus && <span className="absolute inset-x-0 top-0 h-1.5 rounded-t-2xl bg-gradient-to-r from-brand-500 to-brand-300" />}
      <div className={`flex items-center ${focus ? 'flex-col text-center gap-2' : 'gap-3'}`}>
        <span className="relative shrink-0">
          <Avatar name={node.full_name} gender={node.gender} size={size} />
          <StatusDot status={node.status} />
        </span>
        <div className="min-w-0 flex-1">
          <p className={`font-semibold text-slate-900 truncate ${focus ? 'text-base' : 'text-[13px]'}`}>{node.full_name}</p>
          <p className="text-[11px] text-slate-500 truncate">{node.job_title || 'Job title not recorded'}</p>
          {focus && (
            <p className="text-[11px] text-slate-400 truncate max-w-xs mx-auto" title={node.team}>
              {[node.bu, node.team].filter(Boolean).join(' · ') || '—'}
            </p>
          )}
        </div>
      </div>
      <div className={`flex items-center gap-1.5 mt-2 ${focus ? 'justify-center' : ''}`}>
        {node.status && <StatusBadge status={node.status} />}
        {node.reports_count > 0 && (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-brand-800 bg-brand-50 border border-brand-100 px-1.5 py-0.5 rounded-full">
            <Users className="w-3 h-3" /> {node.reports_count}
          </span>
        )}
        {!node.is_active && <span className="text-[10px] text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded-full">Inactive</span>}
      </div>
    </button>
  );
};

const VLine: React.FC<{ h?: string }> = ({ h = 'h-6' }) => <div className={`mx-auto w-px ${h} bg-slate-300`} aria-hidden />;

export const OrgChartPage: React.FC = () => {
  const session = useSession();
  const [target, setTarget] = useState<string>('');
  const [data, setData] = useState<OrgChartResponse | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<OrgSearchItem[]>([]);
  const [reportFilter, setReportFilter] = useState('');
  const [showChain, setShowChain] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => setTarget(''), [session.role]);

  useEffect(() => {
    let active = true;
    setError('');
    setData(null);
    apiFetch<OrgChartResponse>('/api/org-chart', session, undefined, { email: target || undefined })
      .then((r) => active && setData(r))
      .catch((e) => active && setError(e.message));
    setReportFilter('');
    setShowChain(false);
    return () => {
      active = false;
    };
  }, [target, session.role, session.isolated, session.refreshTick]);

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      return;
    }
    let active = true;
    const t = setTimeout(() => {
      apiFetch<{ items: OrgSearchItem[] }>('/api/org-chart/search', session, undefined, { q })
        .then((r) => active && setHits(r.items))
        .catch(() => active && setHits([]));
    }, 200);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [q, session.role, session.isolated]);

  const open = (email: string) => {
    setTarget(email);
    setQ('');
    setHits([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const reports = useMemo(() => {
    const f = reportFilter.trim().toLowerCase();
    return (data?.reports || []).filter((r) => !f || `${r.full_name} ${r.job_title} ${r.team}`.toLowerCase().includes(f));
  }, [data, reportFilter]);

  // Une longue chaîne est repliée: on garde le sommet et le manager direct.
  const chain = data?.chain || [];
  const folded = chain.length > 3 && !showChain;
  const visibleChain = folded ? [chain[0], chain[chain.length - 1]] : chain;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Org chart"
        subtitle="Who reports to whom, from the weekly HR file. Click a person to move through the organisation."
        actions={
          <>
            <div className="relative w-72 max-w-full" ref={boxRef}>
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find a person…"
                className={`${input} w-full pl-8`}
                aria-label="Find a person"
              />
              {hits.length > 0 && (
                <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden animate-pop">
                  {hits.map((h) => (
                    <button
                      key={h.email}
                      onClick={() => open(h.email)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-brand-50"
                    >
                      <Avatar name={h.full_name} gender={h.gender} size={28} />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-slate-900 truncate">{h.full_name}</span>
                        <span className="block text-[10px] text-slate-500 truncate">{h.job_title || h.team || h.email}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {target && (
              <button className={btn.secondary} onClick={() => setTarget('')}>
                <Home className="w-3.5 h-3.5" /> Back to me
              </button>
            )}
          </>
        }
      />

      {error && <ErrorBox message={error} />}
      {!data && !error && <Skeleton className="h-96" />}

      {data && (
        <Card
          icon={<Network className="w-4 h-4 text-brand-700" />}
          title={data.me ? 'My place in the organisation' : `${data.focus.full_name}'s place in the organisation`}
          actions={
            <span className="text-[11px] text-slate-500">
              Coloured dot = compliance status, shown only for people in your {session.role} scope
            </span>
          }
        >
          <div className="max-w-5xl mx-auto py-2">
            {/* Chaîne managériale */}
            {chain.length > 0 && (
              <div className="w-64 max-w-full mx-auto">
                {visibleChain.map((n, i) => (
                  <React.Fragment key={n.person_id}>
                    <PersonCard node={n} onOpen={open} variant="chain" />
                    {folded && i === 0 ? (
                      <button
                        onClick={() => setShowChain(true)}
                        className="mx-auto my-1 flex items-center gap-1 text-[11px] text-brand-700 hover:underline"
                      >
                        <ChevronUp className="w-3 h-3" /> {chain.length - 2} more managers
                      </button>
                    ) : (
                      <VLine />
                    )}
                  </React.Fragment>
                ))}
              </div>
            )}

            {/* Personne sélectionnée */}
            <div className="w-80 max-w-full mx-auto">
              <PersonCard node={data.focus} onOpen={open} variant="focus" />
              {data.peers_count > 0 && (
                <p className="text-center text-[11px] text-slate-500 mt-1.5">
                  Works alongside {data.peers_count} {data.peers_count === 1 ? 'peer' : 'peers'} under the same manager
                </p>
              )}
            </div>

            {/* Rapports directs */}
            {data.reports_total > 0 ? (
              <>
                <VLine h="h-8" />
                <div className="flex flex-wrap items-center justify-center gap-2 mb-3">
                  <span className="text-xs font-semibold text-slate-700">
                    {data.reports_total} direct {data.reports_total === 1 ? 'report' : 'reports'}
                  </span>
                  {data.reports_total > 8 && (
                    <input
                      value={reportFilter}
                      onChange={(e) => setReportFilter(e.target.value)}
                      placeholder="Filter reports…"
                      className={`${input} w-48`}
                      aria-label="Filter direct reports"
                    />
                  )}
                </div>
                <div className="relative pt-4">
                  <div className="absolute top-0 left-[8%] right-[8%] h-px bg-slate-300" aria-hidden />
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-3 gap-y-5">
                    {reports.map((r) => (
                      <div key={r.person_id} className="relative">
                        <div className="absolute -top-4 left-1/2 w-px h-4 bg-slate-300" aria-hidden />
                        <PersonCard node={r} onOpen={open} />
                      </div>
                    ))}
                  </div>
                  {reports.length === 0 && <p className="text-center text-xs text-slate-500 py-4">No report matches this filter.</p>}
                  {data.reports_total > data.reports.length && (
                    <p className="text-center text-[11px] text-slate-500 mt-3">
                      Showing the first {data.reports.length} of {data.reports_total}.
                    </p>
                  )}
                </div>
              </>
            ) : (
              <p className="text-center text-[11px] text-slate-400 mt-4">No direct reports.</p>
            )}
          </div>
        </Card>
      )}
    </div>
  );
};
