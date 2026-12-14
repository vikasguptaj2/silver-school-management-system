'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { AdminWorkspaceTabs } from '../../../components/admin/AdminWorkspaceTabs';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Modal } from '../../../components/ui/Modal';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { CalendarCheck, CheckCircle2, XCircle, Clock, Lock, Unlock, Edit2, History, AlertCircle } from 'lucide-react';

type AttendanceStatus = 'present' | 'absent' | 'late' | 'leave' | 'half_day';

interface AdminAttendanceRecord {
  id: string;
  date: string;
  status: AttendanceStatus;
  isLocked?: boolean;
  remarks?: string | null;
  student?: {
    firstName?: string;
    lastName?: string;
    admissionNumber?: string;
    class?: { name?: string } | null;
  } | null;
}

interface AttendanceCorrectionItem {
  id: string;
  firstName?: string;
  lastName?: string;
  admissionNumber?: string;
  oldStatus: string;
  newStatus: string;
  reason: string;
  correctedByName?: string | null;
  correctedByEmail?: string | null;
  createdAt: string;
}

interface AttendanceClassOption {
  id: string;
  offeringId?: string | null;
  name: string;
}

function getTodayIstDate(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

export default function AdminAttendancePage() {
  const { selectedSessionId } = useAcademicSession();
  const [attendanceRecords, setAttendanceRecords] = useState<AdminAttendanceRecord[]>([]);
  const [corrections, setCorrections] = useState<AttendanceCorrectionItem[]>([]);
  const [classes, setClasses] = useState<AttendanceClassOption[]>([]);
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedDate, setSelectedDate] = useState(getTodayIstDate);
  const [isLoading, setIsLoading] = useState(true);
  const [isMutating, setIsMutating] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [correctionTarget, setCorrectionTarget] = useState<AdminAttendanceRecord | null>(null);
  const [newStatus, setNewStatus] = useState<AttendanceStatus>('present');
  const [newRemarks, setNewRemarks] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');

  const loadAttendance = useCallback(async () => {
    setIsLoading(true);
    try {
      const [attRes, corrRes, classRes] = await Promise.all([
        api.attendance.list({
          date: selectedDate,
          classId: selectedClass || undefined,
          academicSessionId: selectedSessionId || undefined,
        }),
        api.attendance.getCorrections({ date: selectedDate, limit: 30 }),
        api.classes.list(selectedSessionId || undefined),
      ]);

      if (attRes.data) setAttendanceRecords(attRes.data);
      if (corrRes.data) setCorrections(corrRes.data);
      if (classRes.data) {
        const seenIds = new Set<string>();
        const uniqueClasses = (classRes.data as AttendanceClassOption[]).filter((c) => {
          if (seenIds.has(c.id)) return false;
          seenIds.add(c.id);
          return true;
        });
        setClasses(uniqueClasses);
      }
    } catch (err) {
      console.error('Failed to load attendance', err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedDate, selectedClass, selectedSessionId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAttendance();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadAttendance]);

  const handleToggleDateLock = async (lockState: boolean) => {
    setIsMutating(true);
    setStatusMessage(null);
    try {
      const res = await api.attendance.toggleLock({
        date: selectedDate,
        isLocked: lockState,
        classId: selectedClass || undefined,
      });
      setStatusMessage({
        type: 'success',
        text: `${lockState ? 'Locked' : 'Unlocked'} ${res.data?.affectedCount ?? 0} attendance record(s) for ${formatDate(selectedDate)}.`,
      });
      await loadAttendance();
    } catch (err: unknown) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update lock state.',
      });
    } finally {
      setIsMutating(false);
    }
  };

  const openCorrectionModal = (att: AdminAttendanceRecord) => {
    setCorrectionTarget(att);
    setNewStatus(att.status || 'present');
    setNewRemarks(att.remarks || '');
    setCorrectionReason('');
  };

  const handleApplyCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctionTarget) return;
    setIsMutating(true);
    setStatusMessage(null);
    try {
      await api.attendance.applyCorrection({
        attendanceId: correctionTarget.id,
        newStatus,
        remarks: newRemarks.trim() || undefined,
        reason: correctionReason.trim(),
      });
      setStatusMessage({
        type: 'success',
        text: `Attendance updated for ${correctionTarget.student?.firstName || 'student'} with immutable audit log.`,
      });
      setCorrectionTarget(null);
      await loadAttendance();
    } catch (err: unknown) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Correction failed.',
      });
    } finally {
      setIsMutating(false);
    }
  };

  const presentCount = attendanceRecords.filter((r) => r.status === 'present').length;
  const absentCount = attendanceRecords.filter((r) => r.status === 'absent').length;
  const lateCount = attendanceRecords.filter((r) => r.status === 'late').length;

  return (
    <PortalLayout role="admin" title="School Attendance Monitor" subtitle="Daily & Class-wise Student Attendance Logs, Date Locking & Audited Corrections">
      <AdminWorkspaceTabs group="academics" />
      {statusMessage && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Date, Filter & Lock Controls */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
        <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
          <div className="w-44">
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
            />
          </div>
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 shadow-2xs"
          >
            <option value="">All Classes</option>
            {classes.map((c) => (
              <option key={c.offeringId || c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="outline"
            disabled={isMutating || attendanceRecords.length === 0}
            onClick={() => void handleToggleDateLock(true)}
            className="gap-1.5 text-xs cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5 text-amber-600" /> Lock Date
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isMutating || attendanceRecords.length === 0}
            onClick={() => void handleToggleDateLock(false)}
            className="gap-1.5 text-xs cursor-pointer"
          >
            <Unlock className="w-3.5 h-3.5 text-slate-600" /> Unlock Date
          </Button>
        </div>

        {/* Quick Stats Pill */}
        <div className="flex items-center gap-3 text-xs font-bold">
          <span className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> Present: {presentCount}
          </span>
          <span className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1.5">
            <XCircle className="w-3.5 h-3.5" /> Absent: {absentCount}
          </span>
          <span className="px-3 py-1.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" /> Late: {lateCount}
          </span>
        </div>
      </div>

      {/* Attendance Records Table */}
      <Card className="p-0 overflow-hidden">
        {isLoading ? (
          <div className="py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading attendance entries...</p>
          </div>
        ) : attendanceRecords.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            <CalendarCheck className="w-10 h-10 mx-auto text-slate-300 mb-2" />
            <h4 className="font-bold text-slate-700">No attendance entries recorded for this date</h4>
            <p className="text-xs text-slate-400 mt-1">Teachers can mark class attendance from the Teacher Portal.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3.5">Student Name</th>
                  <th className="px-6 py-3.5">Admission No</th>
                  <th className="px-6 py-3.5">Academic Class</th>
                  <th className="px-6 py-3.5">Date</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5">Lock</th>
                  <th className="px-6 py-3.5">Remarks</th>
                  <th className="px-6 py-3.5 text-right">Correction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attendanceRecords.map((att) => (
                  <tr key={att.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-6 py-4 font-bold text-slate-900">
                      {att.student?.firstName} {att.student?.lastName}
                    </td>
                    <td className="px-6 py-4 font-mono text-slate-500">
                      {att.student?.admissionNumber}
                    </td>
                    <td className="px-6 py-4 font-semibold text-slate-700">
                      {att.student?.class?.name || '--'}
                    </td>
                    <td className="px-6 py-4 text-slate-600">{formatDate(att.date)}</td>
                    <td className="px-6 py-4">
                      <Badge
                        variant={
                          att.status === 'present'
                            ? 'success'
                            : att.status === 'absent'
                            ? 'danger'
                            : 'warning'
                        }
                        className="capitalize"
                      >
                        {att.status}
                      </Badge>
                    </td>
                    <td className="px-6 py-4">
                      {att.isLocked ? (
                        <Badge variant="warning" className="gap-1">
                          <Lock className="w-3 h-3" /> Locked
                        </Badge>
                      ) : (
                        <Badge variant="default">Open</Badge>
                      )}
                    </td>
                    <td className="px-6 py-4 text-slate-500">{att.remarks || '-'}</td>
                    <td className="px-6 py-4 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openCorrectionModal(att)}
                        className="text-[11px] py-1 px-2.5 gap-1 cursor-pointer"
                      >
                        <Edit2 className="w-3 h-3" /> Correct
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Immutable Correction History Log */}
      <Card className="p-0 overflow-hidden">
        <CardHeader className="px-6 py-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <History className="w-4 h-4 text-indigo-600" /> Attendance Correction Audit Trail ({corrections.length})
          </CardTitle>
        </CardHeader>
        {corrections.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No post-mark attendance corrections recorded for {formatDate(selectedDate)}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold uppercase text-[10px] border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3">Student</th>
                  <th className="px-6 py-3">Change</th>
                  <th className="px-6 py-3">Audit Reason</th>
                  <th className="px-6 py-3">Corrected By</th>
                  <th className="px-6 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {corrections.map((c) => (
                  <tr key={c.id}>
                    <td className="px-6 py-3 font-semibold text-slate-900">
                      {c.firstName} {c.lastName} <span className="font-mono text-slate-400">({c.admissionNumber})</span>
                    </td>
                    <td className="px-6 py-3 font-mono">
                      <span className="text-rose-600">{c.oldStatus}</span> → <span className="text-emerald-700 font-bold">{c.newStatus}</span>
                    </td>
                    <td className="px-6 py-3 text-slate-700">{c.reason}</td>
                    <td className="px-6 py-3 text-slate-600">{c.correctedByName || c.correctedByEmail || '--'}</td>
                    <td className="px-6 py-3 font-mono text-slate-500">{formatDate(c.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Admin Attendance Correction Modal */}
      <Modal
        isOpen={Boolean(correctionTarget)}
        onClose={() => setCorrectionTarget(null)}
        title={`Audited Attendance Correction — ${correctionTarget?.student?.firstName || ''}`}
        maxWidth="sm"
      >
        {correctionTarget && (
          <form onSubmit={handleApplyCorrection} className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="font-bold text-slate-900">
                {correctionTarget.student?.firstName} {correctionTarget.student?.lastName} ({correctionTarget.student?.admissionNumber})
              </p>
              <p className="text-slate-500 mt-0.5">
                Date: {formatDate(correctionTarget.date)} • Current Status:{' '}
                <strong className="uppercase">{correctionTarget.status}</strong>
              </p>
            </div>
            <Select
              label="Corrected Attendance Status"
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value as 'present' | 'absent' | 'late' | 'leave' | 'half_day')}
              options={[
                { value: 'present', label: 'Present' },
                { value: 'absent', label: 'Absent' },
                { value: 'late', label: 'Late' },
                { value: 'leave', label: 'Approved Leave' },
                { value: 'half_day', label: 'Half Day' },
              ]}
            />
            <Input
              label="Remarks (Optional)"
              value={newRemarks}
              onChange={(e) => setNewRemarks(e.target.value)}
              placeholder="Medical note, bus delay, etc."
            />
            <Input
              label="Mandatory Audit Reason (min 5 chars)"
              required
              value={correctionReason}
              onChange={(e) => setCorrectionReason(e.target.value)}
              placeholder="Parent application received after lock..."
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setCorrectionTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={isMutating}>
                Save Audited Correction
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </PortalLayout>
  );
}
