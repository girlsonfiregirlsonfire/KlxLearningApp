import React, { useEffect, useState } from 'react';
import { Search, Plus, Ban, ExternalLink } from 'lucide-react';
import { useSession } from '../context/SessionContext';
import { apiFetch } from '../api/client';
import { CatalogueItem } from '../types/api';

export const CataloguePage: React.FC = () => {
  const session = useSession();
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [q, setQ] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);

  // Assignment / Request quick form
  const [targetEmail, setTargetEmail] = useState('adriana.esteves.00279@example.invalid');
  const [targetDate, setTargetDate] = useState('2026-12-31');

  // New Course form (Training AT10)
  const [newCourse, setNewCourse] = useState({
    title: '',
    description: '',
    category: 'Technical',
    duration_hours: 4,
    cost_eur: 0,
    provider: 'Pluralsight',
    external_url: 'https://learning.example.invalid/new-course',
  });

  const loadCatalogue = () => {
    apiFetch('/api/catalogue', session, undefined, {
      q,
      include_inactive: includeInactive,
    })
      .then((res) => setItems(res.items || []))
      .catch(console.error);
  };

  useEffect(() => {
    loadCatalogue();
  }, [q, includeInactive, session.isolated, session.refreshTick]);

  const handleAssign = async (course: CatalogueItem, assignType: 'Mandatory' | 'Recommended' | 'Voluntary') => {
    try {
      const emp = session.role === 'Employee' ? session.email : targetEmail;
      await apiFetch('/api/assignments', session, {
        method: 'POST',
        body: JSON.stringify({
          employee_email: emp,
          course_id: course.CourseID,
          assign_type: assignType,
          target_date: assignType === 'Mandatory' ? targetDate : null,
        }),
      });
      alert(`${assignType} assignment created for ${course.CourseID}`);
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const handleRequestPaid = async (course: CatalogueItem) => {
    const justification = prompt(`Justification for paid course "${course.Title}" (€${course.CostEUR}):`, 'Skill development for project');
    if (!justification) return;
    try {
      await apiFetch('/api/requests', session, {
        method: 'POST',
        body: JSON.stringify({
          employee_email: session.email,
          course_id: course.CourseID,
          cost_eur: course.CostEUR,
          duration_hours: course.DurationHours,
          justification,
          cost_centre: 'CC-KLX-01',
        }),
      });
      alert('Paid training request submitted to approval workflow!');
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const handleDeactivate = async (courseId: string) => {
    try {
      await apiFetch(`/api/catalogue/${encodeURIComponent(courseId)}/deactivate`, session, {
        method: 'POST',
      });
      loadCatalogue();
      session.triggerRefresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/catalogue', session, {
        method: 'POST',
        body: JSON.stringify({
          ...newCourse,
          duration_hours: Number(newCourse.duration_hours),
          cost_eur: Number(newCourse.cost_eur),
          active: true,
        }),
      });
      setNewCourse({ ...newCourse, title: '', description: '' });
      loadCatalogue();
      alert('Catalogue entry saved!');
    } catch (e: any) {
      alert(e.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by CourseID, Title, or Provider..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
          />
        </div>

        {(session.role === 'Manager' || session.role === 'Training') && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              value={targetEmail}
              onChange={(e) => setTargetEmail(e.target.value)}
              placeholder="Target Employee Email"
              className="border border-slate-200 rounded-lg px-2.5 py-2 w-56"
            />
            <input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="border border-slate-200 rounded-lg px-2.5 py-2"
            />
          </div>
        )}

        <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
          <input
            type="checkbox"
            checked={includeInactive}
            onChange={(e) => setIncludeInactive(e.target.checked)}
          />
          Show deactivated
        </label>
      </div>

      {session.role === 'Training' && (
        <form onSubmit={handleCreateCourse} className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
          <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5 text-indigo-600" />
            Add / Update Catalogue Course (AT10)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
            <input
              required
              placeholder="Course Title"
              value={newCourse.title}
              onChange={(e) => setNewCourse({ ...newCourse, title: e.target.value })}
              className="border border-slate-200 rounded-lg px-3 py-2"
            />
            <input
              required
              placeholder="Provider (IFCAM, Pluralsight...)"
              value={newCourse.provider}
              onChange={(e) => setNewCourse({ ...newCourse, provider: e.target.value })}
              className="border border-slate-200 rounded-lg px-3 py-2"
            />
            <input
              required
              placeholder="External URL"
              value={newCourse.external_url}
              onChange={(e) => setNewCourse({ ...newCourse, external_url: e.target.value })}
              className="border border-slate-200 rounded-lg px-3 py-2"
            />
            <div className="flex gap-2">
              <input
                type="number"
                step="0.5"
                placeholder="Hours"
                value={newCourse.duration_hours}
                onChange={(e) => setNewCourse({ ...newCourse, duration_hours: Number(e.target.value) })}
                className="w-20 border border-slate-200 rounded-lg px-2 py-2"
              />
              <input
                type="number"
                placeholder="Cost €"
                value={newCourse.cost_eur}
                onChange={(e) => setNewCourse({ ...newCourse, cost_eur: Number(e.target.value) })}
                className="w-20 border border-slate-200 rounded-lg px-2 py-2"
              />
              <button
                type="submit"
                className="flex-1 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700"
              >
                Save
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {items.slice(0, 60).map((c) => (
          <div
            key={c.CourseID}
            className={`bg-white p-4 rounded-xl border flex flex-col justify-between gap-3 ${
              c.Active ? 'border-slate-200' : 'border-rose-200 bg-rose-50/30 opacity-75'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[11px] font-mono font-semibold text-indigo-600">{c.CourseID}</span>
                <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                  {c.Provider} • {c.DurationHours}h • {c.CostEUR > 0 ? `€${c.CostEUR}` : 'Free'}
                </span>
              </div>
              <h4 className="text-sm font-bold text-slate-900 line-clamp-2">{c.Title}</h4>
              <p className="text-xs text-slate-500 mt-1 line-clamp-2">{c.Description || c.Category}</p>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <a
                href={c.ExternalURL}
                target="_blank"
                rel="noreferrer"
                className="text-slate-500 hover:text-indigo-600 inline-flex items-center gap-1"
              >
                Link <ExternalLink className="w-3 h-3" />
              </a>

              <div className="flex flex-wrap gap-1.5">
                {c.Active && session.role === 'Employee' && c.CostEUR === 0 && (
                  <button
                    onClick={() => handleAssign(c, 'Voluntary')}
                    className="px-2.5 py-1 bg-emerald-600 text-white rounded-md hover:bg-emerald-700 font-medium"
                  >
                    Self-Enrol
                  </button>
                )}

                {c.Active && session.role === 'Employee' && c.CostEUR > 0 && (
                  <button
                    onClick={() => handleRequestPaid(c)}
                    className="px-2.5 py-1 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 font-medium"
                  >
                    Request (€{c.CostEUR})
                  </button>
                )}

                {c.Active && (session.role === 'Manager' || session.role === 'Training') && (
                  <>
                    <button
                      onClick={() => handleAssign(c, 'Recommended')}
                      className="px-2 py-1 bg-sky-50 text-sky-700 border border-sky-200 rounded-md hover:bg-sky-100"
                    >
                      Recommend
                    </button>
                    <button
                      onClick={() => handleAssign(c, 'Mandatory')}
                      className="px-2 py-1 bg-indigo-600 text-white rounded-md hover:bg-indigo-700"
                    >
                      Assign Mandatory
                    </button>
                  </>
                )}

                {c.Active && session.role === 'Training' && (
                  <button
                    onClick={() => handleDeactivate(c.CourseID)}
                    title="Deactivate course"
                    className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                  >
                    <Ban className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
