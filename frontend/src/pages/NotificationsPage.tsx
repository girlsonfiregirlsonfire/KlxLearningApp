import React, { useEffect, useMemo, useState } from 'react';
import { AlarmClock, Bell, BellRing, BookOpen, CheckCircle2, Clock, FileUp, Sparkles, UserPlus, XCircle } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { NotificationItem } from '../types/api';
import { Card, Empty, PageHeader, Skeleton } from '../components/ui';

const CATEGORY: Record<string, { label: string; icon: React.ReactNode; tone: string }> = {
  assignment_mandatory: { label: 'Mandatory assignment', icon: <BookOpen className="w-4 h-4" />, tone: 'bg-brand-50 text-brand-800' },
  assignment_recommended: { label: 'Recommendation', icon: <Sparkles className="w-4 h-4" />, tone: 'bg-sky-50 text-sky-800' },
  assignment_voluntary: { label: 'Voluntary enrolment', icon: <UserPlus className="w-4 h-4" />, tone: 'bg-slate-100 text-slate-700' },
  pending_approval: { label: 'Pending approval', icon: <Clock className="w-4 h-4" />, tone: 'bg-amber-50 text-amber-800' },
  request_approved: { label: 'Request approved', icon: <CheckCircle2 className="w-4 h-4" />, tone: 'bg-emerald-50 text-emerald-800' },
  request_rejected: { label: 'Request rejected', icon: <XCircle className="w-4 h-4" />, tone: 'bg-rose-50 text-rose-800' },
  manager_reminder: { label: 'Manager reminder', icon: <BellRing className="w-4 h-4" />, tone: 'bg-amber-50 text-amber-800' },
  status_at_risk: { label: 'At risk', icon: <AlarmClock className="w-4 h-4" />, tone: 'bg-amber-50 text-amber-800' },
  import_review: { label: 'Data file import', icon: <FileUp className="w-4 h-4" />, tone: 'bg-brand-50 text-brand-800' },
  status_overdue: { label: 'Overdue', icon: <AlarmClock className="w-4 h-4" />, tone: 'bg-rose-50 text-rose-800' },
};
const FALLBACK = { label: 'Notification', icon: <Bell className="w-4 h-4" />, tone: 'bg-slate-100 text-slate-700' };

export const NotificationsPage: React.FC = () => {
  const session = useSession();
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch<{ items: NotificationItem[] }>('/api/notifications', session)
      .then((res) => active && setItems(res.items))
      .catch((e) => active && session.notify(e.message, 'error'));
    return () => {
      active = false;
    };
  }, [session.role, session.isolated, session.refreshTick]);

  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    (items || []).forEach((n) => (m[n.category] = (m[n.category] || 0) + 1));
    return m;
  }, [items]);
  const shown = (items || []).filter((n) => !filter || n.category === filter).slice().reverse();
  const chip = (active: boolean) =>
    `px-2.5 py-1 rounded-full text-[11px] border transition ${
      active ? 'bg-brand-700 text-white border-brand-700' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
    }`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        subtitle={`In-app notifications (AT06). The baseline load creates none retroactively; only events after initialization appear.${
          session.role === 'Training' ? ' Training sees all notifications for audit purposes.' : ''
        }`}
      />
      <Card
        title={`${items?.length ?? '…'} notification(s)`}
        icon={<Bell className="w-4 h-4 text-brand-700" />}
        actions={
          Object.keys(counts).length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              <button onClick={() => setFilter('')} className={chip(!filter)}>
                All
              </button>
              {Object.entries(counts).map(([k, v]) => (
                <button key={k} onClick={() => setFilter(filter === k ? '' : k)} className={chip(filter === k)}>
                  {(CATEGORY[k] || FALLBACK).label} · {v}
                </button>
              ))}
            </div>
          )
        }
      >
        {items === null ? (
          <div className="space-y-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : shown.length === 0 ? (
          <Empty>No notifications since baseline initialization.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {shown.slice(0, 300).map((n) => {
              const cat = CATEGORY[n.category] || FALLBACK;
              return (
                <li key={n.notification_id} className="py-3 flex items-start gap-3 text-xs">
                  <span className={`grid place-items-center w-9 h-9 rounded-xl shrink-0 ${cat.tone}`}>{cat.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold text-slate-900">{n.title}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${cat.tone}`}>{cat.label}</span>
                    </div>
                    <div className="text-slate-600 mt-0.5">{n.message}</div>
                    <div className="text-[11px] text-slate-400 mt-1 break-all">
                      To {n.recipient_email || '—'} ({n.recipient_role}) • {n.created_at.replace('T', ' ').slice(0, 16)} UTC • ref {n.entity_id}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {shown.length > 300 && <p className="mt-2 text-[11px] text-slate-400">Showing the 300 most recent of {shown.length}.</p>}
      </Card>
    </div>
  );
};
