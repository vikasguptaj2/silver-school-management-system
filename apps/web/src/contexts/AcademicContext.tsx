'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { parseAcademicSession } from '@sdicusasa/shared';
import { api } from '../lib/api';
import { AUTH_CONTEXT_CHANGED_EVENT } from './AuthContext';

export interface AcademicSessionOption {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: 'draft' | 'active' | 'closing' | 'archived' | string;
  isDefault?: boolean;
  isCurrent?: boolean;
  version?: number;
}

interface AcademicContextValue {
  sessions: AcademicSessionOption[];
  selectedSessionId: string;
  selectedSession: AcademicSessionOption | null;
  activeSession: AcademicSessionOption | null;
  fallbackSessionName: string;
  isLoadingSessions: boolean;
  isReadOnlySession: boolean;
  setSelectedSessionId: (sessionId: string) => void;
  resetToActiveSession: () => void;
  ensureSessionsLoaded: () => Promise<AcademicSessionOption[]>;
  refreshSessions: () => Promise<AcademicSessionOption[]>;
}

const STORAGE_KEY = 'sdic_selected_academic_session_id';

const AcademicContext = createContext<AcademicContextValue | null>(null);

export function AcademicProvider({ children }: { children: React.ReactNode }) {
  const [sessions, setSessions] = useState<AcademicSessionOption[]>([]);
  const [selectedSessionId, setSelectedSessionIdState] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      return window.sessionStorage.getItem(STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);
  const inFlightRef = useRef<Promise<AcademicSessionOption[]> | null>(null);
  const hasLoadedRef = useRef(false);
  const requestGenRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const persistSelection = useCallback((id: string) => {
    setSelectedSessionIdState(id);
    if (typeof window !== 'undefined') {
      try {
        if (id) window.sessionStorage.setItem(STORAGE_KEY, id);
        else window.sessionStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignore storage quota / privacy mode errors
      }
    }
  }, []);

  const resetContextOnAuthChange = useCallback(() => {
    requestGenRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    hasLoadedRef.current = false;
    inFlightRef.current = null;
    setIsLoadingSessions(false);
    setSessions([]);
    persistSelection('');
  }, [persistSelection]);

  useEffect(() => {
    const handleAuthChange = () => {
      resetContextOnAuthChange();
    };
    window.addEventListener(AUTH_CONTEXT_CHANGED_EVENT, handleAuthChange);
    return () => {
      window.removeEventListener(AUTH_CONTEXT_CHANGED_EVENT, handleAuthChange);
    };
  }, [resetContextOnAuthChange]);

  const fetchAndSyncSessions = useCallback(async (): Promise<AcademicSessionOption[]> => {
    if (inFlightRef.current) return inFlightRef.current;

    const gen = ++requestGenRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const promise = (async () => {
      setIsLoadingSessions(true);
      try {
        const res = await api.classes.getSessions(controller.signal);
        if (gen !== requestGenRef.current || controller.signal.aborted) {
          return [];
        }
        const rows = Array.isArray(res.data) ? (res.data as AcademicSessionOption[]) : [];
        hasLoadedRef.current = true;
        setSessions(rows);

        const defaultSess =
          rows.find((s) => Boolean(s.isCurrent || s.isDefault)) ||
          rows.find((s) => s.status === 'active') ||
          rows[0] ||
          null;

        setSelectedSessionIdState((prev) => {
          const validPrev = prev && rows.some((r) => r.id === prev) ? prev : '';
          const next = validPrev || defaultSess?.id || '';
          if (typeof window !== 'undefined') {
            try {
              if (next) window.sessionStorage.setItem(STORAGE_KEY, next);
              else window.sessionStorage.removeItem(STORAGE_KEY);
            } catch {
              // Ignore storage access restrictions
            }
          }
          return next;
        });

        return rows;
      } catch {
        return [];
      } finally {
        if (gen === requestGenRef.current) {
          setIsLoadingSessions(false);
          inFlightRef.current = null;
          abortControllerRef.current = null;
        }
      }
    })();

    inFlightRef.current = promise;
    return promise;
  }, []);

  const ensureSessionsLoaded = useCallback(async () => {
    if (hasLoadedRef.current && sessions.length > 0) return sessions;
    return fetchAndSyncSessions();
  }, [fetchAndSyncSessions, sessions]);

  const activeSession = useMemo(() => {
    return (
      sessions.find((s) => Boolean(s.isCurrent || s.isDefault)) ||
      sessions.find((s) => s.status === 'active') ||
      sessions[0] ||
      null
    );
  }, [sessions]);

  const selectedSession = useMemo(() => {
    return sessions.find((s) => s.id === selectedSessionId) || activeSession || null;
  }, [sessions, selectedSessionId, activeSession]);

  const resetToActiveSession = useCallback(() => {
    if (activeSession?.id) {
      persistSelection(activeSession.id);
    }
  }, [activeSession, persistSelection]);

  const fallbackSessionName = useMemo(() => {
    return selectedSession?.name || activeSession?.name || parseAcademicSession().sessionName;
  }, [selectedSession, activeSession]);

  const isReadOnlySession = selectedSession?.status === 'archived';

  const value = useMemo<AcademicContextValue>(
    () => ({
      sessions,
      selectedSessionId: selectedSession?.id || selectedSessionId,
      selectedSession,
      activeSession,
      fallbackSessionName,
      isLoadingSessions,
      isReadOnlySession,
      setSelectedSessionId: persistSelection,
      resetToActiveSession,
      ensureSessionsLoaded,
      refreshSessions: fetchAndSyncSessions,
    }),
    [
      sessions,
      selectedSession,
      selectedSessionId,
      activeSession,
      fallbackSessionName,
      isLoadingSessions,
      isReadOnlySession,
      persistSelection,
      resetToActiveSession,
      ensureSessionsLoaded,
      fetchAndSyncSessions,
    ]
  );

  return <AcademicContext.Provider value={value}>{children}</AcademicContext.Provider>;
}

export function useAcademicContext(): AcademicContextValue {
  const ctx = useContext(AcademicContext);
  if (!ctx) {
    throw new Error('useAcademicSession must be used inside AcademicProvider.');
  }
  return ctx;
}
