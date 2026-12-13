'use client';

import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import {
  AuthResponse,
  SessionUser,
  bootstrapSession,
  login as apiLogin,
  logout as apiLogout,
  setAccessToken,
} from '@/lib/api';

interface Ctx {
  user: SessionUser | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<SessionUser>;
  logout: () => Promise<void>;
  setSession: (s: AuthResponse) => void;
}

const AuthContext = createContext<Ctx>(null as unknown as Ctx);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    bootstrapSession().then((u) => {
      if (!active) return;
      setUser(u);
      setReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const value: Ctx = {
    user,
    ready,
    login: async (e, p) => {
      const u = await apiLogin(e, p);
      setUser(u);
      return u;
    },
    logout: async () => {
      await apiLogout();
      setUser(null);
    },
    setSession: (s) => {
      setAccessToken(s.accessToken);
      setUser(s.user);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
