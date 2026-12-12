import React, { useEffect, useMemo, useState } from 'react';
import { Check, UserCog, X } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { TrainingRequestItem } from '../types/api';
import { StatusBadge } from '../components/StatusBadge';
import { Card, Empty, Table, Th, btn, fmtEur, input } from '../components/ui';

/** Affiche la séquence fixe Manager → Training → (Finance si payant) avec la décision de chaque étape. */
const StageTrail: React.FC<{ r: TrainingRequestItem }> = ({ r }) => (
  <div className="flex flex-wrap items-center gap-1">
    {r.applicable_stages.map((stage, i) => {
      const decision = r.approvals.find((a) => a.Role === stage);
      const isCurrent = r.current_stage === stage;
      const cls = decision
        ? decision.Decision === 'Approved'
          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
          : 'bg-rose-50 border-rose-200 text-rose-800'
        : isCurrent
        ? 'bg-amber-50 border-amber-300 text-amber-900 font-semibold'
        : 'bg-white border-slate-200 text-slate-400';
      return (
        <React.Fragment key={stage}>
          {i > 0 && <span className="text-slate-300">→</span>}
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded border ${cls}`}
            title={decision ? `${decision.Decision} on ${decision.DecisionDate} (${decision.Provenance})` : isCurrent ? 'Awaiting decision' : 'Not reached'}
          >
            {stage}
            {decision ? (decision.Decision === 'Approved' ? ' ✓' : ' ✗') : ''}
          </span>
        </React.Fragment>
      );
    })}
  </div>
);

export const ApprovalsPage: React.FC = () => {
  const session = useSession();
  const [requests, setRequests] = useState<TrainingRequestItem[]>([]);
  const [approvers, setApprovers] = useState<Record<string, string>>({});
  const [stateFilter, setStateFilter] = useState<string>('');
  const [onlyMine, setOnlyMine] = useState(true);
  const [stageRole, setStageRole] = useState('Finance');
  const [approverEmail, setApproverEmail] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch<{ items: TrainingRequestItem[]; approvers: Record<string, string> }>('/api/requests', session)
      .then((res) => {
        if (!active) return;
        setRequests(res.items);
        setApprovers(res.approvers);
      })
      .catch((e) => active && session.notify(e.message, 'error'));
    return () => {
      active = false;
    };
  }, [session.role, session.isolated, session.refreshTick]);

  const canDecide = session.role === 'Manager' || session.role === 'Training' || session.role === 'Finance';

  const shown = useMemo(
    () =>
      requests.filter(
        (r) => (!stateFilter || r.State === stateFilter) && (!canDecide || !onlyMine || r.can_act)
      ),
    [requests, stateFilter, onlyMine, canDecide]
  );
  const awaitingMe = requests.filter((r) => r.can_act).length;

  const decide = async (requestId: string, decision: 'Approved' | 'Rejected') => {
    try {
      const res = await apiFetch<TrainingRequestItem>('/api/requests/decide', session, {
        method: 'POST',
        body: JSON.stringify({ request_id: requestId, decision }),
      });
      session.notify(`${requestId}: ${decision.toLowerCase()} — request is now ${res.State}`);
      session.triggerRefresh();
    } catch (e: any) {
      session.notify(e.message, 'error');
    }
  };

  const saveApprover = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ approvers: Record<string, string> }>('/api/approvers', session, {
        method: 'POST',
        body: JSON.stringify({ stage_role: stageRole, approver_email: approverEmail }),
      });
      setApprovers(res.approvers);
      setApproverEmail('');
      session.notify(`${stageRole} approver set to ${res.approvers[stageRole]}`);
    } catch (err: any) {
      session.notify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      <Card title="Approver identities" icon={<UserCog className="w-4 h-4 text-indigo-600" />}>
        <div className="flex flex-wrap gap-3 text-xs mb-3">
          <span className="px-2 py-1 rounded bg-slate-100">
            Manager stage: <b>the requester's direct HR manager</b>
          </span>
          {['Training', 'Finance'].map((r) => (
            <span key={r} className="px-2 py-1 rounded bg-slate-100">
              {r} stage: <b>{approvers[r] || '—'}</b>
            </span>
          ))}
        </div>
        {session.role === 'Training' ? (
          <form onSubmit={saveApprover} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-600">Only Training can configure approvers:</span>
            <select value={stageRole} onChange={(e) => setStageRole(e.target.value)} className={input}>
              <option>Training</option>
              <option>Finance</option>
            </select>
            <input
              type="email"
              required
              placeholder="approver email"
              value={approverEmail}
              onChange={(e) => setApproverEmail(e.target.value)}
              className={`${input} w-72`}
            />
            <button type="submit" className={btn.primary}>
              Save approver
            </button>
          </form>
        ) : (
          <p className="text-[11px] text-slate-500">Fixed sequence: Manager → Training → Finance (Finance only for paid requests).</p>
        )}
      </Card>

      <Card
        title={
          session.role === 'Employee'
            ? `My training requests (${shown.length})`
            : session.role === 'Finance'
            ? `Paid training requests (${shown.length})`
            : `Training requests (${shown.length})`
        }
        actions={
          <>
            {canDecide && (
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
                Awaiting my decision ({awaitingMe})
              </label>
            )}
            <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} className={input}>
              <option value="">All states</option>
              <option>Pending</option>
              <option>Approved</option>
              <option>Rejected</option>
            </select>
          </>
        }
      >
        {shown.length === 0 ? (
          <Empty>{canDecide && onlyMine ? 'Nothing is awaiting your decision.' : 'No requests.'}</Empty>
        ) : (
          <Table
            maxH="max-h-[60vh]"
            head={
              <>
                <Th>Request</Th>
                <Th>Employee</Th>
                <Th>Course</Th>
                <Th right>Cost</Th>
                <Th>Justification</Th>
                <Th>State</Th>
                <Th>Approval trail</Th>
                {canDecide && <Th right>Decision</Th>}
              </>
            }
          >
            {shown.map((r) => (
              <tr key={r.RequestID} className="hover:bg-slate-50 align-top">
                <td className="py-2 px-3">
                  <div className="font-mono font-semibold">{r.RequestID}</div>
                  <div className="text-[11px] text-slate-500">{r.RequestDate}</div>
                </td>
                <td className="py-2 px-3">{r.EmployeeEmail}</td>
                <td className="py-2 px-3">
                  <div>{r.CourseTitle || r.CourseID}</div>
                  <div className="text-[11px] text-slate-500 font-mono">{r.CourseID}</div>
                </td>
                <td className="py-2 px-3 text-right font-semibold tabular-nums">{fmtEur(r.CostEUR)}</td>
                <td className="py-2 px-3 text-slate-600 max-w-[220px]">
                  <div className="line-clamp-2" title={r.Justification}>
                    {r.Justification || '—'}
                  </div>
                  {r.CostCentre && <div className="text-[11px] text-slate-400">CC {r.CostCentre}</div>}
                </td>
                <td className="py-2 px-3">
                  <StatusBadge status={r.State} />
                </td>
                <td className="py-2 px-3">
                  <StageTrail r={r} />
                </td>
                {canDecide && (
                  <td className="py-2 px-3 text-right whitespace-nowrap">
                    {r.can_act ? (
                      <div className="inline-flex gap-1.5">
                        <button onClick={() => decide(r.RequestID, 'Approved')} className={btn.success}>
                          <Check className="w-3 h-3" /> Approve
                        </button>
                        <button onClick={() => decide(r.RequestID, 'Rejected')} className={btn.danger}>
                          <X className="w-3 h-3" /> Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-slate-400 text-[11px]">
                        {r.State === 'Pending' ? `Waiting for ${r.current_stage}` : '—'}
                      </span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
};
