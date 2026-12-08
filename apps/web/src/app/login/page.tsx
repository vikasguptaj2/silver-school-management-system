'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Shield, UserCheck, Users, Lock, Mail, AlertCircle, ArrowLeft, KeyRound } from 'lucide-react';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useAuth } from '../../hooks/useAuth';
import { SchoolLogo } from '../../components/public/SchoolLogo';

export default function LoginPage() {
  const [identifier, setIdentifier] = useState('ADMIN001');
  const [password, setPassword] = useState('Admin@12345');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const { login } = useAuth();

  const handleDemoFill = (role: 'admin' | 'teacher' | 'student') => {
    setError(null);
    if (role === 'admin') {
      setIdentifier('ADMIN001');
      setPassword('Admin@12345');
    } else if (role === 'teacher') {
      setIdentifier('EMP0001');
      setPassword('Teacher@2026');
    } else if (role === 'student') {
      setIdentifier('ADM20260001');
      setPassword('Student@2026');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      const res = await login({ email: identifier.trim(), password });
      if (!res.success) {
        setError(res.error || 'Authentication failed. Check credentials.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Login failed';
      setError(msg);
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
          Sign in to access your administrative, teacher, or student workspace
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md relative z-10 px-4 sm:px-0">
        <Card className="p-8 bg-white/95 backdrop-blur-md border-slate-200 shadow-2xl space-y-6 rounded-3xl">
          {error && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-3 text-xs text-rose-700 font-medium">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Login ID / Employee ID / Admission No / Email"
              type="text"
              required
              placeholder="e.g. EMP2026001, ADM2026001, or email"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
            />

            <Input
              label="Password"
              type="password"
              required
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />

            <Button
              type="submit"
              isLoading={isLoading}
              className="w-full justify-center bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5"
            >
              Sign In to Portal
            </Button>
          </form>

          {/* Quick Demo Fill Buttons */}
          <div className="pt-4 border-t border-slate-100 space-y-3">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block text-center">
              Quick Demo Accounts
            </span>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleDemoFill('admin')}
                className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 hover:bg-indigo-50 hover:text-indigo-900 hover:border-indigo-200 text-xs font-bold transition-all text-center cursor-pointer"
              >
                Admin
              </button>
              <button
                type="button"
                onClick={() => handleDemoFill('teacher')}
                className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 hover:bg-indigo-50 hover:text-indigo-900 hover:border-indigo-200 text-xs font-bold transition-all text-center cursor-pointer"
              >
                Teacher (EMP)
              </button>
              <button
                type="button"
                onClick={() => handleDemoFill('student')}
                className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 hover:bg-indigo-50 hover:text-indigo-900 hover:border-indigo-200 text-xs font-bold transition-all text-center cursor-pointer"
              >
                Student (ADM)
              </button>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
