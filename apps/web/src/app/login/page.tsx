'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft, BookOpen, GraduationCap, ShieldCheck, Users } from 'lucide-react';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useAuth } from '../../hooks/useAuth';
import { SchoolLogo } from '../../components/public/SchoolLogo';
import { formatApiError } from '../../lib/api';
import { cn } from '../../lib/utils';

type PrimaryPortalOption = 'admin' | 'teacher' | 'family';
type FamilySubOption = 'student' | 'parent';

export default function LoginPage() {
  const [portalOption, setPortalOption] = useState<PrimaryPortalOption>('admin');
  const [familyRole, setFamilyRole] = useState<FamilySubOption>('student');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const { login } = useAuth();

  const activeLoginContext = portalOption === 'family' ? familyRole : portalOption;

  const fieldConfig = {
    admin: {
      label: 'Administrator Email',
      type: 'email',
      placeholder: 'admin@gmail.com',
      autoComplete: 'username',
      hint: 'Sign in using your registered Administrator / Office staff email address.',
      cta: 'Sign In to Admin Portal',
    },
    teacher: {
      label: 'Employee ID',
      type: 'text',
      placeholder: 'e.g. EMP-2026-001',
      autoComplete: 'username',
      hint: 'Sign in with the Employee ID issued by the School Administrator.',
      cta: 'Sign In to Teacher Portal',
    },
    student: {
      label: 'Permanent Admission Number',
      type: 'text',
      placeholder: 'e.g. ADM-2026-0001',
      autoComplete: 'username',
      hint: 'Sign in with your permanent school Admission Number and issued password.',
      cta: 'Sign In to Student Portal',
    },
    parent: {
      label: 'Guardian Login ID / Phone / Email',
      type: 'text',
      placeholder: 'e.g. GRD-001, verified mobile number, or email',
      autoComplete: 'username',
      hint: 'Sign in with your Parent / Guardian Login ID or verified phone/email.',
      cta: 'Sign In to Parent Portal',
    },
  }[activeLoginContext];

  const handlePortalSwitch = (nextOption: PrimaryPortalOption) => {
    setPortalOption(nextOption);
    setError(null);
  };

  const handleFamilySwitch = (nextRole: FamilySubOption) => {
    setFamilyRole(nextRole);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      const res = await login({
        identifier: identifier.trim(),
        password,
        loginContext: activeLoginContext,
      });
      if (!res.success) {
        setError(res.error || 'Authentication failed. Check credentials.');
      }
    } catch (err: unknown) {
      setError(formatApiError(err, 'Login failed'));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-950 flex flex-col justify-center py-12 sm:px-6 lg:px-8 relative overflow-hidden text-slate-900">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-500/10 via-transparent to-transparent"></div>

      <div className="sm:mx-auto sm:w-full sm:max-w-md relative z-10 text-center space-y-4">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-300 hover:text-white transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to School Website
        </Link>

        <div className="flex justify-center">
          <SchoolLogo lightMode={true} />
        </div>

        <p className="text-xs text-slate-400">
          Select your portal workspace below and sign in with school-issued credentials
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md relative z-10 px-4 sm:px-0">
        <Card className="p-6 sm:p-8 bg-white/95 backdrop-blur-md border-slate-200 shadow-2xl space-y-5 rounded-3xl">
          <div role="tablist" aria-label="Portal login options" className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-100 border border-slate-200">
            <button
              type="button"
              role="tab"
              aria-selected={portalOption === 'admin'}
              onClick={() => handlePortalSwitch('admin')}
              className={cn(
                'flex flex-col sm:flex-row items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer',
                portalOption === 'admin'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
              )}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Admin</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={portalOption === 'teacher'}
              onClick={() => handlePortalSwitch('teacher')}
              className={cn(
                'flex flex-col sm:flex-row items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer',
                portalOption === 'teacher'
                  ? 'bg-indigo-700 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
              )}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              <span>Teacher</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={portalOption === 'family'}
              onClick={() => handlePortalSwitch('family')}
              className={cn(
                'flex flex-col sm:flex-row items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer',
                portalOption === 'family'
                  ? 'bg-emerald-700 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
              )}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>Student / Parent</span>
            </button>
          </div>

          {portalOption === 'family' && (
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-emerald-50/70 border border-emerald-200/80">
              <button
                type="button"
                onClick={() => handleFamilySwitch('student')}
                className={cn(
                  'flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer',
                  familyRole === 'student'
                    ? 'bg-white text-emerald-800 shadow-xs border border-emerald-200'
                    : 'text-emerald-700/80 hover:text-emerald-900'
                )}
              >
                <GraduationCap className="w-3.5 h-3.5 shrink-0" />
                <span>Student</span>
              </button>
              <button
                type="button"
                onClick={() => handleFamilySwitch('parent')}
                className={cn(
                  'flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer',
                  familyRole === 'parent'
                    ? 'bg-white text-emerald-800 shadow-xs border border-emerald-200'
                    : 'text-emerald-700/80 hover:text-emerald-900'
                )}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>Parent / Guardian</span>
              </button>
            </div>
          )}

          {error && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-3 text-xs text-rose-700 font-medium">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label={fieldConfig.label}
              type={fieldConfig.type}
              required
              autoComplete={fieldConfig.autoComplete}
              placeholder={fieldConfig.placeholder}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
            />

            <Input
              label="Password"
              type="password"
              required
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />

            <p className="text-[11px] text-slate-500 leading-relaxed">{fieldConfig.hint}</p>

            <Button
              type="submit"
              isLoading={isLoading}
              className="w-full justify-center bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5"
            >
              {fieldConfig.cta}
            </Button>
          </form>

          <div className="pt-4 border-t border-slate-100 text-center space-y-1.5">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
              School Identity Policy
            </span>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Public portal signup is disabled. Accounts and temporary passwords are issued strictly by the School Administrator and verified server-side.
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
