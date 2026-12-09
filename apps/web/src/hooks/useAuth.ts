'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { api, formatApiError } from '../lib/api';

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
  logoutError: string | null;
}

const AUTH_BROADCAST_CHANNEL = 'sms_auth_sync';

export function useAuth() {
  const [state, setState] = useState<AuthState>({
    user: null,
    isAuthenticated: false,
    isLoading: true,
    contextGeneration: 1,
    logoutError: null,
  });

  const router = useRouter();
  const mountedRef = useRef(true);
  const verifyGenerationRef = useRef(0);
  const verifyAbortRef = useRef<AbortController | null>(null);

  const verifySession = useCallback(async () => {
    verifyAbortRef.current?.abort();
    const controller = new AbortController();
    verifyAbortRef.current = controller;
    const gen = ++verifyGenerationRef.current;

    try {
      const res = await api.auth.me(controller.signal);
      if (!mountedRef.current || controller.signal.aborted || gen !== verifyGenerationRef.current) return;

      if (res.success && res.data?.user) {
        setState((prev) => ({
          user: res.data!.user as unknown as AuthUser,
          isAuthenticated: true,
          isLoading: false,
          contextGeneration: prev.contextGeneration + 1,
          logoutError: null,
        }));
      } else {
        setState((prev) => ({
          user: null,
          isAuthenticated: false,
          isLoading: false,
          contextGeneration: prev.contextGeneration + 1,
          logoutError: null,
        }));
      }
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) return;
      if (!mountedRef.current || gen !== verifyGenerationRef.current) return;
      setState((prev) => ({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        contextGeneration: prev.contextGeneration + 1,
        logoutError: null,
      }));
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const initTimer = setTimeout(() => {
      void verifySession();
    }, 0);

    const handleExpired = () => {
      verifyAbortRef.current?.abort();
      verifyGenerationRef.current++;
      setState((prev) => ({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        contextGeneration: prev.contextGeneration + 1,
        logoutError: null,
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
      verifyAbortRef.current?.abort();
      window.removeEventListener('auth-session-expired', handleExpired);
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      channel?.close();
    };
  }, [router, verifySession]);

  const login = useCallback(
    async (credentials: {
      email?: string;
      identifier?: string;
      password: string;
      loginContext?: 'admin' | 'teacher' | 'student' | 'parent';
    }) => {
      try {
        const res = await api.auth.login(credentials);
        if (res.success && res.data?.user) {
          const authUser = res.data.user as unknown as AuthUser;
          const targetPath = res.data.portalPath || '/';
          verifyAbortRef.current?.abort();
          verifyGenerationRef.current++;

          setState((prev) => ({
            user: authUser,
            isAuthenticated: true,
            isLoading: false,
            contextGeneration: prev.contextGeneration + 1,
            logoutError: null,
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
        return { success: false, error: formatApiError(err, 'Invalid credentials') };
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
          verifyAbortRef.current?.abort();
          verifyGenerationRef.current++;
          setState((prev) => ({
            user: authUser,
            isAuthenticated: true,
            isLoading: false,
            contextGeneration: prev.contextGeneration + 1,
            logoutError: null,
          }));
          if (typeof BroadcastChannel !== 'undefined') {
            const ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
            ch.postMessage({ type: 'role-switch' });
            ch.close();
          }
          router.push(res.data.portalPath || '/');
          return { success: true };
        }
        return { success: false, error: 'Unable to switch active role.' };
      } catch (err: unknown) {
        return { success: false, error: formatApiError(err, 'Unable to switch active role.') };
      }
    },
    [router]
  );

  const logout = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    verifyAbortRef.current?.abort();
    verifyGenerationRef.current++;
    setState((prev) => ({ ...prev, logoutError: null }));

    try {
      await api.auth.logout();
    } catch (err: unknown) {
      const apiErr = err as { status?: number; message?: string };
      // Only treat 401/expired session as already logged out; fail cleanly on 5xx / network errors
      if (apiErr?.status !== 401) {
        const message = apiErr?.message || 'Sign out failed cleanly on server. Session may still be active — please retry.';
        if (mountedRef.current) {
          setState((prev) => ({ ...prev, logoutError: message }));
        }
        return { success: false, error: message };
      }
    }

    if (mountedRef.current) {
      setState((prev) => ({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        contextGeneration: prev.contextGeneration + 1,
        logoutError: null,
      }));
    }

    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      ch.postMessage({ type: 'logout' });
      ch.close();
    }

    router.push('/login');
    return { success: true };
  }, [router]);

  return {
    ...state,
    login,
    logout,
    switchRole,
    refreshSession: verifySession,
  };
}
