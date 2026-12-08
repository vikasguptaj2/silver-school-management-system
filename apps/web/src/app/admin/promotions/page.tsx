'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { api } from '../../../lib/api';
import { GraduationCap, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';

interface SessionItem {
  id: string;
  name: string;
  status: string;
  isCurrent?: boolean;
}

interface EnrollmentRow {
  id: string;
  enrollmentId: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  className: string;
  sectionName: string;
  rollNumber: string | null;
}

interface OfferingOption {
  id: string;
  className: string;
  sections: { id: string; name: string }[];
}

export default function AdminPromotionsPage() {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [sourceSessionId, setSourceSessionId] = useState('');
  const [targetSessionId, setTargetSessionId] = useState('');
  const [students, setStudents] = useState<EnrollmentRow[]>([]);
  const [targetOfferings, setTargetOfferings] = useState<OfferingOption[]>([]);
  const [decisions, setDecisions] = useState<
    Record<string, { decision: 'promote' | 'retain' | 'graduate' | 'transfer' | 'review_later'; targetOfferingId: string; targetSectionId: string }>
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
    const controller = new AbortController();
    api.classes
      .getSessions(controller.signal)
      .then((res) => {
        const list = (res.data || []) as SessionItem[];
        setSessions(list);
        const curr = list.find((s) => s.isCurrent) || list[0];
        const next = list.find((s) => s.status === 'draft') || list.find((s) => s.id !== curr?.id);
        if (curr) setSourceSessionId(curr.id);
        if (next) setTargetSessionId(next.id);
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!sourceSessionId) return;
    const controller = new AbortController();

    api.students
      .list({ academicSessionId: sourceSessionId, limit: 100 }, controller.signal)
      .then((res) => {
        const rows = (res.data || []) as EnrollmentRow[];
        setStudents(rows);
        setDecisions((prev) => {
          const next: typeof prev = {};
          for (const r of rows) {
            next[r.enrollmentId] = prev[r.enrollmentId] || {
              decision: 'promote',
              targetOfferingId: '',
              targetSectionId: '',
            };
          }
          return next;
        });
      })
      .catch(() => setStudents([]));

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
    patch: Partial<{ decision: 'promote' | 'retain' | 'graduate' | 'transfer' | 'review_later'; targetOfferingId: string; targetSectionId: string }>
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
      setStatusBanner({
        type: 'success',
        text: `Promotion batch ${(res.data as { batchId?: string })?.batchId || ''} committed! Prior marks, attendance, and dues remain intact.`,
      });
      setPreviewResult(null);
    } catch (err: unknown) {
      setStatusBanner({ type: 'error', text: err instanceof Error ? err.message : 'Promotion execution failed' });
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <PortalLayout
      role="admin"
      title="Annual Promotion & Session Rollover"
      subtitle="Preview, Validate, and Commit Session Enrollments Without Overwriting Student History"
    >
      {statusBanner && (
        <div
          className={`p-4 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            statusBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {statusBanner.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{statusBanner.text}</span>
        </div>
      )}

      <Card className="p-5 border-slate-200 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Source Session</label>
            <select
              value={sourceSessionId}
              onChange={(e) => {
                setPreviewResult(null);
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
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handlePreview} isLoading={isProcessing} className="gap-1.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" /> Validate Preview
          </Button>
          {previewResult?.ready && (
            <Button size="sm" onClick={handleExecute} isLoading={isProcessing} className="gap-1.5 text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
              <GraduationCap className="w-3.5 h-3.5" /> Commit Promotion Batch ({previewResult.summary.valid})
            </Button>
          )}
        </div>
      </Card>

      <Card className="p-0 overflow-hidden border-slate-200">
        <CardHeader className="px-6 py-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold text-slate-800">Cohort Promotion Grid ({students.length} students)</CardTitle>
          {previewResult && (
            <Badge variant={previewResult.ready ? 'success' : 'warning'}>
              Valid: {previewResult.summary.valid} / {previewResult.summary.total}
            </Badge>
          )}
        </CardHeader>

        {isLoading ? (
          <div className="py-12 text-center text-xs text-slate-400">Loading academic cohort...</div>
        ) : students.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">No enrollments found in source session.</div>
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
                  <th className="px-4 py-3">Validation</th>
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
                  const needsDest = dec.decision === 'promote' || dec.decision === 'retain';

                  return (
                    <tr key={stu.enrollmentId} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono font-bold text-slate-700">{stu.admissionNumber}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {stu.firstName} {stu.lastName}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {stu.className} - {stu.sectionName}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={dec.decision}
                          onChange={(e) =>
                            updateDecision(stu.enrollmentId, {
                              decision: e.target.value as 'promote' | 'retain' | 'graduate' | 'transfer' | 'review_later',
                            })
                          }
                          className="border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white"
                        >
                          <option value="promote">Promote</option>
                          <option value="retain">Retain</option>
                          <option value="graduate">Graduate</option>
                          <option value="transfer">Transfer</option>
                          <option value="review_later">Review Later</option>
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        {needsDest ? (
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
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {needsDest && chosenOff ? (
                          <select
                            value={dec.targetSectionId}
                            onChange={(e) => updateDecision(stu.enrollmentId, { targetSectionId: e.target.value })}
                            className="border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white"
                          >
                            {(chosenOff.sections || []).map((sec) => (
                              <option key={sec.id} value={sec.id}>
                                Sec {sec.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {!prevItem ? (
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
