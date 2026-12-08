'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useAuth } from '../../hooks/useAuth';
import { SchoolLogo } from '../../components/public/SchoolLogo';

export default function LoginPage() {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const { login } = useAuth();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      const res = await login({ identifier: identifier.trim(), password });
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
          Sign in to access your administrative, teacher, student, or parent workspace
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
              label="Login ID / Employee ID / Admission No / Email / Parent Phone"
              type="text"
              required
              autoComplete="username"
              placeholder="e.g. EMP-DEMO-001, ADM-DEMO-001, or email"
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

            <Button
              type="submit"
              isLoading={isLoading}
              className="w-full justify-center bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5"
            >
              Sign In to Portal
            </Button>
          </form>

          <div className="pt-4 border-t border-slate-100 text-center space-y-1.5">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
              Supported Portals
            </span>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Administrators, Faculty (`EMP-*`), Students (`ADM-*`), and Verified Guardians sign in above with school-issued credentials.
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
