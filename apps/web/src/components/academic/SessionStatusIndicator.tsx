'use client';

import React from 'react';
import { Lock } from 'lucide-react';
import { Badge } from '../ui/Badge';

interface SessionStatusIndicatorProps {
  status?: string | null;
  compact?: boolean;
}

export function SessionStatusIndicator({ status, compact = false }: SessionStatusIndicatorProps) {
  if (!status) return null;

  switch (status) {
    case 'active':
      return (
        <Badge variant="success" className={compact ? 'text-[10px] px-2 py-0.5' : undefined}>
          Active
        </Badge>
      );
    case 'closing':
      return (
        <Badge variant="warning" className={compact ? 'text-[10px] px-2 py-0.5' : undefined}>
          Closing
        </Badge>
      );
    case 'archived':
      return (
        <Badge variant="default" className={compact ? 'text-[10px] px-2 py-0.5 gap-1' : 'gap-1'}>
          <Lock className="w-3 h-3" />
          <span>{compact ? 'Archived' : 'Archived (Read-Only)'}</span>
        </Badge>
      );
    case 'draft':
      return (
        <Badge variant="info" className={compact ? 'text-[10px] px-2 py-0.5' : undefined}>
          Draft
        </Badge>
      );
    default:
      return <Badge variant="default">{status}</Badge>;
  }
}
