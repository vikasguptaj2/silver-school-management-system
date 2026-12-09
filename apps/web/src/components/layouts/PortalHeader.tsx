'use client';

import React, { useEffect, useRef, useState } from 'react';
import { User, Menu, KeyRound, ShieldAlert, CheckCircle2, AlertCircle } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { useAuth } from '../../hooks/useAuth';
import { api, formatApiError } from '../../lib/api';
import { AcademicSessionSelector } from '../academic/AcademicSessionSelector';

export interface PortalHeaderProps {
  title: string;
  subtitle?: string;
  role: 'admin' | 'teacher' | 'student' | 'parent';
  showSessionSelector?: boolean;
  onToggleSidebar?: () => void;
}

const ROLE_LABELS: Record<string, string> = {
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

export function PortalHeader({
  title,
  subtitle,
  role,
  showSessionSelector = false,
  onToggleSidebar,
}: PortalHeaderProps) {
  const { user, switchRole, refreshSession, logout } = useAuth();
  const [isPwdModalOpen, setIsPwdModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSavingPwd, setIsSavingPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);
  const [isSwitchingRole, setIsSwitchingRole] = useState(false);
  const [roleSwitchError, setRoleSwitchError] = useState<string | null>(null);
  const promptedTempPwdRef = useRef(false);

  useEffect(() => {
    if (!user?.mustChangePassword) {
      promptedTempPwdRef.current = false;
      return;
    }
    if (promptedTempPwdRef.current) return;
    const timer = setTimeout(() => {
      promptedTempPwdRef.current = true;
      setIsPwdModalOpen(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [user?.mustChangePassword]);

  const roleBadges = {
    admin: { label: ROLE_LABELS[user?.activeRole || 'admin'] || 'Administrator', variant: 'danger' as const },
    teacher: { label: 'Faculty / Teacher', variant: 'info' as const },
    student: { label: 'Student', variant: 'success' as const },
    parent: { label: 'Parent / Guardian', variant: 'warning' as const },
  };

  const handleRoleChange = async (nextRole: string) => {
    if (!nextRole || nextRole === user?.activeRole) return;
    setIsSwitchingRole(true);
    setRoleSwitchError(null);
    try {
      const res = await switchRole(nextRole);
      if (!res.success) {
        setRoleSwitchError(res.error || 'Unable to switch active role.');
      }
    } catch (err: unknown) {
      setRoleSwitchError(formatApiError(err, 'Unable to switch active role.'));
    } finally {
      setIsSwitchingRole(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);

    if (newPassword.length < 8) {
      setPwdError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('New password and confirmation do not match.');
      return;
    }

    setIsSavingPwd(true);
    try {
      await api.auth.changePassword({ currentPassword, newPassword });
      setPwdSuccess('Password updated successfully!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await refreshSession();
      setTimeout(() => {
        setIsPwdModalOpen(false);
        setPwdSuccess(null);
      }, 1000);
    } catch (err: unknown) {
      setPwdError(formatApiError(err, 'Unable to update password.'));
    } finally {
      setIsSavingPwd(false);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-6 py-3.5 sm:py-4 flex items-center justify-between gap-3 shadow-2xs no-print print:hidden">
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

        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          {showSessionSelector && (
            <div className="hidden md:flex items-center">
              <AcademicSessionSelector compact />
            </div>
          )}

          {user?.mustChangePassword && (
            <button
              type="button"
              onClick={() => setIsPwdModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold hover:bg-amber-100 cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
              <span className="hidden sm:inline">Change Temp Password</span>
            </button>
          )}

          {user?.availableRoles && user.availableRoles.length > 1 && (
            <select
              value={user.activeRole}
              disabled={isSwitchingRole}
              onChange={(e) => void handleRoleChange(e.target.value)}
              aria-label="Switch Active Portal Role"
              className="text-xs font-bold border border-slate-200 rounded-xl px-2.5 py-1.5 bg-slate-50 text-slate-800 cursor-pointer"
            >
              {user.availableRoles.map((r) => (
                <option key={r} value={r}>
                  Role: {ROLE_LABELS[r] || r}
                </option>
              ))}
            </select>
          )}

          <Badge variant={roleBadges[role].variant} className="hidden sm:inline-flex">
            {roleBadges[role].label}
          </Badge>

          <button
            type="button"
            onClick={() => {
              setPwdError(null);
              setPwdSuccess(null);
              setIsPwdModalOpen(true);
            }}
            title="Account Password & Security"
            aria-label="Change Password"
            className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2.5 pl-3 border-l border-slate-200">
            <div className="w-8 h-8 rounded-full bg-indigo-100 border border-indigo-200 text-indigo-700 flex items-center justify-center font-bold text-xs">
              {user?.fullName ? user.fullName[0] : <User className="w-4 h-4" />}
            </div>
            <div className="hidden md:block text-left">
              <span className="block text-xs font-bold text-slate-800 leading-tight">
                {user?.fullName || 'Authenticated User'}
              </span>
              <span className="block text-[11px] text-slate-500 truncate max-w-[150px]">
                {user?.email}
              </span>
            </div>
          </div>
        </div>
      </header>

      {roleSwitchError && (
        <div className="bg-rose-50 border-b border-rose-200 px-4 sm:px-6 py-2 text-xs font-semibold text-rose-700 flex items-center justify-between gap-2 no-print print:hidden">
          <span className="flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            {roleSwitchError}
          </span>
          <button
            type="button"
            onClick={() => setRoleSwitchError(null)}
            className="text-rose-600 hover:text-rose-900 underline text-[11px] cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <Modal
        isOpen={isPwdModalOpen}
        onClose={() => {
          if (!user?.mustChangePassword) setIsPwdModalOpen(false);
        }}
        preventClose={Boolean(user?.mustChangePassword)}
        title={user?.mustChangePassword ? 'Password Change Required' : 'Change Account Password'}
        maxWidth="sm"
      >
        <form onSubmit={handlePasswordSubmit} className="space-y-4 text-xs">
          {user?.mustChangePassword && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium">
              Your account currently uses an initial or administrator-reset temporary password. Please set a private password before accessing portal actions.
            </div>
          )}
          {pwdError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{pwdError}</span>
            </div>
          )}
          {pwdSuccess && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{pwdSuccess}</span>
            </div>
          )}
          <Input
            label="Current Password"
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
          <Input
            label="New Password (minimum 8 characters)"
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
          <Input
            label="Confirm New Password"
            type="password"
            required
            minLength={8}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            {user?.mustChangePassword ? (
              <Button type="button" variant="outline" onClick={() => void logout()}>
                Sign Out
              </Button>
            ) : (
              <Button type="button" variant="outline" onClick={() => setIsPwdModalOpen(false)}>
                Cancel
              </Button>
            )}
            <Button type="submit" isLoading={isSavingPwd}>
              Update Password
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
