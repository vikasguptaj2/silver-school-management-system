'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { useAuth } from '../../../hooks/useAuth';
import { useParentChild } from '../../../contexts/ParentChildContext';
import { useSiteConfig } from '../../../hooks/useSiteConfig';
import { api } from '../../../lib/api';
import { Award, Printer, Users, Layers, AlertCircle } from 'lucide-react';

interface RawReportCardSubject {
  subject?: string;
  code?: string;
  maxMarks?: number | string;
  passMarks?: number | string;
  obtained?: number | string | null;
  status?: string;
  grade?: string;
}

interface RawReportCard {
  id: string;
  exam_id?: string;
  exam_name: string;
  session_name?: string;
  snapshot_json?: {
    studentName?: string;
    admissionNumber?: string;
    className?: string;
    sectionName?: string;
    totalObtained?: number;
    totalMax?: number;
    percentage?: number;
    overallGrade?: string;
    resultStatus?: string;
    subjects?: RawReportCardSubject[];
  };
}

export default function StudentResultsPage() {
  const { user } = useAuth();
  const siteConfig = useSiteConfig();
  const isParent = user?.role === 'parent' || user?.activeRole === 'guardian';
  const parentCtx = useParentChild();
  const [studentSelfId, setStudentSelfId] = useState('');
  const [enrollments, setEnrollments] = useState<{ academic_session_id: string; session_name: string; class_name: string; section_name: string; status: string }[]>([]);
  const [historyLoadedFor, setHistoryLoadedFor] = useState('');
  const [studentSessionId, setStudentSessionId] = useState('');
  const [rawCards, setRawCards] = useState<RawReportCard[]>([]);
  const [selectedCardId, setSelectedCardId] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const children = parentCtx.children;
  const selectedStudentId = isParent ? parentCtx.selectedChildId : (user?.studentId || studentSelfId);
  const selectedSessionId = isParent ? parentCtx.selectedSessionId : studentSessionId;
  const setSelectedSessionId = isParent ? parentCtx.setSelectedSessionId : setStudentSessionId;
  const canReadAcademics = isParent ? parentCtx.canReadAcademics : true;

  useEffect(() => {
    if (!user || isParent) return;
    const sp = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const querySessionId = sp?.get('academicSessionId') || '';
    if (user.studentId) {
      const t = setTimeout(() => {
        if (querySessionId) setStudentSessionId(querySessionId);
      }, 0);
      return () => clearTimeout(t);
    }
    const controller = new AbortController();
    async function resolveTarget() {
      try {
        if (querySessionId) setStudentSessionId(querySessionId);
        const meRes = await api.auth.me(controller.signal);
        const stuId = meRes.data?.profile?.studentId || meRes.data?.user?.studentId || '';
        setStudentSelfId(stuId);
        if (!stuId) setIsLoading(false);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to resolve student profile.');
          setIsLoading(false);
        }
      }
    }
    void resolveTarget();
    return () => controller.abort();
  }, [user, isParent]);

  useEffect(() => {
    if (isParent && parentCtx.isLoadingChildren) return;
    if (!selectedStudentId || !canReadAcademics) {
      const t = setTimeout(() => {
        setEnrollments([]);
        setHistoryLoadedFor('');
        setRawCards([]);
        setSelectedCardId('');
        setErrorMsg(
          isParent && !canReadAcademics
            ? 'Report cards are hidden under fees-only guardian access.'
            : null
        );
        setIsLoading(false);
      }, 0);
      return () => clearTimeout(t);
    }
    const controller = new AbortController();
    async function loadHistory() {
      setIsLoading(true);
      setErrorMsg(null);
      setRawCards([]);
      setSelectedCardId('');
      try {
        const histRes = await api.students.getHistory(selectedStudentId, controller.signal);
        if (controller.signal.aborted) return;
        const enrList = ((histRes.data as { enrollments?: { academic_session_id: string; session_name: string; class_name: string; section_name: string; status: string }[] })?.enrollments || []);
        setEnrollments(enrList);
        if (!isParent) {
          const sp = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
          const querySessionId = sp?.get('academicSessionId') || '';
          const preferred =
            (querySessionId && enrList.some((e) => e.academic_session_id === querySessionId)
              ? querySessionId
              : enrList.find((e) => e.status === 'active')?.academic_session_id ||
                enrList[0]?.academic_session_id) || '';
          setStudentSessionId((prev) =>
            prev && enrList.some((e) => e.academic_session_id === prev) ? prev : preferred
          );
        }
        setHistoryLoadedFor(selectedStudentId);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load student enrollments.');
          setIsLoading(false);
        }
      }
    }
    void loadHistory();
    return () => controller.abort();
  }, [selectedStudentId, isParent, parentCtx.isLoadingChildren, canReadAcademics]);

  useEffect(() => {
    if (!selectedStudentId || !canReadAcademics || historyLoadedFor !== selectedStudentId) return;
    const controller = new AbortController();
    async function loadCards() {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.results.getReportCards(
          selectedStudentId,
          selectedSessionId || undefined,
          controller.signal
        );
        if (controller.signal.aborted) return;
        const list = Array.isArray(res.data) ? (res.data as RawReportCard[]) : [];
        setRawCards(list);
        setSelectedCardId(list[0]?.id || '');
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load published report cards.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void loadCards();
    return () => controller.abort();
  }, [selectedStudentId, selectedSessionId, historyLoadedFor, canReadAcademics]);

  const activeRaw = rawCards.find((c) => c.id === selectedCardId) || rawCards[0] || null;
  const snap = activeRaw?.snapshot_json || {};
  const fallbackPct = snap.percentage ?? 0;
  const fallbackGrade =
    fallbackPct >= 90 ? 'A+' : fallbackPct >= 80 ? 'A' : fallbackPct >= 70 ? 'B' : fallbackPct >= 60 ? 'C' : fallbackPct >= 33 ? 'D' : 'F';
  const reportCard = activeRaw
    ? {
        examName: activeRaw.exam_name,
        student: {
          firstName: snap.studentName || '',
          lastName: '',
          admissionNumber: snap.admissionNumber || '',
          class: {
            name: snap.sectionName && snap.sectionName !== '-'
              ? `${snap.className || ''} — Sec ${snap.sectionName}`
              : (snap.className || ''),
          },
          academicSession: { name: activeRaw.session_name || '' },
        },
        subjects: (snap.subjects || []).map((s: RawReportCardSubject) => ({
          subjectName: s.subject,
          subjectCode: s.code || '--',
          maxMarks: s.maxMarks,
          passMarks: s.passMarks,
          marksObtained: s.obtained ?? s.status,
          grade: s.grade,
        })),
        summary: {
          totalObtained: snap.totalObtained ?? 0,
          totalMaxMarks: snap.totalMax ?? 0,
          percentage: snap.percentage ?? 0,
          result: snap.resultStatus || (fallbackPct >= 33 ? 'PASS' : 'NEEDS IMPROVEMENT'),
          overallGrade: snap.overallGrade || fallbackGrade,
        },
      }
    : null;

  return (
    <PortalLayout
      role={isParent ? 'parent' : 'student'}
      title="Academic Report Card"
      subtitle="Term-wise Subject Marks, Grades & Evaluation Summary"
    >
      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2 no-print print:hidden">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {/* Filters & Print Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-2 no-print print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          {isParent && children.length > 0 && (
            <div className="flex items-center gap-1.5 text-xs">
              <Users className="w-4 h-4 text-indigo-600" />
              <select
                value={selectedStudentId}
                onChange={(e) => parentCtx.setSelectedChildId(e.target.value)}
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-white text-slate-900"
              >
                {children.map((c) => (
                  <option key={c.studentId} value={c.studentId}>
                    {c.firstName} {c.lastName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {enrollments.length > 0 && (
            <div className="flex items-center gap-1.5 text-xs">
              <Layers className="w-4 h-4 text-indigo-600" />
              <select
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-white text-slate-900"
              >
                {enrollments.map((enr) => (
                  <option key={enr.academic_session_id} value={enr.academic_session_id}>
                    {enr.session_name} ({enr.class_name}-{enr.section_name})
                  </option>
                ))}
              </select>
            </div>
          )}

          {rawCards.length > 1 && (
            <select
              value={selectedCardId}
              onChange={(e) => setSelectedCardId(e.target.value)}
              className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-white text-slate-900"
            >
              {rawCards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.exam_name}
                </option>
              ))}
            </select>
          )}
        </div>

        <Button size="sm" variant="outline" onClick={() => window.print()} className="gap-1.5 text-xs bg-white shadow-xs hover:bg-slate-50 cursor-pointer">
          <Printer className="w-3.5 h-3.5 text-indigo-600" /> Print / Save Report Card
        </Button>
      </div>

      {isLoading ? (
        <div className="py-16 text-center text-slate-400">
          <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
          <p className="text-xs font-semibold">Generating student report card...</p>
        </div>
      ) : !reportCard ? (
        <div className="py-16 text-center text-slate-500 bg-white rounded-xl border border-slate-200">
          <Award className="w-10 h-10 mx-auto text-slate-300 mb-2" />
          <h4 className="font-bold text-slate-700">No examination results published yet</h4>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Printable Report Card Sheet */}
          <Card className="printable-card p-8 bg-white border-slate-300 shadow-sm space-y-6 print:border-2 print:border-slate-800 print:p-6 print:shadow-none print:rounded-none">
            {/* Header */}
            <div className="text-center border-b border-slate-200 pb-5 space-y-1">
              <h2 className="text-xl font-black text-slate-900 uppercase tracking-tight">{siteConfig.name}</h2>
              <p className="text-xs text-slate-600 font-semibold">
                {siteConfig.affiliation}
                {siteConfig.schoolCode ? ` • School Code: ${siteConfig.schoolCode}` : ''}
              </p>
              <p className="text-xs text-slate-500">{siteConfig.address}</p>
              <div className="inline-block mt-2 px-3 py-1 bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-bold rounded-md print:bg-slate-100 print:text-slate-900 print:border-slate-400">
                OFFICIAL U.P. BOARD ACADEMIC PERFORMANCE REPORT
              </div>
            </div>

            {/* Student Meta Details */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 bg-slate-50 rounded-xl border border-slate-200 text-xs print:bg-slate-50 print:border-slate-300">
              <div>
                <span className="text-slate-500 block font-semibold text-[11px] uppercase">Student Name:</span>
                <span className="font-bold text-slate-900 text-sm">{reportCard.student?.firstName} {reportCard.student?.lastName}</span>
              </div>
              <div>
                <span className="text-slate-500 block font-semibold text-[11px] uppercase">Admission Number:</span>
                <span className="font-mono font-bold text-slate-900 text-sm">{reportCard.student?.admissionNumber}</span>
              </div>
              <div>
                <span className="text-slate-500 block font-semibold text-[11px] uppercase">Class:</span>
                <span className="font-bold text-slate-900 text-sm">{reportCard.student?.class?.name || 'Class 1'}</span>
              </div>
              <div>
                <span className="text-slate-500 block font-semibold text-[11px] uppercase">Academic Session:</span>
                <span className="font-bold text-slate-900 text-sm">{reportCard.student?.academicSession?.name || '2026–27'}</span>
              </div>
            </div>

            {/* Marks Breakdown Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border border-slate-300 rounded-lg">
                <thead className="bg-slate-100 text-slate-800 font-bold uppercase tracking-wider border-b border-slate-300">
                  <tr>
                    <th className="p-3">Subject Name</th>
                    <th className="p-3">Code</th>
                    <th className="p-3 text-center">Max Marks</th>
                    <th className="p-3 text-center">Pass Marks</th>
                    <th className="p-3 text-center">Marks Obtained</th>
                    <th className="p-3 text-center">Grade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {reportCard.subjects?.map((sub, idx: number) => (
                    <tr key={idx} className="hover:bg-slate-50/60">
                      <td className="p-3 font-bold text-slate-900">{sub.subjectName}</td>
                      <td className="p-3 font-mono text-slate-500">{sub.subjectCode}</td>
                      <td className="p-3 text-center font-mono">{sub.maxMarks}</td>
                      <td className="p-3 text-center font-mono">{sub.passMarks}</td>
                      <td className="p-3 text-center font-mono font-bold text-indigo-700 print:text-slate-900">{sub.marksObtained}</td>
                      <td className="p-3 text-center font-mono font-bold">
                        <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 print:bg-slate-100 print:text-slate-900 print:border-slate-400">
                          {sub.grade}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Evaluation Summary Footer */}
            <div className="p-4 bg-slate-900 text-white rounded-xl flex flex-col sm:flex-row items-center justify-between gap-4 text-xs print:bg-slate-100 print:text-slate-900 print:border print:border-slate-400">
              <div>
                <span className="text-slate-400 print:text-slate-600 block">Total Marks: {reportCard.summary?.totalObtained} / {reportCard.summary?.totalMaxMarks}</span>
                <span className="font-bold text-base text-white print:text-slate-900 mt-0.5 block">Overall Percentage: {reportCard.summary?.percentage}%</span>
              </div>
              <div className="flex items-center gap-4">
                <div className="text-right">
                  <span className="text-slate-400 print:text-slate-600 block">Final Assessment</span>
                  <span className="font-extrabold text-emerald-400 print:text-emerald-700 text-sm">{reportCard.summary?.result}</span>
                </div>
                <div className="px-4 py-2 bg-indigo-600 print:bg-slate-800 text-white rounded-lg font-black text-base">
                  {reportCard.summary?.overallGrade}
                </div>
              </div>
            </div>

            {/* Official Stamp & Signatures (Printed on physical/PDF report card) */}
            <div className="pt-8 border-t border-slate-200 grid grid-cols-3 gap-4 text-center text-xs text-slate-600 print:pt-12">
              <div className="space-y-8">
                <div className="h-8"></div>
                <div className="border-t border-slate-400 pt-1 font-semibold">Class Teacher</div>
              </div>
              <div className="space-y-8">
                <div className="h-8"></div>
                <div className="border-t border-slate-400 pt-1 font-semibold">Examination Controller</div>
              </div>
              <div className="space-y-8">
                <div className="h-8"></div>
                <div className="border-t border-slate-400 pt-1 font-semibold">
                  Principal ({siteConfig.shortName || siteConfig.name})
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}
    </PortalLayout>
  );
}
