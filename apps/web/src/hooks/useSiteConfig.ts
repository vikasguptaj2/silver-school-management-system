'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { defaultSiteConfig } from '../config/site';
import { api } from '../lib/api';

export interface PublicAdmissionSessionOption {
  id: string;
  name: string;
  startDate?: string;
  endDate?: string;
  status?: string;
  isDefault?: boolean;
}

type SiteConfigSnapshot = typeof defaultSiteConfig & {
  alternatePhone?: string;
  availableAdmissionSessions: PublicAdmissionSessionOption[];
};

const INITIAL_SNAPSHOT: SiteConfigSnapshot = {
  ...defaultSiteConfig,
  alternatePhone: defaultSiteConfig.altPhone,
  availableAdmissionSessions: [],
};

let currentSnapshot: SiteConfigSnapshot = INITIAL_SNAPSHOT;
let hasInitialized = false;
let inFlightSync: Promise<void> | null = null;
let eventListenerAttached = false;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

async function syncSiteConfigFromServer(bypassCache = false): Promise<void> {
  if (inFlightSync && !bypassCache) return inFlightSync;

  inFlightSync = (async () => {
    try {
      const res = await api.schoolSettings.get(undefined, { bypassCache });
      if (!res.success || !res.data) return;

      const serverData = res.data as {
        settings?: Record<string, unknown>;
        curriculum?: unknown[];
        websiteContent?: Record<string, unknown>;
        admissionOpen?: boolean;
        activeAcademicSession?: PublicAdmissionSessionOption | null;
        availableAdmissionSessions?: PublicAdmissionSessionOption[];
      };

      const settingsObj = serverData.settings || {};
      const phone1 = String(settingsObj.phone || defaultSiteConfig.phone || '').trim();
      const phone2 = String(
        settingsObj.altPhone || settingsObj.alternatePhone || defaultSiteConfig.altPhone || ''
      ).trim();

      const serverCurriculum =
        Array.isArray(serverData.curriculum) && serverData.curriculum.length > 0
          ? serverData.curriculum
          : defaultSiteConfig.curriculum;

      const resolvedSessionName =
        serverData.activeAcademicSession?.name ||
        (typeof settingsObj.academicSession === 'string' && settingsObj.academicSession.trim()) ||
        defaultSiteConfig.academicSession;

      currentSnapshot = {
        ...currentSnapshot,
        ...settingsObj,
        academicSession: resolvedSessionName,
        phone: phone1,
        altPhone: phone2,
        alternatePhone: phone2,
        phones: [phone1, phone2].filter(Boolean),
        curriculum: serverCurriculum as typeof defaultSiteConfig.curriculum,
        availableAdmissionSessions: Array.isArray(serverData.availableAdmissionSessions)
          ? serverData.availableAdmissionSessions
          : currentSnapshot.availableAdmissionSessions,
      };
      notifyListeners();
    } catch {
      // Keep default fallback configuration safely for public presentation
    } finally {
      inFlightSync = null;
    }
  })();

  return inFlightSync;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): SiteConfigSnapshot {
  return currentSnapshot;
}

function getServerSnapshot(): SiteConfigSnapshot {
  return INITIAL_SNAPSHOT;
}

export function useSiteConfig() {
  const config = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (typeof window !== 'undefined' && !eventListenerAttached) {
      eventListenerAttached = true;
      window.addEventListener('site-config-updated', () => {
        void syncSiteConfigFromServer(true);
      });
    }
    if (!hasInitialized) {
      hasInitialized = true;
      void syncSiteConfigFromServer();
    }
  }, []);

  return config;
}
