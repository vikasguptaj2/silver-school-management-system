'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { useAuth } from '../../../hooks/useAuth';
import { useParentChild } from '../../../contexts/ParentChildContext';
import { useSiteConfig } from '../../../hooks/useSiteConfig';
import { api } from '../../../lib/api';
import { uploadSignedMediaFile } from '../../../lib/media-upload';
import { formatDate } from '../../../lib/utils';
import { Calendar, BookOpen, Award, Send, CheckCircle2, Layers, AlertCircle, Paperclip, Download, Printer } from 'lucide-react';

const DAY_NAMES: Record<number, string> = {
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
};

interface ChildEnrollmentRef {
  id: string;
  academicSessionId: string;
  sectionId: string;
}

interface LinkedChildOption {
  studentId: string;
  firstName: string;
  lastName: string;
  currentSectionId?: string;
  enrollments?: ChildEnrollmentRef[];
}

interface HistoryEnrollmentOption {
  academic_session_id: string;
  session_name: string;
  class_name: string;
  section_name: string;
  status: string;
}

export default function StudentAcademicsOpsPage() {
  const { user } = useAuth();
  const siteConfig = useSiteConfig();
  const isParent = user?.role === 'parent' || user?.activeRole === 'guardian';
  const parentCtx = useParentChild();
  const [enrollments, setEnrollments] = useState<HistoryEnrollmentOption[]>([]);
  const [historyLoadedFor, setHistoryLoadedFor] = useState('');
  const [studentSessionId, setStudentSessionId] = useState(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('academicSessionId') || '';
    }
    return '';
  });
  const [slots, setSlots] = useState<Record<string, unknown>[]>([]);
  const [homework, setHomework] = useState<Record<string, unknown>[]>([]);
  const [certificates, setCertificates] = useState<Record<string, unknown>[]>([]);
  const [submissionDrafts, setSubmissionDrafts] = useState<Record<string, string>>({});
  const [submissionFiles, setSubmissionFiles] = useState<Record<string, File | null>>({});
  const [submittingHwId, setSubmittingHwId] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeCertificate, setActiveCertificate] = useState<Record<string, unknown> | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const children = parentCtx.children as LinkedChildOption[];
  const selectedStudentId = isParent ? parentCtx.selectedChildId : (user?.studentId || '');
  const selectedSessionId = isParent ? parentCtx.selectedSessionId : studentSessionId;
  const setSelectedSessionId = isParent ? parentCtx.setSelectedSessionId : setStudentSessionId;
  const canReadAcademics = isParent ? parentCtx.canReadAcademics : true;

  useEffect(() => {
    if (isParent && parentCtx.isLoadingChildren) return;
    if (!user || !selectedStudentId || !canReadAcademics) {
      const t = setTimeout(() => {
        setEnrollments([]);
        setHistoryLoadedFor('');
        setSlots([]);
        setHomework([]);
        setCertificates([]);
        setLoadError(
          isParent && !canReadAcademics
            ? 'Timetable, homework, and academic certificates are hidden under fees-only guardian access.'
            : null
        );
        setIsLoading(false);
      }, 0);
      return () => clearTimeout(t);
    }

    const controller = new AbortController();
    async function loadHistory() {
      setIsLoading(true);
      setLoadError(null);
      setSlots([]);
      setHomework([]);
      setCertificates([]);
      try {
        const histRes = await api.students.getHistory(selectedStudentId, controller.signal);
        if (controller.signal.aborted) return;
        const enrList = ((histRes.data as { enrollments?: HistoryEnrollmentOption[] })?.enrollments || []);
        setEnrollments(enrList);
        if (!isParent) {
          const preferred =
            enrList.find((e) => e.status === 'active')?.academic_session_id ||
            enrList[0]?.academic_session_id ||
            '';
          setStudentSessionId((prev) =>
            prev && enrList.some((e) => e.academic_session_id === prev) ? prev : preferred
          );
        }
        setHistoryLoadedFor(selectedStudentId);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setLoadError(err instanceof Error ? err.message : 'Unable to load academic enrollments.');
          setIsLoading(false);
        }
      }
    }
    void loadHistory();
    return () => controller.abort();
  }, [user, selectedStudentId, isParent, parentCtx.isLoadingChildren, canReadAcademics]);

  const fetchAcademicOps = useCallback(
    async (signal?: AbortSignal) => {
      if (!user || !selectedStudentId || !canReadAcademics) return null;
      const effectiveSessionId =
        selectedSessionId ||
        enrollments.find((e) => e.status === 'active')?.academic_session_id ||
        enrollments[0]?.academic_session_id ||
        '';
      const child = children.find((c) => c.studentId === selectedStudentId);
      const sessionSectionId =
        child?.enrollments?.find((e) => e.academicSessionId === effectiveSessionId)?.sectionId ||
        (!effectiveSessionId ? child?.currentSectionId : undefined);

      const [ttRes, hwRes, certRes] = await Promise.all([
        api.timetable.get(
          {
            academicSessionId: effectiveSessionId || undefined,
            sectionId: sessionSectionId || undefined,
          },
          signal
        ),
        api.homework.list(
          {
            studentId: selectedStudentId,
            academicSessionId: effectiveSessionId || undefined,
          },
          signal
        ),
        api.certificates.list({ studentId: selectedStudentId }, signal),
      ]);
      return {
        slots: (ttRes.data?.slots || []) as Record<string, unknown>[],
        hwList: (hwRes.data || []) as Record<string, unknown>[],
        certificates: (certRes.data || []) as Record<string, unknown>[],
      };
    },
    [user, selectedStudentId, selectedSessionId, enrollments, children, canReadAcademics]
  );

  const applyAcademicOpsData = useCallback(
    (result: NonNullable<Awaited<ReturnType<typeof fetchAcademicOps>>>) => {
      setSlots(result.slots);
      setHomework(result.hwList);
      setSubmissionDrafts((prev) => {
        const next = { ...prev };
        for (const h of result.hwList) {
          const hid = String(h.id);
          if (!(hid in next) && h.submissionText) {
            next[hid] = String(h.submissionText);
          }
        }
        return next;
      });
      setCertificates(result.certificates);
    },
    []
  );

  useEffect(() => {
    if (!user || !selectedStudentId || !canReadAcademics || historyLoadedFor !== selectedStudentId) return;
    const controller = new AbortController();
    async function runLoad() {
      setIsLoading(true);
      setLoadError(null);
      setSubmitNotice(null);
      setSubmitError(null);
      try {
        const data = await fetchAcademicOps(controller.signal);
        if (!controller.signal.aborted && data) {
          applyAcademicOpsData(data);
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setLoadError(err instanceof Error ? err.message : 'Unable to load timetable, homework, and certificates.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void runLoad();
    return () => {
      controller.abort();
    };
  }, [user, selectedStudentId, selectedSessionId, historyLoadedFor, canReadAcademics, fetchAcademicOps, applyAcademicOpsData]);

  const activeEnrollment = enrollments.find((e) => e.academic_session_id === selectedSessionId) || null;
  const canSubmitHomework = !isParent && (!activeEnrollment || activeEnrollment.status === 'active');

  const handleOpenAsset = async (assetId: string) => {
    setSubmitError(null);
    try {
      const res = await api.media.getAccessUrl(assetId, { download: false });
      if (res.data?.url) {
        window.open(res.data.url, '_blank', 'noreferrer');
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to open homework attachment.');
    }
  };

  const handleSubmitHomework = async (hwId: string, existingAttachmentId?: string | null) => {
    const text = (submissionDrafts[hwId] || '').trim();
    if (text.length < 2) {
      setSubmitError('Please write a brief answer or note (at least 2 characters) before submitting.');
      return;
    }
    const file = submissionFiles[hwId] || null;
    if (file && file.size > 5 * 1024 * 1024) {
      setSubmitError('Homework attachment exceeds the 5 MB upload limit.');
      return;
    }
    setSubmittingHwId(hwId);
    setSubmitNotice(null);
    setSubmitError(null);
    try {
      let attachmentAssetId: string | null = existingAttachmentId ?? null;
      if (file) {
        const uploaded = await uploadSignedMediaFile(file, {
          purpose: 'homework_submission',
          ownerType: 'student',
          ownerId: selectedStudentId || undefined,
          academicSessionId: selectedSessionId || undefined,
        });
        attachmentAssetId = uploaded.assetId;
      }
      await api.homework.submit(hwId, { submissionText: text, attachmentAssetId });
      setSubmissionFiles((prev) => ({ ...prev, [hwId]: null }));
      setSubmitNotice('Homework response submitted successfully!');
      const data = await fetchAcademicOps();
      if (data) applyAcademicOpsData(data);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit homework response.');
    } finally {
      setSubmittingHwId(null);
    }
  };

  return (
    <PortalLayout
      role={isParent ? 'parent' : 'student'}
      title="Timetable, Homework & Certificates"
      subtitle="Class Schedule, Daily Assignments & Official School Certificates"
    >
      {loadError && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}
      {((isParent && children.length > 0) || enrollments.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {isParent && children.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              {children.map((c) => (
                <button
                  key={c.studentId}
                  type="button"
                  onClick={() => parentCtx.setSelectedChildId(c.studentId)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                    selectedStudentId === c.studentId
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {c.firstName} {c.lastName}
                </button>
              ))}
            </div>
          )}

          {enrollments.length > 0 && (
            <div className="flex items-center gap-2 text-xs ml-auto">
              <Layers className="w-4 h-4 text-indigo-600" />
              <span className="font-bold text-slate-700">Session:</span>
              <select
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-white text-slate-900"
              >
                {enrollments.map((enr) => (
                  <option key={enr.academic_session_id} value={enr.academic_session_id}>
                    {enr.session_name} — {enr.class_name} {enr.section_name} ({enr.status})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {isLoading ? (
        <Card className="p-8 text-center text-xs text-slate-400">Loading academic schedule & homework...</Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <Card className="p-5 border-slate-200 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-indigo-600" /> Class Timetable
            </h3>
            {slots.length === 0 ? (
              <p className="text-slate-400">No timetable periods published yet.</p>
            ) : (
              slots.map((s) => (
                <div key={String(s.id)} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                  <div>
                    <strong className="text-slate-900">{DAY_NAMES[Number(s.dayOfWeek)] || `Day ${String(s.dayOfWeek)}`} • {String(s.periodName)}</strong>
                    <p className="text-slate-500">{String(s.subjectName || '')} — {String(s.teacherName || '')}</p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-600">{String(s.startTime || '').slice(0, 5)}–{String(s.endTime || '').slice(0, 5)}</span>
                </div>
              ))
            )}
          </Card>

          <div className="space-y-6">
            <Card className="p-5 border-slate-200 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-indigo-600" /> Assigned Homework
              </h3>
              {submitError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}
              {submitNotice && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{submitNotice}</span>
                </div>
              )}
              {homework.length === 0 ? (
                <p className="text-slate-400">No active homework assignments.</p>
              ) : (
                homework.map((hw) => {
                  const hwId = String(hw.id);
                  const subStatus = hw.submissionStatus ? String(hw.submissionStatus) : null;
                  const existingSubAssetId = hw.submissionAttachmentAssetId
                    ? String(hw.submissionAttachmentAssetId)
                    : null;
                  const teacherAttachmentId = hw.attachmentAssetId ? String(hw.attachmentAssetId) : null;
                  const pendingFile = submissionFiles[hwId] || null;
                  return (
                    <div key={hwId} className="p-3 rounded-xl border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-slate-900">{String(hw.title)}</strong>
                        <div className="flex items-center gap-1.5">
                          {subStatus && (
                            <Badge variant={subStatus === 'reviewed' ? 'success' : 'info'} className="capitalize">
                              {subStatus}
                            </Badge>
                          )}
                          <Badge variant="info">{String(hw.subjectName || '')}</Badge>
                        </div>
                      </div>
                      <p className="text-slate-600">{String(hw.instructions || '')}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span>Due: {String(hw.dueDate || '')} • Teacher: {String(hw.teacherName || '')}</span>
                        <div className="flex items-center gap-2">
                          {teacherAttachmentId && (
                            <button
                              type="button"
                              onClick={() => void handleOpenAsset(teacherAttachmentId)}
                              className="inline-flex items-center gap-1 text-indigo-600 font-semibold hover:underline cursor-pointer"
                            >
                              <Download className="w-3 h-3" /> Teacher Attachment
                            </button>
                          )}
                          {existingSubAssetId && (
                            <button
                              type="button"
                              onClick={() => void handleOpenAsset(existingSubAssetId)}
                              className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline cursor-pointer"
                            >
                              <Paperclip className="w-3 h-3" /> Your Upload
                            </button>
                          )}
                        </div>
                      </div>

                      {hw.teacherFeedback ? (
                        <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-100 text-[11px] text-emerald-900">
                          <strong>Teacher Feedback:</strong> {String(hw.teacherFeedback)}
                        </div>
                      ) : null}

                      {canSubmitHomework && (
                        <div className="pt-1 space-y-2">
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              placeholder="Write your answer / notebook submission summary..."
                              value={submissionDrafts[hwId] || ''}
                              onChange={(e) => setSubmissionDrafts((prev) => ({ ...prev, [hwId]: e.target.value }))}
                              className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-slate-50"
                            />
                            <Button
                              size="sm"
                              variant={subStatus ? 'outline' : 'primary'}
                              isLoading={submittingHwId === hwId}
                              onClick={() => void handleSubmitHomework(hwId, existingSubAssetId)}
                              className="text-[11px] gap-1 shrink-0 cursor-pointer"
                            >
                              <Send className="w-3 h-3" /> {subStatus ? 'Update' : 'Submit'}
                            </Button>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 cursor-pointer hover:bg-slate-100">
                              <Paperclip className="w-3 h-3" />
                              <span>{pendingFile ? pendingFile.name : 'Attach PDF / Image (optional)'}</span>
                              <input
                                type="file"
                                accept=".pdf,image/*"
                                className="sr-only"
                                onChange={(e) => {
                                  const f = e.target.files?.[0] || null;
                                  setSubmissionFiles((prev) => ({ ...prev, [hwId]: f }));
                                }}
                              />
                            </label>
                            {pendingFile && (
                              <button
                                type="button"
                                onClick={() => setSubmissionFiles((prev) => ({ ...prev, [hwId]: null }))}
                                className="text-rose-600 hover:underline cursor-pointer"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </Card>

            <Card className="p-5 border-slate-200 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Award className="w-4 h-4 text-indigo-600" /> Issued Certificates ({certificates.length})
              </h3>
              {certificates.length === 0 ? (
                <p className="text-slate-400">No certificates issued yet.</p>
              ) : (
                certificates.map((c) => (
                  <div key={String(c.id)} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                    <div>
                      <strong className="font-mono text-indigo-700">{String(c.certificateNumber)}</strong>
                      <p className="text-slate-600 uppercase text-[11px]">{String(c.certificateType).replace('_', ' ')}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="success">{String(c.status)}</Badge>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setActiveCertificate(c)}
                        className="text-[11px] py-1 px-2.5 gap-1 cursor-pointer"
                      >
                        <Printer className="w-3 h-3" /> View / Print
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </Card>
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(activeCertificate)}
        onClose={() => setActiveCertificate(null)}
        title="Official School Certificate"
        maxWidth="lg"
        printable
      >
        {activeCertificate && (() => {
          const snap = (activeCertificate.snapshotJson || {}) as Record<string, unknown>;
          const stuName = [snap.first_name, snap.last_name].filter(Boolean).join(' ') || 'Student';
          const certLabel = String(activeCertificate.certificateType || snap.certificateType || 'bonafide')
            .replace(/_/g, ' ')
            .toUpperCase();
          return (
            <div className="space-y-4 text-xs">
              <div className="printable-card p-6 rounded-2xl border-2 border-slate-200 bg-white space-y-4 print:border-slate-800">
                <div className="text-center border-b border-slate-200 pb-4 space-y-1">
                  <h3 className="text-lg font-black text-slate-900 uppercase">{siteConfig.name}</h3>
                  <p className="text-[11px] text-slate-500">
                    {siteConfig.affiliation}
                    {siteConfig.schoolCode ? ` • School Code: ${siteConfig.schoolCode}` : ''}
                  </p>
                  <div className="inline-block mt-2 px-3 py-1 rounded-md bg-indigo-50 text-indigo-700 font-bold uppercase text-[11px] border border-indigo-200 print:bg-slate-100 print:text-slate-900 print:border-slate-400">
                    {certLabel} CERTIFICATE
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-600 font-mono">
                  <span>Ref No: <strong className="text-slate-900">{String(activeCertificate.certificateNumber)}</strong></span>
                  <span>Issued On: <strong className="text-slate-900">{formatDate(String(activeCertificate.issuedAt || snap.issuedAt || activeCertificate.createdAt || ''))}</strong></span>
                </div>

                <p className="text-sm text-slate-800 leading-relaxed py-2">
                  This is to certify that <strong>{stuName}</strong> (Admission No:{' '}
                  <strong className="font-mono">{String(snap.admission_number || '--')}</strong>) was an enrolled
                  student of <strong>{String(snap.class_name || '--')}</strong>
                  {snap.section_name ? ` (Section ${String(snap.section_name)})` : ''} during Academic Session{' '}
                  <strong>{String(snap.session_name || '--')}</strong>.
                </p>

                {snap.remarks ? (
                  <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-200">
                    <strong>Remarks:</strong> {String(snap.remarks)}
                  </p>
                ) : null}

                <div className="pt-8 grid grid-cols-2 gap-6 text-center text-[11px] text-slate-500">
                  <div>
                    <div className="h-8" />
                    <div className="border-t border-slate-300 pt-1 font-semibold">Verified By Office</div>
                  </div>
                  <div>
                    <div className="h-8" />
                    <div className="border-t border-slate-300 pt-1 font-semibold">Principal Signature</div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 no-print print:hidden">
                <Button variant="outline" onClick={() => setActiveCertificate(null)}>
                  Close
                </Button>
                <Button onClick={() => window.print()} className="gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white">
                  <Printer className="w-3.5 h-3.5" /> Print Certificate
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>
    </PortalLayout>
  );
}
