'use client';

import React, { useState, useEffect } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Badge } from '../../../components/ui/Badge';
import { siteConfig } from '../../../config/site';
import { api, formatApiError } from '../../../lib/api';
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
} from 'lucide-react';

export default function AdminSettingsPage() {
  // School Profile Settings State
  const [profileForm, setProfileForm] = useState({
    name: siteConfig.name,
    hindiName: siteConfig.hindiName,
    schoolCode: siteConfig.schoolCode,
    affiliation: siteConfig.affiliation,
    principalName: siteConfig.principalName || 'Vidyabhusan Singh Yadav',
    phone: siteConfig.phone,
    altPhone: siteConfig.altPhone || '9454945840',
    alternatePhone: siteConfig.altPhone || '9454945840',
    email: siteConfig.email,
    address: siteConfig.address,
  });

  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileSuccessMsg, setProfileSuccessMsg] = useState<string | null>(null);

  // Security & Password Change State
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordSuccessMsg, setPasswordSuccessMsg] = useState<string | null>(null);
  const [passwordErrorMsg, setPasswordErrorMsg] = useState<string | null>(null);
  const [healthStatus, setHealthStatus] = useState<{
    database?: string;
    integrations?: {
      supabaseAuth?: boolean;
      cloudinary?: boolean;
      razorpayConfigured?: boolean;
      onlinePaymentActivated?: boolean;
    };
  } | null>(null);

  // Load saved school settings & live runtime integration status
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
            altPhone: s.altPhone || s.alternatePhone || prev.altPhone,
            alternatePhone: s.alternatePhone || s.altPhone || prev.alternatePhone,
          }));
        }
      })
      .catch(() => undefined);
    api.health
      .check()
      .then((res) => {
        if (res.data) setHealthStatus(res.data);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  // Handle Save School Profile (Persisted in Supabase PostgreSQL)
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingProfile(true);
    setProfileSuccessMsg(null);

    try {
      const payload = {
        ...profileForm,
        altPhone: profileForm.alternatePhone || profileForm.altPhone,
        alternatePhone: profileForm.alternatePhone || profileForm.altPhone,
      };

      await api.schoolSettings.update({ settings: payload });
      window.dispatchEvent(new Event('site-config-updated'));
      setProfileSuccessMsg('School profile & institutional settings saved to database successfully!');
      setTimeout(() => setProfileSuccessMsg(null), 5000);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to update school profile.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  // Handle Admin Password Change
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

      setPasswordSuccessMsg('Administrator portal password updated successfully!');
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setTimeout(() => setPasswordSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setPasswordErrorMsg(formatApiError(err, 'Failed to update administrator password'));
    } finally {
      setIsChangingPassword(false);
    }
  };

  return (
    <PortalLayout
      role="admin"
      title="System & School Settings"
      subtitle="Institution Profile, Security Credentials, Affiliations & System Configuration"
    >
      <div className="max-w-5xl space-y-6">
        {/* ========================================================================= */}
        {/* 1. EDITABLE INSTITUTION PROFILE & U.P. BOARD AFFILIATION */}
        {/* ========================================================================= */}
        <Card className="p-6 bg-white border-slate-200 space-y-5 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <School className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">School Profile & U.P. Board Affiliation</h3>
                <p className="text-xs text-slate-500">Official institutional identity, contact parameters and portal headers.</p>
              </div>
            </div>
            <Badge variant="info">School Code: {profileForm.schoolCode}</Badge>
          </div>

          {profileSuccessMsg && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2 animate-in fade-in shadow-xs">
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
                label="U.P. Board School Code"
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

        {/* ========================================================================= */}
        {/* 2. ADMINISTRATOR SECURITY & PASSWORD CREDENTIALS */}
        {/* ========================================================================= */}
        <Card className="p-6 bg-white border-slate-200 space-y-5 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">Administrator Security & Password</h3>
                <p className="text-xs text-slate-500">Update administrative portal master password and credentials.</p>
              </div>
            </div>
            <Badge variant="default" className="capitalize">Role: Master Admin</Badge>
          </div>

          {passwordSuccessMsg && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2 animate-in fade-in shadow-xs">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{passwordSuccessMsg}</span>
            </div>
          )}

          {passwordErrorMsg && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2 animate-in fade-in shadow-xs">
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
                label="New Master Password"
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
                <KeyRound className="w-4 h-4" /> Update Master Password
              </Button>
            </div>
          </form>
        </Card>

        {/* ========================================================================= */}
        {/* 3. ARCHITECTURE SPECIFICATIONS & ZERO-SECTION GOVERNANCE */}
        {/* ========================================================================= */}
        <Card className="p-6 bg-white border-slate-200 space-y-4 shadow-xs">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
            <ShieldCheck className="w-5 h-5 text-emerald-600" />
            <h3 className="font-bold text-slate-900 text-sm">System & Governance Architecture Status</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <Layers className="w-4 h-4 text-indigo-600" /> Supabase Auth & Identity
              </div>
              <p className="text-slate-500 text-[11px]">
                Shared Supabase Auth verification with identifier aliases, RLS & role-context guards.
              </p>
              <Badge variant={healthStatus?.integrations?.supabaseAuth ? 'success' : 'warning'} className="mt-2">
                {healthStatus?.integrations?.supabaseAuth ? 'Supabase Auth Active' : 'Checking'}
              </Badge>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <Database className="w-4 h-4 text-emerald-600" /> PostgreSQL & Ledger
              </div>
              <p className="text-slate-500 text-[11px]">
                ACID financial counter cash collection & immutable multi-year enrollment ledger.
              </p>
              <Badge variant={healthStatus?.database === 'connected' ? 'success' : 'warning'} className="mt-2">
                {healthStatus?.database === 'connected' ? 'Connected & Active' : 'Checking'}
              </Badge>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <Cloud className="w-4 h-4 text-sky-600" /> Cloudinary & Payments
              </div>
              <p className="text-slate-500 text-[11px]">
                {healthStatus?.integrations?.onlinePaymentActivated
                  ? 'Cloudinary signed uploads & Razorpay online UPI checkout active.'
                  : 'Cloudinary signed media active; Razorpay online UPI temporarily deferred (Cash active).'}
              </p>
              <Badge variant={healthStatus?.integrations?.cloudinary ? 'success' : 'warning'} className="mt-2">
                {healthStatus?.integrations?.cloudinary ? 'Cloudinary Active' : 'Checking'}
              </Badge>
            </div>
          </div>
        </Card>
      </div>
    </PortalLayout>
  );
}
