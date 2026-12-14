'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../components/layouts/PortalLayout';
import { StatCard } from '../../components/ui/StatCard';
import { Card, CardHeader, CardTitle } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Modal } from '../../components/ui/Modal';
import { useAuth } from '../../hooks/useAuth';
import { useAcademicSession } from '../../hooks/useAcademicSession';
import { useSiteConfig } from '../../hooks/useSiteConfig';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import {
  Users,
  BookOpen,
  CalendarCheck,
  Award,
  Bell,
  Clock,
  CheckCircle2,
  AlertCircle,
  Calendar,
  ArrowRight,
  Layers,
} from 'lucide-react';

interface TeacherDashboardData {
  session?: { id: string; name: string; status: string } | null;
  schoolDate: string;
  assignedClassesCount: number;
  assignedStudentsCount: number;
  attendancePendingSectionsCount: number;
  sectionAttendanceToday: {
    sectionId: string;
    classOfferingId: string;
    className: string;
    streamName?: string | null;
    sectionName: string;
    enrolledCount: number;
    markedTodayCount: number;
    isCompleted: boolean;
    isPending: boolean;
  }[];
  todayTimetableSlots: {
    id: string;
    periodName: string;
    startTime: string;
    endTime: string;
    className: string;
    sectionName: string;
    subjectName?: string | null;
    roomLabel?: string | null;
  }[];
  pendingExamSubjects: {
    examSubjectId: string;
    examId: string;
    examName: string;
    examStatus: string;
    className: string;
    subjectName: string;
    targetStudentsCount: number;
    pendingMarksCount: number;
  }[];
  homeworkSummary: {
    totalCount: number;
    recent: {
      id: string;
      title: string;
      dueDate: string;
      subjectName: string;
      className: string;
      sectionName: string;
      submissionCount: number;
    }[];
  };
  recentNotices: {
    id: string;
    title: string;
    content: string;
    category: string;
    publishDate: string;
    isImportant?: boolean;
    attachmentAssetId?: string | null;
    attachmentUrl?: string | null;
  }[];
}

export default function TeacherDashboardPage() {
  const { user } = useAuth();
  const siteConfig = useSiteConfig();
  const { sessions, selectedSessionId, selectedSession, isLoadingSessions, ensureSessionsLoaded } = useAcademicSession();
  const [dashboard, setDashboard] = useState<TeacherDashboardData | null>(null);
  const [selectedNotice, setSelectedNotice] = useState<TeacherDashboardData['recentNotices'][number] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    void ensureSessionsLoaded();
  }, [ensureSessionsLoaded]);

  useEffect(() => {
    if (isLoadingSessions || (!selectedSessionId && sessions.length > 0)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const res = await api.teachers.getDashboard(selectedSessionId || undefined, controller.signal);
        if (!controller.signal.aborted && res.data) {
          setDashboard(res.data as TeacherDashboardData);
        }
      } catch (err: unknown) {
        if (!controller.signal.aborted && (err as Error)?.name !== 'AbortError') {
          setLoadError(err instanceof Error ? err.message : 'Unable to load faculty dashboard.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [selectedSessionId, isLoadingSessions, sessions.length]);

  const greetingName = user?.fullName || user?.email?.split('@')[0] || 'Faculty Member';

  const handleOpenNoticeAttachment = async (notice: NonNullable<typeof selectedNotice>) => {
    try {
      if (notice.attachmentAssetId) {
        const res = await api.media.getAccessUrl(notice.attachmentAssetId, { download: true });
        if (res.data?.url) window.open(res.data.url, '_blank', 'noreferrer');
      } else if (notice.attachmentUrl) {
        window.open(notice.attachmentUrl, '_blank', 'noreferrer');
      }
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Unable to open notice attachment.');
    }
  };

  return (
    <PortalLayout
      role="teacher"
      title={`Welcome, ${greetingName}`}
      subtitle={`${siteConfig.shortName || siteConfig.name} — Faculty Daily Workspace (${selectedSession?.name || dashboard?.session?.name || 'Active Session'})`}
    >
      {loadError && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Daily Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
        <div className="text-xs">
          <span className="font-bold text-slate-900">Daily Academic Controls</span>
          <span className="text-slate-500 ml-2">
            School Date: {dashboard?.schoolDate ? formatDate(dashboard.schoolDate) : 'Today'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/teacher/attendance">
            <Button size="sm" className="gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer">
              <CalendarCheck className="w-3.5 h-3.5" /> Mark Attendance
            </Button>
          </Link>
          <Link href="/teacher/results">
            <Button size="sm" variant="outline" className="gap-1.5 text-xs cursor-pointer">
              <Award className="w-3.5 h-3.5 text-indigo-600" /> Enter Exam Marks
            </Button>
          </Link>
          <Link href="/teacher/academics-ops">
            <Button size="sm" variant="outline" className="gap-1.5 text-xs cursor-pointer">
              <Layers className="w-3.5 h-3.5 text-sky-600" /> Timetable &amp; Homework
            </Button>
          </Link>
        </div>
      </div>

      {/* Accurate Session KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Assigned Sections"
          value={isLoading ? '...' : dashboard ? String(dashboard.assignedClassesCount) : 'Unavailable'}
          description={`Session ${selectedSession?.name || dashboard?.session?.name || 'Active'}`}
          icon={<BookOpen className="w-5 h-5" />}
          color="indigo"
        />
        <StatCard
          title="Enrolled Students"
          value={isLoading ? '...' : dashboard ? String(dashboard.assignedStudentsCount) : 'Unavailable'}
          description="Across all assigned sections"
          icon={<Users className="w-5 h-5" />}
          color="sky"
        />
        <StatCard
          title="Attendance Pending Today"
          value={
            isLoading
              ? '...'
              : dashboard
                ? String(dashboard.attendancePendingSectionsCount)
                : 'Unavailable'
          }
          description={
            dashboard && dashboard.assignedClassesCount > 0
              ? `${dashboard.assignedClassesCount - dashboard.attendancePendingSectionsCount} of ${dashboard.assignedClassesCount} sections marked`
              : 'Assigned sections awaiting attendance'
          }
          icon={<CalendarCheck className="w-5 h-5" />}
          color={dashboard && dashboard.attendancePendingSectionsCount > 0 ? 'amber' : 'emerald'}
        />
        <StatCard
          title="Pending Exam Subjects"
          value={isLoading ? '...' : dashboard ? String(dashboard.pendingExamSubjects.length) : 'Unavailable'}
          description="Marks entry / submission tasks"
          icon={<Award className="w-5 h-5" />}
          color={dashboard && dashboard.pendingExamSubjects.length > 0 ? 'rose' : 'emerald'}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Today's Attendance Checklist + Timetable */}
        <div className="lg:col-span-7 space-y-6">
          <Card className="p-0 overflow-hidden border-slate-200">
            <CardHeader className="px-5 py-4 border-b border-slate-100 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <CalendarCheck className="w-4 h-4 text-emerald-600" />
                Today&apos;s Attendance Status ({dashboard?.sectionAttendanceToday?.length || 0} Sections)
              </CardTitle>
              <Link href="/teacher/attendance" className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1">
                Open Register <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </CardHeader>
            <div className="divide-y divide-slate-100 text-xs">
              {isLoading ? (
                <div className="p-6 text-center text-slate-400">Checking section registers...</div>
              ) : !dashboard || dashboard.sectionAttendanceToday.length === 0 ? (
                <div className="p-6 text-center text-slate-500">
                  No active class sections assigned for {selectedSession?.name || 'this session'}.
                </div>
              ) : (
                dashboard.sectionAttendanceToday.map((sec) => (
                  <div key={sec.sectionId} className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50">
                    <div>
                      <strong className="text-slate-900 block">
                        {sec.className} — Section {sec.sectionName}
                        {sec.streamName && sec.streamName !== 'General' ? ` (${sec.streamName})` : ''}
                      </strong>
                      <span className="text-[11px] text-slate-500">
                        {sec.markedTodayCount} / {sec.enrolledCount} students recorded today
                      </span>
                    </div>
                    {sec.isCompleted ? (
                      <Badge variant="success" className="gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Completed
                      </Badge>
                    ) : sec.markedTodayCount > 0 ? (
                      <Link href={`/teacher/attendance?sectionId=${sec.sectionId}`}>
                        <Badge variant="info" className="cursor-pointer">Partial</Badge>
                      </Link>
                    ) : (
                      <Link href={`/teacher/attendance?sectionId=${sec.sectionId}`}>
                        <Badge variant="warning" className="cursor-pointer">Pending</Badge>
                      </Link>
                    )}
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="p-0 overflow-hidden border-slate-200">
            <CardHeader className="px-5 py-4 border-b border-slate-100 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-indigo-600" />
                Today&apos;s Scheduled Periods ({dashboard?.todayTimetableSlots?.length || 0})
              </CardTitle>
              <Link href="/teacher/academics-ops" className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1">
                Full Schedule <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </CardHeader>
            <div className="divide-y divide-slate-100 text-xs">
              {isLoading ? (
                <div className="p-6 text-center text-slate-400">Loading timetable slots...</div>
              ) : !dashboard || dashboard.todayTimetableSlots.length === 0 ? (
                <div className="p-6 text-center text-slate-500">No timetable periods scheduled for today.</div>
              ) : (
                dashboard.todayTimetableSlots.map((slot) => (
                  <div key={slot.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div>
                      <strong className="text-slate-900 block">
                        {slot.periodName} • {slot.className} - Sec {slot.sectionName}
                      </strong>
                      <span className="text-[11px] text-slate-500">
                        {slot.subjectName || 'General'}
                        {slot.roomLabel ? ` • Room ${slot.roomLabel}` : ''}
                      </span>
                    </div>
                    <Badge variant="default" className="font-mono">
                      <Clock className="w-3 h-3 mr-1 inline" />
                      {slot.startTime.slice(0, 5)}–{slot.endTime.slice(0, 5)}
                    </Badge>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>

        {/* Right: Pending Exam Marks, Homework & Scoped Notices */}
        <div className="lg:col-span-5 space-y-6">
          <Card className="p-0 overflow-hidden border-slate-200">
            <CardHeader className="px-5 py-4 border-b border-slate-100 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Award className="w-4 h-4 text-amber-600" />
                Pending Exam Marks Entry
              </CardTitle>
              <Link href="/teacher/results" className="text-xs font-bold text-indigo-600 hover:underline">
                Enter Marks
              </Link>
            </CardHeader>
            <div className="divide-y divide-slate-100 text-xs">
              {isLoading ? (
                <div className="p-5 text-center text-slate-400">Checking pending exam subjects...</div>
              ) : !dashboard || dashboard.pendingExamSubjects.length === 0 ? (
                <div className="p-5 text-center text-slate-500">All assigned examination marks are up to date.</div>
              ) : (
                dashboard.pendingExamSubjects.slice(0, 5).map((item) => (
                  <Link
                    key={item.examSubjectId}
                    href={`/teacher/results?examId=${item.examId}&examSubjectId=${item.examSubjectId}`}
                    className="px-5 py-3 flex items-center justify-between gap-2 hover:bg-slate-50 transition-colors"
                  >
                    <div>
                      <strong className="text-slate-900 block">
                        {item.examName} — {item.className}
                      </strong>
                      <span className="text-[11px] text-slate-500">{item.subjectName}</span>
                    </div>
                    <Badge variant="warning">{item.pendingMarksCount} pending</Badge>
                  </Link>
                ))
              )}
            </div>
          </Card>

          <Card className="p-0 overflow-hidden border-slate-200">
            <CardHeader className="px-5 py-4 border-b border-slate-100 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-sky-600" />
                Recent Homework Assigned
              </CardTitle>
              <Link href="/teacher/academics-ops" className="text-xs font-bold text-indigo-600 hover:underline">
                Manage
              </Link>
            </CardHeader>
            <div className="divide-y divide-slate-100 text-xs">
              {isLoading ? (
                <div className="p-5 text-center text-slate-400">Loading homework...</div>
              ) : !dashboard || dashboard.homeworkSummary.recent.length === 0 ? (
                <div className="p-5 text-center text-slate-500">No homework published in this session yet.</div>
              ) : (
                dashboard.homeworkSummary.recent.map((hw) => (
                  <div key={hw.id} className="px-5 py-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <strong className="text-slate-900 block truncate">{hw.title}</strong>
                      <span className="text-[11px] text-slate-500">
                        {hw.className} Sec {hw.sectionName} • {hw.subjectName} • Due {formatDate(hw.dueDate)}
                      </span>
                    </div>
                    <Badge variant="info">{hw.submissionCount} submitted</Badge>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="p-0 overflow-hidden border-slate-200">
            <CardHeader className="px-5 py-4 border-b border-slate-100">
              <CardTitle className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Bell className="w-4 h-4 text-indigo-600" />
                Faculty &amp; School Circulars
              </CardTitle>
            </CardHeader>
            <div className="divide-y divide-slate-100 text-xs">
              {isLoading ? (
                <div className="p-5 text-center text-slate-400">Loading notices...</div>
              ) : !dashboard || dashboard.recentNotices.length === 0 ? (
                <div className="p-5 text-center text-slate-500">No recent circulars posted.</div>
              ) : (
                dashboard.recentNotices.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => setSelectedNotice(n)}
                    className="w-full text-left px-5 py-3 space-y-1 hover:bg-slate-50 transition-colors cursor-pointer block"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-slate-900">{n.title}</strong>
                      <Badge variant={n.isImportant ? 'danger' : 'default'}>{n.category}</Badge>
                    </div>
                    <p className="text-[11px] text-slate-500 line-clamp-2">{n.content}</p>
                    <span className="text-[10px] text-slate-400 block">{formatDate(n.publishDate)} • Click to view</span>
                  </button>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>

      <Modal
        isOpen={Boolean(selectedNotice)}
        onClose={() => setSelectedNotice(null)}
        title={selectedNotice?.title || 'Circular Details'}
        maxWidth="md"
      >
        {selectedNotice && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant={selectedNotice.isImportant ? 'danger' : 'info'}>{selectedNotice.category}</Badge>
                {selectedNotice.isImportant && <Badge variant="warning">Urgent</Badge>}
              </div>
              <span className="text-[11px] text-slate-500">{formatDate(selectedNotice.publishDate)}</span>
            </div>
            <p className="text-slate-700 leading-relaxed whitespace-pre-line">{selectedNotice.content}</p>
            {(selectedNotice.attachmentAssetId || selectedNotice.attachmentUrl) && (
              <div className="pt-2 border-t border-slate-100">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleOpenNoticeAttachment(selectedNotice)}
                  className="text-xs cursor-pointer"
                >
                  Open Notice Attachment
                </Button>
              </div>
            )}
            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button variant="outline" onClick={() => setSelectedNotice(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </PortalLayout>
  );
}
