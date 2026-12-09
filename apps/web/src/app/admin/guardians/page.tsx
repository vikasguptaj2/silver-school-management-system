'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Modal } from '../../../components/ui/Modal';
import {
  IssuedCredentialBanner,
  type IssuedCredentialNotice,
} from '../../../components/admin/IssuedCredentialBanner';
import { api, formatApiError } from '../../../lib/api';
import {
  AlertCircle,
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
  mustChangePassword?: boolean;
  provisioningStatus?: 'ready' | 'pending';
  linkedStudents: LinkedChildItem[];
}

interface StudentSelectOption {
  id: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
}

export default function AdminGuardiansPage() {
  const [guardians, setGuardians] = useState<AdminGuardianItem[]>([]);
  const [students, setStudents] = useState<StudentSelectOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [issuedCredential, setIssuedCredential] = useState<IssuedCredentialNotice | null>(null);

  // Invite & link modal state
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

  // Reset password modal state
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
      const [guardRes, stuRes] = await Promise.all([
        api.guardians.listAdmin({
          search: search.trim() || undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
        }),
        api.students.list({ limit: 100 }),
      ]);
      if (guardRes.data) setGuardians(guardRes.data);
      if (stuRes.data) {
        setStudents(stuRes.data);
        setInviteForm((prev) =>
          prev.studentId || !stuRes.data?.[0]?.id
            ? prev
            : { ...prev, studentId: stuRes.data[0].id }
        );
      }
    } catch (err: unknown) {
      setErrorMsg(formatApiError(err, 'Failed to load parent & guardian directory.'));
    } finally {
      setIsLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadData();
    }, 200);
    return () => clearTimeout(t);
  }, [loadData]);

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
      showToast('Guardian account created, verified, and linked to student cleanly.');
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

  const handleToggleAccountStatus = async (guardian: AdminGuardianItem) => {
    const nextStatus = guardian.status === 'active' ? 'inactive' : 'active';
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
    <PortalLayout
      role="admin"
      title="Parents & Guardians"
      subtitle="Manage Independent Guardian Accounts, Child Links, Access Scopes & Credentials"
    >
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
              placeholder="Search guardian, GRD ID, phone, or Adm No..."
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
        </div>

        <Button
          onClick={() => setIsInviteOpen(true)}
          className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold shrink-0"
        >
          <Plus className="w-4 h-4" /> Create / Link Guardian
        </Button>
      </div>

      {isLoading ? (
        <div className="py-16 text-center text-slate-400 text-xs font-semibold">
          Loading guardian directory...
        </div>
      ) : guardians.length === 0 ? (
        <Card className="p-12 text-center text-slate-500">
          <Users className="w-10 h-10 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-bold text-slate-700">No guardian records found</p>
          <p className="text-xs text-slate-400 mt-1">
            Create and link independent guardian accounts to student profiles above.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {guardians.map((g) => (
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
                    <Badge variant={g.status === 'active' ? 'success' : 'danger'} className="text-[10px] uppercase">
                      {g.status}
                    </Badge>
                    <Badge variant={g.provisioningStatus === 'ready' ? 'success' : 'warning'} className="text-[10px]">
                      {g.provisioningStatus === 'ready' ? 'Account Ready' : 'Pending Provisioning'}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Phone: <span className="font-mono font-semibold text-slate-700">{g.phone}</span>
                    {g.email ? ` • Email: ${g.email}` : ''}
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
                        title="Revoke Active Sessions"
                        className="p-1.5 rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50 cursor-pointer"
                      >
                        <LogOut className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleToggleAccountStatus(g)}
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
                  Linked Children & Access Scopes ({g.linkedStudents.length})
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
                            <strong
                              className={
                                child.verificationStatus === 'verified'
                                  ? 'text-emerald-700'
                                  : 'text-rose-600'
                              }
                            >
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
                              onClick={() =>
                                void handleScopeChange(g.id, child.linkId, child.accessScope)
                              }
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
          ))}
        </div>
      )}

      <Modal
        isOpen={isInviteOpen}
        onClose={() => setIsInviteOpen(false)}
        title="Create & Link Parent / Guardian Account"
        maxWidth="md"
      >
        <form onSubmit={handleInviteSubmit} className="space-y-3 text-xs">
          <Select
            label="Link to Student"
            required
            value={inviteForm.studentId}
            onChange={(e) => setInviteForm({ ...inviteForm, studentId: e.target.value })}
            options={
              students.length > 0
                ? students.map((s) => ({
                    value: s.id,
                    label: `${s.firstName} ${s.lastName} (${s.admissionNumber})`,
                  }))
                : [{ value: '', label: 'No students found' }]
            }
          />
          <Input
            label="Guardian Full Name"
            required
            value={inviteForm.fullName}
            onChange={(e) => setInviteForm({ ...inviteForm, fullName: e.target.value })}
            placeholder="e.g. Rajesh Verma"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Verified Mobile Phone"
              required
              value={inviteForm.phone}
              onChange={(e) => setInviteForm({ ...inviteForm, phone: e.target.value })}
              placeholder="9876543210"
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
                  relationship: e.target.value as
                    | 'father'
                    | 'mother'
                    | 'legal_guardian'
                    | 'sibling'
                    | 'grandparent'
                    | 'other',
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
            label="Initial Temporary Password (Optional — leave blank to auto-generate)"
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
              Create & Link Guardian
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
    </PortalLayout>
  );
}
