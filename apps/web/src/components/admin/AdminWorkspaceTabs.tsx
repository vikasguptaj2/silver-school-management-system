'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '../../hooks/useAuth';
import { BookOpen, CalendarCheck, Calendar, Award, GraduationCap, Bell, ImageIcon, Mail, Layers } from 'lucide-react';

interface WorkspaceTabDef {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  requiredAny?: string[];
}

export function AdminWorkspaceTabs({ group }: { group: 'academics' | 'website' }) {
  const pathname = usePathname();
  const { user } = useAuth();

  const hasFullAdmin =
    !user ||
    user.activeRole === 'owner' ||
    user.activeRole === 'admin' ||
    (user.permissions || []).includes('*');

  const canPerm = (requiredAny?: string[]) => {
    if (hasFullAdmin || !requiredAny || requiredAny.length === 0) return true;
    const set = new Set(user?.permissions || []);
    return requiredAny.some((p) => set.has(p));
  };

  const tabsByGroup: Record<'academics' | 'website', WorkspaceTabDef[]> = {
    academics: [
      { label: 'Classes & Subjects', href: '/admin/classes', icon: BookOpen, requiredAny: ['academics.manage'] },
      { label: 'Attendance', href: '/admin/attendance', icon: CalendarCheck, requiredAny: ['attendance.read', 'attendance.manage'] },
      { label: 'Timetable & Homework', href: '/admin/academics-ops', icon: Calendar, requiredAny: ['academics.manage'] },
      { label: 'Exams & Results', href: '/admin/results', icon: Award, requiredAny: ['exams.manage'] },
      { label: 'Annual Promotion', href: '/admin/promotions', icon: GraduationCap, requiredAny: ['academics.manage', 'students.manage'] },
    ],
    website: [
      { label: 'Notices & Circulars', href: '/admin/notices', icon: Bell, requiredAny: ['content.manage'] },
      { label: 'Photo Gallery', href: '/admin/gallery', icon: ImageIcon, requiredAny: ['content.manage'] },
      { label: 'Contact Enquiries', href: '/admin/contact', icon: Mail, requiredAny: ['content.manage'] },
      { label: 'Public Curriculum', href: '/admin/curriculum', icon: Layers, requiredAny: ['content.manage', 'academics.manage'] },
    ],
  };

  const visibleTabs = tabsByGroup[group].filter((t) => canPerm(t.requiredAny));

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3 text-xs font-bold">
      {visibleTabs.map((tab) => {
        const Icon = tab.icon;
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl transition-all ${
              active
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </div>
  );
}
