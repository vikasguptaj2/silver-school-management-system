'use client';

import React from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-900 p-4 font-sans">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-8 text-center shadow-sm space-y-4">
          <h2 className="text-xl font-extrabold">Application Recovery Required</h2>
          <p className="text-xs text-slate-600">
            The portal encountered a critical error and was safely reset.
          </p>
          {error?.digest && <p className="text-[11px] font-mono text-slate-400">Ref: {error.digest}</p>}
          <button
            type="button"
            onClick={() => reset()}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 cursor-pointer"
          >
            Reload Application
          </button>
        </div>
      </body>
    </html>
  );
}
