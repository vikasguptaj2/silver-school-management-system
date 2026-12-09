'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  GraduationCap,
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
  ImageIcon,
  X,
  Layers,
  FileSpreadsheet,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { useAuth } from '../../hooks/useAuth';

export interface PortalSidebarProps {
  role: 'admin' | 'teacher' | 'student' | 'parent';
  onClose?: () => void;
}

export function PortalSidebar({ role, onClose }: PortalSidebarProps) {
  const pathname = usePathname();
  const { logout, logoutError, user } = useAuth();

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

  const adminNavSections: {
    heading: string;
    items: { label: string; href: string; icon: React.ComponentType<{ className?: string }>; requiredAny?: string[] }[];
  }[] = [
    {
      heading: 'Overview',
      items: [
        { label: 'Dashboard', href: '/admin', icon: LayoutDashboard },
      ],
    },
    {
      heading: 'People',
      items: [
        { label: 'Students', href: '/admin/students', icon: Users, requiredAny: ['students.read', 'students.manage'] },
        { label: 'Teaching Staff', href: '/admin/teachers', icon: UserCheck, requiredAny: ['teachers.manage'] },
        { label: 'Parents & Guardians', href: '/admin/guardians', icon: Users, requiredAny: ['students.read', 'students.manage'] },
      ],
    },
    {
      heading: 'Academics',
      items: [
        { label: 'Curriculum', href: '/admin/curriculum', icon: Layers, requiredAny: ['academics.manage'] },
        { label: 'Classes (1–12)', href: '/admin/classes', icon: BookOpen, requiredAny: ['academics.manage'] },
        { label: 'Timetable & Ops', href: '/admin/academics-ops', icon: CalendarCheck, requiredAny: ['academics.manage'] },
        { label: 'Promotions', href: '/admin/promotions', icon: GraduationCap, requiredAny: ['academics.manage', 'students.manage'] },
        { label: 'Attendance', href: '/admin/attendance', icon: CalendarCheck, requiredAny: ['attendance.read', 'attendance.manage'] },
        { label: 'Examinations', href: '/admin/results', icon: Award, requiredAny: ['exams.manage'] },
      ],
    },
    {
      heading: 'Finance & Reports',
      items: [
        { label: 'Fee Management', href: '/admin/fees', icon: CreditCard, requiredAny: ['finance.read', 'finance.manage'] },
        {
          label: 'Reports & Exports',
          href: '/admin/reports',
          icon: FileSpreadsheet,
          requiredAny: ['finance.read', 'students.read', 'attendance.read', 'exams.manage'],
        },
      ],
    },
    {
      heading: 'Admissions',
      items: [
        { label: 'Applications', href: '/admin/admissions', icon: ClipboardList, requiredAny: ['admissions.manage'] },
      ],
    },
    {
      heading: 'Communication',
      items: [
        { label: 'Notices & Circulars', href: '/admin/notices', icon: FileText, requiredAny: ['content.manage'] },
        { label: 'Photo Gallery', href: '/admin/gallery', icon: ImageIcon, requiredAny: ['content.manage'] },
        { label: 'Contact Inbox', href: '/admin/contact', icon: Bell, requiredAny: ['content.manage'] },
      ],
    },
    {
      heading: 'System',
      items: [
        { label: 'Audit Logs', href: '/admin/audit-logs', icon: ClipboardList, requiredAny: ['audit.read', 'settings.manage'] },
        { label: 'Settings', href: '/admin/settings', icon: Settings, requiredAny: ['settings.manage'] },
      ],
    },
  ];

  const visibleAdminSections = adminNavSections
    .map((sec) => ({
      ...sec,
      items: sec.items.filter((item) => canAccessNavItem(item.requiredAny)),
    }))
    .filter((sec) => sec.items.length > 0);

  const teacherNav = [
    { label: 'Dashboard', href: '/teacher', icon: LayoutDashboard },
    { label: 'My Students', href: '/teacher/students', icon: Users },
    { label: 'Mark Attendance', href: '/teacher/attendance', icon: CalendarCheck },
    { label: 'Classes & Subjects', href: '/teacher/classes', icon: BookOpen },
    { label: 'Timetable & Homework', href: '/teacher/academics-ops', icon: Layers },
    { label: 'Marks Entry', href: '/teacher/results', icon: Award },
  ];

  const studentNav = [
    { label: 'My Profile', href: '/student', icon: LayoutDashboard },
    { label: 'Attendance', href: '/student/attendance', icon: CalendarCheck },
    { label: 'Timetable & Homework', href: '/student/academics-ops', icon: BookOpen },
    { label: 'Fee Dues & Receipts', href: '/student/fees', icon: CreditCard },
    { label: 'Exam Report Card', href: '/student/results', icon: Award },
    { label: 'Circulars', href: '/student/notices', icon: Bell },
  ];

  const parentNav = [
    { label: 'Family Overview', href: '/parent', icon: LayoutDashboard },
    { label: 'Timetable & Homework', href: '/student/academics-ops', icon: BookOpen },
    { label: 'Fee Payment & Receipts', href: '/student/fees', icon: CreditCard },
    { label: 'Circulars & Notices', href: '/student/notices', icon: Bell },
  ];

  return (
    <aside className="w-64 bg-slate-900 text-slate-300 h-full flex flex-col justify-between shrink-0 border-r border-slate-800 select-none">
      {/* Top Header & Nav Container */}
      <div className="flex flex-col min-h-0 flex-1">
        {/* Brand Header */}
        <div className="p-5 border-b border-slate-800 shrink-0 flex items-center justify-between">
          <Link href="/" onClick={() => onClose?.()} className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-white p-0.5 flex items-center justify-center shadow-md shadow-black/40 shrink-0 border border-slate-700/60 overflow-hidden">
              <img
                src="/logo/samudri_logo.png"
                alt="SDIC USASA"
                className="w-full h-full object-contain scale-115"
              />
            </div>
            <div>
              <span className="block font-black text-base text-white tracking-tight leading-tight">SDIC USASA</span>
              <span className="block text-[10px] font-bold text-indigo-400 uppercase tracking-widest mt-0.5">
                {role} ERP Portal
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
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Scrollable Navigation Items */}
        <nav className="p-3 space-y-4 overflow-y-auto flex-1 custom-scrollbar">
          {role === 'admin' ? (
            visibleAdminSections.map((section) => (
              <div key={section.heading} className="space-y-1">
                <span className="px-3 text-[10px] font-extrabold uppercase tracking-wider text-slate-500 block">
                  {section.heading}
                </span>
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = pathname === item.href;

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => onClose?.()}
                      className={cn(
                        'flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-all group',
                        isActive
                          ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30 font-bold'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800/80'
                      )}
                    >
                      <div className="flex items-center gap-2.5">
                        <Icon className={cn('w-4 h-4', isActive ? 'text-white' : 'text-slate-400 group-hover:text-white')} />
                        <span>{item.label}</span>
                      </div>
                      {isActive && <ChevronRight className="w-3.5 h-3.5 opacity-80" />}
                    </Link>
                  );
                })}
              </div>
            ))
          ) : (
            (role === 'teacher' ? teacherNav : role === 'parent' ? parentNav : studentNav).map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href;

              return (
                <Link
                  key={item.href}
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
          <p className="text-[10px] text-indigo-400 uppercase font-semibold tracking-wider">{role} Authority</p>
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
