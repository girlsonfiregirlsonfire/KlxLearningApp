import React, { useEffect, useMemo, useState } from 'react';
import { Award, BookOpen, UserSearch } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { Certification, LearningPathProgress, PersonItem } from '../types/api';
import { StatusBadge } from '../components/StatusBadge';
import { LearningPathCard, ProfileView } from '../components/ProfileView';
import { Card, Empty, Table, Th, btn, input } from '../components/ui';

const emptyCert = {
  name: '',
  issuer: '',
  obtained_date: '',
  expiration_date: '',
  role_relevant: true,
  evidence_ref: '',
  cost_eur: 0,
  replaces_cert_id: '',
};

/** AT08: enregistrement (Employee) avec preuve obligatoire et renouvellement explicitement lié. */
const CertificationForm: React.FC<{ myCerts: Certification[] }> = ({ myCerts }) => {
  const session = useSession();
  const [form, setForm] = useState(emptyCert);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const cert = await apiFetch<Certification>('/api/certifications', session, {
        method: 'POST',
        body: JSON.stringify({
          employee_email: session.email,
          ...form,
          expiration_date: form.expiration_date || null,
          cost_eur: Number(form.cost_eur) || 0,
        }),
      });
      // Section 2.8: une certification payante suit le workflow d'approbation standard.
      if (Number(form.cost_eur) > 0) {
        await apiFetch('/api/requests', session, {
          method: 'POST',
          body: JSON.stringify({
            employee_email: session.email,
            course_id: `CERT:${cert.CertificationID}`,
            cost_eur: Number(form.cost_eur),
            duration_hours: 0,
            justification: `Paid certification: ${form.name} (${form.issuer})`,
          }),
        });
        session.notify(`${cert.CertificationID} registered; paid certification request sent for approval`);
      } else {
        session.notify(`${cert.CertificationID} registered — pending Training validation`);
      }
      setForm(emptyCert);
      session.triggerRefresh();
    } catch (err: any) {
      session.notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Register a certification (AT08)" icon={<Award className="w-4 h-4 text-amber-600" />}>
      <form onSubmit={submit} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <label className="space-y-1">
          <span className="text-slate-500">Name *</span>
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={`${input} w-full`} />
        </label>
        <label className="space-y-1">
          <span className="text-slate-500">Issuer *</span>
          <input required value={form.issuer} onChange={(e) => setForm({ ...form, issuer: e.target.value })} className={`${input} w-full`} />
        </label>
        <label className="space-y-1">
          <span className="text-slate-500">Evidence reference * (any format)</span>
          <input
            required
            placeholder="evidence://my-certificate.pdf"
            value={form.evidence_ref}
            onChange={(e) => setForm({ ...form, evidence_ref: e.target.value })}
            className={`${input} w-full`}
          />
        </label>
        <label className="space-y-1">
          <span className="text-slate-500">Obtained on *</span>
          <input
            required
            type="date"
            value={form.obtained_date}
            onChange={(e) => setForm({ ...form, obtained_date: e.target.value })}
            className={`${input} w-full`}
          />
        </label>
        <label className="space-y-1">
          <span className="text-slate-500">Expires on</span>
          <input
            type="date"
            value={form.expiration_date}
            onChange={(e) => setForm({ ...form, expiration_date: e.target.value })}
            className={`${input} w-full`}
          />
        </label>
        <label className="space-y-1">
          <span className="text-slate-500">Cost (EUR) — paid certifications go through approval</span>
          <input
            type="number"
            min={0}
            step="0.01"
            value={form.cost_eur}
            onChange={(e) => setForm({ ...form, cost_eur: Number(e.target.value) })}
            className={`${input} w-full`}
          />
        </label>
        <label className="space-y-1">
          <span className="text-slate-500">Renewal of (optional)</span>
          <select
            value={form.replaces_cert_id}
            onChange={(e) => setForm({ ...form, replaces_cert_id: e.target.value })}
            className={`${input} w-full`}
          >
            <option value="">— not a renewal —</option>
            {myCerts.map((c) => (
              <option key={c.CertificationID} value={c.CertificationID}>
                {c.CertificationID} — {c.Name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-slate-700 sm:pt-5">
          <input
            type="checkbox"
            checked={form.role_relevant}
            onChange={(e) => setForm({ ...form, role_relevant: e.target.checked })}
          />
          Relevant to my role
        </label>
        <div className="sm:pt-4">
          <button type="submit" disabled={busy} className={`${btn.primary} w-full justify-center py-2`}>
            Register certification
          </button>
        </div>
      </form>
    </Card>
  );
};

/** AT08: file de validation Training (seuls les certificats validés et pertinents créent une obligation). */
const CertificationRegister: React.FC<{ certs: Certification[] }> = ({ certs }) => {
  const session = useSession();
  const [onlyPending, setOnlyPending] = useState(true);
  const shown = certs.filter((c) => !onlyPending || c.ValidationState === 'Pending');

  const decide = async (certId: string, state: 'Validated' | 'Rejected') => {
    try {
      await apiFetch('/api/certifications/validate', session, {
        method: 'POST',
        body: JSON.stringify({ cert_id: certId, validation_state: state }),
      });
      session.notify(`${certId} ${state.toLowerCase()}`);
      session.triggerRefresh();
    } catch (e: any) {
      session.notify(e.message, 'error');
    }
  };

  return (
    <Card
      title={`Certifications in scope (${shown.length})`}
      icon={<Award className="w-4 h-4 text-amber-600" />}
      actions={
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} />
          Pending only
        </label>
      }
    >
      {shown.length === 0 ? (
        <Empty>No certifications.</Empty>
      ) : (
        <Table
          maxH="max-h-96"
          head={
            <>
              <Th>ID</Th>
              <Th>Employee</Th>
              <Th>Certification</Th>
              <Th>Obtained / Expires</Th>
              <Th>Role-relevant</Th>
              <Th>Evidence</Th>
              <Th>State</Th>
              {session.role === 'Training' && <Th right>Validation</Th>}
            </>
          }
        >
          {shown.map((c) => (
            <tr key={c.CertificationID}>
              <td className="py-1.5 px-3 font-mono">
                {c.CertificationID}
                {c.ReplacesCertificationID && (
                  <div className="text-[10px] text-slate-500">renews {c.ReplacesCertificationID}</div>
                )}
              </td>
              <td className="py-1.5 px-3">{c.EmployeeEmail}</td>
              <td className="py-1.5 px-3">
                {c.Name} <span className="text-slate-500">— {c.Issuer}</span>
              </td>
              <td className="py-1.5 px-3">
                {c.ObtainedDate || '—'} / {c.ExpirationDate || 'never'}
              </td>
              <td className="py-1.5 px-3">{c.RoleRelevant ? 'Yes' : 'No'}</td>
              <td className="py-1.5 px-3 text-slate-500 font-mono text-[11px]">{c.EvidenceReference}</td>
              <td className="py-1.5 px-3">
                <StatusBadge status={c.ValidationState} />
              </td>
              {session.role === 'Training' && (
                <td className="py-1.5 px-3 text-right whitespace-nowrap space-x-1">
                  {c.ValidationState === 'Pending' && (
                    <>
                      <button onClick={() => decide(c.CertificationID, 'Validated')} className={btn.success}>
                        Validate
                      </button>
                      <button onClick={() => decide(c.CertificationID, 'Rejected')} className={btn.danger}>
                        Reject
                      </button>
                    </>
                  )}
                </td>
              )}
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
};

export const MyLearningPage: React.FC = () => {
  const session = useSession();
  const [certs, setCerts] = useState<Certification[]>([]);
  const [paths, setPaths] = useState<LearningPathProgress[]>([]);
  const [people, setPeople] = useState<PersonItem[]>([]);
  const [selected, setSelected] = useState('');
  const [lookup, setLookup] = useState('');

  useEffect(() => {
    setSelected('');
    setLookup('');
  }, [session.role]);

  useEffect(() => {
    let active = true;
    const reqs: Promise<any>[] = [
      apiFetch<{ items: Certification[] }>('/api/certifications', session),
      apiFetch<{ items: LearningPathProgress[] }>('/api/learning-paths', session),
    ];
    if (session.role === 'Manager') reqs.push(apiFetch<{ items: PersonItem[] }>('/api/people', session));
    Promise.all(reqs)
      .then(([c, lp, ppl]) => {
        if (!active) return;
        setCerts(c.items);
        setPaths(lp.items);
        setPeople(ppl?.items ?? []);
      })
      .catch((e) => active && session.notify(e.message, 'error'));
    return () => {
      active = false;
    };
  }, [session.role, session.isolated, session.refreshTick]);

  const pathSummary = useMemo(() => {
    const by: Record<string, number> = {};
    paths.forEach((p) => (by[p.status] = (by[p.status] || 0) + 1));
    return by;
  }, [paths]);

  if (session.role === 'Employee') {
    return (
      <div className="space-y-6">
        <ProfileView />
        <CertificationForm myCerts={certs} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card title="Open an employee learning profile" icon={<UserSearch className="w-4 h-4 text-indigo-600" />}>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setSelected(lookup.trim().toLowerCase());
          }}
        >
          {session.role === 'Manager' ? (
            <select value={lookup} onChange={(e) => setLookup(e.target.value)} className={`${input} w-80`}>
              <option value="">— select a direct report —</option>
              {people.map((p) => (
                <option key={p.person_id} value={p.email}>
                  {p.full_name} ({p.status})
                </option>
              ))}
            </select>
          ) : (
            <input
              value={lookup}
              onChange={(e) => setLookup(e.target.value)}
              placeholder="employee email (e.g. adriana.esteves.00279@example.invalid)"
              className={`${input} w-96`}
            />
          )}
          <button type="submit" className={btn.primary} disabled={!lookup.trim()}>
            Open profile
          </button>
          {selected && (
            <button type="button" className={btn.secondary} onClick={() => setSelected('')}>
              Close
            </button>
          )}
        </form>
        <p className="text-[11px] text-slate-500 mt-2">
          Access is enforced by the API: a Manager is denied any employee outside their direct reports.
        </p>
      </Card>

      {selected && <ProfileView targetEmail={selected} />}

      <CertificationRegister certs={certs} />

      <Card
        title={`Learning paths in scope (${paths.length})`}
        icon={<BookOpen className="w-4 h-4 text-indigo-600" />}
        actions={
          <div className="flex gap-1.5">
            {Object.entries(pathSummary).map(([k, v]) => (
              <span key={k} className="text-[11px] text-slate-600">
                <StatusBadge status={k} /> {v}
              </span>
            ))}
          </div>
        }
      >
        {paths.length === 0 ? (
          <Empty>No learning path assignments in current scope.</Empty>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {paths.map((lp) => (
              <LearningPathCard key={lp.path_assignment_id} lp={lp} showEmployee />
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};
