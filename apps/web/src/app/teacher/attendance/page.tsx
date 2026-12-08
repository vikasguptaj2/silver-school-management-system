'use client';

import React, { useEffect, useRef, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { api } from '../../../lib/api';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { AcademicContextHeader } from '../../../components/academic/AcademicContextHeader';
import { CheckCircle2, Save, CalendarCheck, AlertCircle, Layers } from 'lucide-react';

type AttendanceStatus = 'present' | 'absent' | 'late' | 'half_day';

interface TeacherAllocation {
  id: string;
  academicSessionId?: string;
  sectionId?: string;
  classId?: string;
  class?: { id?: string; name?: string; stream?: string } | null;
  subject?: { id?: string; name?: string; code?: string } | null;
}

interface AcademicSessionItem {
  id: string;
  name?: string;
  isCurrent?: boolean;
}

interface AttendanceRosterStudent {
  id: string;
  enrollmentId?: string;
  studentId?: string;
  rollNumber?: string | null;
  firstName?: string;
  lastName?: string;
  admissionNumber?: string;
  status?: string;
}

export default function TeacherAttendancePage() {
  const { selectedSessionId, selectedSession, isReadOnlySession, ensureSessionsLoaded } = useAcademicSession();
  const [allAllocations, setAllAllocations] = useState<TeacherAllocation[]>([]);
  const [selectedAllocIndex, setSelectedAllocIndex] = useState<number>(0);
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [students, setStudents] = useState<AttendanceRosterStudent[]>([]);
  const [session, setSession] = useState<AcademicSessionItem | null>(null);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, 'present' | 'absent' | 'late' | 'half_day'>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const rosterGenRef = useRef(0);

  useEffect(() => {
    void ensureSessionsLoaded();
  }, [ensureSessionsLoaded]);

  // 1. Load teacher's assigned classes from auth/me profile
  useEffect(() => {
    const controller = new AbortController();
    async function loadTeacherAllocations() {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const [meRes, sessRes] = await Promise.all([
          api.auth.me(controller.signal),
          api.classes.getSessions(controller.signal),
        ]);
        if (controller.signal.aborted) return;

        if (meRes.data?.profile?.allocations) {
          const allocs = meRes.data.profile.allocations;
          setAllAllocations(allocs);
        }

        if (sessRes.data) {
          const current = sessRes.data.find((s: AcademicSessionItem) => Boolean(s.isCurrent)) || sessRes.data[0];
          setSession(current);
        }
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load assigned classes.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void loadTeacherAllocations();
    return () => controller.abort();
  }, []);

  const allocations = selectedSessionId
    ? allAllocations.filter((a) => a.academicSessionId === selectedSessionId)
    : allAllocations;
  const safeAllocIndex = selectedAllocIndex < allocations.length ? selectedAllocIndex : 0;
  const currentAlloc = allocations[safeAllocIndex] || null;
  const isReadOnly = isReadOnlySession || (selectedSession ? selectedSession.status !== 'active' : false);

  // 2. Load students and existing attendance when assigned class or date changes
  useEffect(() => {
    if (!currentAlloc) return;
    const gen = ++rosterGenRef.current;
    const controller = new AbortController();

    async function loadClassAttendance() {
      setIsLoading(true);
      setSuccessMsg(null);
      setErrorMsg(null);

      try {
        const targetSessionId = currentAlloc.academicSessionId || selectedSessionId || session?.id;
        if (!targetSessionId || !currentAlloc.sectionId) {
          setStudents([]);
          return;
        }
        const attRes = await api.attendance.getRoster(
          targetSessionId,
          currentAlloc.sectionId,
          selectedDate,
          controller.signal
        );
        if (gen !== rosterGenRef.current || controller.signal.aborted) return;
        const rosterList = attRes.data || [];
        setStudents(rosterList);

        const existingMap: Record<string, AttendanceStatus> = {};
        rosterList.forEach((row: AttendanceRosterStudent) => {
          const rowKey = row.enrollmentId || row.studentId || row.id;
          if (
            row.status === 'present' ||
            row.status === 'absent' ||
            row.status === 'late' ||
            row.status === 'half_day'
          ) {
            existingMap[rowKey] = row.status;
          }
        });
        setAttendanceMap(existingMap);
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError' && gen === rosterGenRef.current) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load class attendance roster.');
        }
      } finally {
        if (gen === rosterGenRef.current && !controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadClassAttendance();
    return () => controller.abort();
  }, [currentAlloc?.academicSessionId, currentAlloc?.sectionId, selectedDate, selectedSessionId, session?.id, currentAlloc]);

  const handleStatusChange = (studentId: string, status: 'present' | 'absent' | 'late' | 'half_day') => {
    if (isReadOnly) return;
    setAttendanceMap((prev) => ({
      ...prev,
      [studentId]: status,
    }));
  };

  const handleMarkAll = (status: 'present' | 'absent') => {
    if (isReadOnly) return;
    const updated: Record<string, 'present' | 'absent' | 'late' | 'half_day'> = {};
    students.forEach((s) => {
      updated[s.enrollmentId || s.studentId || s.id] = status;
    });
    setAttendanceMap(updated);
  };

  const handleSaveAttendance = async () => {
    const activeSessId = currentAlloc?.academicSessionId || selectedSessionId || session?.id;
    if (!currentAlloc || !activeSessId || isReadOnly) return;
    setIsSaving(true);
    setSuccessMsg(null);
    setErrorMsg(null);

    try {
      const records = students.map((s) => {
        const key = s.enrollmentId || s.studentId || s.id;
        return {
          enrollmentId: s.enrollmentId,
          studentId: s.studentId || s.id,
          status: attendanceMap[key] || 'present',
        };
      });

      await api.attendance.bulkMark({
        academicSessionId: activeSessId,
        sectionId: currentAlloc.sectionId,
        date: selectedDate,
        records,
      });

      setSuccessMsg(`Attendance for ${currentAlloc.class?.name} (${selectedDate}) recorded successfully!`);
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record attendance');
    } finally {
      setIsSaving(false);
    }
  };

  const visibleStudents = currentAlloc ? students : [];
  const visibleAttendanceMap = currentAlloc ? attendanceMap : {};

  // Metrics
  const totalCount = visibleStudents.length;
  const presentCount = Object.values(visibleAttendanceMap).filter((s) => s === 'present').length;
  const absentCount = Object.values(visibleAttendanceMap).filter((s) => s === 'absent').length;

  return (
    <PortalLayout
      role="teacher"
      title="Daily Attendance Register"
      subtitle={`Record & Review Class Attendance — ${selectedSession?.name || 'Academic Session'}`}
    >
      <AcademicContextHeader />
      {/* Notifications */}
      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2 shadow-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2 shadow-xs">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Class Selection & Date Strip */}
      <Card className="p-5 border-slate-200">
        {allocations.length === 0 ? (
          <div className="py-6 text-center text-slate-500 space-y-2">
            <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
            <h4 className="font-bold text-sm text-slate-800">No Assigned Classes Found</h4>
            <p className="text-xs text-slate-400">
              Only classes assigned to you by the School Administration will appear here for attendance recording.
            </p>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1">
              {/* Assigned Class Dropdown */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-indigo-600" />
                  Your Assigned Class
                </label>
                <select
                  value={safeAllocIndex}
                  onChange={(e) => setSelectedAllocIndex(Number(e.target.value))}
                  className="w-full text-xs font-semibold border border-slate-200 rounded-xl px-3 py-2.5 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-slate-900"
                >
                  {allocations.map((alloc, idx) => (
                    <option key={alloc.id} value={idx}>
                      {alloc.class?.name} ({alloc.subject?.name || 'Class Teacher'})
                    </option>
                  ))}
                </select>
              </div>

              {/* Date Selector */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <CalendarCheck className="w-3.5 h-3.5 text-indigo-600" />
                  Attendance Date
                </label>
                <Input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="py-2 text-xs"
                />
              </div>
            </div>

            {/* Attendance Quick Stats */}
            <div className="flex items-center gap-3 pt-2 lg:pt-0">
              <div className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-center">
                <span className="text-[10px] text-slate-400 font-bold block uppercase">Total</span>
                <span className="text-sm font-black text-slate-900 font-mono">{totalCount}</span>
              </div>
              <div className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-center">
                <span className="text-[10px] text-emerald-600 font-bold block uppercase">Present</span>
                <span className="text-sm font-black text-emerald-700 font-mono">{presentCount}</span>
              </div>
              <div className="px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-center">
                <span className="text-[10px] text-rose-600 font-bold block uppercase">Absent</span>
                <span className="text-sm font-black text-rose-700 font-mono">{absentCount}</span>
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* Student List Table & Actions */}
      {currentAlloc && (
        <Card className="border-slate-200">
          <div className="p-4 bg-slate-50 border-b border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-700">Quick Mark:</span>
              <button
                onClick={() => handleMarkAll('present')}
                disabled={isReadOnly}
                className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-xs font-bold hover:bg-emerald-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                All Present
              </button>
              <button
                onClick={() => handleMarkAll('absent')}
                disabled={isReadOnly}
                className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 text-xs font-bold hover:bg-rose-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                All Absent
              </button>
            </div>

            <Button
              onClick={handleSaveAttendance}
              disabled={isReadOnly}
              isLoading={isSaving}
              className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs disabled:opacity-50"
            >
              <Save className="w-4 h-4" /> {isReadOnly ? 'Read-Only Session' : 'Save Attendance'}
            </Button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/75 text-slate-500 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">Roll No</th>
                  <th className="py-3 px-4">Student Name</th>
                  <th className="py-3 px-4">Admission No</th>
                  <th className="py-3 px-4 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isLoading ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-slate-400">
                      <div className="w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                      Loading students for {currentAlloc.class?.name}...
                    </td>
                  </tr>
                ) : visibleStudents.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-slate-400">
                      No enrolled students found in this class.
                    </td>
                  </tr>
                ) : (
                  visibleStudents.map((student) => {
                    const rowKey = student.enrollmentId || student.studentId || student.id;
                    const status = visibleAttendanceMap[rowKey];
                    return (
                      <tr key={rowKey} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3.5 px-4 font-mono font-bold text-slate-900">
                          {student.rollNumber || '--'}
                        </td>
                        <td className="py-3.5 px-4 font-bold text-slate-900">
                          {student.firstName} {student.lastName}
                          {!status && <span className="ml-2 text-[10px] font-semibold text-amber-600">(Unmarked)</span>}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-500">
                          {student.admissionNumber}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleStatusChange(rowKey, 'present')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                status === 'present'
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              Present
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStatusChange(rowKey, 'absent')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                status === 'absent'
                                  ? 'bg-rose-600 text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              Absent
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStatusChange(rowKey, 'late')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                status === 'late'
                                  ? 'bg-amber-600 text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              Late
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStatusChange(rowKey, 'half_day')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                status === 'half_day'
                                  ? 'bg-purple-600 text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              Half Day
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </PortalLayout>
  );
}
