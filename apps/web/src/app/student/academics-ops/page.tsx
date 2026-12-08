'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { useAuth } from '../../../hooks/useAuth';
import { api } from '../../../lib/api';
import { Calendar, BookOpen, Award, Send, CheckCircle2, Layers } from 'lucide-react';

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
  const isParent = user?.role === 'parent' || user?.activeRole === 'guardian';
  const [children, setChildren] = useState<LinkedChildOption[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [enrollments, setEnrollments] = useState<HistoryEnrollmentOption[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [slots, setSlots] = useState<Record<string, unknown>[]>([]);
  const [homework, setHomework] = useState<Record<string, unknown>[]>([]);
  const [certificates, setCertificates] = useState<Record<string, unknown>[]>([]);
  const [submissionDrafts, setSubmissionDrafts] = useState<Record<string, string>>({});
  const [submittingHwId, setSubmittingHwId] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function init() {
      if (!user) return;
      const sp = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      const queryStudentId = sp?.get('studentId') || '';
      const querySessionId = sp?.get('academicSessionId') || '';
      if (querySessionId) {
        setSelectedSessionId(querySessionId);
      }

      if (isParent) {
        try {
          const res = await api.guardians.myChildren();
          const list = (res.data || []) as LinkedChildOption[];
          setChildren(list);
          const chosen =
            (queryStudentId && list.find((c) => c.studentId === queryStudentId)?.studentId) ||
            list[0]?.studentId ||
            '';
          if (chosen) setSelectedStudentId(chosen);
        } catch {}
      } else {
        setSelectedStudentId(user.studentId || '');
      }
    }
    void init();
  }, [user, isParent]);

  const fetchAcademicOps = useCallback(
    async (signal?: AbortSignal) => {
      if (!user || !selectedStudentId) return null;
      const histRes = await api.students.getHistory(selectedStudentId, signal);
      const enrList = ((histRes.data as { enrollments?: HistoryEnrollmentOption[] })?.enrollments || []);
      const effectiveSessionId =
        (selectedSessionId && enrList.some((e) => e.academic_session_id === selectedSessionId)
          ? selectedSessionId
          : enrList.find((e) => e.status === 'active')?.academic_session_id ||
            enrList[0]?.academic_session_id) || '';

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
        api.certificates.list(signal),
      ]);
      return {
        enrList,
        effectiveSessionId,
        slots: (ttRes.data?.slots || []) as Record<string, unknown>[],
        hwList: (hwRes.data || []) as Record<string, unknown>[],
        certificates: (certRes.data || []) as Record<string, unknown>[],
      };
    },
    [user, selectedStudentId, selectedSessionId, children]
  );

  const applyAcademicOpsData = useCallback((result: NonNullable<Awaited<ReturnType<typeof fetchAcademicOps>>>) => {
    setEnrollments(result.enrList);
    if (result.effectiveSessionId) {
      setSelectedSessionId(result.effectiveSessionId);
    }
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
  }, []);

  useEffect(() => {
    if (!user || !selectedStudentId) return;
    const controller = new AbortController();
    async function runLoad() {
      setIsLoading(true);
      try {
        const data = await fetchAcademicOps(controller.signal);
        if (!controller.signal.aborted && data) {
          applyAcademicOpsData(data);
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void runLoad();
    return () => {
      controller.abort();
    };
  }, [user, selectedStudentId, fetchAcademicOps, applyAcademicOpsData]);

  const activeEnrollment = enrollments.find((e) => e.academic_session_id === selectedSessionId) || null;
  const canSubmitHomework = !isParent && (!activeEnrollment || activeEnrollment.status === 'active');

  const handleSubmitHomework = async (hwId: string) => {
    const text = (submissionDrafts[hwId] || '').trim();
    if (text.length < 2) return;
    setSubmittingHwId(hwId);
    setSubmitNotice(null);
    try {
      await api.homework.submit(hwId, { submissionText: text });
      setSubmitNotice('Homework response submitted successfully!');
      const data = await fetchAcademicOps();
      if (data) applyAcademicOpsData(data);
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
      {((isParent && children.length > 0) || enrollments.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {isParent && children.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              {children.map((c) => (
                <button
                  key={c.studentId}
                  type="button"
                  onClick={() => {
                    setSelectedSessionId('');
                    setSelectedStudentId(c.studentId);
                  }}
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
                      <p className="text-[11px] text-slate-400">Due: {String(hw.dueDate || '')} • Teacher: {String(hw.teacherName || '')}</p>

                      {hw.teacherFeedback ? (
                        <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-100 text-[11px] text-emerald-900">
                          <strong>Teacher Feedback:</strong> {String(hw.teacherFeedback)}
                        </div>
                      ) : null}

                      {canSubmitHomework && (
                        <div className="pt-1 flex flex-col sm:flex-row gap-2">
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
                            onClick={() => void handleSubmitHomework(hwId)}
                            className="text-[11px] gap-1 shrink-0 cursor-pointer"
                          >
                            <Send className="w-3 h-3" /> {subStatus ? 'Update' : 'Submit'}
                          </Button>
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
                  <div key={String(c.id)} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                    <div>
                      <strong className="font-mono text-indigo-700">{String(c.certificateNumber)}</strong>
                      <p className="text-slate-600 uppercase text-[11px]">{String(c.certificateType).replace('_', ' ')}</p>
                    </div>
                    <Badge variant="success">{String(c.status)}</Badge>
                  </div>
                ))
              )}
            </Card>
          </div>
        </div>
      )}
    </PortalLayout>
  );
}
