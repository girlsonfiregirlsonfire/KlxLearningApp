import React, { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';

export const NotificationsPage: React.FC = () => {
  const session = useSession();
  const [items, setItems] = useState<any[]>([]);

  useEffect(() => {
    apiFetch('/api/notifications', session)
      .then((res) => setItems(res.items || []))
      .catch(console.error);
  }, [session.role, session.email, session.isolated, session.refreshTick]);

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
        <Bell className="w-4 h-4 text-indigo-600" />
        <h3 className="text-sm font-bold text-slate-900">
          In-App Notifications ({items.length}) — AT06
        </h3>
      </div>
      <div className="divide-y divide-slate-100">
        {items.length === 0 ? (
          <p className="p-6 text-xs text-slate-500 text-center">
            No new notifications since baseline initialization.
          </p>
        ) : (
          items.slice().reverse().map((n: any, i: number) => (
            <div key={i} className="p-4 flex items-start justify-between gap-4 text-xs">
              <div>
                <div className="font-semibold text-slate-900">{n.title || n.event_type}</div>
                <div className="text-slate-600 mt-0.5">{n.message}</div>
                <div className="text-[11px] text-slate-400 mt-1">
                  Recipient: {n.recipient_email || n.recipient_role} • {n.created_at}
                </div>
              </div>
              <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium">
                {n.event_type}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
