import React, { useEffect, useState } from 'react';
import { Ban, ExternalLink, Pencil, Plus, Search, Sparkles, UserPlus } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { CatalogueItem, CatalogueSuggestion, PersonItem } from '../types/api';
import { Card, Empty, Modal, btn, fmtDuration, fmtEur, input } from '../components/ui';

interface CourseForm {
  course_id: string | null;
  title: string;
  description: string;
  category: string;
  duration_hours: number;
  cost_eur: number;
  provider: string;
  external_url: string;
  active: boolean;
}

const blankCourse: CourseForm = {
  course_id: null,
  title: '',
  description: '',
  category: '',
  duration_hours: 1,
  cost_eur: 0,
  provider: '',
  external_url: '',
  active: true,
};

const toForm = (c: CatalogueItem): CourseForm => ({
  course_id: c.CourseID,
  title: c.Title,
  description: c.Description || '',
  category: c.Category,
  duration_hours: c.DurationHours ?? 0,
  cost_eur: c.CostEUR,
  provider: c.Provider,
  external_url: c.ExternalURL,
  active: c.Active,
});

/** AT10: création / édition (Training). Champs requis validés côté API: Title, Provider, ExternalURL si actif. */
const CourseEditor: React.FC<{ initial: CourseForm; categories: string[]; onDone: () => void }> = ({
  initial,
  categories,
  onDone,
}) => {
  const session = useSession();
  const [f, setF] = useState<CourseForm>(initial);
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const saved = await apiFetch<CatalogueItem>('/api/catalogue', session, {
        method: 'POST',
        body: JSON.stringify({
          ...f,
          duration_hours: Number(f.duration_hours),
          cost_eur: Number(f.cost_eur),
          url_provenance: 'Catalogue UI',
        }),
      });
      session.notify(`${saved.CourseID} saved`);
      session.triggerRefresh();
      onDone();
    } catch (err: any) {
      session.notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const field = (label: string, el: React.ReactNode, span = '') => (
    <label className={`space-y-1 ${span}`}>
      <span className="text-slate-500">{label}</span>
      {el}
    </label>
  );

  return (
    <form onSubmit={save} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
      {field('Title *', <input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={`${input} w-full`} />, 'sm:col-span-2')}
      {field(
        'Category',
        <>
          <input list="klx-categories" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} className={`${input} w-full`} />
          <datalist id="klx-categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </>
      )}
      {field('Provider *', <input required value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })} placeholder="IFCAM, LinkedIn, Pluralsight…" className={`${input} w-full`} />)}
      {field('Description', <textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className={`${input} w-full`} />, 'sm:col-span-4')}
      {field('External URL *', <input required type="url" value={f.external_url} onChange={(e) => setF({ ...f, external_url: e.target.value })} placeholder="https://learning.example.invalid/…" className={`${input} w-full`} />, 'sm:col-span-2')}
      {field('Duration (hours)', <input type="number" min={0} step="any" value={f.duration_hours} onChange={(e) => setF({ ...f, duration_hours: Number(e.target.value) })} className={`${input} w-full`} />)}
      {field('Cost (EUR)', <input type="number" min={0} step="0.01" value={f.cost_eur} onChange={(e) => setF({ ...f, cost_eur: Number(e.target.value) })} className={`${input} w-full`} />)}
      <div className="sm:col-span-4 flex justify-end gap-2">
        <button type="button" onClick={onDone} className={btn.secondary}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={btn.primary}>
          {f.course_id ? `Save ${f.course_id}` : 'Create course'}
        </button>
      </div>
    </form>
  );
};

/** AT01: assignation (Training: individuelle, liste ou BU; Manager: rapports directs) et recommandation. */
const AssignDialog: React.FC<{ course: CatalogueItem; onClose: () => void }> = ({ course, onClose }) => {
  const session = useSession();
  const [type, setType] = useState<'Mandatory' | 'Recommended'>('Mandatory');
  const [emails, setEmails] = useState('');
  const [bu, setBu] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [reports, setReports] = useState<PersonItem[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (session.role === 'Manager') {
      apiFetch<{ items: PersonItem[] }>('/api/people', session)
        .then((r) => setReports(r.items))
        .catch((e) => session.notify(e.message, 'error'));
    }
  }, [session.role]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const list =
      session.role === 'Manager'
        ? picked
        : emails
            .split(/[\s,;]+/)
            .map((s) => s.trim())
            .filter(Boolean);
    setBusy(true);
    try {
      const res = await apiFetch<{ created_count: number; errors: { employee_email: string; error: string }[] }>(
        '/api/assignments/bulk',
        session,
        {
          method: 'POST',
          body: JSON.stringify({
            employee_emails: list,
            bu: bu || null,
            course_id: course.CourseID,
            assign_type: type,
            target_date: type === 'Mandatory' ? targetDate : null,
          }),
        }
      );
      session.notify(`${res.created_count} ${type.toLowerCase()} assignment(s) created for ${course.CourseID}`);
      if (res.errors.length) {
        session.notify(
          `${res.errors.length} rejected: ${res.errors
            .slice(0, 3)
            .map((x) => `${x.employee_email} (${x.error})`)
            .join('; ')}`,
          'error'
        );
      }
      session.triggerRefresh();
      if (res.created_count > 0) onClose();
    } catch (err: any) {
      session.notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Assign ${course.CourseID} — ${course.Title}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 text-xs">
        <div className="flex gap-4">
          {(['Mandatory', 'Recommended'] as const).map((t) => (
            <label key={t} className="flex items-center gap-1.5">
              <input type="radio" checked={type === t} onChange={() => setType(t)} />
              {t === 'Mandatory' ? 'Mandatory (creates a dated obligation)' : 'Recommendation (no compliance impact)'}
            </label>
          ))}
        </div>

        {session.role === 'Manager' ? (
          <div className="space-y-1">
            <div className="text-slate-500">Direct reports</div>
            <div className="max-h-56 overflow-auto border border-slate-200 rounded-lg bg-white divide-y divide-slate-100">
              {reports.map((p) => (
                <label key={p.person_id} className="flex items-center gap-2 px-3 py-1.5">
                  <input
                    type="checkbox"
                    checked={picked.includes(p.email)}
                    onChange={(e) =>
                      setPicked((cur) => (e.target.checked ? [...cur, p.email] : cur.filter((x) => x !== p.email)))
                    }
                  />
                  {p.full_name} <span className="text-slate-400">{p.email}</span>
                </label>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 sm:col-span-2">
              <span className="text-slate-500">Employee emails (comma, space or newline separated)</span>
              <textarea rows={3} value={emails} onChange={(e) => setEmails(e.target.value)} className={`${input} w-full`} />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">…and/or a whole business unit</span>
              <input value={bu} onChange={(e) => setBu(e.target.value)} placeholder="e.g. CACIB" className={`${input} w-full`} />
            </label>
          </div>
        )}

        {type === 'Mandatory' && (
          <label className="space-y-1 block">
            <span className="text-slate-500">Target date * (required for mandatory assignments)</span>
            <input required type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} className={input} />
          </label>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btn.secondary}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className={btn.primary}>
            Create assignment(s)
          </button>
        </div>
      </form>
    </Modal>
  );
};

/** AT09: demande payante (coût EUR, durée, justification, centre de coût). */
const RequestDialog: React.FC<{ course: CatalogueItem; onClose: () => void }> = ({ course, onClose }) => {
  const session = useSession();
  const [justification, setJustification] = useState('');
  const [costCentre, setCostCentre] = useState('');
  const [cost, setCost] = useState<number>(course.CostEUR || 0);
  const [hours, setHours] = useState<number>(Number((course.DurationHours ?? 0).toFixed(2)));
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const req = await apiFetch<{ RequestID: string }>('/api/requests', session, {
        method: 'POST',
        body: JSON.stringify({
          employee_email: session.email,
          course_id: course.CourseID,
          cost_eur: Number(cost) || 0,
          duration_hours: Number(hours) || 0,
          justification,
          cost_centre: costCentre,
        }),
      });
      session.notify(`${req.RequestID} submitted — awaiting Manager approval`);
      session.triggerRefresh();
      onClose();
    } catch (err: any) {
      session.notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Training request — ${course.CourseID} ${course.Title}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3 text-xs">
        <div className="text-slate-600">
          Approval sequence: Manager → Training{Number(cost) > 0 ? ' → Finance (paid request)' : ' (free: no Finance step)'}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-slate-500">Cost (EUR) *</span>
            <input required type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(Number(e.target.value))} className={`${input} w-full`} />
          </label>
          <label className="space-y-1">
            <span className="text-slate-500">Duration (hours)</span>
            <input type="number" min={0} step="any" value={hours} onChange={(e) => setHours(Number(e.target.value))} className={`${input} w-full`} />
          </label>
        </div>
        <label className="space-y-1 block">
          <span className="text-slate-500">Justification *</span>
          <textarea required rows={3} value={justification} onChange={(e) => setJustification(e.target.value)} className={`${input} w-full`} />
        </label>
        <label className="space-y-1 block">
          <span className="text-slate-500">Cost centre (when available)</span>
          <input value={costCentre} onChange={(e) => setCostCentre(e.target.value)} className={input} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btn.secondary}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className={btn.primary}>
            Submit request
          </button>
        </div>
      </form>
    </Modal>
  );
};

/** AT10: suggestions IA ancrées dans le catalogue actif (aucune URL inventée). */
const AiSuggest: React.FC = () => {
  const session = useSession();
  const [query, setQuery] = useState('');
  const [freeOnly, setFreeOnly] = useState(false);
  const [res, setRes] = useState<CatalogueSuggestion | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      setRes(
        await apiFetch<CatalogueSuggestion>('/api/catalogue/ai-suggest', session, {
          method: 'POST',
          body: JSON.stringify({ query, max_results: 5, free_only: freeOnly }),
        })
      );
    } catch (err: any) {
      session.notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="AI-assisted course suggestions" icon={<Sparkles className="w-4 h-4 text-brand-700" />}>
      <form onSubmit={ask} className="flex flex-wrap items-center gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="What do you want to learn? (e.g. data protection, excel, leadership)"
          className={`${input} flex-1 min-w-[240px]`}
        />
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" checked={freeOnly} onChange={(e) => setFreeOnly(e.target.checked)} /> Free only
        </label>
        <button type="submit" disabled={busy} className={btn.primary}>
          {busy ? 'Thinking…' : 'Suggest'}
        </button>
      </form>
      {res && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-slate-700 whitespace-pre-wrap">{res.explanation}</p>
          <p className="text-[11px] text-slate-500">
            Grounded in: {res.grounded_source} • {res.llm_used ? 'LLM explanation' : 'deterministic explanation'}
          </p>
          {res.suggestions.length === 0 ? (
            <Empty>No matching active course.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {res.suggestions.map((s) => (
                <li key={s.CourseID} className="px-3 py-2 text-xs flex justify-between gap-2">
                  <div>
                    <span className="font-mono text-brand-700">{s.CourseID}</span> <b>{s.Title}</b>{' '}
                    <span className="text-slate-500">
                      • {s.Provider} • {fmtEur(s.CostEUR)}
                    </span>
                    {s.Reason && <div className="text-[11px] text-slate-500">{s.Reason}</div>}
                  </div>
                  {s.ExternalURL && (
                    <a href={s.ExternalURL} target="_blank" rel="noreferrer" className="text-slate-500 hover:text-brand-700 shrink-0">
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
};

export const CataloguePage: React.FC = () => {
  const session = useSession();
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [limit, setLimit] = useState(60);
  const [editing, setEditing] = useState<CourseForm | null>(null);
  const [assigning, setAssigning] = useState<CatalogueItem | null>(null);
  const [requesting, setRequesting] = useState<CatalogueItem | null>(null);

  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      apiFetch<{ items: CatalogueItem[]; categories: string[] }>('/api/catalogue', session, undefined, {
        q,
        category,
        include_inactive: includeInactive || undefined,
      })
        .then((res) => {
          if (!active) return;
          setItems(res.items);
          setCategories(res.categories);
        })
        .catch((e) => active && session.notify(e.message, 'error'));
    }, 200);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [q, category, includeInactive, session.role, session.isolated, session.refreshTick]);

  const selfEnrol = async (c: CatalogueItem) => {
    try {
      await apiFetch('/api/assignments', session, {
        method: 'POST',
        body: JSON.stringify({ employee_email: session.email, course_id: c.CourseID, assign_type: 'Voluntary' }),
      });
      session.notify(`Enrolled in ${c.CourseID} (voluntary, no approval needed)`);
      session.triggerRefresh();
    } catch (e: any) {
      session.notify(e.message, 'error');
    }
  };

  const deactivate = async (c: CatalogueItem) => {
    if (!window.confirm(`Deactivate ${c.CourseID}? New enrolments and assignments will be blocked; existing obligations stay in force.`)) return;
    try {
      await apiFetch(`/api/catalogue/${encodeURIComponent(c.CourseID)}/deactivate`, session, { method: 'POST' });
      session.notify(`${c.CourseID} deactivated`);
      session.triggerRefresh();
    } catch (e: any) {
      session.notify(e.message, 'error');
    }
  };

  const canAssign = session.role === 'Manager' || session.role === 'Training';

  return (
    <div className="space-y-6">
      <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search CourseID, title, description, provider…"
            className={`${input} w-full pl-9`}
          />
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)} className={input}>
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" checked={includeInactive} onChange={(e) => setIncludeInactive(e.target.checked)} />
          Show deactivated
        </label>
        <span className="text-xs text-slate-500">{items.length} course(s)</span>
        {session.role === 'Training' && (
          <button onClick={() => setEditing(blankCourse)} className={btn.primary}>
            <Plus className="w-3.5 h-3.5" /> New course
          </button>
        )}
      </div>

      {editing && (
        <Card title={editing.course_id ? `Edit ${editing.course_id}` : 'New catalogue course'} icon={<Pencil className="w-4 h-4 text-brand-700" />}>
          <CourseEditor key={editing.course_id || 'new'} initial={editing} categories={categories} onDone={() => setEditing(null)} />
        </Card>
      )}

      <AiSuggest />

      {items.length === 0 ? (
        <Empty>No course matches your search.</Empty>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {items.slice(0, limit).map((c) => (
            <div
              key={c.CourseID}
              className={`bg-white p-4 rounded-xl border flex flex-col justify-between gap-3 ${
                c.Active ? 'border-slate-200' : 'border-rose-200 bg-rose-50/40'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[11px] font-mono font-semibold text-brand-700">{c.CourseID}</span>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                    {c.Provider} • {fmtDuration(c.DurationHours)} • {fmtEur(c.CostEUR)}
                  </span>
                </div>
                <h4 className="text-sm font-bold text-slate-900 line-clamp-2">{c.Title}</h4>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                  {c.Category}
                  {c.Description ? ` — ${c.Description}` : ''}
                </p>
                {!c.Active && <p className="text-[11px] text-rose-700 mt-1 font-medium">Deactivated — no new enrolments</p>}
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                <a
                  href={c.ExternalURL}
                  target="_blank"
                  rel="noreferrer"
                  className="text-slate-500 hover:text-brand-700 inline-flex items-center gap-1"
                  title={c.URLProvenance}
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>

                <div className="flex flex-wrap gap-1.5">
                  {c.Active && session.role === 'Employee' && c.CostEUR === 0 && (
                    <button onClick={() => selfEnrol(c)} className={btn.success}>
                      Self-enrol
                    </button>
                  )}
                  {c.Active && session.role === 'Employee' && (
                    <button onClick={() => setRequesting(c)} className={c.CostEUR > 0 ? btn.primary : btn.secondary}>
                      {c.CostEUR > 0 ? `Request (${fmtEur(c.CostEUR)})` : 'Request funding'}
                    </button>
                  )}
                  {c.Active && canAssign && (
                    <button onClick={() => setAssigning(c)} className={btn.secondary}>
                      <UserPlus className="w-3 h-3" /> Assign / recommend
                    </button>
                  )}
                  {session.role === 'Training' && (
                    <button onClick={() => setEditing(toForm(c))} title="Edit course" className="p-1 text-slate-600 hover:bg-slate-100 rounded">
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {c.Active && session.role === 'Training' && (
                    <button onClick={() => deactivate(c)} title="Deactivate course" className="p-1 text-rose-600 hover:bg-rose-50 rounded">
                      <Ban className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {items.length > limit && (
        <button onClick={() => setLimit((n) => n + 60)} className={btn.secondary}>
          Show more ({items.length - limit} remaining)
        </button>
      )}

      {assigning && <AssignDialog course={assigning} onClose={() => setAssigning(null)} />}
      {requesting && <RequestDialog course={requesting} onClose={() => setRequesting(null)} />}
    </div>
  );
};
