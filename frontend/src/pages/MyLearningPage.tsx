import React, { useEffect, useState } from 'react';
import { Award, BookOpen, KeyRound, CheckSquare } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { PersonItem } from '../types/api';
import { StatusBadge } from '../components/StatusBadge';

export const MyLearningPage: React.FC = () => {
  const session = useSession();
  const [people, setPeople] = useState<PersonItem[]>([]);
  const [paths, setPaths] = useState<any[]>([]);
  const [certForm, setCertForm] = useState({
    name: '',
    issuer: '',
    obtained_date: '2026-12-01',
    expiration_date: '2028-12-01',
    role_relevant: true,
    evidence_ref: 'evidence://cert-proof.pdf',
    cost_eur: 0,
    replaces_cert_id: '',
  });
  const [valCertId, setValCertId] = useState('');

  useEffect(() => {
    Promise.all([
      apiFetch('/api/people', session),
      apiFetch('/api/learning-paths', session),
    ])
      .then(([pRes, lpRes]) => {
        setPeople(pRes.items || []);
        setPaths(lpRes.items || []);
      })
      .catch(console.error);
  }, [session.role, session.email, session.isolated, session.refreshTick]);

  const currentProfile = people[0];

  const handleAcceptRecommendations = async (assignmentId?: string) => {
    try {
      await apiFetch('/api/assignments/accept-recommendations', session, {
        method: 'POST',
        body: JSON.stringify({
          employee_email: session.email,
          assignment_id: assignmentId || null,
        }),
      });
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const handleRegisterCert = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/certifications', session, {
        method: 'POST',
        body: JSON.stringify({
          employee_email: session.email,
          ...certForm,
          cost_eur: Number(certForm.cost_eur),
        }),
      });
      setCertForm({ ...certForm, name: '', issuer: '', replaces_cert_id: '' });
      alert('Certification registered!');
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const handleValidateCert = async (state: 'Validated' | 'Rejected') => {
    if (!valCertId.trim()) return;
    try {
      await apiFetch('/api/certifications/validate', session, {
        method: 'POST',
        body: JSON.stringify({ cert_id: valCertId.trim(), validation_state: state }),
      });
      setValCertId('');
      alert(`Certification marked as ${state}`);
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  return (
    <div className="space-y-6">
      {/* Learning Paths (AT17) */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-indigo-600" />
          <h3 className="text-sm font-bold text-slate-900">Learning Paths Progress (AT17)</h3>
        </div>
        {paths.length === 0 ? (
          <p className="text-xs text-slate-500">No learning path assignments in current scope.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {paths.map((lp: any, idx: number) => (
              <div key={idx} className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
                <div className="flex justify-between items-start">
                  <div>
                    <div className="text-xs font-bold text-slate-900">{lp.path_name || lp.PathID}</div>
                    <div className="text-[11px] text-slate-500">{lp.employee_email}</div>
                  </div>
                  <StatusBadge status={lp.status} />
                </div>
                <div className="w-full bg-slate-200 rounded-full h-2">
                  <div
                    className="bg-indigo-600 h-2 rounded-full"
                    style={{ width: `${typeof lp.progress_pct === 'number' ? lp.progress_pct : 0}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>
                    Mandatory completed: {lp.completed_mandatory ?? 0} / {lp.total_mandatory ?? 0}
                  </span>
                  <span className="font-semibold">
                    {lp.progress_pct !== null && lp.progress_pct !== undefined ? `${lp.progress_pct}%` : 'N/A'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Assignments & Recommendations (AT01) */}
      {currentProfile && (
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CheckSquare className="w-4 h-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Assignments & Recommendations ({currentProfile.full_name})
              </h3>
            </div>
            {session.role === 'Employee' && (
              <button
                onClick={() => handleAcceptRecommendations()}
                className="text-xs bg-indigo-600 text-white px-3 py-1.5 rounded-lg hover:bg-indigo-700 font-medium"
              >
                Accept All Recommendations
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-3">CourseID</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3">Target Date</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(currentProfile.assignments || []).map((a: any, i: number) => (
                  <tr key={i}>
                    <td className="py-2 px-3 font-medium">{a.CourseID}</td>
                    <td className="py-2 px-3">{a.AssignmentType}</td>
                    <td className="py-2 px-3">{a.TargetDate || '—'}</td>
                    <td className="py-2 px-3">
                      <StatusBadge status={a.Status || 'Assigned'} />
                    </td>
                    <td className="py-2 px-3 text-right">
                      {a.AssignmentType === 'Recommended' && a.Status !== 'Accepted' && session.role === 'Employee' && (
                        <button
                          onClick={() => handleAcceptRecommendations(a.AssignmentID)}
                          className="px-2.5 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded hover:bg-indigo-100"
                        >
                          Accept
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Platform Access (AT11) */}
      {currentProfile && currentProfile.platform_access && (
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">External Platform Access & Associations (AT11)</h3>
          </div>
          <pre className="bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs overflow-x-auto">
            {JSON.stringify(currentProfile.platform_access, null, 2)}
          </pre>
        </div>
      )}

      {/* Certifications Registration & Validation (AT08) */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div className="flex items-center gap-2">
          <Award className="w-4 h-4 text-amber-600" />
          <h3 className="text-sm font-bold text-slate-900">Certifications Management (AT08)</h3>
        </div>

        {session.role === 'Training' && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-amber-900">Training Validation:</span>
            <input
              type="text"
              value={valCertId}
              onChange={(e) => setValCertId(e.target.value)}
              placeholder="Certification ID (e.g. CERT-0061)"
              className="text-xs border border-amber-300 bg-white rounded px-2.5 py-1.5"
            />
            <button
              onClick={() => handleValidateCert('Validated')}
              className="text-xs bg-emerald-600 text-white px-3 py-1.5 rounded font-medium hover:bg-emerald-700"
            >
              Validate
            </button>
            <button
              onClick={() => handleValidateCert('Rejected')}
              className="text-xs bg-rose-600 text-white px-3 py-1.5 rounded font-medium hover:bg-rose-700"
            >
              Reject
            </button>
          </div>
        )}

        <form onSubmit={handleRegisterCert} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <input
            required
            placeholder="Certification Name"
            value={certForm.name}
            onChange={(e) => setCertForm({ ...certForm, name: e.target.value })}
            className="border border-slate-200 rounded-lg px-3 py-2"
          />
          <input
            required
            placeholder="Issuer (e.g. AWS, PMI)"
            value={certForm.issuer}
            onChange={(e) => setCertForm({ ...certForm, issuer: e.target.value })}
            className="border border-slate-200 rounded-lg px-3 py-2"
          />
          <input
            required
            placeholder="Evidence Ref (evidence://...)"
            value={certForm.evidence_ref}
            onChange={(e) => setCertForm({ ...certForm, evidence_ref: e.target.value })}
            className="border border-slate-200 rounded-lg px-3 py-2"
          />
          <input
            type="date"
            value={certForm.obtained_date}
            onChange={(e) => setCertForm({ ...certForm, obtained_date: e.target.value })}
            className="border border-slate-200 rounded-lg px-3 py-2"
          />
          <input
            type="date"
            value={certForm.expiration_date}
            onChange={(e) => setCertForm({ ...certForm, expiration_date: e.target.value })}
            className="border border-slate-200 rounded-lg px-3 py-2"
          />
          <input
            placeholder="Replaces Cert ID (optional renewal)"
            value={certForm.replaces_cert_id}
            onChange={(e) => setCertForm({ ...certForm, replaces_cert_id: e.target.value })}
            className="border border-slate-200 rounded-lg px-3 py-2"
          />
          <label className="flex items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={certForm.role_relevant}
              onChange={(e) => setCertForm({ ...certForm, role_relevant: e.target.checked })}
            />
            Role Relevant
          </label>
          <button
            type="submit"
            className="sm:col-span-2 bg-indigo-600 text-white py-2 px-4 rounded-lg font-medium hover:bg-indigo-700"
          >
            Register Certification
          </button>
        </form>
      </div>
    </div>
  );
};
