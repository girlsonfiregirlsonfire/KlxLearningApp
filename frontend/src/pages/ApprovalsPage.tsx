import React, { useEffect, useState } from 'react';
import { Check, X, UserCog } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { TrainingRequestItem } from '../types/api';
import { StatusBadge } from '../components/StatusBadge';

export const ApprovalsPage: React.FC = () => {
  const session = useSession();
  const [requests, setRequests] = useState<TrainingRequestItem[]>([]);
  const [stageRole, setStageRole] = useState('Finance');
  const [approverEmail, setApproverEmail] = useState('pedro.almeida.luar.00030@example.invalid');

  const loadRequests = () => {
    apiFetch('/api/requests', session)
      .then((res) => setRequests(res.items || []))
      .catch(console.error);
  };

  useEffect(() => {
    loadRequests();
  }, [session.role, session.email, session.isolated, session.refreshTick]);

  const handleDecision = async (requestId: string, decision: 'Approved' | 'Rejected') => {
    try {
      await apiFetch('/api/requests/decide', session, {
        method: 'POST',
        body: JSON.stringify({ request_id: requestId, decision }),
      });
      loadRequests();
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const handleSetApprover = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/approvers', session, {
        method: 'POST',
        body: JSON.stringify({ stage_role: stageRole, approver_email: approverEmail }),
      });
      alert(`Approver updated for stage ${stageRole}`);
    } catch (e: any) {
      alert(e.message);
    }
  };

  return (
    <div className="space-y-6">
      {session.role === 'Training' && (
        <form onSubmit={handleSetApprover} className="bg-white p-4 rounded-xl border border-slate-200 flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-slate-800">
            <UserCog className="w-4 h-4 text-indigo-600" />
            Configure Approver Identity (AT09):
          </div>
          <select
            value={stageRole}
            onChange={(e) => setStageRole(e.target.value)}
            className="border border-slate-200 rounded-lg px-2.5 py-1.5"
          >
            <option value="Manager">Manager</option>
            <option value="Training">Training</option>
            <option value="Finance">Finance</option>
          </select>
          <input
            type="email"
            required
            value={approverEmail}
            onChange={(e) => setApproverEmail(e.target.value)}
            className="border border-slate-200 rounded-lg px-3 py-1.5 w-72"
          />
          <button type="submit" className="bg-indigo-600 text-white px-3 py-1.5 rounded-lg font-medium hover:bg-indigo-700">
            Save Approver
          </button>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            Training Budget Requests ({requests.length}) — Sequence: Manager → Training → Finance
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <th className="py-2.5 px-4">RequestID</th>
                <th className="py-2.5 px-4">Employee</th>
                <th className="py-2.5 px-4">Course</th>
                <th className="py-2.5 px-4">Cost (EUR)</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Current Stage</th>
                <th className="py-2.5 px-4 text-right">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {requests.map((r) => {
                const canAct = r.Status === 'Pending' && r.current_stage === session.role;
                return (
                  <tr key={r.RequestID} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono font-semibold">{r.RequestID}</td>
                    <td className="py-2.5 px-4">{r.EmployeeEmail}</td>
                    <td className="py-2.5 px-4">{r.CourseID}</td>
                    <td className="py-2.5 px-4 font-semibold">€{r.CostEUR}</td>
                    <td className="py-2.5 px-4">
                      <StatusBadge status={r.Status} />
                    </td>
                    <td className="py-2.5 px-4 font-medium text-indigo-700">
                      {r.current_stage || 'Completed'}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {canAct ? (
                        <div className="inline-flex gap-1.5">
                          <button
                            onClick={() => handleDecision(r.RequestID, 'Approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 text-white rounded hover:bg-emerald-700"
                          >
                            <Check className="w-3 h-3" /> Approve
                          </button>
                          <button
                            onClick={() => handleDecision(r.RequestID, 'Rejected')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-600 text-white rounded hover:bg-rose-700"
                          >
                            <X className="w-3 h-3" /> Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
