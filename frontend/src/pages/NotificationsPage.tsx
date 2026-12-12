import React, { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { NotificationItem } from '../types/api';
import { Card, Empty } from '../components/ui';

const CATEGORY_LABEL: Record<string, string> = {
  assignment_mandatory: 'Mandatory assignment',
  assignment_recommended: 'Recommendation',
  assignment_voluntary: 'Voluntary enrolment',
  pending_approval: 'Pending approval',
  request_approved: 'Request approved',
  request_rejected: 'Request rejected',
  manager_reminder: 'Manager reminder',
};

export const NotificationsPage: React.FC = () => {
  const session = useSession();
  const [items, setItems] = useState<NotificationItem[]>([]);

  useEffect(() => {
    let active = true;
    apiFetch<{ items: NotificationItem[] }>('/api/notifications', session)
      .then((res) => active && setItems(res.items))
      .catch((e) => active && session.notify(e.message, 'error'));
    return () => {
      active = false;
    };
  }, [session.role, session.isolated, session.refreshTick]);

  return (
    <Card title={`In-app notifications (${items.length}) — AT06`} icon={<Bell className="w-4 h-4 text-indigo-600" />}>
      <p className="text-[11px] text-slate-500 mb-2">
        The baseline load creates no retrospective notifications; only events after initialization appear here.
        {session.role === 'Training' ? ' Training sees all notifications for audit purposes.' : ''}
      </p>
      {items.length === 0 ? (
        <Empty>No notifications since baseline initialization.</Empty>
      ) : (
        <div className="divide-y divide-slate-100">
          {items
            .slice()
            .reverse()
            .map((n) => (
              <div key={n.notification_id} className="py-3 flex items-start justify-between gap-4 text-xs">
                <div>
                  <div className="font-semibold text-slate-900">{n.title}</div>
                  <div className="text-slate-600 mt-0.5">{n.message}</div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    To {n.recipient_email || '—'} ({n.recipient_role}) • {n.created_at.replace('T', ' ').slice(0, 19)} UTC • ref{' '}
                    {n.entity_id}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium whitespace-nowrap">
                  {CATEGORY_LABEL[n.category] || n.category}
                </span>
              </div>
            ))}
        </div>
      )}
    </Card>
  );
};
