'use client';

import React from 'react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { AlertCircle, LogOut, ShieldCheck } from 'lucide-react';
import { TEACHER_ROLE_PRESETS } from './TeacherOnboardingModal';

export interface TeacherPermissionsState {
  userId: string;
  email?: string;
  activeRoles: string[];
  customPermissions: string[];
  accountStatus: 'active' | 'inactive' | 'suspended';
  activeSessions: number;
  canAssignAdminRole?: boolean;
  availableRoleOptions: string[];
  availablePermissions: { key: string; label: string }[];
}

const ROLE_DISPLAY_NAMES: Record<string, string> = {
  teacher: 'Teacher',
  exam_officer: 'Exam Officer',
  admission_officer: 'Admission Officer',
  accountant: 'Accountant',
  admin: 'Full School Administrator',
};

interface Props {
  isOpen: boolean;
  onClose: () => void;
  teacherName: string;
  employeeCode: string;
  allocationsSummary: { id: string; label: string }[];
  permState: TeacherPermissionsState | null;
  setPermState: React.Dispatch<React.SetStateAction<TeacherPermissionsState | null>>;
  isLoading: boolean;
  isSaving: boolean;
  errorMsg: string | null;
  onSave: () => void;
  onRevokeSessions: (userId: string, label: string) => void;
}

export function TeacherPermissionsModal({
  isOpen,
  onClose,
  teacherName,
  employeeCode,
  allocationsSummary,
  permState,
  setPermState,
  isLoading,
  isSaving,
  errorMsg,
  onSave,
  onRevokeSessions,
}: Props) {
  const applyPreset = (presetKey: 'class_teacher' | 'subject_teacher') => {
    if (!permState) return;
    const allowedSet = new Set(permState.availablePermissions.map((p) => p.key));
    const nextPerms = TEACHER_ROLE_PRESETS[presetKey].permissions.filter((p) => allowedSet.has(p));
    setPermState({
      ...permState,
      activeRoles: permState.activeRoles.length ? permState.activeRoles : ['teacher'],
      customPermissions: nextPerms,
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Teacher Access & Responsibilities — ${teacherName}`}
      maxWidth="lg"
    >
      <div className="space-y-4 text-xs">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {isLoading ? (
          <div className="py-8 text-center text-slate-500">Loading faculty access profile...</div>
        ) : permState ? (
          <>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="font-bold text-slate-900 block">
                  {employeeCode} • Active Sessions: {permState.activeSessions}
                </span>
                <span className="text-[11px] text-slate-500">{permState.email}</span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Account Status"
                  value={permState.accountStatus}
                  onChange={(e) =>
                    setPermState({
                      ...permState,
                      accountStatus: e.target.value as 'active' | 'inactive' | 'suspended',
                    })
                  }
                  className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white font-semibold"
                >
                  <option value="active">Account Active</option>
                  <option value="inactive">Account Inactive</option>
                  <option value="suspended">Account Suspended</option>
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onRevokeSessions(permState.userId, teacherName)}
                  className="gap-1 text-amber-800 border-amber-300 hover:bg-amber-50"
                >
                  <LogOut className="w-3.5 h-3.5" /> Sign Out Everywhere
                </Button>
              </div>
            </div>

            {/* Assigned classes scope banner */}
            <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-indigo-950">
                <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Access Scope: Assigned Classes &amp; Subjects Only</span>
              </div>
              {allocationsSummary.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {allocationsSummary.map((al) => (
                    <Badge key={al.id} variant="info" className="text-[10px]">
                      {al.label}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-indigo-800">
                  No classes assigned yet. Assign classes to allow attendance or marks entry.
                </p>
              )}
            </div>

            {/* Quick Presets */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block">
                Quick Teaching Presets
              </span>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => applyPreset('class_teacher')}>
                  Apply Class Teacher Preset
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => applyPreset('subject_teacher')}>
                  Apply Subject Teacher Preset
                </Button>
              </div>
            </div>

            {/* Allowed operations checkboxes */}
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-2">
                Allowed Tasks ({permState.customPermissions.length} selected)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto p-1">
                {permState.availablePermissions.map((perm) => {
                  const checked = permState.customPermissions.includes(perm.key);
                  return (
                    <label
                      key={perm.key}
                      className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer ${
                        checked
                          ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const nextPerms = e.target.checked
                            ? [...permState.customPermissions, perm.key]
                            : permState.customPermissions.filter((p) => p !== perm.key);
                          setPermState({ ...permState, customPermissions: nextPerms });
                        }}
                      />
                      <span className="font-semibold">{perm.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Portal Roles (admin role shown ONLY to authorized school owner/admin) */}
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-2">
                Portal Roles
              </span>
              <div className="flex flex-wrap gap-2">
                {permState.availableRoleOptions.map((roleOpt) => {
                  if (roleOpt === 'admin' && !permState.canAssignAdminRole) {
                    return null;
                  }
                  const checked = permState.activeRoles.includes(roleOpt);
                  const isPrivileged = roleOpt === 'admin';
                  return (
                    <label
                      key={roleOpt}
                      className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border cursor-pointer font-semibold ${
                        checked
                          ? isPrivileged
                            ? 'bg-rose-50 border-rose-300 text-rose-900'
                            : 'bg-indigo-50 border-indigo-300 text-indigo-900'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const nextRoles = e.target.checked
                            ? [...permState.activeRoles, roleOpt]
                            : permState.activeRoles.filter((r) => r !== roleOpt);
                          setPermState({ ...permState, activeRoles: nextRoles });
                        }}
                      />
                      <span>{ROLE_DISPLAY_NAMES[roleOpt] || roleOpt.replace('_', ' ')}</span>
                    </label>
                  );
                })}
              </div>
              {permState.activeRoles.includes('admin') && (
                <p className="mt-2 p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-800 font-semibold">
                  Warning: Assigning Full School Administrator grants unrestricted school-wide portal access. Saving access changes immediately signs out existing sessions for security.
                </p>
              )}
            </div>

            <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="button" isLoading={isSaving} onClick={onSave}>
                Save Access &amp; Responsibilities
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
