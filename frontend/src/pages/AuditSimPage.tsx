import React, { useEffect, useMemo, useState } from 'react';
import { AlertOctagon, AlertTriangle, Download, Gavel, Info, RefreshCw, ShieldCheck, Shuffle } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiDownload, apiFetch } from '../api/client';
import { AuditPerson, AuditSimResult, Severity, Verdict } from '../types/api';
import { Avatar } from '../components/Avatar';
import { StatusBadge } from '../components/StatusBadge';
import { Card, ErrorBox, Modal, PageHeader, Table, Th, btn, input } from '../components/ui';

const STEPS = ['Drawing a random sample…', 'Collecting completion evidence…', 'Checking deadlines and certificates…', 'Writing the audit report…'];

const GRADE_COLOR: Record<string, string> = { A: '#10b981', B: '#3bb4e5', C: '#f59e0b', D: '#e11d48', 'N/A': '#94a3b8' };

const SEV: Record<Severity, { label: string; cls: string; icon: React.ReactNode }> = {
  critical: { label: 'Critical', cls: 'bg-rose-50 text-rose-800 border-rose-200', icon: <AlertOctagon className="w-3.5 h-3.5" /> },
  major: { label: 'Major', cls: 'bg-amber-50 text-amber-800 border-amber-200', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  minor: { label: 'Minor', cls: 'bg-sky-50 text-sky-800 border-sky-200', icon: <Info className="w-3.5 h-3.5" /> },
};

const VERDICT: Record<Verdict, { label: string; cls: string }> = {
  ready: { label: 'Evidenced', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  weak: { label: 'Observation', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  gap: { label: 'Gap', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
};

const VerdictTag: React.FC<{ v: Verdict }> = ({ v }) => (
  <span className={`inline-flex text-[10px] font-medium border rounded-full px-2 py-0.5 ${VERDICT[v].cls}`}>{VERDICT[v].label}</span>
);

const Gauge: React.FC<{ score: number | null; grade: string }> = ({ score, grade }) => {
  const r = 52;
  const c = Math.PI * r;
  const v = Math.max(0, Math.min(100, score ?? 0));
  return (
    <div className="relative w-44 h-28 mx-auto" role="img" aria-label={`Audit readiness ${score ?? 'N/A'} out of 100, grade ${grade}`}>
      <svg viewBox="0 0 128 72" className="w-44 h-28">
        <path d="M12 66A52 52 0 0 1 116 66" fill="none" stroke="#e2e8f0" strokeWidth="11" strokeLinecap="round" />
        <path d="M12 66A52 52 0 0 1 116 66" fill="none" stroke={GRADE_COLOR[grade] || '#94a3b8'} strokeWidth="11" strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} className="transition-all duration-1000" />
      </svg>
      <div className="absolute inset-x-0 bottom-1 text-center">
        <p className="text-4xl font-bold leading-none" style={{ color: GRADE_COLOR[grade] }}>{grade}</p>
        <p className="text-[11px] text-slate-500 tabular-nums">{score === null ? 'N/A' : `${score} / 100`}</p>
      </div>
    </div>
  );
};

export const AuditSimPage: React.FC = () => {
  const session = useSession();
  const [size, setSize] = useState(25);
  const [seedInput, setSeedInput] = useState('');
  const [res, setRes] = useState<AuditSimResult | null>(null);
  const [error, setError] = useState('');
  const [step, setStep] = useState(-1);
  const [sev, setSev] = useState<Severity | ''>('');
  const [person, setPerson] = useState<AuditPerson | null>(null);
  const [limit, setLimit] = useState(30);

  useEffect(() => setRes(null), [session.role, session.isolated]);

  const run = async (seed?: number) => {
    setError('');
    setRes(null);
    setLimit(30);
    setSev('');
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const call = apiFetch<AuditSimResult>('/api/audit-sim', session, {
      method: 'POST',
      body: JSON.stringify({ sample_size: size, seed: seed ?? null }),
    });
    if (!reduced) {
      for (let i = 0; i < STEPS.length; i++) {
        setStep(i);
        await new Promise((r) => setTimeout(r, 450));
      }
    }
    try {
      const r = await call;
      setRes(r);
      setSeedInput(String(r.seed));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setStep(-1);
    }
  };

  const findings = useMemo(() => (res?.findings || []).filter((f) => !sev || f.severity === sev), [res, sev]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit simulator"
        subtitle={`An auditor picks people at random in your ${session.role === 'Manager' ? 'team' : 'organisation'} and asks for the proof of every mandatory training. Find the gaps before they do.`}
      />

      <section className="rounded-3xl bg-gradient-to-br from-brand-900 via-brand-800 to-brand-700 text-white p-6 sm:p-8 shadow-lg overflow-hidden relative">
        <Gavel className="absolute -right-6 -bottom-6 w-48 h-48 text-white/5" aria-hidden />
        <p className="text-xs uppercase tracking-widest text-brand-200">Simulation</p>
        <h3 className="text-2xl sm:text-3xl font-semibold mt-1">The regulator arrives tomorrow.</h3>
        <p className="text-sm text-brand-100 mt-2 max-w-xl">
          Random sample, evidence check on each obligation (provider record, completion date, certificate reference), score and audit pack ready to download.
        </p>
        <div className="flex flex-wrap items-end gap-3 mt-5">
          <label className="text-[11px] text-brand-100">
            Sample size
            <select className={`${input} block mt-1 text-slate-900`} value={size} onChange={(e) => setSize(Number(e.target.value))}>
              {[10, 25, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n} people
                </option>
              ))}
            </select>
          </label>
          <button className={`${btn.primary} !bg-white !text-brand-900 hover:!bg-brand-50 !px-5 !py-2.5 !text-sm`} onClick={() => run()} disabled={step >= 0}>
            <Shuffle className="w-4 h-4" /> Start a surprise audit
          </button>
          <label className="text-[11px] text-brand-100">
            Draw number
            <input className={`${input} block mt-1 w-28 text-slate-900`} value={seedInput} onChange={(e) => setSeedInput(e.target.value.replace(/\D/g, ''))} placeholder="random" />
          </label>
          <button className={`${btn.secondary} !bg-white/10 !text-white !border-white/30 hover:!bg-white/20`} disabled={!seedInput || step >= 0} onClick={() => run(Number(seedInput))}>
            <RefreshCw className="w-3.5 h-3.5" /> Replay this draw
          </button>
        </div>
        {step >= 0 && (
          <div className="mt-5 space-y-1.5" aria-live="polite">
            {STEPS.map((s, i) => (
              <p key={s} className={`text-xs transition ${i < step ? 'text-brand-200' : i === step ? 'text-white font-medium animate-pulse' : 'text-white/30'}`}>
                {i < step ? '✓' : i === step ? '›' : '·'} {s}
              </p>
            ))}
          </div>
        )}
      </section>

      {error && <ErrorBox message={error} />}

      {res && (
        <>
          <div className="grid lg:grid-cols-3 gap-4 animate-fade-in">
            <Card className="lg:col-span-1">
              <Gauge score={res.score} grade={res.grade} />
              <p className="text-center text-sm font-medium text-slate-900 mt-2">{res.verdict}</p>
              <p className="text-center text-[11px] text-slate-500 mt-1">
                {res.sample_size} people drawn from {res.population} · {res.obligations_checked} obligations checked · draw #{res.seed}
              </p>
              <div className="grid grid-cols-3 gap-2 mt-4 text-center">
                {(['ready', 'weak', 'gap'] as Verdict[]).map((v) => (
                  <div key={v} className={`rounded-xl border p-2 ${VERDICT[v].cls}`}>
                    <p className="text-lg font-semibold tabular-nums">{res.tally[v]}</p>
                    <p className="text-[10px]">{VERDICT[v].label}</p>
                  </div>
                ))}
              </div>
              <button
                className={`${btn.secondary} w-full mt-4`}
                onClick={() => apiDownload('/api/audit-sim/pack.csv', session, `audit_pack_seed${res.seed}.csv`, { seed: res.seed, sample_size: res.sample_size })}
              >
                <Download className="w-3.5 h-3.5" /> Download the audit pack (CSV)
              </button>
            </Card>

            <Card
              className="lg:col-span-2"
              title="Findings"
              icon={<AlertTriangle className="w-4 h-4 text-amber-600" />}
              actions={
                <div className="flex gap-1">
                  {(['', 'critical', 'major', 'minor'] as const).map((s) => (
                    <button
                      key={s || 'all'}
                      onClick={() => setSev(s)}
                      className={`text-[11px] px-2 py-1 rounded-full border ${sev === s ? 'bg-brand-700 text-white border-brand-700' : 'bg-white text-slate-600 border-slate-200'}`}
                    >
                      {s ? `${SEV[s].label} (${res.findings_by_severity[s]})` : `All (${res.findings.length})`}
                    </button>
                  ))}
                </div>
              }
            >
              {findings.length === 0 ? (
                <p className="text-xs text-emerald-700 text-center py-8 flex items-center justify-center gap-2">
                  <ShieldCheck className="w-4 h-4" /> No finding: every sampled obligation is evidenced.
                </p>
              ) : (
                <ul className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                  {findings.slice(0, limit).map((f, i) => (
                    <li key={i} className={`flex items-start gap-2 border rounded-xl px-3 py-2 text-xs ${SEV[f.severity].cls}`}>
                      <span className="mt-0.5">{SEV[f.severity].icon}</span>
                      <div className="min-w-0">
                        <p className="font-medium">{f.issue}</p>
                        <p className="text-[11px] opacity-80 truncate">
                          {f.person} · {f.obligation}
                        </p>
                      </div>
                    </li>
                  ))}
                  {findings.length > limit && (
                    <li className="text-center">
                      <button className="text-[11px] text-brand-700 hover:underline" onClick={() => setLimit(limit + 50)}>
                        Show more ({findings.length - limit} left)
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </Card>
          </div>

          <Card title="People in the sample" actions={<span className="text-[11px] text-slate-500">Click a person to open their evidence file</span>}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {res.people.map((p) => (
                <button key={p.person_id} onClick={() => setPerson(p)} className="flex items-center gap-2.5 text-left border border-slate-200 rounded-xl p-2.5 hover:border-brand-300 hover:shadow-sm transition">
                  <Avatar name={p.full_name} gender={p.gender} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-slate-900 truncate">{p.full_name}</p>
                    <p className="text-[10px] text-slate-500 truncate">{p.obligations.length} obligations</p>
                  </div>
                  <VerdictTag v={p.verdict} />
                </button>
              ))}
            </div>
          </Card>
        </>
      )}

      {person && (
        <Modal title={`Evidence file · ${person.full_name}`} onClose={() => setPerson(null)}>
          <div className="flex items-center gap-3 mb-4">
            <Avatar name={person.full_name} gender={person.gender} size={48} />
            <div className="text-xs text-slate-600">
              <p className="font-semibold text-slate-900 text-sm">{person.full_name}</p>
              <p>{person.email} · {person.bu} · {person.team || 'team not set'}</p>
            </div>
            <span className="ml-auto"><StatusBadge status={person.status} /></span>
          </div>
          <Table head={<><Th>Obligation</Th><Th>Due</Th><Th>Status</Th><Th>Audit</Th><Th>Evidence / issue</Th></>}>
            {person.obligations.map((o) => (
              <tr key={`${o.kind}-${o.id}`}>
                <td className="py-2 px-3">
                  <p className="font-medium text-slate-800">{o.title}</p>
                  <p className="text-[10px] text-slate-500">{o.id} · {o.source}</p>
                </td>
                <td className="py-2 px-3 whitespace-nowrap">{o.target_date || '—'}</td>
                <td className="py-2 px-3"><StatusBadge status={o.compliance_status} /></td>
                <td className="py-2 px-3"><VerdictTag v={o.verdict} /></td>
                <td className="py-2 px-3 text-[11px]">
                  {o.evidence && <p className="text-slate-600 break-all">{o.evidence}</p>}
                  {o.issue && <p className="text-rose-700">{o.issue}</p>}
                </td>
              </tr>
            ))}
          </Table>
        </Modal>
      )}
    </div>
  );
};
