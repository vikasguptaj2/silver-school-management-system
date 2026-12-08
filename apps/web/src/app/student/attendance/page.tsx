'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { CalendarCheck, CheckCircle2, XCircle, Clock } from 'lucide-react';

export default function StudentAttendancePage() {
  const [summary, setSummary] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function loadAttendance() {
      try {
        const meRes = await api.auth.me();
        if (meRes.data?.profile) {
          const res = await api.attendance.getSummary(meRes.data.profile.id);
          if (res.data) setSummary(res.data);
        }
      } catch (err) {
        console.error('Failed to load student attendance', err);
      } finally {
        setIsLoading(false);
      }
    }
    loadAttendance();
  }, []);

  return (
    <PortalLayout role="student" title="My Attendance Record" subtitle="Personal Day-wise Attendance Logs & Term Percentage">
      {/* Attendance Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card className="p-4 bg-indigo-900 text-white text-center">
          <span className="text-xs text-indigo-200 font-semibold block uppercase">Percentage</span>
          <h3 className="text-3xl font-black text-white mt-1">
            {isLoading ? '...' : (summary ? `${summary.percentage}%` : '0%')}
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
                {summary.records.map((r: any) => (
                  <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-6 py-3.5 font-bold text-slate-900 font-mono">
                      {formatDate(r.date)}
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
