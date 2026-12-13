'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PortalSidebar } from './PortalSidebar';
import { PortalHeader } from './PortalHeader';
import { useAuth } from '../../hooks/useAuth';
import { useAcademicSession } from '../../hooks/useAcademicSession';
import { AcademicContextHeader } from '../academic/AcademicContextHeader';
import { AcademicSessionSelector } from '../academic/AcademicSessionSelector';
import { resolvePortalPath, resolvePortalRole } from '@sdicusasa/shared';
import { ShieldAlert } from 'lucide-react';
import { Button } from '../ui/Button';

export interface PortalLayoutProps {
  children: React.ReactNode;
  role: 'admin' | 'teacher' | 'student' | 'parent';
  title: string;
  subtitle?: string;
  showSessionSelector?: boolean;
}

export function PortalLayout({
  children,
  role,
  title,
  subtitle,
  showSessionSelector,
}: PortalLayoutProps) {
  const { user, isAuthenticated, isLoading } = useAuth();
  const { ensureSessionsLoaded } = useAcademicSession();
  const router = useRouter();
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const shouldShowSessionSelector = showSessionSelector ?? (role === 'admin' || role === 'teacher');

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.push('/login');
    }
  }, [isAuthenticated, isLoading, router]);

  useEffect(() => {
    if (!isLoading && isAuthenticated && !user?.mustChangePassword && shouldShowSessionSelector) {
      void ensureSessionsLoaded();
    }
  }, [isAuthenticated, isLoading, user?.mustChangePassword, shouldShowSessionSelector, ensureSessionsLoaded]);

  if (isLoading) {
    return (
      <div className="h-screen w-screen bg-slate-900 flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin mx-auto"></div>
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Verifying Portal Credentials...
          </p>
        </div>
      </div>
    );
  }

  // Friendly Access Restricted Screen (If User Role is Not Allowed for this page)
  const effectiveUserPortalRole = user ? resolvePortalRole(user.activeRole || user.role) : null;
  if (user && effectiveUserPortalRole !== role) {
    const userPortalPath = resolvePortalPath(user.activeRole || user.role);
    return (
      <div className="h-screen w-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-2xl animate-in fade-in">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto shadow-inner">
            <ShieldAlert className="w-8 h-8" />
          </div>

          <div className="space-y-2">
            <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">Access Restricted</h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              You are not allowed to access this section with your current account (<strong className="text-amber-400 capitalize">{user.activeRole || user.role}</strong>).
            </p>
          </div>

          <div className="p-3.5 bg-slate-950/80 rounded-xl border border-slate-800 text-xs text-slate-400 text-left space-y-1">
            <p><strong>Required Privilege:</strong> <span className="capitalize text-indigo-400">{role} Portal</span></p>
            <p><strong>Your Account:</strong> <span className="text-slate-200">{user.email}</span></p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <Button
              onClick={() => router.push(userPortalPath)}
              className="w-full justify-center bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold py-2.5 rounded-xl shadow-xs"
            >
              Go to My {(effectiveUserPortalRole || 'home').charAt(0).toUpperCase() + (effectiveUserPortalRole || 'home').slice(1)} Dashboard
            </Button>
            <Button
              variant="outline"
              onClick={() => router.push('/login')}
              className="w-full justify-center border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-semibold py-2.5 rounded-xl"
            >
              Switch Account
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="portal-layout-wrapper h-screen w-screen overflow-hidden bg-slate-50 flex print:block print:h-auto print:overflow-visible print:bg-white">
      {/* Desktop Persistent Sidebar */}
      <div className="portal-sidebar hidden lg:block h-full no-print print:hidden">
        <PortalSidebar role={role} />
      </div>

      {/* Mobile Off-Canvas Drawer Sidebar */}
      {isMobileSidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print print:hidden" role="dialog" aria-modal="true">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs transition-opacity animate-in fade-in"
            onClick={() => setIsMobileSidebarOpen(false)}
            aria-hidden="true"
          />
          {/* Slide-in Drawer */}
          <div className="relative w-72 max-w-[85vw] h-full bg-slate-900 shadow-2xl z-10 animate-in slide-in-from-left duration-200">
            <PortalSidebar role={role} onClose={() => setIsMobileSidebarOpen(false)} />
          </div>
        </div>
      )}

      {/* Main Content Area (Independently Scrollable with Sticky Header) */}
      <div className="portal-main-area flex-1 flex flex-col h-full min-w-0 overflow-y-auto print:block print:h-auto print:overflow-visible">
        <div className="portal-header no-print print:hidden">
          <PortalHeader
            title={title}
            subtitle={subtitle}
            role={role}
            showSessionSelector={shouldShowSessionSelector}
            onToggleSidebar={() => setIsMobileSidebarOpen((prev) => !prev)}
          />
        </div>
        <main className="flex-1 p-3.5 sm:p-6 md:p-8 max-w-7xl w-full mx-auto space-y-6 pb-24 print:p-0 print:m-0 print:max-w-full">
          {user?.mustChangePassword ? (
            <div className="max-w-lg mx-auto mt-10 p-6 sm:p-8 rounded-3xl bg-white border border-amber-200 shadow-lg space-y-4 text-center">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-black text-slate-900">Account Activation Required</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Your account is signed in with a temporary password. Change your password in the activation dialog to unlock student, academic, and financial records.
                </p>
              </div>
            </div>
          ) : (
            <>
              {shouldShowSessionSelector && (
                <>
                  <div className="md:hidden no-print print:hidden">
                    <AcademicSessionSelector />
                  </div>
                  <AcademicContextHeader />
                </>
              )}
              {children}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
