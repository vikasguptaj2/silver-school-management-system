'use client';

import React from 'react';
import { Calendar } from 'lucide-react';
import { useAcademicSession } from '../../hooks/useAcademicSession';
import { SessionStatusIndicator } from './SessionStatusIndicator';

interface AcademicSessionSelectorProps {
  compact?: boolean;
  className?: string;
}

export function AcademicSessionSelector({ compact = false, className = '' }: AcademicSessionSelectorProps) {
  const { sessions, selectedSessionId, selectedSession, setSelectedSessionId, isLoadingSessions } =
    useAcademicSession();

  if (sessions.length === 0 && !isLoadingSessions) {
    return null;
  }

  return (
    <div className={`inline-flex items-center gap-1.5 ${className}`}>
      <div className="relative inline-flex items-center">
        <Calendar className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-2.5" />
        <select
          value={selectedSessionId}
          disabled={isLoadingSessions || sessions.length === 0}
          onChange={(e) => setSelectedSessionId(e.target.value)}
          aria-label="Academic Session Context"
          className={`pl-7 pr-2.5 border border-slate-200 rounded-xl bg-slate-50 text-slate-800 font-bold cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 ${
            compact ? 'py-1.5 text-xs' : 'py-2 text-xs'
          }`}
        >
          {sessions.length === 0 ? (
            <option value="">Loading sessions...</option>
          ) : (
            sessions.map((s) => (
              <option key={s.id} value={s.id}>
                Session: {s.name}
                {s.isCurrent || s.isDefault ? ' (Current)' : s.status === 'archived' ? ' (Archived)' : ''}
              </option>
            ))
          )}
        </select>
      </div>

      {!compact && selectedSession && (
        <SessionStatusIndicator status={selectedSession.status} compact />
      )}
    </div>
  );
}
