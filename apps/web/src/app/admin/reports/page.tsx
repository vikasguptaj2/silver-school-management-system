'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { useAuth } from '../../../hooks/useAuth';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { api } from '../../../lib/api';
import { FileSpreadsheet, Download, Layers, AlertCircle } from 'lucide-react';

interface ReportCatalogItem {
  key: string;
  label: string;
  description: string;
  permission: string;
}

const REPORT_CATALOG: ReportCatalogItem[] = [
  {
    key: 'enrollment',
    label: 'Enrollment Register',
    description: 'Active, promoted, graduated & withdrawn student enrollments',
    permission: 'students.read',
  },
  {
    key: 'attendance',
    label: 'Attendance Summary',
    description: 'Session-wise student attendance totals & percentage breakdown',
    permission: 'attendance.read',
  },
  {
    key: 'results',
    label: 'Exam Results Register',
    description: 'Published student report cards, scores & pass status',
    permission: 'exams.manage',
  },
  {
    key: 'fees_collection',
    label: 'Fee Collections & Receipts',
    description: 'Counter cash & verified Razorpay UPI receipts ledger',
    permission: 'finance.read',
  },
  {
    key: 'fee_dues',
    label: 'Pending & Partial Fee Dues',
    description: 'Outstanding fee balance ledger across classes & sessions',
    permission: 'finance.read',
  },
  {
    key: 'cash_closing',
    label: 'Daily Cash Closings',
    description: 'Counter cash drawer reconciliation & variance logs',
    permission: 'finance.read',
  },
  {
    key: 'fee_matrix',
    label: 'Annual Fee Matrix Summary',
    description: 'Per-student billed, discounted, paid & balance summary across sessions',
    permission: 'finance.read',
  },
  {
    key: 'reconciliation',
    label: 'UPI Reconciliation Exceptions',
    description: 'Gateway mismatch / pending payment exception queue',
    permission: 'finance.read',
  },
];

export default function AdminReportsPage() {
  const { user } = useAuth();
  const { sessions, selectedSessionId: headerSessionId } = useAcademicSession();
  const [onlinePaymentActivated, setOnlinePaymentActivated] = useState(false);

  const isFullAdmin =
    user?.activeRole === 'owner' ||
    user?.activeRole === 'admin' ||
    Boolean(user?.permissions?.includes('*'));

  const allowedReports = useMemo(
    () =>
      REPORT_CATALOG.filter(
        (r) =>
          (r.key !== 'reconciliation' || onlinePaymentActivated) &&
          (isFullAdmin || Boolean(user?.permissions?.includes(r.permission)))
      ),
    [isFullAdmin, user?.permissions, onlinePaymentActivated]
  );

  const [selectedReport, setSelectedReport] = useState(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('report') || '';
    }
    return '';
  });
  const [selectedSessionOverride, setSelectedSessionOverride] = useState<string | null>(null);
  const selectedSessionId = selectedSessionOverride === null ? headerSessionId : selectedSessionOverride;
  const [reportData, setReportData] = useState<{
    title: string;
    schoolDate: string;
    columns: { key: string; label: string }[];
    rows: Record<string, unknown>[];
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeReport = useMemo(() => {
    if (selectedReport && allowedReports.some((r) => r.key === selectedReport)) {
      return selectedReport;
    }
    return allowedReports[0]?.key || '';
  }, [selectedReport, allowedReports]);

  useEffect(() => {
    const controller = new AbortController();
    api.health
      .check()
      .then((res) => {
        if (!controller.signal.aborted && res.data?.integrations?.onlinePaymentActivated === true) {
          setOnlinePaymentActivated(true);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const loadPreview = useCallback(async () => {
    if (!activeReport) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.reports.fetch(activeReport, selectedSessionId || undefined);
      setReportData(res.data || null);
    } catch (err: unknown) {
      setReportData(null);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate report.');
    } finally {
      setIsLoading(false);
    }
  }, [activeReport, selectedSessionId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadPreview();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadPreview]);

  return (
    <PortalLayout
      role="admin"
      title="Reports & CSV Exports"
      subtitle="Permission-Scoped Academic, Attendance & Financial Ledger Exports (Formula-Safe CSV)"
    >
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Report Selector Sidebar */}
        <Card className="p-4 border-slate-200 space-y-2 lg:col-span-1 h-fit">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">
            Available Reports
          </h3>
          {allowedReports.length === 0 ? (
            <p className="text-xs text-slate-400 px-1 py-2">No reports permitted for your role.</p>
          ) : (
            <div className="space-y-1.5">
              {allowedReports.map((item) => {
                const active = activeReport === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setSelectedReport(item.key)}
                    className={`w-full text-left p-3 rounded-xl border text-xs transition-all cursor-pointer ${
                      active
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <strong className="block font-bold">{item.label}</strong>
                    <span className="text-[11px] text-slate-500 block mt-0.5">{item.description}</span>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {/* Report Data Preview & Export */}
        <div className="lg:col-span-3 space-y-4">
          <Card className="p-4 border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <Layers className="w-4 h-4 text-indigo-600" />
              <span className="font-bold text-slate-700">Academic Session:</span>
              <select
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionOverride(e.target.value)}
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-slate-50 text-slate-900"
              >
                <option value="">All Academic Sessions</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            {activeReport && (
              <a
                href={api.reports.getCsvUrl(activeReport, selectedSessionId || undefined)}
                download
              >
                <Button size="sm" className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer">
                  <Download className="w-3.5 h-3.5" /> Export Formula-Safe CSV
                </Button>
              </a>
            )}
          </Card>

          {errorMsg && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <Card className="p-0 overflow-hidden border-slate-200">
            <CardHeader className="px-6 py-4 border-b border-slate-100 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
                {reportData?.title || 'Report Preview'}
              </CardTitle>
              <Badge variant="info">
                {reportData ? `${reportData.rows.length} rows` : '0 rows'}
              </Badge>
            </CardHeader>

            {isLoading ? (
              <div className="py-16 text-center text-xs text-slate-400">Generating report...</div>
            ) : !reportData || reportData.rows.length === 0 ? (
              <div className="py-16 text-center text-xs text-slate-400">
                No rows matched the selected report & academic session filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold uppercase text-[10px] border-b border-slate-200">
                    <tr>
                      {reportData.columns.map((col) => (
                        <th key={col.key} className="px-4 py-3 whitespace-nowrap">
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportData.rows.slice(0, 200).map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/70">
                        {reportData.columns.map((col) => (
                          <td key={col.key} className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                            {String(row[col.key] ?? '--')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {reportData.rows.length > 200 && (
                  <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500">
                    Showing first 200 rows in browser preview. Export CSV above to download all {reportData.rows.length} records.
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
    </PortalLayout>
  );
}
