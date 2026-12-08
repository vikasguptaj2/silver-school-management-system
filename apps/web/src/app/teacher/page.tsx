'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../components/layouts/PortalLayout';
import { StatCard } from '../../components/ui/StatCard';
import { Card, CardHeader, CardTitle } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { api } from '../../lib/api';
import { BookOpen, CalendarCheck, Users, Layers, AlertCircle } from 'lucide-react';

interface TeacherAllocation {
  id: string;
  academicSessionId?: string;
  sectionId?: string;
  classId: string;
  class?: { id?: string; name?: string; stream?: string } | null;
  subject?: { id?: string; name?: string; code?: string } | null;
}

interface TeacherProfileData {
  id?: string;
  firstName?: string;
  lastName?: string;
  employeeCode?: string;
  specialization?: string;
  allocations?: TeacherAllocation[];
}

export default function TeacherDashboardPage() {
  const [profile, setProfile] = useState<TeacherProfileData | null>(null);
  const [allocations, setAllocations] = useState<TeacherAllocation[]>([]);
  const [studentsCount, setStudentsCount] = useState(0);
  const [todayAttendanceStatus, setTodayAttendanceStatus] = useState<'Marked' | 'Pending'>('Pending');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function loadTeacherData() {
      try {
        const [meRes, stuRes] = await Promise.all([
          api.auth.me(),
          api.students.list({ limit: 100 }),
        ]);

        if (meRes.data?.profile) {
          const prof = meRes.data.profile;
          setProfile(prof);
          const allocs = prof.allocations || [];
          setAllocations(allocs);

          // Calculate unique students taught
          if (stuRes.data) {
            setStudentsCount(stuRes.data.length);
          }

          // Check if today's attendance has been marked for any assigned class section
          if (allocs.length > 0 && allocs[0].academicSessionId && allocs[0].sectionId) {
            const today = new Date().toISOString().split('T')[0];
            const attRes = await api.attendance.getRoster(
              allocs[0].academicSessionId,
              allocs[0].sectionId,
              today
            );
            const rosterRows = Array.isArray(attRes.data) ? attRes.data : [];
            if (rosterRows.some((row: { status?: string }) => row.status && row.status !== 'unmarked')) {
              setTodayAttendanceStatus('Marked');
            } else {
              setTodayAttendanceStatus('Pending');
            }
          }
        }
      } catch (err: unknown) {
        const apiErr = err as { status?: number; message?: string };
        if (apiErr?.status !== 403 && apiErr?.status !== 401) {
          console.warn('Teacher profile unavailable:', apiErr?.message);
        }
      } finally {
        setIsLoading(false);
      }
    }
    loadTeacherData();
  }, []);

  return (
    <PortalLayout
      role="teacher"
      title={`Welcome, ${profile?.firstName || 'Faculty Member'}`}
      subtitle={`Employee Code: ${profile?.employeeCode || 'Assigned Faculty'} • ${profile?.specialization || 'Academic Faculty'}`}
    >
      {/* Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
        <StatCard
          title="Assigned Classes"
          value={isLoading ? '...' : allocations.length}
          description="Active teaching allocations"
          icon={<BookOpen className="w-5 h-5" />}
          color="indigo"
        />
        <StatCard
          title="Total Students Taught"
          value={isLoading ? '...' : studentsCount}
          description="In your assigned classes"
          icon={<Users className="w-5 h-5" />}
          color="sky"
        />
        <StatCard
          title="Today's Attendance"
          value={isLoading ? '...' : todayAttendanceStatus}
          description={todayAttendanceStatus === 'Marked' ? 'Recorded for today' : 'Pending class marking'}
          icon={<CalendarCheck className="w-5 h-5" />}
          color={todayAttendanceStatus === 'Marked' ? 'emerald' : 'amber'}
        />
      </div>

      {/* Dynamic Assigned Classes Cards */}
      <Card className="border-slate-200">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Layers className="w-4 h-4 text-indigo-600" />
            My Assigned Classes & Teaching Schedule
          </CardTitle>
          <span className="text-xs text-slate-500 font-semibold">
            {allocations.length} Class Assignment{allocations.length === 1 ? '' : 's'}
          </span>
        </CardHeader>

        {isLoading ? (
          <div className="py-12 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading assignments...</p>
          </div>
        ) : allocations.length === 0 ? (
          <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-500 space-y-2">
            <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
            <h4 className="font-bold text-slate-800 text-sm">No Classes Assigned Yet</h4>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              You do not have any active class allocations. Please contact the school administration to have classes and subjects assigned to your profile.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {allocations.map((alloc) => (
              <div
                key={alloc.id}
                className="p-5 rounded-2xl bg-white border border-slate-200 hover:border-indigo-300 hover:shadow-md transition-all space-y-3 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-bold text-slate-900 text-sm">
                        {alloc.class?.name}
                      </h4>
                      <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                        Stream: {alloc.class?.stream || 'General'}
                      </p>
                    </div>
                    <Badge variant="info" className="text-[10px]">
                      {alloc.subject?.name || 'Class Teacher'}
                    </Badge>
                  </div>

                  <p className="text-xs text-slate-500 mt-2">
                    Subject Code: <span className="font-mono font-semibold text-slate-700">{alloc.subject?.code || 'N/A'}</span>
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center gap-2">
                  <Link href="/teacher/attendance" className="flex-1">
                    <Button size="sm" variant="outline" className="w-full text-xs py-1">
                      Attendance
                    </Button>
                  </Link>
                  <Link href="/teacher/results" className="flex-1">
                    <Button size="sm" className="w-full text-xs py-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                      Enter Marks
                    </Button>
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </PortalLayout>
  );
}
