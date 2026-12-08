'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '../lib/api';
import type { LoginInput } from '@sdicusasa/shared';

export interface AuthState {
  user: {
    id: string;
    email: string;
    role: 'admin' | 'teacher' | 'student' | 'parent';
    profileId?: string;
    profileName?: string;
  } | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

export function useAuth() {
  const [state, setState] = useState<AuthState>({
    user: null,
    token: null,
    isAuthenticated: false,
    isLoading: true,
  });

  const router = useRouter();

  useEffect(() => {
    const handleExpired = () => {
      setState({
        user: null,
        token: null,
        isAuthenticated: false,
        isLoading: false,
      });
      router.push('/login');
    };

    window.addEventListener('auth-session-expired', handleExpired);

    try {
      const storedToken = localStorage.getItem('sms_auth_token');
      const storedUser = localStorage.getItem('sms_auth_user');

      if (storedToken && storedUser) {
        const userObj = JSON.parse(storedUser);
        setState({
          user: userObj,
          token: storedToken,
          isAuthenticated: true,
          isLoading: false,
        });
      } else {
        setState((prev) => ({ ...prev, isLoading: false }));
      }
    } catch {
      setState((prev) => ({ ...prev, isLoading: false }));
    }

    return () => {
      window.removeEventListener('auth-session-expired', handleExpired);
    };
  }, [router]);

  const login = async (credentials: LoginInput) => {
    try {
      const res = await api.auth.login(credentials);
      if (res.success && res.data) {
        const { token, user } = res.data;
        localStorage.setItem('sms_auth_token', token);
        localStorage.setItem('sms_auth_user', JSON.stringify(user));

        setState({
          user,
          token,
          isAuthenticated: true,
          isLoading: false,
        });

        // Navigate based on role
        if (user.role === 'admin') router.push('/admin');
        else if (user.role === 'teacher') router.push('/teacher');
        else if (user.role === 'student') router.push('/student');
        else router.push('/');

        return { success: true };
      }
      return { success: false, error: 'Login failed' };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Invalid credentials';
      return { success: false, error: message };
    }
  };

  const logout = useCallback(() => {
    localStorage.removeItem('sms_auth_token');
    localStorage.removeItem('sms_auth_user');
    setState({
      user: null,
      token: null,
      isAuthenticated: false,
      isLoading: false,
    });
    router.push('/login');
  }, [router]);

  return {
    ...state,
    login,
    logout,
  };
}
