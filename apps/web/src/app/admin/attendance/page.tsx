'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { CalendarCheck, Search, CheckCircle2, XCircle, Clock } from 'lucide-react';

export default function AdminAttendancePage() {
  const [attendanceRecords, setAttendanceRecords] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [isLoading, setIsLoading] = useState(true);

  const loadAttendance = async () => {
    setIsLoading(true);
    try {
      const [attRes, classRes] = await Promise.all([
        api.attendance.list({ date: selectedDate, classId: selectedClass || undefined }),
        api.classes.list(),
      ]);

      if (attRes.data) setAttendanceRecords(attRes.data);
      if (classRes.data) setClasses(classRes.data);
    } catch (err) {
      console.error('Failed to load attendance', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadAttendance();
  }, [selectedDate, selectedClass]);

  const presentCount = attendanceRecords.filter((r) => r.status === 'present').length;
  const absentCount = attendanceRecords.filter((r) => r.status === 'absent').length;
  const lateCount = attendanceRecords.filter((r) => r.status === 'late').length;

  return (
    <PortalLayout role="admin" title="School Attendance Monitor" subtitle="Daily & Class-wise Student Attendance Logs">
      {/* Date & Filter Controls */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
        <div className="flex items-center gap-3 w-full sm:w-auto">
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
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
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
                  <th className="px-6 py-3.5">Remarks</th>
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
                    <td className="px-6 py-4 text-slate-500">{att.remarks || '-'}</td>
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
