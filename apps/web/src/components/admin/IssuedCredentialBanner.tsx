'use client';

import React, { useState } from 'react';
import { CheckCircle2, Copy, KeyRound, X } from 'lucide-react';
import { Button } from '../ui/Button';

export interface IssuedCredentialNotice {
  title: string;
  loginId: string;
  email?: string | null;
  temporaryPassword?: string | null;
  activationLink?: string | null;
}

export function IssuedCredentialBanner({
  credential,
  onDismiss,
}: {
  credential: IssuedCredentialNotice | null;
  onDismiss: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (!credential) return null;

  const summaryText = [
    credential.title,
    `Login ID: ${credential.loginId}`,
    credential.email ? `Email: ${credential.email}` : null,
    credential.temporaryPassword ? `Temporary Password: ${credential.temporaryPassword}` : null,
    credential.activationLink ? `Activation Link: ${credential.activationLink}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Ignore clipboard failures in restricted browser contexts
    }
  };

  return (
    <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 shadow-sm space-y-2 animate-in fade-in">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-emerald-900">
            {credential.title}
          </h4>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss credential banner"
          className="p-1 rounded-lg text-emerald-700 hover:bg-emerald-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-white/80 rounded-xl p-3 border border-emerald-200/80">
        <div>
          <span className="text-[11px] font-semibold text-slate-500 block">Login Identifier</span>
          <span className="font-mono font-bold text-slate-900 select-all">{credential.loginId}</span>
        </div>
        {credential.temporaryPassword && (
          <div>
            <span className="text-[11px] font-semibold text-slate-500 block">
              Temporary Password (Shown Once Only)
            </span>
            <span className="font-mono font-bold text-indigo-700 select-all">
              {credential.temporaryPassword}
            </span>
          </div>
        )}
        {credential.email && (
          <div>
            <span className="text-[11px] font-semibold text-slate-500 block">Account Email</span>
            <span className="font-mono text-slate-800 break-all">{credential.email}</span>
          </div>
        )}
      </div>

      {credential.activationLink && (
        <p className="text-[11px] text-emerald-900 break-all">
          <strong>Recovery / Activation Link:</strong>{' '}
          <span className="font-mono">{credential.activationLink}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-emerald-800 font-medium">
          Share these credentials securely now. Plaintext passwords are never saved or retrievable later, and a password update is required on sign-in.
        </span>
        <Button type="button" size="sm" variant="outline" onClick={() => void handleCopy()} className="gap-1.5 text-xs bg-white border-emerald-300 text-emerald-900">
          {copied ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copied' : 'Copy Credentials'}
        </Button>
      </div>
    </div>
  );
}
