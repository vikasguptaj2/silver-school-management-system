'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { AdminWorkspaceTabs } from '../../../components/admin/AdminWorkspaceTabs';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { api } from '../../../lib/api';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { GraduationCap, CheckCircle2, AlertCircle, RefreshCw, ChevronLeft, ChevronRight, Wand2 } from 'lucide-react';

type DecisionType =
  | 'promote'
  | 'retain'
  | 'change_stream'
  | 'graduate'
  | 'transfer'
  | 'withdraw'
  | 'review_later';

interface CohortRow {
  enrollmentId: string;
  studentId: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  classOfferingId: string;
  className: string;
  streamName?: string | null;
  sectionName: string;
  rollNumber: string | null;
  status: string;
  isTerminal?: boolean;
  targetEnrollmentId?: string | null;
  targetEnrollmentStatus?: string | null;
  targetClassName?: string | null;
  targetSectionName?: string | null;
  suggestedDecision?: DecisionType;
  suggestedTargetOfferingId?: string | null;
  suggestedTargetSectionId?: string | null;
}

interface ReadinessSummary {
  activeCount: number;
  completedCount: number;
  retainedCount: number;
  graduatedCount: number;
  exitedCount: number;
  preparedInTargetCount: number;
}

interface OfferingOption {
  id: string;
  classId: string;
  className: string;
  streamName?: string | null;
  sections: { id: string; name: string; capacity?: number | null }[];
}

export default function AdminPromotionsPage() {
  const { sessions, selectedSessionId, refreshSessions } = useAcademicSession();
  const [sourceSessionId, setSourceSessionId] = useState('');
  const [targetSessionId, setTargetSessionId] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCohortCount, setTotalCohortCount] = useState(0);

  const [students, setStudents] = useState<CohortRow[]>([]);
  const [readiness, setReadiness] = useState<ReadinessSummary | null>(null);
  const [sourceOfferings, setSourceOfferings] = useState<OfferingOption[]>([]);
  const [targetOfferings, setTargetOfferings] = useState<OfferingOption[]>([]);

  const [decisions, setDecisions] = useState<
    Record<string, { decision: DecisionType; targetOfferingId: string; targetSectionId: string }>
  >({});

  const [previewResult, setPreviewResult] = useState<{
    previewHash: string;
    ready: boolean;
    summary: { total: number; valid: number; invalid: number };
    items: { sourceEnrollmentId: string; valid: boolean; errors: string[] }[];
  } | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (sessions.length === 0) return;
    const curr =
      sessions.find((s) => s.id === selectedSessionId) ||
      sessions.find((s) => Boolean(s.isCurrent || s.isDefault)) ||
      sessions[0];
    const next =
      sessions.find((s) => s.id !== curr?.id && s.status === 'draft') ||
      sessions.find((s) => s.id !== curr?.id && s.startDate > (curr?.startDate || '')) ||
      sessions.find((s) => s.id !== curr?.id);

    const timer = setTimeout(() => {
      if (curr && !sourceSessionId) setSourceSessionId(curr.id);
      if (next && !targetSessionId) setTargetSessionId(next.id);
    }, 0);
    return () => clearTimeout(timer);
  }, [sessions, selectedSessionId, sourceSessionId, targetSessionId]);

  const loadCohort = useCallback(
    async (signal?: AbortSignal) => {
      if (!sourceSessionId) {
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      try {
        const res = await api.promotions.getCohort(
          {
            sourceSessionId,
            targetSessionId: targetSessionId || undefined,
            classOfferingId: classFilter || undefined,
            search: searchQuery.trim() || undefined,
            page,
            limit: 50,
          },
          signal
        );
        const rows = (res.data || []) as CohortRow[];
        const meta = (res as { meta?: { totalPages?: number; total?: number }; readiness?: ReadinessSummary }).meta;
        const rd = (res as { readiness?: ReadinessSummary }).readiness;
        setStudents(rows);
        setTotalPages(meta?.totalPages || 1);
        setTotalCohortCount(meta?.total ?? rows.length);
        if (rd) setReadiness(rd);

        setDecisions((prev) => {
          const next = { ...prev };
          for (const r of rows) {
            if (!next[r.enrollmentId]) {
              const fallbackDecision: DecisionType = r.targetEnrollmentId
                ? 'review_later'
                : r.suggestedDecision || (r.isTerminal ? 'graduate' : 'promote');
              next[r.enrollmentId] = {
                decision: fallbackDecision,
                targetOfferingId: r.suggestedTargetOfferingId || '',
                targetSectionId: r.suggestedTargetSectionId || '',
              };
            }
          }
          return next;
        });
      } catch {
        if (!signal?.aborted) setStudents([]);
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [sourceSessionId, targetSessionId, classFilter, searchQuery, page]
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void loadCohort(controller.signal);
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [loadCohort]);

  useEffect(() => {
    if (!sourceSessionId) return;
    const controller = new AbortController();
    api.classes
      .getStructure(sourceSessionId, controller.signal)
      .then((res) => {
        const offs = ((res.data as { offerings?: OfferingOption[] })?.offerings || []) as OfferingOption[];
        setSourceOfferings(offs);
      })
      .catch(() => setSourceOfferings([]));
    return () => controller.abort();
  }, [sourceSessionId]);

  useEffect(() => {
    if (!targetSessionId) return;
    const controller = new AbortController();
    api.classes
      .getStructure(targetSessionId, controller.signal)
      .then((res) => {
        const offs = ((res.data as { offerings?: OfferingOption[] })?.offerings || []) as OfferingOption[];
        setTargetOfferings(offs);
      })
      .catch(() => setTargetOfferings([]));
    return () => controller.abort();
  }, [targetSessionId]);

  const updateDecision = (
    enrollmentId: string,
    patch: Partial<{ decision: DecisionType; targetOfferingId: string; targetSectionId: string }>
  ) => {
    setPreviewResult(null);
    setDecisions((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...(prev[enrollmentId] || { decision: 'promote', targetOfferingId: '', targetSectionId: '' }),
        ...patch,
      },
    }));
  };

  const applySuggestedToVisible = () => {
    setPreviewResult(null);
    setDecisions((prev) => {
      const next = { ...prev };
      for (const s of students) {
        if (s.targetEnrollmentId) continue;
        next[s.enrollmentId] = {
          decision: s.suggestedDecision || (s.isTerminal ? 'graduate' : 'promote'),
          targetOfferingId: s.suggestedTargetOfferingId || '',
          targetSectionId: s.suggestedTargetSectionId || '',
        };
      }
      return next;
    });
  };

  const handlePreview = async () => {
    if (!sourceSessionId || !targetSessionId || students.length === 0) return;
    setIsProcessing(true);
    setStatusBanner(null);
    try {
      const items = students.map((s) => {
        const d = decisions[s.enrollmentId] || { decision: 'review_later', targetOfferingId: '', targetSectionId: '' };
        return {
          sourceEnrollmentId: s.enrollmentId,
          decision: d.decision,
          targetOfferingId: d.targetOfferingId || null,
          targetSectionId: d.targetSectionId || null,
        };
      });
      const res = await api.promotions.preview({ sourceSessionId, targetSessionId, items });
      setPreviewResult(res.data);
    } catch (err: unknown) {
      setStatusBanner({ type: 'error', text: err instanceof Error ? err.message : 'Preview failed' });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleExecute = async () => {
    if (!previewResult || !previewResult.ready) return;
    setIsProcessing(true);
    setStatusBanner(null);
    try {
      const items = students.map((s) => {
        const d = decisions[s.enrollmentId] || { decision: 'review_later', targetOfferingId: '', targetSectionId: '' };
        return {
          sourceEnrollmentId: s.enrollmentId,
          decision: d.decision,
          targetOfferingId: d.targetOfferingId || null,
          targetSectionId: d.targetSectionId || null,
        };
      });
      const idemKey = `promo-${sourceSessionId.slice(0, 8)}-${targetSessionId.slice(0, 8)}-${previewResult.previewHash.slice(0, 12)}`;
      const res = await api.promotions.execute(
        {
          sourceSessionId,
          targetSessionId,
          expectedPreviewHash: previewResult.previewHash,
          items,
        },
        idemKey
      );
      const data = res.data as { batchId?: string; summary?: { committed?: number; targetMode?: string } };
      setStatusBanner({
        type: 'success',
        text: `Promotion batch ${data?.batchId || ''} committed (${data?.summary?.committed ?? items.length} students ${
          data?.summary?.targetMode === 'prepared' ? 'prepared for rollover activation' : 'enrolled'
        }). Current academic history remains untouched.`,
      });
      setPreviewResult(null);
      await loadCohort();
    } catch (err: unknown) {
      setStatusBanner({ type: 'error', text: err instanceof Error ? err.message : 'Promotion execution failed' });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleActivateTargetSession = async () => {
    if (!targetSessionId) return;
    const targetSess = sessions.find((s) => s.id === targetSessionId);
    if (
      !confirm(
        `Activate "${targetSess?.name || 'selected session'}" as the live school session and activate all prepared student enrollments?`
      )
    ) {
      return;
    }
    setIsProcessing(true);
    setStatusBanner(null);
    try {
      await api.classes.activateSession(targetSessionId);
      await refreshSessions();
      setStatusBanner({
        type: 'success',
        text: `Session ${targetSess?.name || ''} is now ACTIVE. All prepared enrollments are active and previous enrollments were completed cleanly.`,
      });
      await loadCohort();
    } catch (err: unknown) {
      setStatusBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to activate session' });
    } finally {
      setIsProcessing(false);
    }
  };

  const targetSessionObj = sessions.find((s) => s.id === targetSessionId);

  return (
    <PortalLayout
      role="admin"
      title="Annual Promotion & Session Rollover"
      subtitle="Preview, Validate, and Prepare Multi-Year Enrollments Without Losing History"
    >
      <AdminWorkspaceTabs group="academics" />
      {statusBanner && (
        <div
          className={`p-4 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            statusBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {statusBanner.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {readiness && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-white border border-slate-200">
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Active Source</span>
            <span className="text-lg font-black text-slate-900">{readiness.activeCount}</span>
          </div>
          <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200">
            <span className="text-[10px] font-bold uppercase text-indigo-600 block">Prepared in Target</span>
            <span className="text-lg font-black text-indigo-900">{readiness.preparedInTargetCount}</span>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
            <span className="text-[10px] font-bold uppercase text-emerald-600 block">Completed</span>
            <span className="text-lg font-black text-emerald-900">{readiness.completedCount}</span>
          </div>
          <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
            <span className="text-[10px] font-bold uppercase text-amber-600 block">Retained</span>
            <span className="text-lg font-black text-amber-900">{readiness.retainedCount}</span>
          </div>
          <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200">
            <span className="text-[10px] font-bold uppercase text-sky-600 block">Graduated</span>
            <span className="text-lg font-black text-sky-900">{readiness.graduatedCount}</span>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">TC / Withdrawn</span>
            <span className="text-lg font-black text-slate-800">{readiness.exitedCount}</span>
          </div>
        </div>
      )}

      <Card className="p-5 border-slate-200 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Source Session</label>
              <select
                value={sourceSessionId}
                onChange={(e) => {
                  setPreviewResult(null);
                  setPage(1);
                  setClassFilter('');
                  setSourceSessionId(e.target.value);
                }}
                className="text-xs font-semibold border border-slate-200 rounded-xl px-3 py-2 bg-white"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.status})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Destination Session</label>
              <select
                value={targetSessionId}
                onChange={(e) => {
                  setPreviewResult(null);
                  setPage(1);
                  setTargetSessionId(e.target.value);
                }}
                className="text-xs font-semibold border border-slate-200 rounded-xl px-3 py-2 bg-white"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.status})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Filter Source Class</label>
              <select
                value={classFilter}
                onChange={(e) => {
                  setPreviewResult(null);
                  setPage(1);
                  setClassFilter(e.target.value);
                }}
                className="text-xs font-semibold border border-slate-200 rounded-xl px-3 py-2 bg-white"
              >
                <option value="">All Classes</option>
                {sourceOfferings.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.className}
                    {o.streamName && o.streamName !== 'General' ? ` (${o.streamName})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-48">
              <Input
                placeholder="Search student / Adm No..."
                value={searchQuery}
                onChange={(e) => {
                  setPage(1);
                  setSearchQuery(e.target.value);
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={applySuggestedToVisible} className="gap-1.5 text-xs">
              <Wand2 className="w-3.5 h-3.5" /> Auto-Assign Pathway
            </Button>
            <Button variant="outline" size="sm" onClick={handlePreview} isLoading={isProcessing} className="gap-1.5 text-xs">
              <RefreshCw className="w-3.5 h-3.5" /> Validate Preview
            </Button>
            {previewResult?.ready && (
              <Button size="sm" onClick={handleExecute} isLoading={isProcessing} className="gap-1.5 text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                <GraduationCap className="w-3.5 h-3.5" /> Commit Page ({previewResult.summary.valid})
              </Button>
            )}
            {targetSessionObj?.status === 'draft' && (readiness?.preparedInTargetCount || 0) > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={handleActivateTargetSession}
                isLoading={isProcessing}
                className="gap-1.5 text-xs border-emerald-300 text-emerald-700 hover:bg-emerald-50 font-bold"
              >
                Activate {targetSessionObj.name} Rollover
              </Button>
            )}
          </div>
        </div>
      </Card>

      <Card className="p-0 overflow-hidden border-slate-200">
        <CardHeader className="px-6 py-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold text-slate-800">
            Cohort Promotion Grid ({students.length} shown of {totalCohortCount} total)
          </CardTitle>
          <div className="flex items-center gap-2">
            {previewResult && (
              <Badge variant={previewResult.ready ? 'success' : 'warning'}>
                Valid: {previewResult.summary.valid} / {previewResult.summary.total}
              </Badge>
            )}
            <div className="flex items-center gap-1 text-xs">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
                aria-label="Previous Page"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 font-semibold text-slate-600">
                Page {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
                aria-label="Next Page"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </CardHeader>

        {isLoading ? (
          <div className="py-12 text-center text-xs text-slate-400">Loading academic cohort...</div>
        ) : students.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">No enrollments found matching filter in source session.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wider border-b border-slate-200 text-[10px]">
                <tr>
                  <th className="px-4 py-3">Admission No</th>
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">Current</th>
                  <th className="px-4 py-3">Decision</th>
                  <th className="px-4 py-3">Destination Class</th>
                  <th className="px-4 py-3">Section</th>
                  <th className="px-4 py-3">Validation / Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {students.map((stu) => {
                  const dec = decisions[stu.enrollmentId] || {
                    decision: 'promote',
                    targetOfferingId: '',
                    targetSectionId: '',
                  };
                  const chosenOff = targetOfferings.find((o) => o.id === dec.targetOfferingId);
                  const prevItem = previewResult?.items.find((i) => i.sourceEnrollmentId === stu.enrollmentId);
                  const needsDest = dec.decision === 'promote' || dec.decision === 'retain' || dec.decision === 'change_stream';

                  return (
                    <tr key={stu.enrollmentId} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono font-bold text-slate-700">{stu.admissionNumber}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {stu.firstName} {stu.lastName}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {stu.className} {stu.streamName && stu.streamName !== 'General' ? `(${stu.streamName})` : ''} - {stu.sectionName}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={dec.decision}
                          disabled={Boolean(stu.targetEnrollmentId)}
                          onChange={(e) =>
                            updateDecision(stu.enrollmentId, {
                              decision: e.target.value as DecisionType,
                            })
                          }
                          className="border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white disabled:opacity-60"
                        >
                          <option value="promote">Promote</option>
                          <option value="retain">Retain</option>
                          <option value="change_stream">Promote / Change Stream</option>
                          <option value="graduate">Graduate</option>
                          <option value="transfer">Transfer (TC)</option>
                          <option value="withdraw">Withdraw</option>
                          <option value="review_later">Review Later</option>
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        {stu.targetEnrollmentId ? (
                          <span className="text-indigo-700 font-semibold">
                            {stu.targetClassName} ({stu.targetEnrollmentStatus})
                          </span>
                        ) : needsDest ? (
                          <select
                            value={dec.targetOfferingId}
                            onChange={(e) => {
                              const nextOff = targetOfferings.find((o) => o.id === e.target.value);
                              updateDecision(stu.enrollmentId, {
                                targetOfferingId: e.target.value,
                                targetSectionId: nextOff?.sections?.[0]?.id || '',
                              });
                            }}
                            className="border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white"
                          >
                            <option value="">Select Class...</option>
                            {targetOfferings.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.className}
                                {o.streamName && o.streamName !== 'General' ? ` (${o.streamName})` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {stu.targetEnrollmentId ? (
                          <span className="text-slate-600">Sec {stu.targetSectionName}</span>
                        ) : needsDest && chosenOff ? (
                          <select
                            value={dec.targetSectionId}
                            onChange={(e) => updateDecision(stu.enrollmentId, { targetSectionId: e.target.value })}
                            className="border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white"
                          >
                            {(chosenOff.sections || []).map((sec) => (
                              <option key={sec.id} value={sec.id}>
                                Sec {sec.name}{sec.capacity ? ` (Cap ${sec.capacity})` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {stu.targetEnrollmentId ? (
                          <Badge variant={stu.targetEnrollmentStatus === 'active' ? 'success' : 'info'} className="text-[10px] uppercase">
                            {stu.targetEnrollmentStatus}
                          </Badge>
                        ) : !prevItem ? (
                          <span className="text-slate-400 text-[11px]">Not validated</span>
                        ) : prevItem.valid ? (
                          <Badge variant="success" className="text-[10px]">Ready</Badge>
                        ) : (
                          <span className="text-rose-600 text-[11px] font-medium">{prevItem.errors[0]}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </PortalLayout>
  );
}
