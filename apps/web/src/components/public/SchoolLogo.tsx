'use client';

import React from 'react';
import { useSiteConfig } from '../../hooks/useSiteConfig';

interface SchoolLogoProps {
  className?: string;
  showSubtitle?: boolean;
  lightMode?: boolean;
}

export function SchoolLogo({ className = '', showSubtitle = true, lightMode = false }: SchoolLogoProps) {
  const config = useSiteConfig();

  return (
    <div className={`flex items-center gap-2.5 sm:gap-3.5 min-w-0 ${className}`}>
      {/* Institutional Crest Emblem / Logo */}
      <div className="relative w-11 h-11 sm:w-14 sm:h-14 shrink-0 rounded-2xl overflow-hidden shadow-md bg-white p-0.5 border border-amber-400/40 flex items-center justify-center">
        <img
          src={config.logo || '/logo/samudri_logo.png'}
          alt={config.shortName || 'SDIC USASA Logo'}
          className="w-full h-full object-contain scale-115"
        />
      </div>

      {/* School Name & Hindi Branding */}
      <div className="flex flex-col min-w-0">
        <div className="flex items-center gap-1.5">
          <span className={`font-black text-sm sm:text-base md:text-lg tracking-tight leading-tight truncate ${lightMode ? 'text-white' : 'text-slate-900'}`}>
            {config.shortName}
          </span>
          <span className="text-[9px] sm:text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300/60 uppercase shrink-0">
            U.P. Board
          </span>
        </div>

        {showSubtitle && (
          <div className="min-w-0">
            <span className={`text-xs font-bold tracking-tight leading-tight mt-0.5 hidden sm:block truncate ${lightMode ? 'text-slate-200' : 'text-slate-800'}`}>
              {config.name}
            </span>
            <span className={`text-[10px] font-medium tracking-tight truncate block ${lightMode ? 'text-amber-400/90' : 'text-slate-500'}`}>
              {config.hindiName}
              <span className="hidden sm:inline"> • Code: {config.schoolCode}</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
