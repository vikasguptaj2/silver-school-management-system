'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '../lib/api';

export interface AuthUser {
  id: string;
  userId: string;
  schoolId: string;
  schoolCode: string;
  email: string;
  fullName: string;
  role: 'admin' | 'teacher' | 'student' | 'parent';
  activeRole: string;
  availableRoles: string[];
  permissions: string[];
  mustChangePassword: boolean;
  teacherId: string | null;
  studentId: string | null;
  guardianId: string | null;
  linkedStudentIds: string[];
}

export interface AuthState {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  contextGeneration: number;
}

const AUTH_BROADCAST_CHANNEL = 'sms_auth_sync';

export function useAuth() {
  const [state, setState] = useState<AuthState>({
    user: null,
    isAuthenticated: false,
    isLoading: true,
    contextGeneration: 1,
  });

  const router = useRouter();
  const mountedRef = useRef(true);
  const verifyGenerationRef = useRef(0);

  const verifySession = useCallback(async () => {
    const gen = ++verifyGenerationRef.current;
    const controller = new AbortController();

    try {
      const res = await api.auth.me(controller.signal);
      if (!mountedRef.current || gen !== verifyGenerationRef.current) return;

      if (res.success && res.data?.user) {
        setState((prev) => ({
          user: res.data!.user as unknown as AuthUser,
          isAuthenticated: true,
          isLoading: false,
          contextGeneration: prev.contextGeneration + 1,
        }));
      } else {
        setState((prev) => ({
          user: null,
          isAuthenticated: false,
          isLoading: false,
          contextGeneration: prev.contextGeneration + 1,
        }));
      }
    } catch {
      if (!mountedRef.current || gen !== verifyGenerationRef.current) return;
      setState((prev) => ({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        contextGeneration: prev.contextGeneration + 1,
      }));
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const initTimer = setTimeout(() => {
      void verifySession();
    }, 0);

    const handleExpired = () => {
      verifyGenerationRef.current++;
      setState((prev) => ({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        contextGeneration: prev.contextGeneration + 1,
      }));
      router.push('/login');
    };

    const handlePageShow = () => {
      void verifySession();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void verifySession();
      }
    };

    window.addEventListener('auth-session-expired', handleExpired);
    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      channel.onmessage = (event) => {
        if (event.data?.type === 'logout') {
          handleExpired();
        } else if (event.data?.type === 'login' || event.data?.type === 'role-switch') {
          void verifySession();
        }
      };
    }

    return () => {
      clearTimeout(initTimer);
      mountedRef.current = false;
      window.removeEventListener('auth-session-expired', handleExpired);
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      channel?.close();
    };
  }, [router, verifySession]);

  const login = useCallback(
    async (credentials: { email?: string; identifier?: string; password: string }) => {
      try {
        const res = await api.auth.login(credentials);
        if (res.success && res.data?.user) {
          const authUser = res.data.user as unknown as AuthUser;
          const targetPath = res.data.portalPath || '/';
          verifyGenerationRef.current++;

          setState((prev) => ({
            user: authUser,
            isAuthenticated: true,
            isLoading: false,
            contextGeneration: prev.contextGeneration + 1,
          }));

          if (typeof BroadcastChannel !== 'undefined') {
            const ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
            ch.postMessage({ type: 'login' });
            ch.close();
          }

          router.push(targetPath);
          return { success: true };
        }
        return { success: false, error: 'Authentication failed. Check credentials.' };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Invalid credentials';
        return { success: false, error: message };
      }
    },
    [router]
  );

  const switchRole = useCallback(
    async (role: string) => {
      try {
        const res = await api.auth.switchRole(role);
        if (res.success && res.data?.user) {
          const authUser = res.data.user as unknown as AuthUser;
          verifyGenerationRef.current++;
          setState((prev) => ({
            user: authUser,
            isAuthenticated: true,
            isLoading: false,
            contextGeneration: prev.contextGeneration + 1,
          }));
          if (typeof BroadcastChannel !== 'undefined') {
            const ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
            ch.postMessage({ type: 'role-switch' });
            ch.close();
          }
          router.push(res.data.portalPath || '/');
          return { success: true };
        }
        return { success: false };
      } catch {
        return { success: false };
      }
    },
    [router]
  );

  const logout = useCallback(async () => {
    verifyGenerationRef.current++;
    setState((prev) => ({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      contextGeneration: prev.contextGeneration + 1,
    }));

    try {
      await api.auth.logout();
    } catch {
      // Clear client state even if server logout encountered transient network error (SW logout rule)
    }

    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      ch.postMessage({ type: 'logout' });
      ch.close();
    }

    router.push('/login');
  }, [router]);

  return {
    ...state,
    login,
    logout,
    switchRole,
    refreshSession: verifySession,
  };
}
