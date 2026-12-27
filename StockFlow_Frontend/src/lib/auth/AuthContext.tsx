'use client';

import { apiClient, logApiError } from '@/lib/api/client';
import { refreshAuthorizedWarehouses } from '@/lib/warehouse/useActiveWarehouse';
import { tabSession } from '@/lib/auth/tabSession';
import React, { createContext, useContext, useState, useCallback } from 'react';

interface User {
  id: string;
  email: string;
  fullName: string;
  role: string;
}

interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
}

interface AuthContextValue extends AuthState {
  login: (token: string, user: User) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>(() => {
    if (typeof window === 'undefined') return { user: null, token: null, isAuthenticated: false };
    const token = tabSession.get('stockflow_token');
    const userStr = tabSession.get('stockflow_user');
    const user = userStr ? (JSON.parse(userStr) as User) : null;
    return { user, token, isAuthenticated: !!token };
  });

  // Không dùng usePathname: AuthProvider nằm ở layout gốc nên hook đọc URL chặn prerender toàn bộ
  // route khi bật cacheComponents (lỗi CLIENT_HOOK_DYNAMIC lúc next build). Đọc đường dẫn ngay trong
  // refresh để mỗi lần gọi đều xét đường dẫn hiện tại — vào thẳng /login rồi điều hướng đi (router.push,
  // không unmount layout) vẫn bật lại vòng đồng bộ ở nhịp kế tiếp.
  React.useEffect(() => {
    let stopped = false;
    let pending = false;
    let rerun = false;
    const refresh = async () => {
      if (window.location.pathname === '/login') return;
      const token = tabSession.get('stockflow_token');
      if (!token || stopped || document.hidden) return;
      if (pending) { rerun = true; return; }
      pending = true;
      try {
        const profile = await apiClient.get<User & {
          userId: number; roles: string[]; permissions: string[]; features: string[];
          warehouses: { warehouseId: number; warehouseCode: string }[];
        }>('/api/auth/me', token);
        if (stopped || token !== tabSession.get('stockflow_token')) return;
        const previous = JSON.parse(tabSession.get('stockflow_user') || '{}');
        const keys = ['roles', 'permissions', 'features', 'warehouses', 'username', 'fullName', 'title', 'code', 'avatar', 'email', 'phone'] as const;
        if (!keys.some(k => JSON.stringify(previous[k]) !== JSON.stringify(profile[k as keyof typeof profile]))) return;
        const next = { ...previous, ...profile, assignedWarehouses: profile.warehouses.map(w => w.warehouseCode) };
        tabSession.set('stockflow_user', JSON.stringify(next));
        setState({ user: next, token, isAuthenticated: true });
        window.dispatchEvent(new CustomEvent('stockflow_user_updated', { detail: next }));
        window.dispatchEvent(new Event('stockflow_permissions_updated'));
        await refreshAuthorizedWarehouses();
      } catch (error) {
        if ((error as {status?: number})?.status !== 401) logApiError('Không thể làm mới phân quyền:', error);
      } finally {
        pending = false;
        if (rerun && !stopped) { rerun = false; void refresh(); }
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    window.addEventListener('stockflow_access_changed', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('stockflow_access_changed', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const login = useCallback((token: string, user: User) => {
    tabSession.set('stockflow_token', token);
    tabSession.set('stockflow_user', JSON.stringify(user));
    setState({ user, token, isAuthenticated: true });
  }, []);

  const logout = useCallback(() => {
    tabSession.remove('stockflow_token');
    tabSession.remove('stockflow_user');
    setState({ user: null, token: null, isAuthenticated: false });
  }, []);

  return (
    <AuthContext.Provider value={{ ...state, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
