'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { api } from '../../../lib/api';
import { ShieldCheck, RefreshCw, Activity, AlertTriangle, RotateCcw, Play, UserCheck, ArrowLeft } from 'lucide-react';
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

interface OutboxFailureRow {
  id: string;
  eventType: string;
  eventKey: string;
  status: string;
  attemptCount: number;
  lastError: string | null;
  createdAt: string;
}

interface JobRunRow {
  id: string;
  jobName: string;
  status: string;
  detailsJson?: Record<string, unknown>;
  finishedAt: string | null;
  startedAt: string;
}

interface FailedProvisioningRow {
  id: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  provisioningStatus: string;
  provisioningError: string | null;
}

interface OpsHealthData {
  outboxCounts: {
    pending: number;
    processing: number;
    processed: number;
    dead_letter: number;
  };
  deadLetterEvents: OutboxFailureRow[];
  recentJobRuns: JobRunRow[];
  openReconciliationsCount: number;
  failedProvisioningStudents: FailedProvisioningRow[];
}

export default function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [opsHealth, setOpsHealth] = useState<OpsHealthData | null>(null);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isRunningOps, setIsRunningOps] = useState(false);
  const [opsNotice, setOpsNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadLogsAndHealth = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [logsRes, healthRes] = await Promise.all([
        api.admin.getAuditLogs(150),
        api.admin.getOpsHealth().catch(() => null),
      ]);
      setLogs((logsRes.data || []) as AuditLogRow[]);
      if (healthRes?.data) {
        setOpsHealth(healthRes.data as OpsHealthData);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit logs.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadLogsAndHealth();
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const handleRunOutbox = async (action: 'process_due' | 'requeue_dead_letter', eventId?: string) => {
    setIsRunningOps(true);
    setError(null);
    setOpsNotice(null);
    try {
      const res = await api.admin.runOpsAction({ action, eventId });
      const payload = res.data as {
        batchResult?: { claimed?: number; processed?: number; retried?: number; deadLettered?: number } | null;
        requeuedCount?: number;
        opsHealth?: OpsHealthData;
      };
      if (payload?.opsHealth) setOpsHealth(payload.opsHealth);
      const b = payload?.batchResult;
      if (action === 'process_due' && b) {
        setOpsNotice(
          `Outbox batch ran: ${b.processed ?? 0} processed, ${b.retried ?? 0} retried, ${b.deadLettered ?? 0} dead-lettered.`
        );
      } else {
        setOpsNotice(
          `Requeued ${payload?.requeuedCount ?? 0} dead-letter event(s) and ran ${b?.processed ?? 0} processed.`
        );
      }
      await loadLogsAndHealth();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute outbox recovery action.');
    } finally {
      setIsRunningOps(false);
    }
  };

  const handleRetryStudentProv = async (studentId: string) => {
    setIsRunningOps(true);
    setError(null);
    setOpsNotice(null);
    try {
      const res = await api.students.retryProvisioning(studentId);
      const d = res.data as { provisioningStatus?: string; error?: string };
      if (d?.provisioningStatus === 'ready') {
        setOpsNotice('Student login account provisioned successfully.');
      } else {
        setError(d?.error || 'Retry provisioning failed.');
      }
      await loadLogsAndHealth();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to retry student provisioning.');
    } finally {
      setIsRunningOps(false);
    }
  };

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
      subtitle="Trace Financial Ledger Mutations, Outbox Workers, Provisioning Queue & Access Controls"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <Link
          href="/admin/settings"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-xs"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Settings
        </Link>
      </div>

      {/* Operations & Outbox Health Summary */}
      {opsHealth && (
        <Card className="p-5 border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-900">Operations & Outbox Queue Health</h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={isRunningOps}
                onClick={() => void handleRunOutbox('process_due')}
                className="text-xs gap-1.5"
              >
                <Play className="w-3.5 h-3.5 text-emerald-600" /> Process Due Outbox
              </Button>
              {opsHealth.outboxCounts.dead_letter > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isRunningOps}
                  onClick={() => void handleRunOutbox('requeue_dead_letter')}
                  className="text-xs gap-1.5 border-amber-300 text-amber-800 hover:bg-amber-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Requeue All Dead-Letter ({opsHealth.outboxCounts.dead_letter})
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Pending Outbox</span>
              <span className="text-base font-black text-slate-900 font-mono">{opsHealth.outboxCounts.pending}</span>
            </div>
            <div
              className={`p-3 rounded-xl border ${
                opsHealth.outboxCounts.dead_letter > 0
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <span className="text-[10px] font-bold uppercase block opacity-75">Dead-Letter Events</span>
              <span className="text-base font-black font-mono">{opsHealth.outboxCounts.dead_letter}</span>
            </div>
            <div
              className={`p-3 rounded-xl border ${
                opsHealth.openReconciliationsCount > 0
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-900'
              }`}
            >
              <span className="text-[10px] font-bold uppercase block opacity-75">Open Reconciliations</span>
              <span className="text-base font-black font-mono">{opsHealth.openReconciliationsCount}</span>
            </div>
            <div
              className={`p-3 rounded-xl border ${
                opsHealth.failedProvisioningStudents.length > 0
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : 'bg-slate-50 border-slate-200 text-slate-900'
              }`}
            >
              <span className="text-[10px] font-bold uppercase block opacity-75">Failed Logins</span>
              <span className="text-base font-black font-mono">{opsHealth.failedProvisioningStudents.length}</span>
            </div>
          </div>

          {opsHealth.deadLetterEvents.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-rose-700 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" /> Failed & Dead-Letter Outbox Events
              </p>
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {opsHealth.deadLetterEvents.map((evt) => (
                  <div
                    key={evt.id}
                    className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-rose-900">{evt.eventType}</span>{' '}
                      <Badge variant={evt.status === 'dead_letter' ? 'danger' : 'warning'} className="text-[10px]">
                        {evt.status} • {evt.attemptCount}x
                      </Badge>
                      {evt.lastError && <p className="text-[11px] text-rose-700 mt-0.5 break-all">{evt.lastError}</p>}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isRunningOps}
                      onClick={() => void handleRunOutbox('requeue_dead_letter', evt.id)}
                      className="text-[11px] py-1 px-2.5 shrink-0"
                    >
                      <RotateCcw className="w-3 h-3 mr-1" /> Requeue
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {opsHealth.failedProvisioningStudents.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5" /> Students Requiring Login Account Retry
              </p>
              <div className="space-y-2 max-h-44 overflow-y-auto">
                {opsHealth.failedProvisioningStudents.map((stu) => (
                  <div
                    key={stu.id}
                    className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <strong className="text-slate-900">
                        {stu.firstName} {stu.lastName} ({stu.admissionNumber})
                      </strong>
                      {stu.provisioningError && (
                        <p className="text-[11px] text-amber-800 mt-0.5">{stu.provisioningError}</p>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isRunningOps}
                      onClick={() => void handleRetryStudentProv(stu.id)}
                      className="text-[11px] py-1 px-2.5 shrink-0"
                    >
                      Retry Provisioning
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {opsHealth.recentJobRuns.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 text-[11px] text-slate-500">
              <span className="font-bold text-slate-700">Recent Worker Runs:</span>
              {opsHealth.recentJobRuns.slice(0, 4).map((run) => (
                <Badge
                  key={run.id}
                  variant={run.status === 'succeeded' ? 'success' : run.status === 'partial' ? 'warning' : 'danger'}
                  className="font-mono text-[10px]"
                >
                  {run.jobName}: {run.status}
                </Badge>
              ))}
            </div>
          )}
        </Card>
      )}

      {opsNotice && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
          {opsNotice}
        </div>
      )}

      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="w-full sm:w-80">
          <Input
            placeholder="Filter by operation, resource, role..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button size="sm" variant="outline" onClick={() => void loadLogsAndHealth()} className="gap-1.5">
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
