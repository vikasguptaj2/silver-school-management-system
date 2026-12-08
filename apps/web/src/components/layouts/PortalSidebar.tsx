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
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { useAuth } from '../../hooks/useAuth';

export interface PortalSidebarProps {
  role: 'admin' | 'teacher' | 'student';
  onClose?: () => void;
}

export function PortalSidebar({ role, onClose }: PortalSidebarProps) {
  const pathname = usePathname();
  const { logout, user } = useAuth();

  const adminNavSections = [
    {
      heading: 'Overview',
      items: [
        { label: 'Dashboard', href: '/admin', icon: LayoutDashboard },
      ],
    },
    {
      heading: 'People',
      items: [
        { label: 'Students', href: '/admin/students', icon: Users },
        { label: 'Teaching Staff', href: '/admin/teachers', icon: UserCheck },
      ],
    },
    {
      heading: 'Academics',
      items: [
        { label: 'Curriculum', href: '/admin/curriculum', icon: Layers },
        { label: 'Classes (1–12)', href: '/admin/classes', icon: BookOpen },
        { label: 'Attendance', href: '/admin/attendance', icon: CalendarCheck },
        { label: 'Examinations', href: '/admin/results', icon: Award },
      ],
    },
    {
      heading: 'Finance',
      items: [
        { label: 'Fee Management', href: '/admin/fees', icon: CreditCard },
      ],
    },
    {
      heading: 'Admissions',
      items: [
        { label: 'Applications', href: '/admin/admissions', icon: ClipboardList },
      ],
    },
    {
      heading: 'Communication',
      items: [
        { label: 'Notices & Circulars', href: '/admin/notices', icon: FileText },
        { label: 'Photo Gallery', href: '/admin/gallery', icon: ImageIcon },
      ],
    },
    {
      heading: 'System',
      items: [
        { label: 'Settings', href: '/admin/settings', icon: Settings },
      ],
    },
  ];

  const teacherNav = [
    { label: 'Dashboard', href: '/teacher', icon: LayoutDashboard },
    { label: 'My Students', href: '/teacher/students', icon: Users },
    { label: 'Mark Attendance', href: '/teacher/attendance', icon: CalendarCheck },
    { label: 'Classes & Subjects', href: '/teacher/classes', icon: BookOpen },
    { label: 'Marks Entry', href: '/teacher/results', icon: Award },
  ];

  const studentNav = [
    { label: 'My Profile', href: '/student', icon: LayoutDashboard },
    { label: 'Attendance', href: '/student/attendance', icon: CalendarCheck },
    { label: 'Fee Dues & Receipts', href: '/student/fees', icon: CreditCard },
    { label: 'Exam Report Card', href: '/student/results', icon: Award },
    { label: 'Circulars', href: '/student/notices', icon: Bell },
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
            adminNavSections.map((section) => (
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
            (role === 'teacher' ? teacherNav : studentNav).map((item) => {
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
          <p className="text-xs font-bold text-white truncate">{user?.profileName || user?.email}</p>
          <p className="text-[10px] text-indigo-400 uppercase font-semibold tracking-wider">{role} Authority</p>
        </div>
        <button
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-rose-400 hover:text-white hover:bg-rose-600/90 border border-rose-500/20 transition-all cursor-pointer shadow-xs"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </aside>
  );
}
