'use client';

import { useState, useEffect } from 'react';
import { defaultSiteConfig } from '../config/site';

export function useSiteConfig() {
  const [config, setConfig] = useState(defaultSiteConfig);

  useEffect(() => {
    const sync = () => {
      try {
        const raw = localStorage.getItem('sdic_school_settings');
        const parsed = raw ? JSON.parse(raw) : {};
        const p1 = (parsed.phone || defaultSiteConfig.phone || '').trim();
        const p2 = (parsed.altPhone || parsed.alternatePhone || defaultSiteConfig.altPhone || '').trim();

        // Load custom curriculum from localStorage if modified by admin
        const rawCurriculum = localStorage.getItem('sdic_curriculum');
        const parsedCurriculum = rawCurriculum ? JSON.parse(rawCurriculum) : null;
        const activeCurriculum = Array.isArray(parsedCurriculum) && parsedCurriculum.length > 0
          ? parsedCurriculum
          : (parsed.curriculum || defaultSiteConfig.curriculum);

        setConfig({
          ...defaultSiteConfig,
          ...parsed,
          phone: p1,
          altPhone: p2,
          alternatePhone: p2,
          phones: [p1, p2].filter(Boolean),
          curriculum: activeCurriculum,
        });
      } catch {}
    };

    sync();
    window.addEventListener('storage', sync);
    window.addEventListener('site-config-updated', sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('site-config-updated', sync);
    };
  }, []);

  return config;
}
