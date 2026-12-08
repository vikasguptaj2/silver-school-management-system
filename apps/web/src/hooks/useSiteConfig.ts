'use client';

import { useState, useEffect, useCallback } from 'react';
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

export function useSiteConfig() {
  const [config, setConfig] = useState({
    ...defaultSiteConfig,
    availableAdmissionSessions: [] as PublicAdmissionSessionOption[],
  });

  const syncFromServer = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await api.schoolSettings.get(signal);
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
      const phone2 = String(settingsObj.altPhone || settingsObj.alternatePhone || defaultSiteConfig.altPhone || '').trim();

      const serverCurriculum = Array.isArray(serverData.curriculum) && serverData.curriculum.length > 0
        ? serverData.curriculum
        : defaultSiteConfig.curriculum;

      const resolvedSessionName =
        serverData.activeAcademicSession?.name ||
        (typeof settingsObj.academicSession === 'string' && settingsObj.academicSession.trim()) ||
        defaultSiteConfig.academicSession;

      setConfig((prev) => ({
        ...prev,
        ...settingsObj,
        academicSession: resolvedSessionName,
        phone: phone1,
        altPhone: phone2,
        alternatePhone: phone2,
        phones: [phone1, phone2].filter(Boolean),
        curriculum: serverCurriculum as typeof defaultSiteConfig.curriculum,
        availableAdmissionSessions: Array.isArray(serverData.availableAdmissionSessions)
          ? serverData.availableAdmissionSessions
          : prev.availableAdmissionSessions,
      }));
    } catch {
      // Keep default fallback configuration safely for public presentation
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void syncFromServer(controller.signal);
    }, 0);

    const handleUpdated = () => {
      void syncFromServer();
    };

    window.addEventListener('site-config-updated', handleUpdated);
    return () => {
      clearTimeout(timer);
      controller.abort();
      window.removeEventListener('site-config-updated', handleUpdated);
    };
  }, [syncFromServer]);

  return config;
}
