'use client';

import React, { useEffect, useRef, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Badge } from '../../../components/ui/Badge';
import { api } from '../../../lib/api';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { CheckCircle2, Save, CalendarCheck, AlertCircle, Layers, Lock } from 'lucide-react';

type AttendanceStatus = 'present' | 'absent' | 'late' | 'leave' | 'half_day';

function getTodayIstDate(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

interface TeacherAllocation {
  id: string;
  academicSessionId?: string;
  sectionId?: string;
  classId?: string;
  assignmentType?: string;
  class?: { id?: string; name?: string; stream?: string } | null;
  subject?: { id?: string; name?: string; code?: string } | null;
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
  isLocked?: boolean;
}

export default function TeacherAttendancePage() {
  const { sessions, selectedSessionId, selectedSession, isReadOnlySession, isLoadingSessions, ensureSessionsLoaded } = useAcademicSession();
  const [allAllocations, setAllAllocations] = useState<TeacherAllocation[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('sectionId') || '';
    }
    return '';
  });
  const [selectedDate, setSelectedDate] = useState(getTodayIstDate);
  const [students, setStudents] = useState<AttendanceRosterStudent[]>([]);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, AttendanceStatus>>({});
  const [correctionReason, setCorrectionReason] = useState('');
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
        const meRes = await api.auth.me(controller.signal);
        if (controller.signal.aborted) return;

        if (meRes.data?.profile?.allocations) {
          setAllAllocations(meRes.data.profile.allocations);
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

  const rawSessionAllocs = selectedSessionId
    ? allAllocations.filter((a) => a.academicSessionId === selectedSessionId)
    : allAllocations;

  // Deduplicate dropdown options by sectionId so teachers teaching multiple subjects in one section do not see duplicate rows
  const sectionOptions = Array.from(
    rawSessionAllocs.reduce((acc, a) => {
      if (!a.sectionId) return acc;
      const existing = acc.get(a.sectionId);
      const roleLabel = a.assignmentType === 'class_teacher' ? 'Class Teacher' : a.subject?.name || 'Assigned';
      if (!existing) {
        acc.set(a.sectionId, {
          ...a,
          labels: [roleLabel],
        });
      } else if (!existing.labels.includes(roleLabel)) {
        existing.labels.push(roleLabel);
      }
      return acc;
    }, new Map<string, TeacherAllocation & { labels: string[] }>()).values()
  );

  const currentAlloc =
    sectionOptions.find((a) => a.sectionId === selectedSectionId) || sectionOptions[0] || null;
  const activeSectionId = currentAlloc?.sectionId || '';
  const isReadOnly = isReadOnlySession || (selectedSession ? selectedSession.status !== 'active' : false);
  const hasExistingRecords = students.some((s) => s.status && s.status !== 'unmarked');

  // 2. Load students and existing attendance when assigned section or date changes
  useEffect(() => {
    if (isLoadingSessions || (!selectedSessionId && sessions.length > 0)) return;
    if (!currentAlloc || !activeSectionId) {
      const t = setTimeout(() => {
        setStudents([]);
        setAttendanceMap({});
      }, 0);
      return () => clearTimeout(t);
    }
    const gen = ++rosterGenRef.current;
    const controller = new AbortController();

    async function loadClassAttendance() {
      setIsLoading(true);
      setSuccessMsg(null);
      setErrorMsg(null);

      try {
        const targetSessionId = currentAlloc?.academicSessionId || selectedSessionId;
        if (!targetSessionId || !activeSectionId) {
          setStudents([]);
          setAttendanceMap({});
          return;
        }
        const attRes = await api.attendance.getRoster(
          targetSessionId,
          activeSectionId,
          selectedDate,
          controller.signal
        );
        if (gen !== rosterGenRef.current || controller.signal.aborted) return;
        const rosterList = (attRes.data || []) as AttendanceRosterStudent[];
        setStudents(rosterList);

        const existingMap: Record<string, AttendanceStatus> = {};
        rosterList.forEach((row) => {
          const rowKey = row.enrollmentId || row.studentId || row.id;
          if (
            row.status === 'present' ||
            row.status === 'absent' ||
            row.status === 'late' ||
            row.status === 'leave' ||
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
  }, [currentAlloc, activeSectionId, selectedDate, selectedSessionId, isLoadingSessions, sessions.length]);

  const handleStatusChange = (studentId: string, status: AttendanceStatus) => {
    if (isReadOnly) return;
    const targetRow = students.find((s) => (s.enrollmentId || s.studentId || s.id) === studentId);
    if (targetRow?.isLocked) return;
    setAttendanceMap((prev) => ({
      ...prev,
      [studentId]: status,
    }));
  };

  const handleMarkAll = (status: 'present' | 'absent') => {
    if (isReadOnly) return;
    setAttendanceMap((prev) => {
      const updated = { ...prev };
      students.forEach((s) => {
        if (s.isLocked) return;
        updated[s.enrollmentId || s.studentId || s.id] = status;
      });
      return updated;
    });
  };

  const handleSaveAttendance = async () => {
    const activeSessId = currentAlloc?.academicSessionId || selectedSessionId;
    if (!currentAlloc || !activeSessId || isReadOnly || students.length === 0) return;
    setIsSaving(true);
    setSuccessMsg(null);
    setErrorMsg(null);

    try {
      const editableStudents = students.filter((s) => !s.isLocked);
      if (editableStudents.length === 0) {
        setErrorMsg('All attendance entries on this date are locked by school administration.');
        return;
      }

      const records = editableStudents.map((s) => {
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
        correctionReason: correctionReason.trim() || undefined,
        records,
      });

      // Reflect saved status cleanly in UI immediately
      setAttendanceMap((prev) => {
        const next = { ...prev };
        for (const s of editableStudents) {
          const key = s.enrollmentId || s.studentId || s.id;
          next[key] = next[key] || 'present';
        }
        return next;
      });
      setStudents((prev) =>
        prev.map((s) => {
          if (s.isLocked) return s;
          const key = s.enrollmentId || s.studentId || s.id;
          return { ...s, status: attendanceMap[key] || 'present' };
        })
      );
      setCorrectionReason('');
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
        {sectionOptions.length === 0 ? (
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
              {/* Assigned Class Section Dropdown */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-indigo-600" />
                  Your Assigned Section
                </label>
                <select
                  value={activeSectionId}
                  onChange={(e) => setSelectedSectionId(e.target.value)}
                  className="w-full text-xs font-semibold border border-slate-200 rounded-xl px-3 py-2.5 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-slate-900"
                >
                  {sectionOptions.map((alloc) => (
                    <option key={alloc.sectionId} value={alloc.sectionId}>
                      {alloc.class?.name} ({alloc.labels.join(', ')})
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

            <div className="flex flex-wrap items-center gap-2">
              {hasExistingRecords && !isReadOnly && (
                <input
                  type="text"
                  placeholder="Optional correction reason..."
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs w-56"
                />
              )}
              <Button
                onClick={handleSaveAttendance}
                disabled={isReadOnly || visibleStudents.length === 0}
                isLoading={isSaving}
                className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs disabled:opacity-50"
              >
                <Save className="w-4 h-4" /> {isReadOnly ? 'Read-Only Session' : 'Save Attendance'}
              </Button>
            </div>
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
                          {student.isLocked && (
                            <Badge variant="warning" className="ml-2 text-[10px] inline-flex items-center gap-1">
                              <Lock className="w-2.5 h-2.5" /> Locked
                            </Badge>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-500">
                          {student.admissionNumber}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap items-center justify-center gap-1.5">
                            <button
                              type="button"
                              disabled={isReadOnly || Boolean(student.isLocked)}
                              onClick={() => handleStatusChange(rowKey, 'present')}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                                status === 'present'
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              Present
                            </button>
                            <button
                              type="button"
                              disabled={isReadOnly || Boolean(student.isLocked)}
                              onClick={() => handleStatusChange(rowKey, 'absent')}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                                status === 'absent'
                                  ? 'bg-rose-600 text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              Absent
                            </button>
                            <button
                              type="button"
                              disabled={isReadOnly || Boolean(student.isLocked)}
                              onClick={() => handleStatusChange(rowKey, 'late')}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                                status === 'late'
                                  ? 'bg-amber-600 text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              Late
                            </button>
                            <button
                              type="button"
                              disabled={isReadOnly || Boolean(student.isLocked)}
                              onClick={() => handleStatusChange(rowKey, 'leave')}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                                status === 'leave'
                                  ? 'bg-sky-600 text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              Leave
                            </button>
                            <button
                              type="button"
                              disabled={isReadOnly || Boolean(student.isLocked)}
                              onClick={() => handleStatusChange(rowKey, 'half_day')}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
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
