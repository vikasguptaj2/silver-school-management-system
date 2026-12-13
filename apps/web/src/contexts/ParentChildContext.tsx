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
  const { user, isAuthenticated } = useAuth();
  const isParentUser =
    Boolean(isAuthenticated) &&
    (user?.activeRole === 'guardian' ||
      user?.activeRole === 'parent' ||
      user?.role === 'parent');

  const [linkedChildren, setLinkedChildren] = useState<LinkedChildSummary[]>([]);
  const [isLoadingChildren, setIsLoadingChildren] = useState(false);
  const [childrenError, setChildrenError] = useState<string | null>(null);
  const [selectedChildId, setSelectedChildIdState] = useState('');
  const [selectedSessionId, setSelectedSessionIdState] = useState('');
  const loadGenRef = useRef(0);

  const syncBrowserUrlIfPortal = useCallback((studentId: string, sessionId: string) => {
    if (typeof window === 'undefined' || !studentId) return;
    const path = window.location.pathname;
    if (path !== '/parent' && !path.startsWith('/student')) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('studentId', studentId);
      if (sessionId) {
        url.searchParams.set('academicSessionId', sessionId);
      } else {
        url.searchParams.delete('academicSessionId');
      }
      window.history.replaceState(window.history.state, '', url.toString());
    } catch {
      // Ignore history API failures
    }
  }, []);

  const loadChildren = useCallback(async (signal?: AbortSignal) => {
    if (!isParentUser) {
      setLinkedChildren([]);
      setSelectedChildIdState('');
      setSelectedSessionIdState('');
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
    } catch (err: unknown) {
      if (signal?.aborted || (err as Error)?.name === 'AbortError' || gen !== loadGenRef.current) return;
      setChildrenError(err instanceof Error ? err.message : 'Unable to load linked child accounts.');
    } finally {
      if (!signal?.aborted && gen === loadGenRef.current) {
        setIsLoadingChildren(false);
      }
    }
  }, [isParentUser]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void loadChildren(controller.signal);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [loadChildren]);

  // Clear child selection on auth switches / logout
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleAuthChange = () => {
      writeStoredSelection('', '');
      setLinkedChildren([]);
      setSelectedChildIdState('');
      setSelectedSessionIdState('');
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
      const match = linkedChildren.find((c) => c.studentId === studentId) || null;
      const nextSessionId = pickDefaultSessionForChild(match);
      setSelectedChildIdState(studentId);
      setSelectedSessionIdState(nextSessionId);
      writeStoredSelection(studentId, nextSessionId);
      syncBrowserUrlIfPortal(studentId, nextSessionId);
    },
    [linkedChildren, syncBrowserUrlIfPortal]
  );

  const setSelectedSessionId = useCallback(
    (sessionId: string) => {
      setSelectedSessionIdState(sessionId);
      if (selectedChildId) {
        writeStoredSelection(selectedChildId, sessionId);
        syncBrowserUrlIfPortal(selectedChildId, sessionId);
      }
    },
    [selectedChildId, syncBrowserUrlIfPortal]
  );

  const selectedChild = useMemo(
    () => linkedChildren.find((c) => c.studentId === selectedChildId) || linkedChildren[0] || null,
    [linkedChildren, selectedChildId]
  );

  const childEnrollments = useMemo(() => getEnrollmentsForChild(selectedChild), [selectedChild]);

  const activeEnrollment = useMemo(
    () => childEnrollments.find((e) => e.academicSessionId === selectedSessionId) || childEnrollments[0] || null,
    [childEnrollments, selectedSessionId]
  );

  const activeScope = selectedChild?.accessScope || 'full';
  const canReadAcademics = activeScope === 'full' || activeScope === 'academics_only';
  const canReadFees = activeScope === 'full' || activeScope === 'fees_only';

  const childContextQuery = selectedChildId
    ? `?studentId=${encodeURIComponent(selectedChildId)}${
        selectedSessionId ? `&academicSessionId=${encodeURIComponent(selectedSessionId)}` : ''
      }`
    : '';

  const refreshChildren = useCallback(async () => {
    await loadChildren();
  }, [loadChildren]);

  return (
    <ParentChildContext.Provider
      value={{
        isParentUser,
        children: linkedChildren,
        isLoadingChildren,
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
