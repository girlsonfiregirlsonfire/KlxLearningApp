import React, { useEffect, useState } from 'react';
import { Award, BellRing, BookOpen, CheckSquare, History, KeyRound, ListChecks } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { LearningPathProgress, PersonProfile } from '../types/api';
import { StatusBadge } from './StatusBadge';
import { Card, Empty, ErrorBox, Table, Th, btn, fmtHours, fmtRate } from './ui';

export const LearningPathCard: React.FC<{ lp: LearningPathProgress; showEmployee?: boolean }> = ({ lp, showEmployee }) => {
  const pct = typeof lp.progress_percent === 'number' ? lp.progress_percent : 0;
  return (
    <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
      <div className="flex justify-between items-start gap-2">
        <div>
          <div className="text-xs font-bold text-slate-900">{lp.path_name}</div>
          {showEmployee && <div className="text-[11px] text-slate-500">{lp.employee_email}</div>}
        </div>
        <StatusBadge status={lp.status} />
      </div>
      <div className="w-full bg-slate-200 rounded-full h-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="bg-indigo-600 h-2 rounded-full" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex justify-between text-[11px] text-slate-600">
        <span>
          {lp.error
            ? lp.error
            : `Mandatory modules completed: ${lp.mandatory_completed ?? 0} / ${lp.mandatory_total ?? 0}`}
        </span>
        <span className="font-semibold">{fmtRate(lp.progress_percent)}</span>
      </div>
      {lp.modules && lp.modules.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {lp.modules.map((m) => (
            <span
              key={m.module_id}
              title={`${m.course_id} — ${m.mandatory ? 'mandatory' : 'optional'} — ${m.evidence_count} evidence record(s)`}
              className={`text-[10px] px-1.5 py-0.5 rounded border ${
                m.completed ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-white border-slate-200 text-slate-500'
              } ${m.mandatory ? 'font-semibold' : 'italic'}`}
            >
              {m.module_id}
              {m.completed ? ' ✓' : ''}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

/**
 * Profil individuel (AT07): formations, recommandations, obligations, certifications, accès plateformes et historique.
 * targetEmail absent => profil de la session Employee.
 */
export const ProfileView: React.FC<{ targetEmail?: string }> = ({ targetEmail }) => {
  const session = useSession();
  const [profile, setProfile] = useState<PersonProfile | null>(null);
  const [error, setError] = useState('');
  const [historyLimit, setHistoryLimit] = useState(15);

  useEffect(() => {
    let active = true;
    setError('');
    apiFetch<PersonProfile>('/api/people/profile', session, undefined, { target_email: targetEmail })
      .then((p) => active && setProfile(p))
      .catch((e) => {
        if (!active) return;
        setProfile(null);
        setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [targetEmail, session.role, session.isolated, session.refreshTick]);

  const isOwnProfile = session.role === 'Employee';

  const acceptRecommendations = async (assignmentId?: string) => {
    try {
      const res = await apiFetch<{ accepted: unknown[] }>('/api/assignments/accept-recommendations', session, {
        method: 'POST',
        body: JSON.stringify({ employee_email: profile!.email, assignment_id: assignmentId ?? null }),
      });
      session.notify(`${res.accepted.length} recommendation(s) accepted`);
      session.triggerRefresh();
    } catch (e: any) {
      session.notify(e.message, 'error');
    }
  };

  const sendReminder = async () => {
    try {
      await apiFetch('/api/reminders', session, {
        method: 'POST',
        body: JSON.stringify({ direct_report_email: profile!.email }),
      });
      session.notify(`Reminder sent to ${profile!.full_name} (audited)`);
      session.triggerRefresh();
    } catch (e: any) {
      session.notify(e.message, 'error');
    }
  };

  if (error) return <ErrorBox message={error} />;
  if (!profile) return <Empty>Loading profile…</Empty>;

  const recommendations = profile.assignments.filter((a) => a.Type === 'Recommended');
  const pendingRecs = recommendations.filter((a) => a.Status === 'Recommended');

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-base font-bold text-slate-900">{profile.full_name}</div>
          <div className="text-xs text-slate-500">
            {profile.email} • {profile.job_title || 'No job title'} • BU: {profile.primary_bu || 'Unknown'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <StatusBadge status={profile.status} />
          <span className="text-slate-600">
            Obligations: <b>{profile.obligations_total}</b> (
            <span className="text-emerald-700">{profile.obligations_compliant} compliant</span> /{' '}
            <span className="text-amber-700">{profile.obligations_at_risk} at risk</span> /{' '}
            <span className="text-rose-700">{profile.obligations_non_compliant} non-compliant</span>)
          </span>
          {profile.next_deadline && <span className="text-slate-600">Next deadline: <b>{profile.next_deadline}</b></span>}
          {session.role === 'Manager' && (
            <button onClick={sendReminder} className={btn.secondary}>
              <BellRing className="w-3.5 h-3.5 text-amber-600" /> Send reminder
            </button>
          )}
        </div>
      </div>

      <Card title={`Mandatory obligations (${profile.obligations.length})`} icon={<ListChecks className="w-4 h-4 text-rose-600" />}>
        {profile.obligations.length === 0 ? (
          <Empty>No obligations: status is Not Applicable when eligibility is known.</Empty>
        ) : (
          <Table
            maxH="max-h-80"
            head={
              <>
                <Th>Course / Certification</Th>
                <Th>Source</Th>
                <Th>Target date</Th>
                <Th>Training status</Th>
                <Th>Compliance</Th>
                <Th>Completed on</Th>
              </>
            }
          >
            {profile.obligations.map((o) => (
              <tr key={o.obligation_id}>
                <td className="py-1.5 px-3">
                  <div className="font-medium text-slate-900">{o.title || o.course_or_cert_id}</div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    {o.kind} • {o.course_or_cert_id}
                  </div>
                </td>
                <td className="py-1.5 px-3 text-slate-600">{o.source}</td>
                <td className="py-1.5 px-3">{o.target_date || '—'}</td>
                <td className="py-1.5 px-3">
                  <StatusBadge status={o.training_status} />
                </td>
                <td className="py-1.5 px-3">
                  <StatusBadge status={o.compliance_status} />
                </td>
                <td className="py-1.5 px-3">
                  {o.completion_date || '—'}
                  {o.late_completion && <span className="ml-1 text-[10px] text-amber-700">(late)</span>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card
        title={`Assignments & recommendations (${profile.assignments.length})`}
        icon={<CheckSquare className="w-4 h-4 text-emerald-600" />}
        actions={
          isOwnProfile &&
          pendingRecs.length > 0 && (
            <button onClick={() => acceptRecommendations()} className={btn.primary}>
              Accept all {pendingRecs.length} recommendation(s)
            </button>
          )
        }
      >
        <p className="text-[11px] text-slate-500 mb-2">
          Recommendations and voluntary enrolments stay visible but never create compliance obligations.
        </p>
        {profile.assignments.length === 0 ? (
          <Empty>No assignments.</Empty>
        ) : (
          <Table
            maxH="max-h-72"
            head={
              <>
                <Th>Course</Th>
                <Th>Type</Th>
                <Th>Assigned</Th>
                <Th>Target date</Th>
                <Th>Status</Th>
                <Th>Provenance</Th>
                <Th right>Action</Th>
              </>
            }
          >
            {profile.assignments.map((a) => (
              <tr key={a.AssignmentID}>
                <td className="py-1.5 px-3">
                  <div className="font-medium">{a.Title || a.CourseID}</div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    {a.AssignmentID} • {a.CourseID}
                  </div>
                </td>
                <td className="py-1.5 px-3">{a.Type}</td>
                <td className="py-1.5 px-3">{a.AssignedDate || '—'}</td>
                <td className="py-1.5 px-3">{a.TargetDate || '—'}</td>
                <td className="py-1.5 px-3">
                  <StatusBadge status={a.Status} />
                </td>
                <td className="py-1.5 px-3 text-slate-500">{a.Provenance}</td>
                <td className="py-1.5 px-3 text-right">
                  {isOwnProfile && a.Type === 'Recommended' && a.Status === 'Recommended' && (
                    <button onClick={() => acceptRecommendations(a.AssignmentID)} className={btn.secondary}>
                      Accept
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="Certifications" icon={<Award className="w-4 h-4 text-amber-600" />}>
          {profile.certifications.length === 0 ? (
            <Empty>No certifications registered.</Empty>
          ) : (
            <div className="space-y-2">
              {profile.certifications.map((c) => (
                <div key={c.CertificationID} className="p-2.5 rounded-lg border border-slate-200 text-xs flex justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {c.Name} <span className="font-normal text-slate-500">— {c.Issuer}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {c.CertificationID} • obtained {c.ObtainedDate || '—'} • expires {c.ExpirationDate || 'never'} •{' '}
                      {c.RoleRelevant ? 'role-relevant' : 'not role-relevant'}
                      {c.ReplacesCertificationID && ` • renews ${c.ReplacesCertificationID}`}
                    </div>
                  </div>
                  <StatusBadge status={c.ValidationState} />
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Platform access (AT11)" icon={<KeyRound className="w-4 h-4 text-sky-600" />}>
          <p className="text-[11px] text-slate-500 mb-2">
            Activity association is shown separately from entitlement. Missing entitlement data stays Unknown.
          </p>
          <Table
            head={
              <>
                <Th>Provider</Th>
                <Th>Activity association</Th>
                <Th>Entitlement</Th>
                <Th>Renewal</Th>
              </>
            }
          >
            {profile.platform_access.map((p) => (
              <tr key={p.provider}>
                <td className="py-1.5 px-3 font-medium">{p.provider}</td>
                <td className="py-1.5 px-3">{p.activity_association ? 'Yes (activity evidence)' : 'No'}</td>
                <td className="py-1.5 px-3">
                  <StatusBadge status={p.entitlement_state} />
                </td>
                <td className="py-1.5 px-3">{p.renewal_date || '—'}</td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>

      {profile.learning_paths.length > 0 && (
        <Card title="Learning paths (AT17)" icon={<BookOpen className="w-4 h-4 text-indigo-600" />}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {profile.learning_paths.map((lp) => (
              <LearningPathCard key={lp.path_assignment_id} lp={lp} />
            ))}
          </div>
        </Card>
      )}

      <Card title={`Learning history (${profile.history.length})`} icon={<History className="w-4 h-4 text-slate-600" />}>
        {profile.history.length === 0 ? (
          <Empty>No recorded learning activity.</Empty>
        ) : (
          <>
            <Table
              head={
                <>
                  <Th>Activity date</Th>
                  <Th>Provider</Th>
                  <Th>Course</Th>
                  <Th>Progress</Th>
                  <Th>Observed hours</Th>
                  <Th>Completed</Th>
                  <Th>Source row</Th>
                </>
              }
            >
              {profile.history.slice(0, historyLimit).map((h, i) => (
                <tr key={`${h.source}-${i}`}>
                  <td className="py-1.5 px-3">{h.activity_date || '—'}</td>
                  <td className="py-1.5 px-3">{h.provider}</td>
                  <td className="py-1.5 px-3">
                    <div>{h.title || h.course_id || h.provider_content_id}</div>
                    <div className="text-[11px] text-slate-500 font-mono">{h.course_id || h.provider_content_id}</div>
                  </td>
                  <td className="py-1.5 px-3">{h.progress_percent ?? '—'}{typeof h.progress_percent === 'number' ? '%' : ''}</td>
                  <td className="py-1.5 px-3">{fmtHours(h.observed_hours)}</td>
                  <td className="py-1.5 px-3">{h.is_completed ? h.completion_date || 'Yes' : 'No'}</td>
                  <td className="py-1.5 px-3 text-[11px] text-slate-500 font-mono">{h.source}</td>
                </tr>
              ))}
            </Table>
            {profile.history.length > historyLimit && (
              <button onClick={() => setHistoryLimit((n) => n + 30)} className={`${btn.secondary} mt-2`}>
                Show more
              </button>
            )}
          </>
        )}
      </Card>
    </div>
  );
};
