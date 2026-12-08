'use client';

import React from 'react';
import { Lock, History, RotateCcw } from 'lucide-react';
import { useAcademicSession } from '../../hooks/useAcademicSession';
import { SessionStatusIndicator } from './SessionStatusIndicator';

export function AcademicContextHeader() {
  const { selectedSession, activeSession, resetToActiveSession } = useAcademicSession();

  if (!selectedSession || selectedSession.id === activeSession?.id) {
    return null;
  }

  const isArchived = selectedSession.status === 'archived';

  return (
    <div
      className={`px-4 py-2.5 rounded-2xl border text-xs flex flex-wrap items-center justify-between gap-2 no-print print:hidden ${
        isArchived
          ? 'bg-slate-100 border-slate-300 text-slate-700'
          : 'bg-amber-50 border-amber-200 text-amber-900'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {isArchived ? (
          <Lock className="w-4 h-4 text-slate-500 shrink-0" />
        ) : (
          <History className="w-4 h-4 text-amber-600 shrink-0" />
        )}
        <span className="font-semibold truncate">
          {isArchived
            ? `Viewing Archived Session ${selectedSession.name} — Read-Only Historical Mode`
            : `Viewing Non-Active Session ${selectedSession.name} (${selectedSession.status})`}
        </span>
        <SessionStatusIndicator status={selectedSession.status} compact />
      </div>

      {activeSession && (
        <button
          type="button"
          onClick={resetToActiveSession}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold text-[11px] cursor-pointer shrink-0"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Switch to Active ({activeSession.name})</span>
        </button>
      )}
    </div>
  );
}
