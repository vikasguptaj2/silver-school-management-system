'use client';

import React from 'react';
import { Bell, Search, User, Menu } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { useAuth } from '../../hooks/useAuth';

export interface PortalHeaderProps {
  title: string;
  subtitle?: string;
  role: 'admin' | 'teacher' | 'student';
  onToggleSidebar?: () => void;
}

export function PortalHeader({ title, subtitle, role, onToggleSidebar }: PortalHeaderProps) {
  const { user } = useAuth();

  const roleBadges = {
    admin: { label: 'Administrator', variant: 'danger' as const },
    teacher: { label: 'Faculty / Teacher', variant: 'info' as const },
    student: { label: 'Student', variant: 'success' as const },
  };

  return (
    <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-6 py-3.5 sm:py-4 flex items-center justify-between shadow-2xs">
      <div className="flex items-center gap-3 min-w-0">
        {onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            className="lg:hidden p-1.5 -ml-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
            aria-label="Open Navigation Menu"
          >
            <Menu className="w-5 h-5" />
          </button>
        )}
        <div className="min-w-0 truncate">
          <h1 className="text-base sm:text-lg md:text-xl font-black text-slate-900 tracking-tight truncate">{title}</h1>
          {subtitle && <p className="hidden sm:block text-xs text-slate-500 mt-0.5 truncate">{subtitle}</p>}
        </div>
      </div>

      <div className="flex items-center gap-4">
        <Badge variant={roleBadges[role].variant} className="hidden sm:inline-flex">
          {roleBadges[role].label}
        </Badge>

        <div className="flex items-center gap-2.5 pl-3 border-l border-slate-200">
          <div className="w-8 h-8 rounded-full bg-indigo-100 border border-indigo-200 text-indigo-700 flex items-center justify-center font-bold text-xs">
            {user?.profileName ? user.profileName[0] : <User className="w-4 h-4" />}
          </div>
          <div className="hidden md:block text-left">
            <span className="block text-xs font-bold text-slate-800 leading-tight">
              {user?.profileName || 'Authenticated User'}
            </span>
            <span className="block text-[11px] text-slate-500 truncate max-w-[150px]">
              {user?.email}
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
