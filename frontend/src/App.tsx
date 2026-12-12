import React, { useEffect, useState } from 'react';
import { Bell, BookOpen, CheckCircle, CloudSun, Compass, Database, FileUp, Gavel, GraduationCap, LayoutDashboard, Network, Settings, X } from 'lucide-react';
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
import { DataQualityPage } from './pages/DataQualityPage';
import { HrImportsPage } from './pages/HrImportsPage';
import { ForecastPage } from './pages/ForecastPage';
import { MobilityPage } from './pages/MobilityPage';
import { AuditSimPage } from './pages/AuditSimPage';
import { OrgChartPage } from './pages/OrgChartPage';

type TabKey = 'dashboard' | 'weather' | 'mobility' | 'auditsim' | 'orgchart' | 'mylearning' | 'catalogue' | 'approvals' | 'admin' | 'dataquality' | 'imports' | 'notifications';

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
    key: 'weather',
    label: () => 'Compliance weather',
    icon: <CloudSun className="w-4 h-4" />,
    roles: ['Employee', 'Manager', 'Training'],
  },
  {
    key: 'mobility',
    label: (r) => (r === 'Employee' ? 'My new role' : 'Mobility paths'),
    icon: <Compass className="w-4 h-4" />,
    roles: ['Employee', 'Manager', 'Training'],
  },
  {
    key: 'auditsim',
    label: () => 'Audit simulator',
    icon: <Gavel className="w-4 h-4" />,
    roles: ['Manager', 'Training'],
  },
  {
    key: 'orgchart',
    label: () => 'Org chart',
    icon: <Network className="w-4 h-4" />,
    roles: ['Employee', 'Manager', 'Training', 'Finance'],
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
    key: 'dataquality',
    label: () => 'Data quality',
    icon: <Database className="w-4 h-4" />,
    roles: ['Training'],
  },
  {
    key: 'imports',
    label: () => 'Data imports',
    icon: <FileUp className="w-4 h-4" />,
    roles: ['Training'],
  },
  {
    key: 'notifications',
    label: () => 'Notifications',
    icon: <Bell className="w-4 h-4" />,
    roles: ['Employee', 'Manager', 'Training', 'Finance'],
  },
];

const NavList: React.FC<{ items: NavItem[]; current: TabKey; role: Role; onSelect: (k: TabKey) => void }> = ({
  items,
  current,
  role,
  onSelect,
}) => (
  <nav className="space-y-1" aria-label="Main">
    {items.map((item) => {
      const active = current === item.key;
      return (
        <button
          key={item.key}
          onClick={() => onSelect(item.key)}
          aria-current={active ? 'page' : undefined}
          className={`group relative w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition ${
            active ? 'bg-brand-700 text-white shadow-sm shadow-brand-900/20' : 'text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-sm'
          }`}
        >
          <span className={active ? 'text-white' : 'text-slate-400 group-hover:text-brand-700'}>{item.icon}</span>
          {item.label(role)}
        </button>
      );
    })}
  </nav>
);

const SessionCard: React.FC = () => {
  const { role, email } = useSession();
  return (
    <div className="rounded-2xl bg-gradient-to-br from-brand-700 to-brand-900 p-4 text-white shadow-sm">
      <p className="text-[11px] uppercase tracking-wide text-brand-200">Signed in as {role}</p>
      <p className="mt-1 text-xs font-medium break-all" data-testid="sidebar-identity">{email || '…'}</p>
      <p className="mt-3 text-[11px] leading-relaxed text-brand-100">KLx Learning Hub — compliance, learning and IFCAM directory, Crédit Agricole Group.</p>
    </div>
  );
};

export const App: React.FC = () => {
  const { role } = useSession();
  const [tab, setTab] = useState<TabKey>('dashboard');
  const [menuOpen, setMenuOpen] = useState(false);
  const allowed = NAV.filter((n) => n.roles.includes(role));
  // Onglet effectif calculé au rendu: une page interdite au nouveau rôle n'est jamais montée,
  // même un instant (évite des appels API refusés lors d'un changement de rôle).
  const current: TabKey = allowed.some((n) => n.key === tab) ? tab : allowed[0].key;

  useEffect(() => {
    if (current !== tab) setTab(current);
  }, [current, tab]);

  const select = (k: TabKey) => {
    setTab(k);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-slate-50 to-slate-100/60">
      <RoleSwitcherBar onMenu={() => setMenuOpen(true)} />
      <Toasts />

      {/* Navigation mobile: tiroir */}
      {menuOpen && (
        <div className="lg:hidden fixed inset-0 z-40" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm animate-fade-in" onClick={() => setMenuOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-slate-50 p-4 shadow-2xl animate-slide-in flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <img src="/klx_logo.jpeg" alt="KLx — Crédit Agricole Group" className="h-8 w-auto" />
              <button onClick={() => setMenuOpen(false)} className="p-2 rounded-xl hover:bg-slate-200/60" aria-label="Close navigation">
                <X className="w-4 h-4" />
              </button>
            </div>
            <NavList items={allowed} current={current} role={role} onSelect={select} />
            <SessionCard />
          </aside>
        </div>
      )}

      <div className="flex-1 flex max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-5 sm:py-7 gap-6">
        <aside className="hidden lg:flex w-60 shrink-0 flex-col gap-4">
          <div className="sticky top-24 space-y-4">
            <NavList items={allowed} current={current} role={role} onSelect={select} />
            <SessionCard />
          </div>
        </aside>

        <main className="flex-1 min-w-0 pb-24">
          <div key={`${current}-${role}`} className="animate-fade-in">
            {current === 'dashboard' && <DashboardPage />}
            {current === 'weather' && <ForecastPage />}
            {current === 'mobility' && <MobilityPage />}
            {current === 'auditsim' && <AuditSimPage />}
            {current === 'orgchart' && <OrgChartPage />}
            {current === 'mylearning' && <MyLearningPage />}
            {current === 'catalogue' && <CataloguePage />}
            {current === 'approvals' && <ApprovalsPage />}
            {current === 'admin' && <IfcamAdminPage />}
            {current === 'dataquality' && <DataQualityPage />}
            {current === 'imports' && <HrImportsPage />}
            {current === 'notifications' && <NotificationsPage />}
          </div>
        </main>
      </div>

      <AiDrawer />
    </div>
  );
};

export default App;
