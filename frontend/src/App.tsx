import React, { useEffect, useState } from 'react';
import { Bell, BookOpen, CheckCircle, GraduationCap, LayoutDashboard, Settings } from 'lucide-react';
import { useSession } from './context/SessionContext';
import { Role } from './types/api';
import { RoleSwitcherBar } from './components/RoleSwitcherBar';
import { AiDrawer } from './components/AiDrawer';
import { Toasts } from './components/ui';
import { DashboardPage } from './pages/DashboardPage';
import { MyLearningPage } from './pages/MyLearningPage';
import { CataloguePage } from './pages/CataloguePage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { IfcamAdminPage } from './pages/IfcamAdminPage';
import { NotificationsPage } from './pages/NotificationsPage';

type TabKey = 'dashboard' | 'mylearning' | 'catalogue' | 'approvals' | 'admin' | 'notifications';

interface NavItem {
  key: TabKey;
  label: (role: Role) => string;
  icon: React.ReactNode;
  roles: Role[];
}

// Section 2.15: la navigation reflète le RBAC, mais le contrôle réel reste côté API.
const NAV: NavItem[] = [
  {
    key: 'dashboard',
    label: (r) => (r === 'Employee' ? 'My dashboard' : r === 'Manager' ? 'Team dashboard' : 'Executive dashboard'),
    icon: <LayoutDashboard className="w-4 h-4" />,
    roles: ['Employee', 'Manager', 'Training'],
  },
  {
    key: 'mylearning',
    label: (r) => (r === 'Employee' ? 'My learning' : 'Profiles, certs & paths'),
    icon: <GraduationCap className="w-4 h-4" />,
    roles: ['Employee', 'Manager', 'Training'],
  },
  {
    key: 'catalogue',
    label: () => 'Training catalogue',
    icon: <BookOpen className="w-4 h-4" />,
    roles: ['Employee', 'Manager', 'Training'],
  },
  {
    key: 'approvals',
    label: (r) => (r === 'Employee' ? 'My requests' : r === 'Finance' ? 'Paid approvals' : 'Approvals'),
    icon: <CheckCircle className="w-4 h-4" />,
    roles: ['Employee', 'Manager', 'Training', 'Finance'],
  },
  {
    key: 'admin',
    label: (r) => (r === 'Training' ? 'Rules, IFCAM & audit' : 'Team audit trail'),
    icon: <Settings className="w-4 h-4" />,
    roles: ['Manager', 'Training'],
  },
  {
    key: 'notifications',
    label: () => 'Notifications',
    icon: <Bell className="w-4 h-4" />,
    roles: ['Employee', 'Manager', 'Training', 'Finance'],
  },
];

export const App: React.FC = () => {
  const { role } = useSession();
  const [tab, setTab] = useState<TabKey>('dashboard');
  const allowed = NAV.filter((n) => n.roles.includes(role));

  useEffect(() => {
    if (!allowed.some((n) => n.key === tab)) setTab(allowed[0].key);
  }, [role]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <RoleSwitcherBar />
      <Toasts />

      <div className="flex-1 flex max-w-[1400px] w-full mx-auto px-4 sm:px-6 py-6 gap-6">
        <nav className="w-52 shrink-0 space-y-1" aria-label="Main">
          {allowed.map((item) => (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              aria-current={tab === item.key ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition ${
                tab === item.key ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              {item.icon}
              {item.label(role)}
            </button>
          ))}
        </nav>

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
