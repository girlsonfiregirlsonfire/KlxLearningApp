import React, { useState, useEffect } from 'react';
import { LayoutDashboard, BookOpen, GraduationCap, CheckCircle, Settings, Bell } from 'lucide-react';
import { useSession } from './context/SessionContext';
import { RoleSwitcherBar } from './components/RoleSwitcherBar';
import { AiDrawer } from './components/AiDrawer';
import { DashboardPage } from './pages/DashboardPage';
import { MyLearningPage } from './pages/MyLearningPage';
import { CataloguePage } from './pages/CataloguePage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { IfcamAdminPage } from './pages/IfcamAdminPage';
import { NotificationsPage } from './pages/NotificationsPage';

type TabKey = 'dashboard' | 'mylearning' | 'catalogue' | 'approvals' | 'admin' | 'notifications';

export const App: React.FC = () => {
  const { role } = useSession();
  const [tab, setTab] = useState<TabKey>('dashboard');

  useEffect(() => {
    if (role === 'Finance') {
      setTab('approvals');
    } else if (tab === 'admin' && role !== 'Training' && role !== 'Manager') {
      setTab('dashboard');
    }
  }, [role]);

  const navItems: { key: TabKey; label: string; icon: React.ReactNode; roles: string[] }[] = [
    {
      key: 'dashboard',
      label: 'Dashboard & KPIs',
      icon: <LayoutDashboard className="w-4 h-4" />,
      roles: ['Employee', 'Manager', 'Training'],
    },
    {
      key: 'mylearning',
      label: 'Paths, Certs & Access',
      icon: <GraduationCap className="w-4 h-4" />,
      roles: ['Employee', 'Manager', 'Training'],
    },
    {
      key: 'catalogue',
      label: 'Training Catalogue',
      icon: <BookOpen className="w-4 h-4" />,
      roles: ['Employee', 'Manager', 'Training'],
    },
    {
      key: 'approvals',
      label: 'Budget Approvals',
      icon: <CheckCircle className="w-4 h-4" />,
      roles: ['Employee', 'Manager', 'Training', 'Finance'],
    },
    {
      key: 'admin',
      label: 'IFCAM, Rules & Audit',
      icon: <Settings className="w-4 h-4" />,
      roles: ['Manager', 'Training'],
    },
    {
      key: 'notifications',
      label: 'Notifications',
      icon: <Bell className="w-4 h-4" />,
      roles: ['Employee', 'Manager', 'Training', 'Finance'],
    },
  ];

  const allowedNav = navItems.filter((item) => item.roles.includes(role));

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <RoleSwitcherBar />

      <div className="flex-1 flex max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 gap-6">
        <aside className="w-56 shrink-0 space-y-1">
          {allowedNav.map((item) => (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition ${
                tab === item.key
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </aside>

        <main className="flex-1 min-w-0">
          {tab === 'dashboard' && <DashboardPage />}
          {tab === 'mylearning' && <MyLearningPage />}
          {tab === 'catalogue' && <CataloguePage />}
          {tab === 'approvals' && <ApprovalsPage />}
          {tab === 'admin' && <IfcamAdminPage />}
          {tab === 'notifications' && <NotificationsPage />}
        </main>
      </div>

      <AiDrawer />
    </div>
  );
};

export default App;
