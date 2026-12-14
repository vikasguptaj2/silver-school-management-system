'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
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

export interface LoginCredentials {
  email?: string;
  identifier?: string;
  password: string;
  loginContext?: 'admin' | 'teacher' | 'student' | 'parent';
}

export interface AuthContextValue extends AuthState {
  login: (credentials: LoginCredentials) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<{ success: boolean; error?: string }>;
  switchRole: (role: string) => Promise<{ success: boolean; error?: string }>;
  refreshSession: () => Promise<void>;
}

const AUTH_BROADCAST_CHANNEL = 'sms_auth_sync';
export const AUTH_CONTEXT_CHANGED_EVENT = 'sms-auth-context-changed';
const PORTAL_PATH_PREFIXES = ['/admin', '/teacher', '/student', '/parent'];
const REVALIDATE_COOLDOWN_MS = 5000;

function isPortalRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return PORTAL_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function emitAuthContextChanged(reason: 'login' | 'logout' | 'role-switch' | 'expired') {
  api.advanceAuthRequestGeneration(true);
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem('sdic_selected_academic_session_id');
    window.sessionStorage.removeItem('sdic_parent_child_context');
  } catch {
    // Ignore storage access errors
  }
  window.dispatchEvent(new CustomEvent(AUTH_CONTEXT_CHANGED_EVENT, { detail: { reason } }));
}

function broadcastAuthMessage(type: 'login' | 'logout' | 'role-switch') {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
    ch.postMessage({ type });
    ch.close();
  } catch {
    // Ignore BroadcastChannel errors in restricted browser modes
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const onPortalRoute = isPortalRoute(pathname);

  const [state, setState] = useState<AuthState & { hasChecked: boolean }>({
    user: null,
    isAuthenticated: false,
    isLoading: onPortalRoute,
    hasChecked: false,
    contextGeneration: 1,
    logoutError: null,
  });

  const mountedRef = useRef(true);
  const verifyGenerationRef = useRef(0);
  const verifyAbortRef = useRef<AbortController | null>(null);
  const inFlightVerifyRef = useRef<Promise<void> | null>(null);
  const lastVerifiedAtRef = useRef(0);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const verifySession = useCallback(async (force = false): Promise<void> => {
    if (!force && inFlightVerifyRef.current) {
      return inFlightVerifyRef.current;
    }

    if (
      !force &&
      stateRef.current.hasChecked &&
      Date.now() - lastVerifiedAtRef.current < REVALIDATE_COOLDOWN_MS
    ) {
      return;
    }

    verifyAbortRef.current?.abort();
    const controller = new AbortController();
    verifyAbortRef.current = controller;
    const gen = ++verifyGenerationRef.current;

    if (!stateRef.current.hasChecked && mountedRef.current) {
      setState((prev) => (prev.isLoading ? prev : { ...prev, isLoading: true }));
    }

    const promise = (async () => {
      try {
        const res = await api.auth.me(controller.signal);
        if (!mountedRef.current || controller.signal.aborted || gen !== verifyGenerationRef.current) {
          return;
        }

        lastVerifiedAtRef.current = Date.now();
        if (res.success && res.data?.user) {
          const nextUser = res.data.user as unknown as AuthUser;
          const prevUser = stateRef.current.user;
          const identityChanged =
            prevUser?.userId !== nextUser.userId || prevUser?.activeRole !== nextUser.activeRole;

          if (identityChanged && prevUser !== null) {
            emitAuthContextChanged('role-switch');
          }

          setState((prev) => ({
            user: nextUser,
            isAuthenticated: true,
            isLoading: false,
            hasChecked: true,
            contextGeneration: identityChanged ? prev.contextGeneration + 1 : prev.contextGeneration,
            logoutError: null,
          }));
        } else {
          setState((prev) => ({
            user: null,
            isAuthenticated: false,
            isLoading: false,
            hasChecked: true,
            contextGeneration: prev.isAuthenticated ? prev.contextGeneration + 1 : prev.contextGeneration,
            logoutError: null,
          }));
        }
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) return;
        if (!mountedRef.current || gen !== verifyGenerationRef.current) return;

        lastVerifiedAtRef.current = Date.now();
        setState((prev) => ({
          user: null,
          isAuthenticated: false,
          isLoading: false,
          hasChecked: true,
          contextGeneration: prev.isAuthenticated ? prev.contextGeneration + 1 : prev.contextGeneration,
          logoutError: null,
        }));
      } finally {
        if (gen === verifyGenerationRef.current) {
          inFlightVerifyRef.current = null;
        }
      }
    })();

    inFlightVerifyRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      verifyAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (onPortalRoute && !stateRef.current.hasChecked && !inFlightVerifyRef.current) {
      const initTimer = setTimeout(() => {
        void verifySession(true);
      }, 0);
      return () => clearTimeout(initTimer);
    }
    return undefined;
  }, [onPortalRoute, verifySession]);

  useEffect(() => {
    const handleExpired = () => {
      const wasAuthenticated = stateRef.current.isAuthenticated;
      const onPortal = isPortalRoute(pathname);
      verifyAbortRef.current?.abort();
      verifyGenerationRef.current++;
      inFlightVerifyRef.current = null;
      lastVerifiedAtRef.current = 0;

      setState((prev) => ({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        hasChecked: true,
        contextGeneration: prev.contextGeneration + 1,
        logoutError: null,
      }));
      emitAuthContextChanged('expired');

      if ((wasAuthenticated || onPortal) && pathname !== '/login') {
        router.replace('/login');
      }
    };

    const handlePageShow = () => {
      if (isPortalRoute(pathname) || stateRef.current.isAuthenticated) {
        void verifySession(false);
      }
    };

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        (isPortalRoute(pathname) || stateRef.current.isAuthenticated)
      ) {
        void verifySession(false);
      }
    };

    window.addEventListener('auth-session-expired', handleExpired);
    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
        channel.onmessage = (event) => {
          if (event.data?.type === 'logout') {
            handleExpired();
          } else if (
            (event.data?.type === 'login' || event.data?.type === 'role-switch') &&
            (isPortalRoute(pathname) || stateRef.current.isAuthenticated)
          ) {
            void verifySession(true);
          }
        };
      } catch {
        channel = null;
      }
    }

    return () => {
      window.removeEventListener('auth-session-expired', handleExpired);
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      channel?.close();
    };
  }, [pathname, router, verifySession]);

  const login = useCallback(
    async (credentials: LoginCredentials) => {
      try {
        api.advanceAuthRequestGeneration(true);
        verifyAbortRef.current?.abort();
        verifyGenerationRef.current++;
        inFlightVerifyRef.current = null;
        const res = await api.auth.login(credentials);
        if (res.success && res.data?.user) {
          const authUser = res.data.user as unknown as AuthUser;
          const targetPath = res.data.portalPath || '/';
          verifyAbortRef.current?.abort();
          verifyGenerationRef.current++;
          inFlightVerifyRef.current = null;
          lastVerifiedAtRef.current = Date.now();

          setState((prev) => ({
            user: authUser,
            isAuthenticated: true,
            isLoading: false,
            hasChecked: true,
            contextGeneration: prev.contextGeneration + 1,
            logoutError: null,
          }));

          emitAuthContextChanged('login');
          broadcastAuthMessage('login');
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
        api.advanceAuthRequestGeneration(true);
        verifyAbortRef.current?.abort();
        verifyGenerationRef.current++;
        inFlightVerifyRef.current = null;
        const res = await api.auth.switchRole(role);
        if (res.success && res.data?.user) {
          const authUser = res.data.user as unknown as AuthUser;
          verifyAbortRef.current?.abort();
          verifyGenerationRef.current++;
          inFlightVerifyRef.current = null;
          lastVerifiedAtRef.current = Date.now();

          setState((prev) => ({
            user: authUser,
            isAuthenticated: true,
            isLoading: false,
            hasChecked: true,
            contextGeneration: prev.contextGeneration + 1,
            logoutError: null,
          }));

          emitAuthContextChanged('role-switch');
          broadcastAuthMessage('role-switch');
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
    api.advanceAuthRequestGeneration(true);
    verifyAbortRef.current?.abort();
    verifyGenerationRef.current++;
    inFlightVerifyRef.current = null;
    setState((prev) => ({ ...prev, logoutError: null }));

    try {
      await api.auth.logout();
    } catch (err: unknown) {
      const apiErr = err as { status?: number; message?: string };
      if (apiErr?.status !== 401) {
        const message =
          apiErr?.message ||
          'Sign out failed cleanly on server. Session may still be active — please retry.';
        if (mountedRef.current) {
          setState((prev) => ({ ...prev, logoutError: message }));
        }
        return { success: false, error: message };
      }
    }

    lastVerifiedAtRef.current = 0;
    if (mountedRef.current) {
      setState((prev) => ({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        hasChecked: true,
        contextGeneration: prev.contextGeneration + 1,
        logoutError: null,
      }));
    }

    emitAuthContextChanged('logout');
    broadcastAuthMessage('logout');
    router.push('/login');
    return { success: true };
  }, [router]);

  const refreshSession = useCallback(async () => {
    await verifySession(true);
  }, [verifySession]);

  const effectiveIsLoading = state.isLoading || (onPortalRoute && !state.hasChecked);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: state.user,
      isAuthenticated: state.isAuthenticated,
      isLoading: effectiveIsLoading,
      contextGeneration: state.contextGeneration,
      logoutError: state.logoutError,
      login,
      logout,
      switchRole,
      refreshSession,
    }),
    [
      state.user,
      state.isAuthenticated,
      effectiveIsLoading,
      state.contextGeneration,
      state.logoutError,
      login,
      logout,
      switchRole,
      refreshSession,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthContext(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
