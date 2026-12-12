import React, { createContext, useContext, useState } from 'react';
import { Role, SessionState } from '../types/api';

export const DEMO_EMAILS: Record<Role, string> = {
  Employee: 'adriana.esteves.00279@example.invalid',
  Manager: 'adriana.ramos.01875@example.invalid',
  Training: 'pedro.almeida.luar.00030@example.invalid',
  Finance: 'pedro.almeida.luar.00030@example.invalid',
};

interface SessionContextValue extends SessionState {
  setRole: (role: Role) => void;
  setEmail: (email: string) => void;
  setBuFilter: (bu: string) => void;
  setIsolated: (isolated: boolean) => void;
  refreshTick: number;
  triggerRefresh: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export const SessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [role, setRoleState] = useState<Role>('Training');
  const [email, setEmail] = useState<string>(DEMO_EMAILS.Training);
  const [buFilter, setBuFilter] = useState<string>('');
  const [isolated, setIsolated] = useState<boolean>(false);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const setRole = (newRole: Role) => {
    setRoleState(newRole);
    setEmail(DEMO_EMAILS[newRole]);
  };

  const triggerRefresh = () => setRefreshTick((t) => t + 1);

  return (
    <SessionContext.Provider
      value={{
        role,
        email,
        buFilter,
        isolated,
        setRole,
        setEmail,
        setBuFilter,
        setIsolated,
        refreshTick,
        triggerRefresh,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
};

export const useSession = (): SessionContextValue => {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
};
