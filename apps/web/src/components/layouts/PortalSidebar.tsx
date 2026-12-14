'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  UserCheck,
  BookOpen,
  CalendarCheck,
  CreditCard,
  Award,
  FileText,
  Bell,
  Settings,
  LogOut,
  ChevronRight,
  ClipboardList,
  Layers,
  FileSpreadsheet,
  Globe,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { useAuth } from '../../hooks/useAuth';
import { useSiteConfig } from '../../hooks/useSiteConfig';
import { useParentChild } from '../../contexts/ParentChildContext';

export interface PortalSidebarProps {
  role: 'admin' | 'teacher' | 'student' | 'parent';
  onClose?: () => void;
}

interface SidebarNavItem {
  label: string;
  href: string;
  baseHref?: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ROLE_DISPLAY_LABELS: Record<string, string> = {
  owner: 'School Owner',
  admin: 'Administrator',
  accountant: 'Accountant',
  admission_officer: 'Admission Officer',
  exam_officer: 'Exam Officer',
  teacher: 'Teacher',
  student: 'Student',
  guardian: 'Parent / Guardian',
  parent: 'Parent / Guardian',
};

export function PortalSidebar({ role, onClose }: PortalSidebarProps) {
  const pathname = usePathname();
  const { logout, logoutError, user } = useAuth();
  const siteConfig = useSiteConfig();
  const { canReadAcademics, canReadFees, childContextQuery } = useParentChild();

  const hasFullAdmin =
    !user ||
    user.activeRole === 'owner' ||
    user.activeRole === 'admin' ||
    (user.permissions || []).includes('*');

  const canAccessNavItem = (requiredAny?: string[]) => {
    if (hasFullAdmin || !requiredAny || requiredAny.length === 0) return true;
    const permSet = new Set(user?.permissions || []);
    return requiredAny.some((p) => permSet.has(p));
  };

  const resolveAcademicsHref = () => {
    if (canAccessNavItem(['academics.manage'])) return '/admin/classes';
    if (canAccessNavItem(['attendance.read', 'attendance.manage'])) return '/admin/attendance';
    if (canAccessNavItem(['exams.manage'])) return '/admin/results';
    if (canAccessNavItem(['promotions.manage'])) return '/admin/promotions';
    return '/admin/classes';
  };

  const resolveWebsiteHref = () => {
    if (canAccessNavItem(['content.manage'])) return '/admin/notices';
    if (canAccessNavItem(['settings.manage'])) return '/admin/curriculum';
    return '/admin/notices';
  };

  const adminNavItems: {
    label: string;
    href: string;
    icon: React.ComponentType<{ className?: string }>;
    requiredAny?: string[];
    matchPrefixes?: string[];
  }[] = [
    { label: 'Dashboard', href: '/admin', icon: LayoutDashboard, matchPrefixes: ['/admin'] },
    {
      label: 'Admissions',
      href: '/admin/admissions',
      icon: ClipboardList,
      requiredAny: ['admissions.manage'],
      matchPrefixes: ['/admin/admissions'],
    },
    {
      label: 'Students',
      href: '/admin/students',
      icon: Users,
      requiredAny: ['students.read', 'students.manage'],
      matchPrefixes: ['/admin/students', '/admin/guardians'],
    },
    {
      label: 'Teachers',
      href: '/admin/teachers',
      icon: UserCheck,
      requiredAny: ['teachers.manage'],
      matchPrefixes: ['/admin/teachers'],
    },
    {
      label: 'Academics',
      href: resolveAcademicsHref(),
      icon: BookOpen,
      requiredAny: ['academics.manage', 'attendance.read', 'attendance.manage', 'exams.manage', 'promotions.manage'],
      matchPrefixes: [
        '/admin/classes',
        '/admin/attendance',
        '/admin/academics-ops',
        '/admin/results',
        '/admin/promotions',
      ],
    },
    {
      label: 'Fees',
      href: '/admin/fees',
      icon: CreditCard,
      requiredAny: ['finance.read', 'finance.manage'],
      matchPrefixes: ['/admin/fees'],
    },
    {
      label: 'Website',
      href: resolveWebsiteHref(),
      icon: Globe,
      requiredAny: ['content.manage', 'settings.manage'],
      matchPrefixes: ['/admin/notices', '/admin/gallery', '/admin/contact', '/admin/curriculum'],
    },
    {
      label: 'Reports',
      href: '/admin/reports',
      icon: FileSpreadsheet,
      requiredAny: ['reports.export', 'finance.read', 'students.read', 'attendance.read', 'exams.manage'],
      matchPrefixes: ['/admin/reports'],
    },
    {
      label: 'Settings',
      href: '/admin/settings',
      icon: Settings,
      matchPrefixes: ['/admin/settings', '/admin/audit-logs', '/admin/setup'],
    },
  ];

  const visibleAdminItems = adminNavItems.filter((item) => canAccessNavItem(item.requiredAny));

  const teacherNav: SidebarNavItem[] = [
    { label: 'Dashboard', href: '/teacher', icon: LayoutDashboard },
    { label: 'My Students', href: '/teacher/students', icon: Users },
    { label: 'Mark Attendance', href: '/teacher/attendance', icon: CalendarCheck },
    { label: 'Classes & Subjects', href: '/teacher/classes', icon: BookOpen },
    { label: 'Timetable & Homework', href: '/teacher/academics-ops', icon: Layers },
    { label: 'Marks Entry', href: '/teacher/results', icon: Award },
  ];

  const studentNav: SidebarNavItem[] = [
    { label: 'My Profile', href: '/student', icon: LayoutDashboard },
    { label: 'Attendance', href: '/student/attendance', icon: CalendarCheck },
    { label: 'Timetable & Homework', href: '/student/academics-ops', icon: BookOpen },
    { label: 'Fees & Receipts', href: '/student/fees', icon: CreditCard },
    { label: 'Documents', href: '/student/documents', icon: FileText },
    { label: 'Exam Report Card', href: '/student/results', icon: Award },
    { label: 'Notices', href: '/student/notices', icon: Bell },
  ];

  const parentNav: SidebarNavItem[] = [
    { label: 'Family Overview', href: '/parent', baseHref: '/parent', icon: LayoutDashboard, visible: true },
    {
      label: 'Attendance Log',
      href: childContextQuery ? `/student/attendance${childContextQuery}` : '/student/attendance',
      baseHref: '/student/attendance',
      icon: CalendarCheck,
      visible: canReadAcademics,
    },
    {
      label: 'Timetable & Homework',
      href: childContextQuery ? `/student/academics-ops${childContextQuery}` : '/student/academics-ops',
      baseHref: '/student/academics-ops',
      icon: BookOpen,
      visible: canReadAcademics,
    },
    {
      label: 'Fee Payment & Receipts',
      href: childContextQuery ? `/student/fees${childContextQuery}` : '/student/fees',
      baseHref: '/student/fees',
      icon: CreditCard,
      visible: canReadFees,
    },
    {
      label: 'Exam Report Card',
      href: childContextQuery ? `/student/results${childContextQuery}` : '/student/results',
      baseHref: '/student/results',
      icon: Award,
      visible: canReadAcademics,
    },
    {
      label: 'Document Vault',
      href: childContextQuery ? `/student/documents${childContextQuery}` : '/student/documents',
      baseHref: '/student/documents',
      icon: FileText,
      visible: canReadAcademics,
    },
    { label: 'Circulars & Notices', href: '/student/notices', baseHref: '/student/notices', icon: Bell, visible: true },
  ]
    .filter((item) => item.visible)
    .map(({ label, href, baseHref, icon }) => ({ label, href, baseHref, icon }));

  const isNavItemActive = (href: string, matchPrefixes?: string[]) => {
    if (href === '/admin') {
      return pathname === '/admin';
    }
    if (matchPrefixes && matchPrefixes.length > 0) {
      return matchPrefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
    }
    return pathname === href;
  };

  return (
    <aside className="w-64 bg-slate-900 text-slate-300 h-full flex flex-col justify-between shrink-0 border-r border-slate-800 select-none">
      {/* Top Header & Nav Container */}
      <div className="flex flex-col min-h-0 flex-1">
        {/* Brand Header */}
        <div className="p-5 border-b border-slate-800 shrink-0 flex items-center justify-between">
          <Link href="/" onClick={() => onClose?.()} className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-white p-0.5 flex items-center justify-center shadow-md shadow-black/40 shrink-0 border border-slate-700/60 overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={siteConfig.logo || '/logo/samudri_logo.png'}
                alt={siteConfig.shortName || 'School Logo'}
                className="w-full h-full object-contain scale-115"
              />
            </div>
            <div className="min-w-0">
              <span className="block font-black text-base text-white tracking-tight leading-tight truncate">
                {siteConfig.shortName || 'School Portal'}
              </span>
              <span className="block text-[10px] font-bold text-indigo-400 uppercase tracking-widest mt-0.5 truncate">
                {role === 'admin' ? 'School Office' : `${role} Portal`} • {siteConfig.academicSession}
              </span>
            </div>
          </Link>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="lg:hidden p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Close Sidebar"
            >
              <span className="sr-only">Close Sidebar</span>✕
            </button>
          )}
        </div>

        {/* Scrollable Navigation Items */}
        <nav className="p-3 space-y-1.5 overflow-y-auto flex-1 custom-scrollbar" aria-label={`${role} sidebar navigation`}>
          {role === 'admin' ? (
            <div className="space-y-1">
              <span className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-500 block">
                School Administration
              </span>
              {visibleAdminItems.map((item) => {
                const Icon = item.icon;
                const isActive = isNavItemActive(item.href, item.matchPrefixes);

                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    onClick={() => onClose?.()}
                    className={cn(
                      'flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all group',
                      isActive
                        ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30 font-bold'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800/80'
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <Icon className={cn('w-4 h-4', isActive ? 'text-white' : 'text-slate-400 group-hover:text-white')} />
                      <span>{item.label}</span>
                    </div>
                    {isActive && <ChevronRight className="w-3.5 h-3.5 opacity-80" />}
                  </Link>
                );
              })}
            </div>
          ) : (
            (role === 'teacher' ? teacherNav : role === 'parent' ? parentNav : studentNav).map((item) => {
              const Icon = item.icon;
              const matchHref = item.baseHref ?? item.href;
              const isActive = pathname === matchHref;

              return (
                <Link
                  key={matchHref}
                  href={item.href}
                  onClick={() => onClose?.()}
                  className={cn(
                    'flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all group',
                    isActive
                      ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30 font-bold'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/80'
                  )}
                >
                  <div className="flex items-center gap-3">
                    <Icon className={cn('w-4 h-4', isActive ? 'text-white' : 'text-slate-400 group-hover:text-white')} />
                    <span>{item.label}</span>
                  </div>
                  {isActive && <ChevronRight className="w-3.5 h-3.5 opacity-80" />}
                </Link>
              );
            })
          )}
        </nav>
      </div>

      {/* User Info & Logout Button */}
      <div className="p-3.5 border-t border-slate-800 bg-slate-950/60 shrink-0">
        <div className="mb-2.5 px-2">
          <p className="text-xs font-bold text-white truncate">{user?.fullName || user?.email}</p>
          <p className="text-[10px] text-indigo-400 uppercase font-semibold tracking-wider truncate">
            {ROLE_DISPLAY_LABELS[user?.activeRole || role] || role}
          </p>
        </div>
        {logoutError && (
          <p className="mb-2 px-2 py-1.5 rounded-lg bg-rose-950/80 border border-rose-700/60 text-[11px] text-rose-200 leading-tight">
            {logoutError}
          </p>
        )}
        <button
          type="button"
          onClick={() => void logout()}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-rose-400 hover:text-white hover:bg-rose-600/90 border border-rose-500/20 transition-all cursor-pointer shadow-xs"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </aside>
  );
}
