'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { Modal } from '../ui/Modal';
import { IssuedCredentialBanner, type IssuedCredentialNotice } from './IssuedCredentialBanner';
import { SearchableStudentPicker } from './SearchableStudentPicker';
import { resolveAccountLifecycle } from '@sdicusasa/shared';
import { api, formatApiError } from '../../lib/api';
import {
  AlertCircle,
  Ban,
  CheckCircle,
  KeyRound,
  LogOut,
  Plus,
  Power,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';

interface LinkedChildItem {
  linkId: string;
  studentId: string;
  admissionNumber: string;
  studentName: string;
  relationship: string;
  verificationStatus: 'pending' | 'verified' | 'revoked';
  accessScope: 'full' | 'academics_only' | 'fees_only';
  isPrimary: boolean;
}

interface AdminGuardianItem {
  id: string;
  profileId?: string | null;
  guardianCode?: string | null;
  fullName: string;
  email?: string | null;
  phone: string;
  occupation?: string | null;
  status: 'active' | 'inactive' | 'suspended';
  accountStatus?: string | null;
  membershipStatus?: string | null;
  mustChangePassword?: boolean;
  activeSessionsCount?: number;
  provisioningStatus?: 'ready' | 'pending';
  linkedStudents: LinkedChildItem[];
}

export function GlobalGuardiansTab({ academicSessionId }: { academicSessionId?: string }) {
  const [guardians, setGuardians] = useState<AdminGuardianItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sessionScopeOnly, setSessionScopeOnly] = useState(Boolean(academicSessionId));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [issuedCredential, setIssuedCredential] = useState<IssuedCredentialNotice | null>(null);

  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [isSubmittingInvite, setIsSubmittingInvite] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    studentId: '',
    fullName: '',
    phone: '',
    email: '',
    relationship: 'father' as 'father' | 'mother' | 'legal_guardian' | 'sibling' | 'grandparent' | 'other',
    accessScope: 'full' as 'full' | 'academics_only' | 'fees_only',
    isPrimary: true,
    initialPassword: '',
  });

  const [passwordTarget, setPasswordTarget] = useState<AdminGuardianItem | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSavingPassword, setIsSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 4000);
  };

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const guardRes = await api.guardians.listAdmin({
        search: search.trim() || undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        academicSessionId: sessionScopeOnly && academicSessionId ? academicSessionId : undefined,
      });
      if (guardRes.data) setGuardians(guardRes.data);
    } catch (err: unknown) {
      setErrorMsg(formatApiError(err, 'Failed to load parent & guardian directory.'));
    } finally {
      setIsLoading(false);
    }
  }, [search, statusFilter, sessionScopeOnly, academicSessionId]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadData();
    }, 200);
    return () => clearTimeout(t);
  }, [loadData]);

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteForm.studentId) {
      setErrorMsg('Please select a student to link.');
      return;
    }
    setIsSubmittingInvite(true);
    setErrorMsg(null);
    try {
      const res = await api.guardians.inviteAndLink({
        studentId: inviteForm.studentId,
        fullName: inviteForm.fullName.trim(),
        phone: inviteForm.phone.trim(),
        email: inviteForm.email.trim() || undefined,
        relationship: inviteForm.relationship,
        accessScope: inviteForm.accessScope,
        isPrimary: inviteForm.isPrimary,
        initialPassword: inviteForm.initialPassword.trim() || undefined,
      });
      const data = res.data as {
        guardianCode?: string;
        loginEmail?: string;
        temporaryPassword?: string | null;
        activationLink?: string | null;
      };
      setIsInviteOpen(false);
      setInviteForm((prev) => ({
        ...prev,
        fullName: '',
        phone: '',
        email: '',
        initialPassword: '',
      }));
      if (data?.temporaryPassword || data?.guardianCode) {
        setIssuedCredential({
          title: `Parent / Guardian Account Linked (${inviteForm.fullName.trim()})`,
          loginId: data.guardianCode || inviteForm.phone.trim(),
          email: data.loginEmail || inviteForm.email.trim() || null,
          temporaryPassword: data.temporaryPassword,
          activationLink: data.activationLink,
        });
      }
      showToast('Parent / guardian account created, verified, and linked cleanly.');
      void loadData();
    } catch (err: unknown) {
      setErrorMsg(formatApiError(err, 'Unable to create/link guardian account.'));
    } finally {
      setIsSubmittingInvite(false);
    }
  };

  const handleProvisionPending = async (guardian: AdminGuardianItem) => {
    setErrorMsg(null);
    try {
      const res = await api.guardians.update(guardian.id, { action: 'provision_account' });
      const data = res.data as {
        guardianCode?: string;
        loginEmail?: string;
        temporaryPassword?: string | null;
        activationLink?: string | null;
      };
      setIssuedCredential({
        title: `Guardian Portal Provisioned (${guardian.fullName})`,
        loginId: data?.guardianCode || guardian.phone,
        email: data?.loginEmail || guardian.email || null,
        temporaryPassword: data?.temporaryPassword,
        activationLink: data?.activationLink,
      });
      showToast(`Portal account provisioned for ${guardian.fullName}.`);
      void loadData();
    } catch (err: unknown) {
      setErrorMsg(formatApiError(err, 'Failed to provision guardian portal account.'));
    }
  };

  const handleScopeChange = async (
    guardianId: string,
    linkId: string,
    accessScope: 'full' | 'academics_only' | 'fees_only'
  ) => {
    try {
      await api.guardians.update(guardianId, {
        action: 'update_link',
        linkId,
        accessScope,
        verificationStatus: 'verified',
      });
      showToast(`Updated guardian access scope to ${accessScope}.`);
      void loadData();
    } catch (err: unknown) {
      setErrorMsg(formatApiError(err, 'Unable to update guardian access scope.'));
    }
  };

  const handleRevokeLink = async (linkId: string) => {
    const reason = prompt('Reason for revoking guardian link (min 3 characters):');
    if (!reason || reason.trim().length < 3) return;
    try {
      await api.guardians.revokeLink(linkId, reason.trim());
      showToast('Guardian child link revoked cleanly.');
      void loadData();
    } catch (err: unknown) {
      setErrorMsg(formatApiError(err, 'Unable to revoke guardian link.'));
    }
  };

  const handleSetAccountStatus = async (
    guardian: AdminGuardianItem,
    nextStatus: 'active' | 'inactive' | 'suspended'
  ) => {
    try {
      await api.guardians.update(guardian.id, { action: 'set_status', status: nextStatus });
      showToast(`Guardian ${guardian.fullName} set to ${nextStatus}.`);
      void loadData();
    } catch (err: unknown) {
      setErrorMsg(formatApiError(err, 'Unable to update guardian status.'));
    }
  };

  const handleRevokeSessions = async (guardian: AdminGuardianItem) => {
    if (!guardian.profileId) return;
    try {
      const res = await api.admin.revokeUserSessions(guardian.profileId, 'Admin session revocation');
      showToast(`Revoked ${res.data?.revokedCount ?? 0} active session(s) for ${guardian.fullName}.`);
      void loadData();
    } catch (err: unknown) {
      setErrorMsg(formatApiError(err, 'Unable to revoke sessions.'));
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent | null, autoGenerate = false) => {
    e?.preventDefault();
    if (!passwordTarget) return;
    setPasswordError(null);
    if (!autoGenerate) {
      if (newPassword.length < 8) {
        setPasswordError('Password must be at least 8 characters long.');
        return;
      }
      if (newPassword !== confirmPassword) {
        setPasswordError('Passwords do not match.');
        return;
      }
    }
    setIsSavingPassword(true);
    try {
      const res = await api.guardians.setPassword(
        passwordTarget.id,
        autoGenerate ? undefined : newPassword
      );
      setIssuedCredential({
        title: `Password Reset (${passwordTarget.fullName})`,
        loginId: passwordTarget.guardianCode || passwordTarget.phone,
        email: passwordTarget.email || null,
        temporaryPassword: res.data?.temporaryPassword,
      });
      setPasswordTarget(null);
      setNewPassword('');
      setConfirmPassword('');
      showToast(`Temporary password issued for ${passwordTarget.fullName}.`);
      void loadData();
    } catch (err: unknown) {
      setPasswordError(formatApiError(err, 'Unable to reset guardian password.'));
    } finally {
      setIsSavingPassword(false);
    }
  };

  return (
    <div className="space-y-6">
      {toastMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            {toastMsg}
          </span>
          <button type="button" onClick={() => setToastMsg(null)} className="font-bold cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <IssuedCredentialBanner
        credential={issuedCredential}
        onDismiss={() => setIssuedCredential(null)}
      />

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search parent, GRD ID, phone, or Adm No..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white text-slate-700"
          >
            <option value="all">All Guardian Statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="suspended">Suspended</option>
          </select>
          {academicSessionId && (
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 px-3 py-2 rounded-xl border border-slate-200 bg-white cursor-pointer">
              <input
                type="checkbox"
                checked={sessionScopeOnly}
                onChange={(e) => setSessionScopeOnly(e.target.checked)}
              />
              <span>Current Session Families Only</span>
            </label>
          )}
        </div>

        <Button
          onClick={() => setIsInviteOpen(true)}
          className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold shrink-0"
        >
          <Plus className="w-4 h-4" /> Create / Link Parent Account
        </Button>
      </div>

      {isLoading ? (
        <div className="py-16 text-center text-slate-400 text-xs font-semibold">
          Loading parent &amp; guardian directory...
        </div>
      ) : guardians.length === 0 ? (
        <Card className="p-12 text-center text-slate-500">
          <Users className="w-10 h-10 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-bold text-slate-700">No guardian records found</p>
          <p className="text-xs text-slate-400 mt-1">
            Create and link independent parent accounts to any student profile.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {guardians.map((g) => {
            const lifecycle = resolveAccountLifecycle({
              profileId: g.profileId,
              provisioningStatus: g.profileId ? 'ready' : 'not_started',
              entityStatus: g.status,
              accountStatus: g.accountStatus,
              membershipStatus: g.membershipStatus,
              mustChangePassword: g.mustChangePassword,
            });
            return (
            <Card key={g.id} className="p-5 space-y-4 border-slate-200">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-bold text-sm text-slate-900">{g.fullName}</h4>
                    {g.guardianCode && (
                      <Badge variant="info" className="font-mono text-[10px]">
                        {g.guardianCode}
                      </Badge>
                    )}
                    <Badge variant={lifecycle.badgeVariant} className="text-[10px]">
                      {lifecycle.label}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Phone: <span className="font-mono font-semibold text-slate-700">{g.phone}</span>
                    {g.email ? ` • Email: ${g.email}` : ''}
                    {typeof g.activeSessionsCount === 'number' && g.profileId
                      ? ` • ${g.activeSessionsCount} active session(s)`
                      : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1">
                  {g.provisioningStatus !== 'ready' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handleProvisionPending(g)}
                      className="text-xs gap-1 border-amber-300 text-amber-800 hover:bg-amber-50"
                    >
                      <UserPlus className="w-3.5 h-3.5" /> Provision
                    </Button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setPasswordTarget(g);
                          setPasswordError(null);
                        }}
                        title="Reset / Generate Temporary Password"
                        className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 cursor-pointer"
                      >
                        <KeyRound className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRevokeSessions(g)}
                        title="Sign Out Active Sessions"
                        className="p-1.5 rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50 cursor-pointer"
                      >
                        <LogOut className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void handleSetAccountStatus(g, g.status === 'suspended' ? 'active' : 'suspended')
                    }
                    title={g.status === 'suspended' ? 'Lift Suspension' : 'Suspend Account'}
                    className={`p-1.5 rounded-lg border cursor-pointer ${
                      g.status === 'suspended'
                        ? 'text-amber-800 border-amber-200 bg-amber-50 hover:bg-amber-100'
                        : 'text-amber-700 border-amber-100 hover:bg-amber-50'
                    }`}
                  >
                    <Ban className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleSetAccountStatus(g, g.status === 'active' ? 'inactive' : 'active')
                    }
                    title={g.status === 'active' ? 'Deactivate Account' : 'Activate Account'}
                    className={`p-1.5 rounded-lg border cursor-pointer ${
                      g.status === 'active'
                        ? 'text-rose-600 border-rose-100 hover:bg-rose-50'
                        : 'text-emerald-700 border-emerald-200 bg-emerald-50 hover:bg-emerald-100'
                    }`}
                  >
                    <Power className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                  Linked Children &amp; Access Scopes ({g.linkedStudents.length})
                </span>
                {g.linkedStudents.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">No children linked yet.</p>
                ) : (
                  <div className="space-y-2">
                    {g.linkedStudents.map((child) => (
                      <div
                        key={child.linkId}
                        className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <span className="font-bold text-slate-800">{child.studentName}</span>{' '}
                          <span className="font-mono text-indigo-600 text-[11px]">
                            ({child.admissionNumber})
                          </span>
                          <span className="block text-[11px] text-slate-500 capitalize">
                            {child.relationship.replace('_', ' ')} •{' '}
                            <strong className={child.verificationStatus === 'verified' ? 'text-emerald-700' : 'text-rose-600'}>
                              {child.verificationStatus}
                            </strong>
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <select
                            aria-label="Access scope"
                            value={child.accessScope}
                            onChange={(e) =>
                              void handleScopeChange(
                                g.id,
                                child.linkId,
                                e.target.value as 'full' | 'academics_only' | 'fees_only'
                              )
                            }
                            className="text-[11px] font-semibold border border-slate-200 rounded-lg px-2 py-1 bg-white"
                          >
                            <option value="full">Full Access</option>
                            <option value="academics_only">Academics Only</option>
                            <option value="fees_only">Fees Only</option>
                          </select>
                          {child.verificationStatus !== 'revoked' ? (
                            <button
                              type="button"
                              onClick={() => void handleRevokeLink(child.linkId)}
                              className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                            >
                              Revoke
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleScopeChange(g.id, child.linkId, child.accessScope)}
                              className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer flex items-center gap-1"
                            >
                              <ShieldCheck className="w-3 h-3" /> Verify
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={isInviteOpen}
        onClose={() => setIsInviteOpen(false)}
        title="Create & Link Parent / Guardian Account"
        maxWidth="md"
      >
        <form onSubmit={handleInviteSubmit} className="space-y-3 text-xs">
          <SearchableStudentPicker
            label="Link to Student"
            required
            academicSessionId={academicSessionId}
            value={inviteForm.studentId}
            onChange={(id) => setInviteForm({ ...inviteForm, studentId: id })}
          />
          <Input
            label="Guardian Full Name"
            required
            value={inviteForm.fullName}
            onChange={(e) => setInviteForm({ ...inviteForm, fullName: e.target.value })}
            placeholder="Enter full name"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Verified Mobile Phone"
              required
              value={inviteForm.phone}
              onChange={(e) => setInviteForm({ ...inviteForm, phone: e.target.value })}
              placeholder="10-digit mobile number"
            />
            <Input
              label="Email (Optional)"
              type="email"
              value={inviteForm.email}
              onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
              placeholder="parent@example.com"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Relationship"
              value={inviteForm.relationship}
              onChange={(e) =>
                setInviteForm({
                  ...inviteForm,
                  relationship: e.target.value as 'father' | 'mother' | 'legal_guardian' | 'sibling' | 'grandparent' | 'other',
                })
              }
              options={[
                { value: 'father', label: 'Father' },
                { value: 'mother', label: 'Mother' },
                { value: 'legal_guardian', label: 'Legal Guardian' },
                { value: 'grandparent', label: 'Grandparent' },
                { value: 'sibling', label: 'Sibling' },
                { value: 'other', label: 'Other' },
              ]}
            />
            <Select
              label="Authorized Access Scope"
              value={inviteForm.accessScope}
              onChange={(e) =>
                setInviteForm({
                  ...inviteForm,
                  accessScope: e.target.value as 'full' | 'academics_only' | 'fees_only',
                })
              }
              options={[
                { value: 'full', label: 'Full (Academics & Fees)' },
                { value: 'academics_only', label: 'Academics Only' },
                { value: 'fees_only', label: 'Fees Only' },
              ]}
            />
          </div>
          <Input
            label="Initial Temporary Password (Optional — auto-generated if blank)"
            type="password"
            minLength={8}
            value={inviteForm.initialPassword}
            onChange={(e) => setInviteForm({ ...inviteForm, initialPassword: e.target.value })}
            placeholder="Minimum 8 chars or leave blank"
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsInviteOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isSubmittingInvite}>
              Create &amp; Link Guardian
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(passwordTarget)}
        onClose={() => setPasswordTarget(null)}
        title={`Reset Guardian Password — ${passwordTarget?.fullName || ''}`}
        maxWidth="sm"
      >
        {passwordTarget && (
          <form onSubmit={(e) => void handlePasswordSubmit(e, false)} className="space-y-4 text-xs">
            {passwordError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{passwordError}</span>
              </div>
            )}
            <Input
              label="Custom Temporary Password (min 8 chars)"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <Input
              label="Confirm Password"
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                isLoading={isSavingPassword}
                onClick={() => void handlePasswordSubmit(null, true)}
              >
                Auto-Generate Temp Password
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setPasswordTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" isLoading={isSavingPassword}>
                  Set Password
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
