'use client';

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { useAuth } from '../../../hooks/useAuth';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { api } from '../../../lib/api';
import { FileSpreadsheet, Download, Layers, AlertCircle, Printer, ChevronLeft, ChevronRight } from 'lucide-react';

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
    key: 'admissions',
    label: 'Admissions & Conversions',
    description: 'Application intake, review status & enrolled admission numbers',
    permission: 'admissions.manage',
  },
  {
    key: 'promotions',
    label: 'Promotion & Lifecycle Decisions',
    description: 'Annual cohort promotions, retentions, graduations & transfers',
    permission: 'promotions.manage',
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
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [reportData, setReportData] = useState<{
    title: string;
    generatedAt?: string;
    schoolDate: string;
    columns: { key: string; label: string }[];
    rows: Record<string, unknown>[];
    pagination?: {
      page: number;
      pageSize: number;
      totalCount: number;
      totalPages: number;
      returnedCount: number;
      truncated: boolean;
      exportCap?: number;
    };
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<{
    type: 'success' | 'warning';
    text: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const requestGenRef = useRef(0);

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
        if (
          !controller.signal.aborted &&
          (res.data?.integrations?.onlinePaymentActivated === true || res.data?.integrations?.razorpayConfigured === true)
        ) {
          setOnlinePaymentActivated(true);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const loadPreview = useCallback(async (signal?: AbortSignal) => {
    if (!activeReport) return;
    const reqGen = ++requestGenRef.current;
    setIsLoading(true);
    setErrorMsg(null);
    setExportNotice(null);
    try {
      const res = await api.reports.fetch(
        activeReport,
        { academicSessionId: selectedSessionId || undefined, page, pageSize },
        signal
      );
      if (signal?.aborted || reqGen !== requestGenRef.current) return;
      setReportData(res.data || null);
    } catch (err: unknown) {
      if (signal?.aborted || reqGen !== requestGenRef.current) return;
      setReportData(null);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate report.');
    } finally {
      if (!signal?.aborted && reqGen === requestGenRef.current) {
        setIsLoading(false);
      }
    }
  }, [activeReport, selectedSessionId, page, pageSize]);

  const handleExportCsv = async () => {
    if (!activeReport) return;
    setIsExporting(true);
    setErrorMsg(null);
    setExportNotice(null);
    try {
      const csvUrl = api.reports.getCsvUrl(activeReport, selectedSessionId || undefined);
      const res = await fetch(csvUrl, {
        method: 'GET',
        credentials: 'include',
        headers: { 'X-Requested-With': 'fetch' },
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(
          errJson?.error?.message || `CSV export failed with HTTP ${res.status}.`
        );
      }
      const truncated = res.headers.get('x-report-truncated') === 'true';
      const totalCount = Number(res.headers.get('x-report-total-count') || 0);
      const returnedCount = Number(res.headers.get('x-report-returned-count') || 0);
      const blob = await res.blob();
      const disp = res.headers.get('content-disposition') || '';
      const fnMatch = disp.match(/filename="?([^";]+)"?/i);
      const filename = fnMatch?.[1] || `${activeReport}_export.csv`;

      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

      if (truncated) {
        setExportNotice({
          type: 'warning',
          text: `CSV export truncated cleanly at ${returnedCount.toLocaleString()} of ${totalCount.toLocaleString()} total rows (X-Report-Truncated: true). Select a specific Academic Session or narrow your report filter before treating this CSV as complete.`,
        });
      } else {
        setExportNotice({
          type: 'success',
          text: `Downloaded complete CSV (${returnedCount.toLocaleString()} rows).`,
        });
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to export CSV.');
    } finally {
      setIsExporting(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void loadPreview(controller.signal);
    }, 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [loadPreview]);

  return (
    <PortalLayout
      role="admin"
      title="Reports & CSV Exports"
      subtitle="Permission-Scoped Academic, Attendance & Financial Ledger Exports (Formula-Safe CSV)"
    >
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Report Selector Sidebar */}
        <Card className="p-4 border-slate-200 space-y-2 lg:col-span-1 h-fit print:hidden">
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
                    onClick={() => {
                      setSelectedReport(item.key);
                      setPage(1);
                    }}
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
          <Card className="p-4 border-slate-200 flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-600" />
                <span className="font-bold text-slate-700">Academic Session:</span>
                <select
                  aria-label="Academic Session Filter"
                  value={selectedSessionId}
                  onChange={(e) => {
                    setSelectedSessionOverride(e.target.value);
                    setPage(1);
                  }}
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
              <select
                aria-label="Rows Per Page"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="text-xs font-bold border border-slate-200 rounded-xl px-2.5 py-1.5 bg-slate-50 text-slate-900"
              >
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
                <option value={250}>250 / page</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              {reportData && reportData.rows.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => window.print()}
                  className="gap-1.5 text-xs font-bold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> Print View
                </Button>
              )}
              {activeReport && (
                <Button
                  type="button"
                  size="sm"
                  isLoading={isExporting}
                  onClick={() => void handleExportCsv()}
                  className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Export Complete CSV
                </Button>
              )}
            </div>
          </Card>

          {errorMsg && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {exportNotice && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center gap-2 print:hidden ${
                exportNotice.type === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-900 font-semibold'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900 font-medium'
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{exportNotice.text}</span>
            </div>
          )}

          {reportData?.pagination && reportData.pagination.totalCount > (reportData.pagination.exportCap ?? 50000) && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2 print:hidden">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>
                Dataset has {reportData.pagination.totalCount.toLocaleString()} total records (exceeds single CSV cap of{' '}
                {(reportData.pagination.exportCap ?? 50000).toLocaleString()} rows). Filter by Academic Session before exporting so no rows are truncated.
              </span>
            </div>
          )}

          <Card className="p-0 overflow-hidden border-slate-200">
            <CardHeader className="px-6 py-4 border-b border-slate-100 flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
                  {reportData?.title || 'Report Preview'}
                </CardTitle>
                {reportData?.schoolDate && (
                  <p className="text-[11px] text-slate-400 mt-0.5">School Date: {reportData.schoolDate}</p>
                )}
              </div>
              <Badge variant="info">
                {reportData?.pagination
                  ? `Showing ${reportData.rows.length} of ${reportData.pagination.totalCount} total`
                  : reportData
                    ? `${reportData.rows.length} rows`
                    : '0 rows'}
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
                    {reportData.rows.map((row, idx) => (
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
                {reportData.pagination && reportData.pagination.totalPages > 1 && (
                  <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600 print:hidden">
                    <span>
                      Page {reportData.pagination.page} of {reportData.pagination.totalPages} ({reportData.pagination.totalCount} total records)
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={reportData.pagination.page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="gap-1 text-xs cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" /> Prev
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={reportData.pagination.page >= reportData.pagination.totalPages}
                        onClick={() => setPage((p) => p + 1)}
                        className="gap-1 text-xs cursor-pointer"
                      >
                        Next <ChevronRight className="w-3.5 h-3.5" />
                      </Button>
                    </div>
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
