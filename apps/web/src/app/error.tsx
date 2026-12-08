'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { Button } from '../components/ui/Button';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled route error boundary:', error?.digest || 'unknown');
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-8 text-center shadow-sm space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-100 text-rose-600 flex items-center justify-center mx-auto font-bold text-lg">
          !
        </div>
        <h2 className="text-lg font-extrabold text-slate-900">Something went wrong</h2>
        <p className="text-xs text-slate-600 leading-relaxed">
          An unexpected application error occurred while rendering this view. No sensitive records were exposed.
        </p>
        {error?.digest && (
          <p className="text-[11px] font-mono text-slate-400">Reference ID: {error.digest}</p>
        )}
        <div className="flex items-center justify-center gap-3 pt-2">
          <Button type="button" onClick={() => reset()}>
            Try Again
          </Button>
          <Link href="/" className="text-xs font-semibold text-indigo-600 hover:underline px-3 py-2">
            Return Home
          </Link>
        </div>
      </div>
    </div>
  );
}
