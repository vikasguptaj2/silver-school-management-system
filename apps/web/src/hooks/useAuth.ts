'use client';

export type { AuthContextValue, AuthState, AuthUser, LoginCredentials } from '../contexts/AuthContext';
import { useAuthContext } from '../contexts/AuthContext';

export function useAuth() {
  return useAuthContext();
}
