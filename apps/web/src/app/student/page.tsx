'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../components/layouts/PortalLayout';
import { StatCard } from '../../components/ui/StatCard';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { useAuth } from '../../hooks/useAuth';
import { useParentChild } from '../../contexts/ParentChildContext';
import { api } from '../../lib/api';
import { formatDate, formatCurrency } from '../../lib/utils';
import { CalendarCheck, Award, CreditCard, AlertCircle, Layers, Users, FileText } from 'lucide-react';

interface StudentProfileSummary {
  id: string;
  admission_number?: string;
  admissionNumber?: string;
  first_name?: string;
  firstName?: string;
  last_name?: string;
  lastName?: string;
  date_of_birth?: string;
  dateOfBirth?: string;
  contact_phone?: string;
}

interface EnrollmentItem {
  id: string;
  academic_session_id: string;
  session_name: string;
  session_status: string;
  class_name: string;
  section_name: string;
  roll_number: string | null;
  status: string;
}

export default function StudentDashboardPage() {
  const { user } = useAuth();
  const isParent = user?.role === 'parent' || user?.activeRole === 'guardian';
  const parentCtx = useParentChild();
  const [studentSelfId, setStudentSelfId] = useState<string>('');
  const [historyLoadedFor, setHistoryLoadedFor] = useState<string>('');
  const [student, setStudent] = useState<StudentProfileSummary | null>(null);
  const [enrollments, setEnrollments] = useState<EnrollmentItem[]>([]);
  const [studentSessionId, setStudentSessionId] = useState<string>('');
  const [attendanceSummary, setAttendanceSummary] = useState<{
    percentage: number | null;
    presentDays: number;
    totalDays: number;
  } | null>(null);
  const [latestReportCard, setLatestReportCard] = useState<{
    exam_name: string;
    snapshot_json?: { percentage?: number };
  } | null>(null);
  const [feeSummary, setFeeSummary] = useState<{
    totalDuePaise: number;
    totalPaidPaise: number;
    totalOutstandingPaise: number;
  } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const dataGenRef = useRef(0);

  const targetStudentId = isParent ? parentCtx.selectedChildId : (user?.studentId || studentSelfId);
  const selectedSessionId = isParent ? parentCtx.selectedSessionId : studentSessionId;
  const setSelectedSessionId = isParent ? parentCtx.setSelectedSessionId : setStudentSessionId;
  const children = parentCtx.children;
  const canReadAcademics = isParent ? parentCtx.canReadAcademics : true;
  const canReadFees = isParent ? parentCtx.canReadFees : true;

  useEffect(() => {
    if (!user || isParent || user.studentId) return;
    const controller = new AbortController();
    async function resolveTargetStudent() {
      try {
        const meRes = await api.auth.me(controller.signal);
        const resolved = meRes.data?.profile?.studentId || meRes.data?.user?.studentId || '';
        if (!resolved) {
          setLoadError('No linked student profile found for this account.');
          setIsLoading(false);
          return;
        }
        setStudentSelfId(resolved);
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setLoadError(err instanceof Error ? err.message : 'Unable to resolve student profile.');
          setIsLoading(false);
        }
      }
    }
    void resolveTargetStudent();
    return () => controller.abort();
  }, [user, isParent]);

  useEffect(() => {
    if (isParent && parentCtx.isLoadingChildren) return;
    if (!targetStudentId) {
      const t = setTimeout(() => {
        setStudent(null);
        setEnrollments([]);
        setHistoryLoadedFor('');
        setAttendanceSummary(null);
        setLatestReportCard(null);
        setFeeSummary(null);
        setIsLoading(false);
      }, 0);
      return () => clearTimeout(t);
    }

    const controller = new AbortController();
    async function loadHistory() {
      setIsLoading(true);
      setLoadError(null);
      setAttendanceSummary(null);
      setLatestReportCard(null);
      setFeeSummary(null);
      try {
        const histRes = await api.students.getHistory(targetStudentId, controller.signal);
        if (controller.signal.aborted) return;
        const histData = histRes.data as { student?: StudentProfileSummary; enrollments?: EnrollmentItem[] };
        setStudent(histData?.student || null);
        const enrList = histData?.enrollments || [];
        setEnrollments(enrList);
        if (!isParent) {
          const activeSession =
            enrList.find((e) => e.status === 'active')?.academic_session_id ||
            enrList[0]?.academic_session_id ||
            '';
          setStudentSessionId((prev) =>
            prev && enrList.some((e) => e.academic_session_id === prev) ? prev : activeSession
          );
        }
        setHistoryLoadedFor(targetStudentId);
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setLoadError(err instanceof Error ? err.message : 'Unable to load student academic profile.');
          setIsLoading(false);
        }
      }
    }
    void loadHistory();
    return () => controller.abort();
  }, [targetStudentId, isParent, parentCtx.isLoadingChildren]);

  useEffect(() => {
    if (isParent && parentCtx.isLoadingChildren) return;
    if (!targetStudentId || historyLoadedFor !== targetStudentId) return;
    const gen = ++dataGenRef.current;
    const controller = new AbortController();

    async function loadStudentData() {
      setIsLoading(true);
      setLoadError(null);
      try {
        const activeSession = selectedSessionId || enrollments[0]?.academic_session_id || '';
        const [attRes, repRes, feeRes] = await Promise.allSettled([
          canReadAcademics
            ? api.attendance.getSummary(targetStudentId, activeSession || undefined, controller.signal)
            : Promise.resolve({ data: null }),
          canReadAcademics
            ? api.results.getReportCards(targetStudentId, activeSession || undefined, controller.signal)
            : Promise.resolve({ data: [] }),
          canReadFees
            ? api.fees.getStudentStatement(targetStudentId, activeSession || undefined, controller.signal)
            : Promise.resolve({ data: null }),
        ]);

        if (gen !== dataGenRef.current || controller.signal.aborted) return;

        if (attRes.status === 'fulfilled' && attRes.value.data) {
          setAttendanceSummary(attRes.value.data);
        } else {
          setAttendanceSummary(null);
        }
        if (repRes.status === 'fulfilled' && Array.isArray(repRes.value.data) && repRes.value.data.length > 0) {
          setLatestReportCard(repRes.value.data[0]);
        } else {
          setLatestReportCard(null);
        }
        if (feeRes.status === 'fulfilled' && feeRes.value.data?.summary) {
          setFeeSummary(feeRes.value.data.summary);
        } else {
          setFeeSummary(null);
        }

        const expectedCount = (canReadAcademics ? 2 : 0) + (canReadFees ? 1 : 0);
        const unexpectedFailures = [attRes, repRes, feeRes].filter(
          (r): r is PromiseRejectedResult =>
            r.status === 'rejected' &&
            (r.reason as { name?: string })?.name !== 'AbortError' &&
            (r.reason as { status?: number })?.status !== 403
        );
        if (expectedCount > 0 && unexpectedFailures.length === expectedCount) {
          const err = unexpectedFailures[0]?.reason;
          setLoadError(err instanceof Error ? err.message : 'Unable to load student academic records.');
        }
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError' || gen !== dataGenRef.current) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load student academic records.');
      } finally {
        if (gen === dataGenRef.current && !controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadStudentData();
    return () => controller.abort();
  }, [targetStudentId, selectedSessionId, historyLoadedFor, enrollments, isParent, parentCtx.isLoadingChildren, canReadAcademics, canReadFees]);

  const currentEnrollment =
    enrollments.find((e) => e.academic_session_id === selectedSessionId) || enrollments[0];

  const firstName = student?.first_name || student?.firstName || 'Student';
  const lastName = student?.last_name || student?.lastName || '';
  const admissionNo = student?.admission_number || student?.admissionNumber || '--';
  const dob = student?.date_of_birth || student?.dateOfBirth;

  return (
    <PortalLayout
      role={isParent ? 'parent' : 'student'}
      title={`Welcome, ${firstName}`}
      subtitle={`Admission No: ${admissionNo} • ${currentEnrollment ? `${currentEnrollment.class_name} (${currentEnrollment.section_name})` : 'Academic Workspace'}`}
    >
      {loadError && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Child & Session Context Selectors */}
      {((isParent && children.length > 0) || enrollments.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white px-5 py-3 rounded-2xl border border-slate-200">
          {isParent && children.length > 0 && (
            <div className="flex items-center gap-2 text-xs text-slate-600 font-semibold">
              <Users className="w-4 h-4 text-indigo-600" />
              <span>Child:</span>
              <select
                value={targetStudentId}
                onChange={(e) => parentCtx.setSelectedChildId(e.target.value)}
                aria-label="Select Child"
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-slate-50 text-slate-800"
              >
                {children.map((c) => (
                  <option key={c.studentId} value={c.studentId}>
                    {c.firstName} {c.lastName} ({c.admissionNumber || ''})
                  </option>
                ))}
              </select>
            </div>
          )}

          {enrollments.length > 0 && (
            <div className="flex items-center gap-2 text-xs text-slate-600 font-semibold ml-auto">
              <Layers className="w-4 h-4 text-indigo-600" />
              <span>Academic Session:</span>
              <select
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                aria-label="Select Academic Session"
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-slate-50 text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                {enrollments.map((enr) => (
                  <option key={enr.id} value={enr.academic_session_id}>
                    {enr.session_name} — {enr.class_name} ({enr.section_name})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Metrics Strip */}
      <div
        className={`grid grid-cols-1 gap-6 ${
          canReadAcademics && canReadFees
            ? 'sm:grid-cols-3'
            : canReadAcademics
            ? 'sm:grid-cols-2'
            : 'sm:grid-cols-1'
        }`}
      >
        {canReadAcademics && (
          <>
            <StatCard
              title="Attendance Record"
              value={
                isLoading
                  ? '...'
                  : loadError
                  ? 'Unavailable'
                  : attendanceSummary?.percentage !== null && attendanceSummary?.percentage !== undefined
                  ? `${attendanceSummary.percentage}%`
                  : 'No Logs'
              }
              description={
                attendanceSummary
                  ? `${attendanceSummary.presentDays} of ${attendanceSummary.totalDays} days attended`
                  : 'Attendance summary'
              }
              icon={<CalendarCheck className="w-5 h-5" />}
              color="emerald"
            />
            <StatCard
              title="Academic Performance"
              value={
                isLoading
                  ? '...'
                  : loadError
                  ? 'Unavailable'
                  : latestReportCard?.snapshot_json?.percentage !== undefined
                  ? `${latestReportCard.snapshot_json.percentage}%`
                  : 'Pending'
              }
              description={latestReportCard?.exam_name || 'Published exam assessment'}
              icon={<Award className="w-5 h-5" />}
              color="indigo"
            />
          </>
        )}
        {canReadFees && (
          <StatCard
            title="Fee Balance"
            value={
              isLoading
                ? '...'
                : loadError || !feeSummary
                ? 'Unavailable'
                : feeSummary.totalOutstandingPaise > 0
                ? formatCurrency(feeSummary.totalOutstandingPaise / 100)
                : 'All Paid'
            }
            description={
              feeSummary
                ? `Paid: ${formatCurrency(feeSummary.totalPaidPaise / 100)}`
                : 'Fee statement could not load'
            }
            icon={<CreditCard className="w-5 h-5" />}
            color={feeSummary && feeSummary.totalOutstandingPaise > 0 ? 'amber' : 'emerald'}
          />
        )}
      </div>

      {/* Profile & Quick Links Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-1 p-6 bg-white border-slate-200 space-y-4">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
            <div className="w-12 h-12 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-base">
              {firstName[0]}
            </div>
            <div>
              <h3 className="font-bold text-base text-slate-900 leading-tight">
                {firstName} {lastName}
              </h3>
              <p className="text-xs font-semibold text-indigo-600">
                {currentEnrollment ? `${currentEnrollment.class_name} — Sec ${currentEnrollment.section_name}` : '--'}
              </p>
            </div>
          </div>

          <div className="space-y-2 text-xs text-slate-600">
            <p><strong>Admission No:</strong> <span className="font-mono">{admissionNo}</span></p>
            <p><strong>Roll No:</strong> <span className="font-mono">{currentEnrollment?.roll_number || '--'}</span></p>
            <p><strong>Date of Birth:</strong> {dob ? formatDate(dob) : '--'}</p>
            <p><strong>Academic Session:</strong> {currentEnrollment?.session_name || '--'}</p>
            {enrollments.length > 1 && (
              <div className="pt-2 border-t border-slate-100 space-y-1">
                <span className="text-[11px] font-bold text-slate-500 uppercase block">Enrollment History</span>
                {enrollments.map((enr) => (
                  <div key={enr.id} className="flex items-center justify-between text-[11px]">
                    <span>{enr.session_name}: {enr.class_name}-{enr.section_name}</span>
                    <Badge variant={enr.status === 'active' ? 'success' : 'default'} className="text-[10px]">
                      {enr.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card className="lg:col-span-2 p-6 bg-white border-slate-200 flex flex-col justify-between">
          <div>
            <h3 className="font-bold text-slate-900 text-base mb-1">Academic Records & Services</h3>
            <p className="text-xs text-slate-500 mb-4">View your official attendance history, term report cards, and fee receipts.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {canReadAcademics && (
              <>
                <Link href={targetStudentId ? `/student/attendance?studentId=${targetStudentId}${selectedSessionId ? `&academicSessionId=${selectedSessionId}` : ''}` : '/student/attendance'} className="p-4 rounded-xl bg-slate-50 border border-slate-200 hover:border-indigo-300 transition-all block">
                  <CalendarCheck className="w-5 h-5 text-emerald-600 mb-2" />
                  <strong className="block text-xs text-slate-900 font-bold">Attendance Register</strong>
                  <span className="text-[11px] text-slate-500">Day-wise log &amp; summary</span>
                </Link>

                <Link href={targetStudentId ? `/student/results?studentId=${targetStudentId}${selectedSessionId ? `&academicSessionId=${selectedSessionId}` : ''}` : '/student/results'} className="p-4 rounded-xl bg-slate-50 border border-slate-200 hover:border-indigo-300 transition-all block">
                  <Award className="w-5 h-5 text-indigo-600 mb-2" />
                  <strong className="block text-xs text-slate-900 font-bold">Exam Results</strong>
                  <span className="text-[11px] text-slate-500">Published report cards</span>
                </Link>
              </>
            )}

            {canReadFees && (
              <Link href={targetStudentId ? `/student/fees?studentId=${targetStudentId}${selectedSessionId ? `&academicSessionId=${selectedSessionId}` : ''}` : '/student/fees'} className="p-4 rounded-xl bg-slate-50 border border-slate-200 hover:border-indigo-300 transition-all block">
                <CreditCard className="w-5 h-5 text-sky-600 mb-2" />
                <strong className="block text-xs text-slate-900 font-bold">Fees &amp; Receipts</strong>
                <span className="text-[11px] text-slate-500">Fee dues &amp; official receipts</span>
              </Link>
            )}

            {canReadAcademics && (
              <Link href={targetStudentId ? `/student/documents?studentId=${targetStudentId}${selectedSessionId ? `&academicSessionId=${selectedSessionId}` : ''}` : '/student/documents'} className="p-4 rounded-xl bg-slate-50 border border-slate-200 hover:border-indigo-300 transition-all block">
                <FileText className="w-5 h-5 text-violet-600 mb-2" />
                <strong className="block text-xs text-slate-900 font-bold">Document Vault</strong>
                <span className="text-[11px] text-slate-500">Verified permanent records</span>
              </Link>
            )}
          </div>
        </Card>
      </div>
    </PortalLayout>
  );
}
