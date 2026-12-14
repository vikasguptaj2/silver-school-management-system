'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Badge } from '../../../components/ui/Badge';
import { siteConfig } from '../../../config/site';
import { useAuth } from '../../../hooks/useAuth';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { api, formatApiError } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import {
  School,
  Lock,
  CheckCircle2,
  AlertCircle,
  Database,
  Cloud,
  Layers,
  Save,
  KeyRound,
  ShieldCheck,
  Calendar,
  Users,
  FileCheck,
  Wrench,
  Wand2,
  ArrowRight,
  Play,
  Trash2,
  LogOut,
  Plus,
} from 'lucide-react';

type SettingsTabKey = 'profile' | 'sessions' | 'staff' | 'documents' | 'account' | 'advanced';

interface DocRuleConfig {
  documentType: string;
  displayLabel: string;
  description?: string | null;
  isRequired: boolean;
  isActive: boolean;
  maxBytes?: number;
  displayOrder?: number;
}

interface StaffAccessItem {
  userId: string;
  fullName: string;
  email: string;
  phone?: string | null;
  accountStatus: string;
  lastLoginAt?: string | null;
  teacherId?: string | null;
  employeeCode?: string | null;
  roles?: string[];
  customPermissions?: string[];
}

export default function AdminSettingsPage() {
  const { user } = useAuth();
  const { sessions, refreshSessions } = useAcademicSession();

  const isFullAdmin =
    user?.activeRole === 'owner' ||
    user?.activeRole === 'admin' ||
    Boolean(user?.permissions?.includes('*'));
  const permSet = useMemo(() => new Set(user?.permissions || []), [user?.permissions]);

  const canProfile = isFullAdmin || permSet.has('settings.manage');
  const canSessions = isFullAdmin || permSet.has('academics.manage') || permSet.has('settings.manage');
  const canStaff = isFullAdmin || permSet.has('teachers.manage');
  const canDocs = isFullAdmin || permSet.has('admissions.manage') || permSet.has('settings.manage');
  const canAdvanced = isFullAdmin;

  const availableTabs = useMemo(
    () =>
      [
        { key: 'profile' as const, label: 'School Profile', icon: School, visible: canProfile },
        { key: 'sessions' as const, label: 'Academic Years', icon: Calendar, visible: canSessions },
        { key: 'staff' as const, label: 'Staff Access', icon: Users, visible: canStaff },
        { key: 'documents' as const, label: 'Admission Docs', icon: FileCheck, visible: canDocs },
        { key: 'account' as const, label: 'Account Settings', icon: Lock, visible: true },
        { key: 'advanced' as const, label: 'Advanced Settings', icon: Wrench, visible: canAdvanced },
      ].filter((t) => t.visible),
    [canProfile, canSessions, canStaff, canDocs, canAdvanced]
  );

  const [selectedTab, setSelectedTab] = useState<SettingsTabKey | null>(null);
  const activeTab: SettingsTabKey = useMemo(() => {
    if (selectedTab && availableTabs.some((t) => t.key === selectedTab)) return selectedTab;
    return availableTabs[0]?.key || 'account';
  }, [selectedTab, availableTabs]);

  // 1. School Profile State
  const [profileForm, setProfileForm] = useState({
    name: siteConfig.name,
    hindiName: siteConfig.hindiName,
    schoolCode: siteConfig.schoolCode,
    affiliation: siteConfig.affiliation,
    principalName: siteConfig.principalName || '',
    phone: siteConfig.phone,
    altPhone: siteConfig.altPhone || '',
    alternatePhone: siteConfig.altPhone || '',
    email: siteConfig.email,
    address: siteConfig.address,
  });
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileSuccessMsg, setProfileSuccessMsg] = useState<string | null>(null);

  // 2. Academic Year Management State
  const [sessionForm, setSessionForm] = useState({
    name: '',
    startDate: '',
    endDate: '',
    setAsDefault: false,
  });
  const [sessionSaving, setSessionSaving] = useState(false);
  const [sessionMsg, setSessionMsg] = useState<string | null>(null);
  const [sessionErr, setSessionErr] = useState<string | null>(null);

  // 3. Staff Access State
  const [staffList, setStaffList] = useState<StaffAccessItem[]>([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffMsg, setStaffMsg] = useState<string | null>(null);

  // 4. Admission Document Rules State
  const [docRules, setDocRules] = useState<DocRuleConfig[]>([]);
  const [docRulesLoading, setDocRulesLoading] = useState(false);
  const [docRulesSaving, setDocRulesSaving] = useState(false);
  const [docRulesMsg, setDocRulesMsg] = useState<string | null>(null);

  // 5. Account Password State
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordSuccessMsg, setPasswordSuccessMsg] = useState<string | null>(null);
  const [passwordErrorMsg, setPasswordErrorMsg] = useState<string | null>(null);

  // 6. Advanced / Diagnostics State (Owner/Admin Only)
  const [healthStatus, setHealthStatus] = useState<{
    database?: string;
    integrations?: {
      supabaseAuth?: boolean;
      cloudinary?: boolean;
      razorpayConfigured?: boolean;
      onlinePaymentActivated?: boolean;
    };
  } | null>(null);
  const [opsHealth, setOpsHealth] = useState<{
    outboxCounts?: { pending: number; processing: number; processed: number; dead_letter: number };
    openReconciliationsCount?: number;
  } | null>(null);
  const [opsActionLoading, setOpsActionLoading] = useState(false);
  const [opsMsg, setOpsMsg] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api.schoolSettings
      .get(controller.signal)
      .then((res) => {
        const s = (res.data as { settings?: Record<string, string> })?.settings;
        if (s && Object.keys(s).length > 0) {
          setProfileForm((prev) => ({
            ...prev,
            ...s,
            name: s.name || s.schoolName || prev.name,
            altPhone: s.altPhone || s.alternatePhone || prev.altPhone,
            alternatePhone: s.alternatePhone || s.altPhone || prev.alternatePhone,
          }));
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (activeTab !== 'staff' || !canStaff) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStaffLoading(true);
      try {
        const res = await api.admin.listStaff(controller.signal);
        if (!controller.signal.aborted && Array.isArray(res.data)) {
          setStaffList(res.data as StaffAccessItem[]);
        }
      } catch {
        // Silently handled
      } finally {
        if (!controller.signal.aborted) setStaffLoading(false);
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeTab, canStaff]);

  useEffect(() => {
    if (activeTab !== 'documents' || !canDocs) return;
    const timer = setTimeout(async () => {
      setDocRulesLoading(true);
      try {
        const res = await api.admissions.getRequirements('admission', true);
        if (Array.isArray(res.data)) {
          setDocRules(res.data as DocRuleConfig[]);
        }
      } catch {
        // Silently handled
      } finally {
        setDocRulesLoading(false);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [activeTab, canDocs]);

  useEffect(() => {
    if (activeTab !== 'advanced' || !canAdvanced) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.health
        .check()
        .then((res) => {
          if (!controller.signal.aborted && res.data) setHealthStatus(res.data);
        })
        .catch(() => undefined);
      api.admin
        .getOpsHealth(controller.signal)
        .then((res) => {
          if (!controller.signal.aborted && res.data) setOpsHealth(res.data);
        })
        .catch(() => undefined);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeTab, canAdvanced]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingProfile(true);
    setProfileSuccessMsg(null);
    try {
      const payload = {
        ...profileForm,
        schoolName: profileForm.name,
        altPhone: profileForm.alternatePhone || profileForm.altPhone,
        alternatePhone: profileForm.alternatePhone || profileForm.altPhone,
      };
      await api.schoolSettings.update({ settings: payload });
      window.dispatchEvent(new Event('site-config-updated'));
      setProfileSuccessMsg('School profile & institutional settings saved to database cleanly.');
      setTimeout(() => setProfileSuccessMsg(null), 5000);
    } catch (err: unknown) {
      alert(formatApiError(err, 'Failed to update school profile.'));
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setSessionSaving(true);
    setSessionErr(null);
    setSessionMsg(null);
    try {
      await api.classes.createSession({
        name: sessionForm.name.trim(),
        startDate: sessionForm.startDate,
        endDate: sessionForm.endDate,
        setAsDefault: sessionForm.setAsDefault,
      });
      await refreshSessions();
      setSessionForm({ name: '', startDate: '', endDate: '', setAsDefault: false });
      setSessionMsg(`Academic session ${sessionForm.name.trim()} created cleanly.`);
    } catch (err: unknown) {
      setSessionErr(formatApiError(err, 'Unable to create academic session.'));
    } finally {
      setSessionSaving(false);
    }
  };

  const handleActivateSession = async (sessionId: string, name: string) => {
    setSessionSaving(true);
    setSessionErr(null);
    setSessionMsg(null);
    try {
      await api.classes.activateSession(sessionId);
      await refreshSessions();
      setSessionMsg(`Academic session ${name} is now set as the active school default.`);
    } catch (err: unknown) {
      setSessionErr(formatApiError(err, 'Unable to activate session.'));
    } finally {
      setSessionSaving(false);
    }
  };

  const handleSessionStatus = async (sessionId: string, status: 'active' | 'closing' | 'archived') => {
    setSessionSaving(true);
    setSessionErr(null);
    setSessionMsg(null);
    try {
      await api.classes.updateSessionStatus(sessionId, status);
      await refreshSessions();
      setSessionMsg(`Session lifecycle updated to ${status}.`);
    } catch (err: unknown) {
      setSessionErr(formatApiError(err, 'Unable to update session lifecycle status.'));
    } finally {
      setSessionSaving(false);
    }
  };

  const handleRevokeStaffSessions = async (staff: StaffAccessItem) => {
    if (!confirm(`Force logout active sessions for ${staff.fullName}?`)) return;
    setStaffMsg(null);
    try {
      const res = await api.admin.revokeUserSessions(staff.userId, 'Revoked via Staff Access Settings');
      setStaffMsg(`Revoked ${res.data?.revokedCount ?? 0} active session(s) for ${staff.fullName}.`);
    } catch (err: unknown) {
      alert(formatApiError(err, 'Failed to revoke sessions.'));
    }
  };

  const handleSaveDocRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setDocRulesSaving(true);
    setDocRulesMsg(null);
    try {
      const res = await api.admissions.updateRequirements({
        scope: 'admission',
        requirements: docRules.map((r, idx) => ({
          documentType: r.documentType,
          displayLabel: r.displayLabel,
          description: r.description ?? null,
          isRequired: r.isRequired,
          isActive: r.isActive,
          maxBytes: r.maxBytes,
          displayOrder: r.displayOrder ?? (idx + 1) * 10,
        })),
      });
      if (Array.isArray(res.data)) setDocRules(res.data as DocRuleConfig[]);
      setDocRulesMsg('Admission required-document checklist rules saved.');
    } catch (err: unknown) {
      alert(formatApiError(err, 'Failed to save document requirements.'));
    } finally {
      setDocRulesSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordErrorMsg(null);
    setPasswordSuccessMsg(null);

    if (passwordForm.newPassword.length < 8) {
      setPasswordErrorMsg('New password must be at least 8 characters long.');
      return;
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordErrorMsg('New password and confirm password do not match.');
      return;
    }

    setIsChangingPassword(true);
    try {
      await api.auth.changePassword({
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      });
      setPasswordSuccessMsg('Account password updated cleanly.');
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setTimeout(() => setPasswordSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setPasswordErrorMsg(formatApiError(err, 'Failed to update password'));
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleOpsAction = async (
    action: 'process_due' | 'requeue_dead_letter' | 'cleanup_media_dry_run' | 'cleanup_media'
  ) => {
    setOpsActionLoading(true);
    setOpsMsg(null);
    try {
      const res = await api.admin.runOpsAction({ action });
      const data = res.data as {
        batchResult?: {
          claimed?: number;
          processed?: number;
          retried?: number;
          deadLettered?: number;
          remainingDueCount?: number;
          stopReason?: string;
        } | null;
        mediaCleanupResult?: {
          scannedDrafts?: number;
          expiredDrafts?: number;
          expiredDraftsMarked?: number;
          orphanAssets?: number;
          orphanCandidatesFound?: number;
          cleanedAssets?: number;
          cleanedCount?: number;
          failedCount?: number;
          skippedDueToLock?: boolean;
        };
        opsHealth?: typeof opsHealth;
      };
      if (data?.opsHealth) setOpsHealth(data.opsHealth);
      if (data?.mediaCleanupResult) {
        const m = data.mediaCleanupResult;
        const expired = m.expiredDrafts ?? m.expiredDraftsMarked ?? 0;
        const orphans = m.orphanAssets ?? m.orphanCandidatesFound ?? 0;
        const cleaned = m.cleanedAssets ?? m.cleanedCount ?? 0;
        const failed = m.failedCount ?? 0;
        if (m.skippedDueToLock) {
          setOpsMsg('Media cleanup skipped because another cleanup batch is currently running.');
        } else if (action === 'cleanup_media_dry_run') {
          setOpsMsg(`Orphan check: ${expired} expired drafts, ${orphans} orphan assets identified.`);
        } else if (failed > 0) {
          setOpsMsg(`Cleanup partial: ${cleaned} purged, ${failed} failed and remain quarantined for retry.`);
        } else {
          setOpsMsg(`Cleanup complete: ${cleaned} of ${orphans} orphan assets purged.`);
        }
      } else if (data?.batchResult) {
        const b = data.batchResult;
        const suffix =
          (b.remainingDueCount ?? 0) > 0
            ? ` (${b.remainingDueCount} due items remaining — click again to continue draining)`
            : ' (due queue drained)';
        setOpsMsg(
          `Outbox processed: ${b.processed ?? 0} succeeded, ${b.retried ?? 0} retried${b.deadLettered ? `, ${b.deadLettered} dead-lettered` : ''}${suffix}.`
        );
      }
    } catch (err: unknown) {
      alert(formatApiError(err, 'Maintenance action failed.'));
    } finally {
      setOpsActionLoading(false);
    }
  };

  return (
    <PortalLayout
      role="admin"
      title="Settings & Governance"
      subtitle="School Profile, Academic Years, Staff Access, Admission Document Rules & Security"
    >
      <div className="max-w-6xl space-y-6">
        {/* Settings Workspace Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3 text-xs font-bold">
          {availableTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setSelectedTab(tab.key)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl transition-all cursor-pointer ${
                  active
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* 1. SCHOOL PROFILE & BRANDING */}
        {activeTab === 'profile' && canProfile && (
          <Card className="p-6 bg-white border-slate-200 space-y-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <School className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">School Profile &amp; Affiliation</h3>
                  <p className="text-xs text-slate-500">Institutional identity, contact details, and public website headers.</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="info">Code: {profileForm.schoolCode}</Badge>
                <Link
                  href="/admin/setup"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 text-indigo-700 font-bold text-xs"
                >
                  <Wand2 className="w-3.5 h-3.5" /> Guided Setup
                </Link>
              </div>
            </div>

            {profileSuccessMsg && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{profileSuccessMsg}</span>
              </div>
            )}

            <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Official School Name (English)"
                  required
                  value={profileForm.name}
                  onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                />
                <Input
                  label="Official Hindi Name"
                  required
                  value={profileForm.hindiName}
                  onChange={(e) => setProfileForm({ ...profileForm, hindiName: e.target.value })}
                />
                <Input
                  label="Board School Code"
                  required
                  value={profileForm.schoolCode}
                  onChange={(e) => setProfileForm({ ...profileForm, schoolCode: e.target.value })}
                />
                <Input
                  label="Affiliation & Recognition Body"
                  required
                  value={profileForm.affiliation}
                  onChange={(e) => setProfileForm({ ...profileForm, affiliation: e.target.value })}
                />
                <Input
                  label="Principal / Head of Institution"
                  required
                  value={profileForm.principalName}
                  onChange={(e) => setProfileForm({ ...profileForm, principalName: e.target.value })}
                />
                <Input
                  label="Official Primary Phone Number"
                  required
                  value={profileForm.phone}
                  onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                />
                <Input
                  label="Alternate Support Phone Number"
                  value={profileForm.alternatePhone}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      altPhone: e.target.value,
                      alternatePhone: e.target.value,
                    })
                  }
                />
                <Input
                  label="Official Institution Email"
                  type="email"
                  required
                  value={profileForm.email}
                  onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                />
                <div className="sm:col-span-2">
                  <Input
                    label="Full Campus & Postal Address"
                    required
                    value={profileForm.address}
                    onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })}
                  />
                </div>
              </div>
              <div className="pt-3 flex justify-end">
                <Button type="submit" isLoading={isSavingProfile} className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                  <Save className="w-4 h-4" /> Save Profile Changes
                </Button>
              </div>
            </form>
          </Card>
        )}

        {/* 2. ACADEMIC YEARS */}
        {activeTab === 'sessions' && canSessions && (
          <Card className="p-6 bg-white border-slate-200 space-y-5 shadow-xs text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">Academic Years &amp; Session Lifecycle</h3>
                <p className="text-slate-500 mt-0.5">
                  Configure multi-year academic sessions and set the school-wide active default year.
                </p>
              </div>
              <Link href="/admin/promotions" className="text-indigo-700 font-bold hover:underline flex items-center gap-1">
                Annual Student Promotion <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {sessionMsg && (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{sessionMsg}</span>
              </div>
            )}
            {sessionErr && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{sessionErr}</span>
              </div>
            )}

            <form onSubmit={handleCreateSession} className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end p-4 rounded-2xl bg-slate-50 border border-slate-200">
              <Input
                label="Session Name"
                required
                placeholder="e.g. 2027-28"
                value={sessionForm.name}
                onChange={(e) => setSessionForm({ ...sessionForm, name: e.target.value })}
              />
              <Input
                label="Start Date"
                type="date"
                required
                value={sessionForm.startDate}
                onChange={(e) => setSessionForm({ ...sessionForm, startDate: e.target.value })}
              />
              <Input
                label="End Date"
                type="date"
                required
                value={sessionForm.endDate}
                onChange={(e) => setSessionForm({ ...sessionForm, endDate: e.target.value })}
              />
              <label className="flex items-center gap-2 py-2.5 px-2 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sessionForm.setAsDefault}
                  onChange={(e) => setSessionForm({ ...sessionForm, setAsDefault: e.target.checked })}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Make Default
              </label>
              <Button type="submit" isLoading={sessionSaving} className="gap-1.5">
                <Plus className="w-3.5 h-3.5" /> Create Session
              </Button>
            </form>

            <div className="border border-slate-200 rounded-2xl overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px]">
                  <tr>
                    <th className="py-3 px-4">Session</th>
                    <th className="py-3 px-4">Duration</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessions.map((s) => {
                    const isDef = Boolean(s.isCurrent || s.isDefault);
                    return (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-bold text-slate-900">
                          {s.name}{' '}
                          {isDef && <Badge variant="success" className="ml-1.5">Active Default</Badge>}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {s.startDate ? formatDate(s.startDate) : '—'} to {s.endDate ? formatDate(s.endDate) : '—'}
                        </td>
                        <td className="py-3 px-4">
                          <Badge variant={s.status === 'active' ? 'success' : s.status === 'closing' ? 'warning' : 'default'}>
                            {s.status || 'active'}
                          </Badge>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {!isDef && s.status !== 'archived' && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={sessionSaving}
                                onClick={() => void handleActivateSession(s.id, s.name)}
                                className="text-xs cursor-pointer"
                              >
                                Set Active Default
                              </Button>
                            )}
                            {!isDef && s.status === 'active' && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={sessionSaving}
                                onClick={() => void handleSessionStatus(s.id, 'closing')}
                                className="text-xs text-amber-700 border-amber-200 cursor-pointer"
                              >
                                Mark Closing
                              </Button>
                            )}
                            {!isDef && s.status === 'closing' && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={sessionSaving}
                                onClick={() => void handleSessionStatus(s.id, 'archived')}
                                className="text-xs text-slate-700 cursor-pointer"
                              >
                                Archive Session
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {/* 3. STAFF ACCESS */}
        {activeTab === 'staff' && canStaff && (
          <Card className="p-6 bg-white border-slate-200 space-y-5 shadow-xs text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">Staff Roles &amp; Access Controls</h3>
                <p className="text-slate-500 mt-0.5">
                  Overview of administrators, office officers, and faculty permissions in the school workspace.
                </p>
              </div>
              <Link
                href="/admin/teachers"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
              >
                Manage Teacher Permissions <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {staffMsg && (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{staffMsg}</span>
              </div>
            )}

            {staffLoading ? (
              <div className="py-10 text-center text-slate-400 font-semibold">Loading staff directory...</div>
            ) : (
              <div className="border border-slate-200 rounded-2xl overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px]">
                    <tr>
                      <th className="py-3 px-4">Staff Member</th>
                      <th className="py-3 px-4">Assigned Roles</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Last Login</th>
                      {isFullAdmin && <th className="py-3 px-4 text-right">Session Control</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {staffList.map((st) => (
                      <tr key={st.userId} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <strong className="text-slate-900 block">{st.fullName}</strong>
                          <span className="text-[11px] text-slate-500">{st.email}</span>
                          {st.employeeCode && (
                            <span className="ml-2 font-mono text-[10px] text-indigo-700 font-bold">{st.employeeCode}</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap gap-1">
                            {(st.roles || []).map((r) => (
                              <Badge key={r} variant={r === 'owner' || r === 'admin' ? 'info' : 'default'}>
                                {r.replace('_', ' ')}
                              </Badge>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <Badge variant={st.accountStatus === 'active' ? 'success' : 'warning'}>
                            {st.accountStatus}
                          </Badge>
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {st.lastLoginAt ? formatDate(st.lastLoginAt) : 'Never'}
                        </td>
                        {isFullAdmin && (
                          <td className="py-3 px-4 text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleRevokeStaffSessions(st)}
                              className="text-xs text-rose-700 border-rose-200 gap-1 cursor-pointer"
                            >
                              <LogOut className="w-3.5 h-3.5" /> Force Logout
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}

        {/* 4. ADMISSION DOCUMENT RULES */}
        {activeTab === 'documents' && canDocs && (
          <Card className="p-6 bg-white border-slate-200 space-y-5 shadow-xs text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">Admission Document Checklist Rules</h3>
                <p className="text-slate-500 mt-0.5">
                  Configure required and optional documents enforced during public admission submission and approval.
                </p>
              </div>
              <Link href="/admin/admissions" className="text-indigo-700 font-bold hover:underline flex items-center gap-1">
                Go to Admissions Review <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {docRulesMsg && (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{docRulesMsg}</span>
              </div>
            )}

            {docRulesLoading ? (
              <div className="py-10 text-center text-slate-400 font-semibold">Loading admission document rules...</div>
            ) : (
              <form onSubmit={handleSaveDocRules} className="space-y-4">
                <div className="space-y-2.5">
                  {docRules.map((rule, idx) => (
                    <div
                      key={rule.documentType}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 grid grid-cols-1 md:grid-cols-12 gap-3 items-center"
                    >
                      <div className="md:col-span-5">
                        <span className="font-mono text-[10px] text-slate-500 block">{rule.documentType}</span>
                        <input
                          type="text"
                          value={rule.displayLabel}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDocRules((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, displayLabel: val } : r))
                            );
                          }}
                          className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-bold text-slate-900"
                        />
                      </div>
                      <label className="md:col-span-3 flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rule.isRequired}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setDocRules((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, isRequired: checked } : r))
                            );
                          }}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        Mandatory for Submission
                      </label>
                      <label className="md:col-span-2 flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rule.isActive}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setDocRules((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, isActive: checked } : r))
                            );
                          }}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        Enabled
                      </label>
                      <div className="md:col-span-2 text-right font-mono text-[11px] text-slate-500">
                        Max {Math.round((rule.maxBytes || 5 * 1024 * 1024) / (1024 * 1024))} MB
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end">
                  <Button type="submit" isLoading={docRulesSaving} className="gap-1.5">
                    <Save className="w-3.5 h-3.5" /> Save Document Rules
                  </Button>
                </div>
              </form>
            )}
          </Card>
        )}

        {/* 5. ACCOUNT SETTINGS */}
        {activeTab === 'account' && (
          <Card className="p-6 bg-white border-slate-200 space-y-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">My Account &amp; Security</h3>
                  <p className="text-xs text-slate-500">
                    Signed in as <strong className="text-slate-800">{user?.email || 'Authenticated Staff'}</strong>
                  </p>
                </div>
              </div>
              <Badge variant="info" className="capitalize">
                Active Role: {(user?.activeRole || user?.role || 'staff').replace('_', ' ')}
              </Badge>
            </div>

            {passwordSuccessMsg && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{passwordSuccessMsg}</span>
              </div>
            )}

            {passwordErrorMsg && (
              <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{passwordErrorMsg}</span>
              </div>
            )}

            <form onSubmit={handleChangePassword} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Input
                  label="Current Password"
                  type="password"
                  required
                  placeholder="Enter current password"
                  value={passwordForm.currentPassword}
                  onChange={(e) => setPasswordForm({ ...passwordForm, currentPassword: e.target.value })}
                />
                <Input
                  label="New Password (Min 8 chars)"
                  type="password"
                  required
                  minLength={8}
                  placeholder="Minimum 8 characters"
                  value={passwordForm.newPassword}
                  onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })}
                />
                <Input
                  label="Confirm New Password"
                  type="password"
                  required
                  placeholder="Re-enter new password"
                  value={passwordForm.confirmPassword}
                  onChange={(e) => setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })}
                />
              </div>

              <div className="pt-3 flex justify-end">
                <Button type="submit" isLoading={isChangingPassword} className="gap-2 bg-slate-900 hover:bg-slate-800 text-white font-bold">
                  <KeyRound className="w-4 h-4" /> Update Password
                </Button>
              </div>
            </form>
          </Card>
        )}

        {/* 6. ADVANCED SETTINGS (OWNER / FULL ADMIN ONLY) */}
        {activeTab === 'advanced' && canAdvanced && (
          <div className="space-y-5">
            <Card className="p-6 bg-white border-slate-200 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-3">
                  <ShieldCheck className="w-5 h-5 text-emerald-600" />
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm">Provider, Database &amp; Integration Diagnostics</h3>
                    <p className="text-xs text-slate-500">Live connection checks restricted to school owners and full administrators.</p>
                  </div>
                </div>
                <Link
                  href="/admin/audit-logs"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs"
                >
                  Open Full Audit Logs &amp; Ops Console <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <Layers className="w-4 h-4 text-indigo-600" /> Supabase Auth &amp; Identity
                  </div>
                  <p className="text-slate-500 text-[11px]">
                    Shared Supabase Auth verification with single session cookie, RLS &amp; role guards.
                  </p>
                  <Badge variant={healthStatus?.integrations?.supabaseAuth ? 'success' : 'warning'} className="mt-2">
                    {healthStatus?.integrations?.supabaseAuth ? 'Supabase Auth Active' : 'Checking'}
                  </Badge>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <Database className="w-4 h-4 text-emerald-600" /> PostgreSQL &amp; Ledger
                  </div>
                  <p className="text-slate-500 text-[11px]">
                    ACID financial counter cash collection &amp; immutable multi-year enrollment ledger.
                  </p>
                  <Badge variant={healthStatus?.database === 'connected' ? 'success' : 'warning'} className="mt-2">
                    {healthStatus?.database === 'connected' ? 'Connected & Active' : 'Checking'}
                  </Badge>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <Cloud className="w-4 h-4 text-sky-600" /> Cloudinary &amp; Payments
                  </div>
                  <p className="text-slate-500 text-[11px]">
                    {healthStatus?.integrations?.onlinePaymentActivated
                      ? 'Cloudinary signed uploads & Razorpay online UPI checkout active.'
                      : 'Cloudinary signed media active; Razorpay online UPI deferred (Cash counter active).'}
                  </p>
                  <Badge variant={healthStatus?.integrations?.cloudinary ? 'success' : 'warning'} className="mt-2">
                    {healthStatus?.integrations?.cloudinary ? 'Cloudinary Active' : 'Checking'}
                  </Badge>
                </div>
              </div>
            </Card>

            <Card className="p-6 bg-white border-slate-200 space-y-4 shadow-xs text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Outbox Maintenance &amp; Orphan Media Cleanup</h3>
                  <p className="text-slate-500 mt-0.5">
                    Outbox pending: <strong>{opsHealth?.outboxCounts?.pending ?? 0}</strong> • Dead letter:{' '}
                    <strong>{opsHealth?.outboxCounts?.dead_letter ?? 0}</strong>
                  </p>
                </div>
              </div>

              {opsMsg && (
                <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900 font-semibold">
                  {opsMsg}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={opsActionLoading}
                  onClick={() => void handleOpsAction('process_due')}
                  className="gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 text-emerald-600" /> Process Outbox Queue
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={opsActionLoading}
                  onClick={() => void handleOpsAction('cleanup_media_dry_run')}
                  className="gap-1.5 cursor-pointer"
                >
                  <FileCheck className="w-3.5 h-3.5 text-indigo-600" /> Scan Orphan Media (Dry Run)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={opsActionLoading}
                  onClick={() => void handleOpsAction('cleanup_media')}
                  className="gap-1.5 text-rose-700 border-rose-200 hover:bg-rose-50 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clean Expired Drafts &amp; Orphan Media
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    </PortalLayout>
  );
}
