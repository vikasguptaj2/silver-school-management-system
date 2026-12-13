'use client';

import React from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { GlobalGuardiansTab } from '../../../components/admin/GlobalGuardiansTab';
import { useAcademicSession } from '../../../hooks/useAcademicSession';

export default function AdminGuardiansPage() {
  const { selectedSessionId } = useAcademicSession();

  return (
    <PortalLayout
      role="admin"
      title="Parents & Guardians"
      subtitle="Manage Independent Guardian Accounts, Child Links, Access Scopes & Credentials"
    >
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2 text-xs font-bold">
        <Link
          href="/admin/students"
          className="px-3.5 py-2 rounded-xl text-slate-600 hover:bg-slate-100 transition-colors"
        >
          Student Directory
        </Link>
        <span className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white shadow-xs">
          Parents &amp; Guardians
        </span>
      </div>

      <GlobalGuardiansTab academicSessionId={selectedSessionId || undefined} />
    </PortalLayout>
  );
}
