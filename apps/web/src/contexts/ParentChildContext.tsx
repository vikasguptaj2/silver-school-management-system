'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AUTH_CONTEXT_CHANGED_EVENT } from './AuthContext';
import { useAuth } from '../hooks/useAuth';
import { api } from '../lib/api';

export interface ChildEnrollmentSummary {
  id: string;
  academicSessionId: string;
  sessionName: string;
  sessionStatus: string;
  sectionId: string;
  className?: string;
  sectionName?: string;
  rollNumber?: string;
  status: string;
}

export interface LinkedChildSummary {
  studentId: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  relationship: string;
  accessScope: 'full' | 'academics_only' | 'fees_only';
  academicSessionId?: string;
  sessionName?: string;
  currentSectionId?: string;
  className?: string;
  sectionName?: string;
  rollNumber?: string;
  currentEnrollmentStatus?: string;
  enrollments?: ChildEnrollmentSummary[];
}

const PARENT_CHILD_STORAGE_KEY = 'sdic_parent_child_context';

function readStoredSelection(): { studentId?: string; sessionId?: string } {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(PARENT_CHILD_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { studentId?: string; sessionId?: string };
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredSelection(studentId: string, sessionId: string) {
  if (typeof window === 'undefined') return;
  try {
    if (!studentId) {
      window.sessionStorage.removeItem(PARENT_CHILD_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(
        PARENT_CHILD_STORAGE_KEY,
        JSON.stringify({ studentId, sessionId })
      );
    }
  } catch {
    // Ignore storage restriction errors
  }
}

function getEnrollmentsForChild(child: LinkedChildSummary | null): ChildEnrollmentSummary[] {
  if (!child) return [];
  if (Array.isArray(child.enrollments) && child.enrollments.length > 0) {
    return child.enrollments;
  }
  if (child.academicSessionId) {
    return [
      {
        id: child.academicSessionId,
        academicSessionId: child.academicSessionId,
        sessionName: child.sessionName || 'Current Session',
        sessionStatus: 'active',
        sectionId: child.currentSectionId || '',
        className: child.className,
        sectionName: child.sectionName,
        rollNumber: child.rollNumber,
        status: child.currentEnrollmentStatus || 'active',
      },
    ];
  }
  return [];
}

function pickDefaultSessionForChild(child: LinkedChildSummary | null, preferredSessionId?: string): string {
  const list = getEnrollmentsForChild(child);
  if (preferredSessionId && list.some((e) => e.academicSessionId === preferredSessionId)) {
    return preferredSessionId;
  }
  const active =
    list.find((e) => e.sessionStatus === 'active' || e.status === 'active') || list[0];
  return active?.academicSessionId || child?.academicSessionId || '';
}

interface ParentChildContextValue {
  isParentUser: boolean;
  children: LinkedChildSummary[];
  isLoadingChildren: boolean;
  childrenError: string | null;
  selectedChildId: string;
  selectedChild: LinkedChildSummary | null;
  selectedSessionId: string;
  childEnrollments: ChildEnrollmentSummary[];
  activeEnrollment: ChildEnrollmentSummary | null;
  activeScope: 'full' | 'academics_only' | 'fees_only';
  canReadAcademics: boolean;
  canReadFees: boolean;
  childContextQuery: string;
  setSelectedChildId: (studentId: string) => void;
  setSelectedSessionId: (sessionId: string) => void;
  refreshChildren: () => Promise<void>;
}

const ParentChildContext = createContext<ParentChildContextValue | undefined>(undefined);

export function ParentChildProvider({ children: reactChildren }: { children: React.ReactNode }) {
  const { user, isAuthenticated, contextGeneration } = useAuth();
  const isParentUser =
    Boolean(isAuthenticated) &&
    (user?.activeRole === 'guardian' ||
      user?.activeRole === 'parent' ||
      user?.role === 'parent');
  const currentIdentityKey =
    isParentUser && user?.userId
      ? `${user.userId}:${user.activeRole}:${contextGeneration}`
      : '';

  const [linkedChildren, setLinkedChildren] = useState<LinkedChildSummary[]>([]);
  const [isLoadingChildren, setIsLoadingChildren] = useState(false);
  const [loadedIdentityKey, setLoadedIdentityKey] = useState('');
  const [childrenError, setChildrenError] = useState<string | null>(null);
  const [selectedChildId, setSelectedChildIdState] = useState('');
  const [selectedSessionId, setSelectedSessionIdState] = useState('');
  const loadGenRef = useRef(0);
  const activeControllerRef = useRef<AbortController | null>(null);

  const syncBrowserUrlIfPortal = useCallback(
    (studentId: string, sessionId: string, historyMode: 'replace' | 'push' = 'replace') => {
      if (typeof window === 'undefined' || !studentId) return;
      const path = window.location.pathname;
      if (path !== '/parent' && !path.startsWith('/student')) return;
      try {
        const url = new URL(window.location.href);
        const nextUrl = (() => {
          url.searchParams.set('studentId', studentId);
          if (sessionId) {
            url.searchParams.set('academicSessionId', sessionId);
          } else {
            url.searchParams.delete('academicSessionId');
          }
          return url.toString();
        })();
        if (nextUrl === window.location.href) return;
        if (historyMode === 'push') {
          window.history.pushState(window.history.state, '', nextUrl);
        } else {
          window.history.replaceState(window.history.state, '', nextUrl);
        }
      } catch {
        // Ignore history API failures
      }
    },
    []
  );

  const loadChildren = useCallback(async (signal?: AbortSignal) => {
    if (!isParentUser || !currentIdentityKey) {
      loadGenRef.current += 1;
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      setLinkedChildren([]);
      setSelectedChildIdState('');
      setSelectedSessionIdState('');
      setLoadedIdentityKey('');
      setChildrenError(null);
      setIsLoadingChildren(false);
      return;
    }

    const gen = ++loadGenRef.current;
    setIsLoadingChildren(true);
    setChildrenError(null);
    try {
      const res = await api.guardians.myChildren(signal);
      if (signal?.aborted || gen !== loadGenRef.current) return;
      const list = Array.isArray(res.data) ? (res.data as LinkedChildSummary[]) : [];
      setLinkedChildren(list);
      if (list.length === 0) {
        setSelectedChildIdState('');
        setSelectedSessionIdState('');
        writeStoredSelection('', '');
        setLoadedIdentityKey(currentIdentityKey);
        return;
      }

      const sp = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      const urlStudentId = sp?.get('studentId') || '';
      const urlSessionId = sp?.get('academicSessionId') || '';
      const stored = readStoredSelection();

      const chosenChild =
        (urlStudentId && list.find((c) => c.studentId === urlStudentId)) ||
        (stored.studentId && list.find((c) => c.studentId === stored.studentId)) ||
        list[0];

      const preferredSession =
        urlStudentId && chosenChild.studentId === urlStudentId
          ? urlSessionId
          : chosenChild.studentId === stored.studentId
            ? stored.sessionId
            : undefined;

      const resolvedSessionId = pickDefaultSessionForChild(chosenChild, preferredSession);
      setSelectedChildIdState(chosenChild.studentId);
      setSelectedSessionIdState(resolvedSessionId);
      writeStoredSelection(chosenChild.studentId, resolvedSessionId);
      syncBrowserUrlIfPortal(chosenChild.studentId, resolvedSessionId, 'replace');
      setLoadedIdentityKey(currentIdentityKey);
    } catch (err: unknown) {
      if (signal?.aborted || (err as Error)?.name === 'AbortError' || gen !== loadGenRef.current) return;
      setChildrenError(err instanceof Error ? err.message : 'Unable to load linked child accounts.');
      setLoadedIdentityKey(currentIdentityKey);
    } finally {
      if (!signal?.aborted && gen === loadGenRef.current) {
        setIsLoadingChildren(false);
      }
    }
  }, [isParentUser, currentIdentityKey, syncBrowserUrlIfPortal]);

  useEffect(() => {
    const controller = new AbortController();
    activeControllerRef.current = controller;
    const timer = setTimeout(() => {
      void loadChildren(controller.signal);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
    };
  }, [loadChildren]);

  // Clear child selection on auth switches / logout
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleAuthChange = () => {
      loadGenRef.current += 1;
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      writeStoredSelection('', '');
      setLinkedChildren([]);
      setSelectedChildIdState('');
      setSelectedSessionIdState('');
      setLoadedIdentityKey('');
      setChildrenError(null);
      setIsLoadingChildren(false);
    };
    window.addEventListener(AUTH_CONTEXT_CHANGED_EVENT, handleAuthChange);
    return () => window.removeEventListener(AUTH_CONTEXT_CHANGED_EVENT, handleAuthChange);
  }, []);

  // Re-sync if browser Back/Forward updates URL ?studentId= / ?academicSessionId=
  useEffect(() => {
    if (typeof window === 'undefined' || !isParentUser || linkedChildren.length === 0) return;
    const handlePopState = () => {
      const sp = new URLSearchParams(window.location.search);
      const urlStudentId = sp.get('studentId');
      const urlSessionId = sp.get('academicSessionId') || undefined;
      if (!urlStudentId) return;
      const match = linkedChildren.find((c) => c.studentId === urlStudentId);
      if (!match) return;
      const nextSession = pickDefaultSessionForChild(match, urlSessionId);
      setSelectedChildIdState(match.studentId);
      setSelectedSessionIdState(nextSession);
      writeStoredSelection(match.studentId, nextSession);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isParentUser, linkedChildren]);

  const setSelectedChildId = useCallback(
    (studentId: string) => {
      const match = linkedChildren.find((c) => c.studentId === studentId);
      if (!match) return;
      const nextSessionId = pickDefaultSessionForChild(match);
      setSelectedChildIdState(match.studentId);
      setSelectedSessionIdState(nextSessionId);
      writeStoredSelection(match.studentId, nextSessionId);
      syncBrowserUrlIfPortal(match.studentId, nextSessionId, 'push');
    },
    [linkedChildren, syncBrowserUrlIfPortal]
  );

  const setSelectedSessionId = useCallback(
    (sessionId: string) => {
      const activeChildObj = linkedChildren.find((c) => c.studentId === selectedChildId) || null;
      if (!activeChildObj) return;
      const validEnrollmentSession = getEnrollmentsForChild(activeChildObj).some(
        (e) => e.academicSessionId === sessionId
      );
      if (!validEnrollmentSession) return;
      setSelectedSessionIdState(sessionId);
      writeStoredSelection(activeChildObj.studentId, sessionId);
      syncBrowserUrlIfPortal(activeChildObj.studentId, sessionId, 'push');
    },
    [linkedChildren, selectedChildId, syncBrowserUrlIfPortal]
  );

  const selectedChild = useMemo(
    () => (selectedChildId ? linkedChildren.find((c) => c.studentId === selectedChildId) || linkedChildren[0] || null : linkedChildren[0] || null),
    [linkedChildren, selectedChildId]
  );

  const childEnrollments = useMemo(() => getEnrollmentsForChild(selectedChild), [selectedChild]);

  const activeEnrollment = useMemo(
    () => childEnrollments.find((e) => e.academicSessionId === selectedSessionId) || childEnrollments[0] || null,
    [childEnrollments, selectedSessionId]
  );

  const activeScope = selectedChild?.accessScope || 'full';
  const canReadAcademics = Boolean(selectedChild) && (activeScope === 'full' || activeScope === 'academics_only');
  const canReadFees = Boolean(selectedChild) && (activeScope === 'full' || activeScope === 'fees_only');

  const childContextQuery = selectedChildId
    ? `?studentId=${encodeURIComponent(selectedChildId)}${
        selectedSessionId ? `&academicSessionId=${encodeURIComponent(selectedSessionId)}` : ''
      }`
    : '';

  const refreshChildren = useCallback(async () => {
    await loadChildren();
  }, [loadChildren]);

  const effectiveIsLoadingChildren =
    isLoadingChildren || Boolean(currentIdentityKey && loadedIdentityKey !== currentIdentityKey);

  return (
    <ParentChildContext.Provider
      value={{
        isParentUser,
        children: linkedChildren,
        isLoadingChildren: effectiveIsLoadingChildren,
        childrenError,
        selectedChildId,
        selectedChild,
        selectedSessionId,
        childEnrollments,
        activeEnrollment,
        activeScope,
        canReadAcademics,
        canReadFees,
        childContextQuery,
        setSelectedChildId,
        setSelectedSessionId,
        refreshChildren,
      }}
    >
      {reactChildren}
    </ParentChildContext.Provider>
  );
}

export function useParentChild() {
  const ctx = useContext(ParentChildContext);
  if (!ctx) {
    throw new Error('useParentChild must be used within a ParentChildProvider');
  }
  return ctx;
}
