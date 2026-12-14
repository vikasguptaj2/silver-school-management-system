'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { useAuth } from '../../../hooks/useAuth';
import { useParentChild } from '../../../contexts/ParentChildContext';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { CalendarCheck, Users, Layers, AlertCircle } from 'lucide-react';

interface ChildItem {
  studentId: string;
  firstName: string;
  lastName: string;
  admissionNumber?: string;
}

interface EnrollmentOption {
  academic_session_id: string;
  session_name: string;
  class_name: string;
  section_name: string;
  status: string;
}

interface AttendanceRecordItem {
  id: string;
  attendance_date?: string;
  date?: string;
  status: string;
  remarks?: string | null;
}

interface AttendanceSummaryData {
  percentage: number | null;
  presentDays: number;
  absentDays: number;
  lateDays: number;
  records: AttendanceRecordItem[];
}

export default function StudentAttendancePage() {
  const { user } = useAuth();
  const isParent = user?.role === 'parent' || user?.activeRole === 'guardian';
  const parentCtx = useParentChild();
  const [studentSelfId, setStudentSelfId] = useState<string>('');
  const [enrollments, setEnrollments] = useState<EnrollmentOption[]>([]);
  const [historyLoadedFor, setHistoryLoadedFor] = useState<string>('');
  const [studentSessionId, setStudentSessionId] = useState<string>('');
  const [summary, setSummary] = useState<AttendanceSummaryData | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const children = parentCtx.children as ChildItem[];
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
    async function initIdentity() {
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
    void initIdentity();
    return () => controller.abort();
  }, [user, isParent]);

  useEffect(() => {
    if (isParent && parentCtx.isLoadingChildren) return;
    if (!selectedStudentId || !canReadAcademics) {
      const t = setTimeout(() => {
        setEnrollments([]);
        setHistoryLoadedFor('');
        setSummary(null);
        setErrorMsg(
          isParent && !canReadAcademics
            ? 'Attendance records are hidden under fees-only guardian access.'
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
      setSummary(null);
      try {
        const histRes = await api.students.getHistory(selectedStudentId, controller.signal);
        if (controller.signal.aborted) return;
        const enrList = ((histRes.data as { enrollments?: EnrollmentOption[] })?.enrollments || []) as EnrollmentOption[];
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
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load enrollment history.');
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
    async function loadAttendance() {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.attendance.getSummary(
          selectedStudentId,
          selectedSessionId || undefined,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setSummary(res.data || null);
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load student attendance records.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void loadAttendance();
    return () => controller.abort();
  }, [selectedStudentId, selectedSessionId, historyLoadedFor, canReadAcademics]);

  return (
    <PortalLayout
      role={isParent ? 'parent' : 'student'}
      title="Attendance Record"
      subtitle="Personal Day-wise Attendance Logs & Academic Session Summary"
    >
      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {(isParent && children.length > 0) || enrollments.length > 0 ? (
        <Card className="p-4 border-slate-200 flex flex-wrap items-center justify-between gap-4">
          {isParent && children.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <Users className="w-4 h-4 text-indigo-600" />
              <span className="font-bold text-slate-700">Child:</span>
              <select
                value={selectedStudentId}
                onChange={(e) => parentCtx.setSelectedChildId(e.target.value)}
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-slate-50 text-slate-900"
              >
                {children.map((c) => (
                  <option key={c.studentId} value={c.studentId}>
                    {c.firstName} {c.lastName} {c.admissionNumber ? `(${c.admissionNumber})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {enrollments.length > 0 && (
            <div className="flex items-center gap-2 text-xs ml-auto">
              <Layers className="w-4 h-4 text-indigo-600" />
              <span className="font-bold text-slate-700">Session:</span>
              <select
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-slate-50 text-slate-900"
              >
                {enrollments.map((enr) => (
                  <option key={enr.academic_session_id} value={enr.academic_session_id}>
                    {enr.session_name} ({enr.class_name}-{enr.section_name})
                  </option>
                ))}
              </select>
            </div>
          )}
        </Card>
      ) : null}
      {/* Attendance Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card className="p-4 bg-indigo-900 text-white text-center">
          <span className="text-xs text-indigo-200 font-semibold block uppercase">Percentage</span>
          <h3 className="text-3xl font-black text-white mt-1">
            {isLoading
              ? '...'
              : summary?.percentage !== null && summary?.percentage !== undefined
              ? `${summary.percentage}%`
              : 'No Logs'}
          </h3>
        </Card>

        <Card className="p-4 bg-emerald-50 border-emerald-200 text-center">
          <span className="text-xs text-emerald-600 font-semibold block uppercase">Days Present</span>
          <h3 className="text-3xl font-black text-emerald-800 mt-1">{summary?.presentDays || 0}</h3>
        </Card>

        <Card className="p-4 bg-rose-50 border-rose-200 text-center">
          <span className="text-xs text-rose-600 font-semibold block uppercase">Days Absent</span>
          <h3 className="text-3xl font-black text-rose-800 mt-1">{summary?.absentDays || 0}</h3>
        </Card>

        <Card className="p-4 bg-amber-50 border-amber-200 text-center">
          <span className="text-xs text-amber-600 font-semibold block uppercase">Late Days</span>
          <h3 className="text-3xl font-black text-amber-800 mt-1">{summary?.lateDays || 0}</h3>
        </Card>
      </div>

      {/* Day-wise Records Table */}
      <Card className="p-0 overflow-hidden">
        <CardHeader className="px-6 py-4 border-b border-slate-100">
          <CardTitle>Attendance Log History</CardTitle>
        </CardHeader>

        {isLoading ? (
          <div className="py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading attendance history...</p>
          </div>
        ) : !summary || summary.records?.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            <CalendarCheck className="w-10 h-10 mx-auto text-slate-300 mb-2" />
            <h4 className="font-bold text-slate-700">No attendance logs available</h4>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3.5">Date</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.records.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-6 py-3.5 font-bold text-slate-900 font-mono">
                      {formatDate(r.attendance_date || r.date)}
                    </td>
                    <td className="px-6 py-3.5">
                      <Badge
                        variant={
                          r.status === 'present'
                            ? 'success'
                            : r.status === 'absent'
                            ? 'danger'
                            : 'warning'
                        }
                        className="capitalize"
                      >
                        {r.status}
                      </Badge>
                    </td>
                    <td className="px-6 py-3.5 text-slate-500">{r.remarks || 'Recorded by teacher'}</td>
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
