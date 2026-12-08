'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { api } from '../../../lib/api';
import { ShieldCheck, RefreshCw } from 'lucide-react';
import { Button } from '../../../components/ui/Button';

interface AuditLogRow {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  operation: string;
  resourceType: string;
  resourceId: string | null;
  result: string;
  requestId: string | null;
  reason: string | null;
  createdAt: string;
}

export default function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await api.admin.getAuditLogs(150);
      setLogs((res.data || []) as AuditLogRow[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit logs.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadLogs();
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const filtered = logs.filter((l) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      l.operation.toLowerCase().includes(q) ||
      l.resourceType.toLowerCase().includes(q) ||
      (l.actorRole || '').toLowerCase().includes(q) ||
      (l.reason || '').toLowerCase().includes(q)
    );
  });

  return (
    <PortalLayout
      role="admin"
      title="Immutable Security & Audit Trail"
      subtitle="Trace Financial Ledger Mutations, Admissions, Promotions & Access Controls"
    >
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="w-full sm:w-80">
          <Input
            placeholder="Filter by operation, resource, role..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button size="sm" variant="outline" onClick={() => void loadLogs()} className="gap-1.5">
          <RefreshCw className="w-3.5 h-3.5" /> Refresh Audit Log
        </Button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
          {error}
        </div>
      )}

      <Card className="p-0 overflow-hidden border-slate-200">
        {isLoading ? (
          <div className="py-12 text-center text-slate-400 text-xs">Loading immutable audit records...</div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-slate-400 text-xs">
            <ShieldCheck className="w-8 h-8 mx-auto mb-2 text-slate-300" />
            No matching audit entries recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px] border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Operation</th>
                  <th className="py-3 px-4">Resource</th>
                  <th className="py-3 px-4">Actor Role</th>
                  <th className="py-3 px-4">Outcome</th>
                  <th className="py-3 px-4">Reason / Request ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                      {new Date(row.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-mono font-bold text-indigo-700">{row.operation}</td>
                    <td className="py-3 px-4">
                      <span className="font-semibold text-slate-800">{row.resourceType}</span>
                      {row.resourceId && (
                        <span className="block font-mono text-[10px] text-slate-400">{row.resourceId}</span>
                      )}
                    </td>
                    <td className="py-3 px-4 uppercase font-semibold text-slate-600">{row.actorRole || 'system'}</td>
                    <td className="py-3 px-4">
                      <Badge variant={row.result === 'success' ? 'success' : 'danger'}>{row.result}</Badge>
                    </td>
                    <td className="py-3 px-4 text-slate-500">
                      {row.reason || <span className="font-mono text-[10px]">{row.requestId || '—'}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </PortalLayout>
  );
}
