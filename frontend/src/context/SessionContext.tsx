import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Role, SessionState } from '../types/api';
import { openSession } from '../api/client';

interface Toast {
  id: number;
  kind: 'success' | 'error';
  text: string;
}

interface SessionContextValue extends SessionState {
  setRole: (role: Role) => void;
  setBuFilter: (bu: string) => void;
  setIsolated: (isolated: boolean) => void;
  sessionError: string;
  refreshTick: number;
  triggerRefresh: () => void;
  toasts: Toast[];
  notify: (text: string, kind?: Toast['kind']) => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export const SessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [role, setRoleState] = useState<Role>('Training');
  // L'email est celui que le serveur attribue à la session de démo (section 3.9), jamais saisi par l'utilisateur.
  const [email, setEmail] = useState<string>('');
  const [sessionError, setSessionError] = useState<string>('');
  const [buFilter, setBuFilter] = useState<string>('');
  const [isolated, setIsolated] = useState<boolean>(false);
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    let active = true;
    setEmail('');
    setSessionError('');
    openSession(role)
      .then((s) => active && setEmail(s.email))
      .catch((e) => active && setSessionError(`Backend unreachable: ${e.message}`));
    return () => {
      active = false;
    };
  }, [role, refreshTick]);

  const setRole = (newRole: Role) => {
    setRoleState(newRole);
    // Le filtre BU est une fonction Training: il ne doit pas fuiter vers une autre session.
    if (newRole !== 'Training') setBuFilter('');
  };

  const triggerRefresh = useCallback(() => setRefreshTick((t) => t + 1), []);

  const notify = useCallback((text: string, kind: Toast['kind'] = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  return (
    <SessionContext.Provider
      value={{
        role,
        email,
        buFilter,
        isolated,
        setRole,
        setBuFilter,
        setIsolated,
        sessionError,
        refreshTick,
        triggerRefresh,
        toasts,
        notify,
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
