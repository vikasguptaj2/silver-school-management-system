'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../components/layouts/PortalLayout';
import { StatCard } from '../../components/ui/StatCard';
import { Card, CardHeader, CardTitle } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import { formatCurrency, formatDate } from '../../lib/utils';
import { useAcademicSession } from '../../hooks/useAcademicSession';
import { useAuth } from '../../hooks/useAuth';
import { useSiteConfig } from '../../hooks/useSiteConfig';
import {
  Users,
  UserCheck,
  CreditCard,
  ArrowRight,
  PlusCircle,
  TrendingUp,
  AlertCircle,
  BookOpen,
  ClipboardList,
  CalendarCheck,
  Award,
  Bell,
  Sparkles,
  CheckCircle2,
  Clock,
} from 'lucide-react';

interface RecentAdmissionRow {
  id: string;
  applicationNumber: string;
  studentFirstName: string;
  studentLastName: string;
  applyingForClass: string;
  status: string;
}

interface RecentStudentRow {
  id: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  status: string;
  class?: { name?: string } | null;
}

interface RecentActivityItem {
  id: string;
  category: string;
  title: string;
  detail: string;
  timestamp: string;
  href: string;
}

interface DashboardCapabilities {
  students: boolean;
  teachers: boolean;
  admissions: boolean;
  finance: boolean;
  attendance: boolean;
  exams: boolean;
  academics: boolean;
  setup: boolean;
}

interface SetupStatusSummary {
  isComplete: boolean;
  completedSteps: number;
  totalSteps: number;
}

export default function AdminDashboardPage() {
  const { user } = useAuth();
  const siteConfig = useSiteConfig();
  const { selectedSessionId, selectedSession, ensureSessionsLoaded } = useAcademicSession();

  const [metrics, setMetrics] = useState<{
    studentsCount: number | null;
    teachersCount: number | null;
    classesCount: number | null;
    sectionsCount: number | null;
    pendingAdmissionsCount: number | null;
    attendanceMarkedSectionsCount: number | null;
    pendingExamReviewsCount: number | null;
    totalCollectedRupees: number | null;
    totalOutstandingRupees: number | null;
    collectionRate: number | null;
    dueCount: number | null;
  }>({
    studentsCount: null,
    teachersCount: null,
    classesCount: null,
    sectionsCount: null,
    pendingAdmissionsCount: null,
    attendanceMarkedSectionsCount: null,
    pendingExamReviewsCount: null,
    totalCollectedRupees: null,
    totalOutstandingRupees: null,
    collectionRate: null,
    dueCount: null,
  });

  const [capabilities, setCapabilities] = useState<DashboardCapabilities | null>(null);
  const [setupStatus, setSetupStatus] = useState<SetupStatusSummary | null>(null);
  const [recentActivities, setRecentActivities] = useState<RecentActivityItem[]>([]);
  const [recentAdmissions, setRecentAdmissions] = useState<RecentAdmissionRow[]>([]);
  const [recentStudents, setRecentStudents] = useState<RecentStudentRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feeStatsUnavailable, setFeeStatsUnavailable] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const hasFullAdmin =
    user?.activeRole === 'owner' ||
    user?.activeRole === 'admin' ||
    (user?.permissions || []).includes('*');

  const canPerm = (keys: string[]) => {
    if (!user) return false;
    if (hasFullAdmin) return true;
    const set = new Set(user.permissions || []);
    return keys.some((k) => set.has(k));
  };

  const permissionsKey = (user?.permissions || []).join('|');
  const canAdmissions =
    hasFullAdmin || (user?.permissions || []).includes('admissions.manage');
  const canStudents =
    hasFullAdmin ||
    (user?.permissions || []).some((k) => k === 'students.read' || k === 'students.manage');
  const canFinance =
    hasFullAdmin ||
    (user?.permissions || []).some((k) => k === 'finance.read' || k === 'finance.manage');

  useEffect(() => {
    void ensureSessionsLoaded();
  }, [ensureSessionsLoaded]);

  useEffect(() => {
    if (!user?.userId) return;
    const controller = new AbortController();

    async function loadDashboardData() {
      setIsLoading(true);
      setLoadError(null);
      setFeeStatsUnavailable(false);
      try {
        const [dashRes, feeStatsRes, admissionsRes, studentsRes] = await Promise.allSettled([
          api.admin.getDashboard(selectedSessionId || undefined, controller.signal),
          canFinance
            ? api.fees.getStats(
                selectedSessionId ? { academicSessionId: selectedSessionId } : undefined,
                undefined,
                controller.signal
              )
            : Promise.resolve(null),
          canAdmissions
            ? api.admissions.list({ limit: 5 }, controller.signal)
            : Promise.resolve(null),
          canStudents
            ? api.students.list(
                { academicSessionId: selectedSessionId || undefined, limit: 5 },
                controller.signal
              )
            : Promise.resolve(null),
        ]);

        if (controller.signal.aborted) return;

        if (
          dashRes.status === 'rejected' &&
          (dashRes.reason as { name?: string })?.name !== 'AbortError'
        ) {
          setLoadError(
            dashRes.reason instanceof Error
              ? dashRes.reason.message
              : 'Unable to load school overview metrics.'
          );
          setIsLoading(false);
          return;
        }

        const dash = dashRes.status === 'fulfilled' ? dashRes.value?.data || {} : {};
        const caps = (dash.capabilities || null) as DashboardCapabilities | null;
        setCapabilities(caps);
        setSetupStatus((dash.setupStatus || null) as SetupStatusSummary | null);
        setRecentActivities(
          Array.isArray(dash.recentActivities)
            ? (dash.recentActivities as RecentActivityItem[])
            : []
        );

        const feeFailed = canFinance && feeStatsRes.status === 'rejected';
        setFeeStatsUnavailable(feeFailed);
        const feeData =
          feeStatsRes.status === 'fulfilled' && feeStatsRes.value?.data
            ? feeStatsRes.value.data
            : null;

        const admissionsList =
          admissionsRes.status === 'fulfilled' && admissionsRes.value?.data
            ? admissionsRes.value.data
            : [];
        const studentsList =
          studentsRes.status === 'fulfilled' && studentsRes.value?.data
            ? studentsRes.value.data
            : [];

        const collectedRupees =
          feeFailed
            ? null
            : feeData?.totalPaid ??
              (typeof dash.feeCollectedPaise === 'number' ? dash.feeCollectedPaise / 100 : null);
        const outstandingRupees =
          feeFailed
            ? null
            : feeData?.totalDue ??
              (typeof dash.feeDuePaise === 'number'
                ? Math.max(0, dash.feeDuePaise - (dash.feeCollectedPaise || 0)) / 100
                : null);

        setMetrics({
          studentsCount: typeof dash.studentsCount === 'number' ? dash.studentsCount : null,
          teachersCount: typeof dash.teachersCount === 'number' ? dash.teachersCount : null,
          classesCount: typeof dash.classesCount === 'number' ? dash.classesCount : null,
          sectionsCount: typeof dash.sectionsCount === 'number' ? dash.sectionsCount : null,
          pendingAdmissionsCount:
            typeof dash.pendingAdmissionsCount === 'number' ? dash.pendingAdmissionsCount : null,
          attendanceMarkedSectionsCount:
            typeof dash.attendanceMarkedSectionsCount === 'number'
              ? dash.attendanceMarkedSectionsCount
              : null,
          pendingExamReviewsCount:
            typeof dash.pendingExamReviewsCount === 'number' ? dash.pendingExamReviewsCount : null,
          totalCollectedRupees: collectedRupees,
          totalOutstandingRupees: outstandingRupees,
          collectionRate:
            feeFailed || feeData?.collectionRate === undefined ? null : Number(feeData.collectionRate),
          dueCount: feeFailed || feeData?.dueCount === undefined ? null : Number(feeData.dueCount),
        });

        setRecentAdmissions(admissionsList);
        setRecentStudents(studentsList);
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setLoadError(err instanceof Error ? err.message : 'Unable to load school dashboard.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadDashboardData();
    return () => controller.abort();
  }, [
    selectedSessionId,
    user?.userId,
    user?.activeRole,
    permissionsKey,
    canAdmissions,
    canStudents,
    canFinance,
  ]);

  const isHistoricalView =
    selectedSession?.status === 'archived' || selectedSession?.status === 'closing';

  const quickActions = [
    {
      label: 'Register Student',
      href: '/admin/students',
      icon: PlusCircle,
      color: 'text-indigo-600',
      show: canPerm(['students.manage']),
    },
    {
      label: 'Review Admissions',
      href: '/admin/admissions',
      icon: ClipboardList,
      color: 'text-amber-600',
      show: canPerm(['admissions.manage']),
    },
    {
      label: 'Register Teacher',
      href: '/admin/teachers',
      icon: UserCheck,
      color: 'text-sky-600',
      show: canPerm(['teachers.manage']),
    },
    {
      label: 'Collect Fees',
      href: '/admin/fees',
      icon: CreditCard,
      color: 'text-emerald-600',
      show: canPerm(['finance.manage', 'finance.read']),
    },
    {
      label: 'Post Notice',
      href: '/admin/notices',
      icon: Bell,
      color: 'text-purple-600',
      show: canPerm(['content.manage']),
    },
  ].filter((a) => a.show);

  const pendingAttendanceSections =
    metrics.sectionsCount !== null && metrics.attendanceMarkedSectionsCount !== null
      ? Math.max(0, metrics.sectionsCount - metrics.attendanceMarkedSectionsCount)
      : null;

  return (
    <PortalLayout
      role="admin"
      title="School Dashboard"
      subtitle={`${siteConfig.name} • Academic Session ${selectedSession?.name || siteConfig.academicSession}`}
    >
      {loadError && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Guided Onboarding Prompt when initial setup is incomplete */}
      {setupStatus && !setupStatus.isComplete && capabilities?.setup && (
        <Card className="p-5 bg-gradient-to-r from-indigo-950 via-slate-900 to-indigo-900 text-white border-indigo-700/60 shadow-lg">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                <Sparkles className="w-3.5 h-3.5" /> Guided School Setup ({setupStatus.completedSteps}/{setupStatus.totalSteps} completed)
              </div>
              <h2 className="text-base font-black tracking-tight">
                Finish configuring your school before daily operations
              </h2>
              <p className="text-xs text-slate-300 max-w-2xl">
                Complete school profile details, classes &amp; sections, subject templates, faculty registration, and fee structures safely without overwriting existing records.
              </p>
            </div>
            <Link href="/admin/setup" className="shrink-0">
              <Button className="bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs px-4 py-2.5 gap-2">
                Open Setup Wizard <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
          </div>
        </Card>
      )}

      {/* Primary KPI Strip (strictly permission-scoped — never fakes 0 on failure/restriction) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {capabilities?.students !== false && (
          <StatCard
            title="Enrolled Students"
            value={isLoading ? '...' : metrics.studentsCount === null ? 'Unavailable' : metrics.studentsCount}
            description={
              metrics.classesCount !== null
                ? `${metrics.classesCount} active classes (${metrics.sectionsCount ?? 0} sections)`
                : isHistoricalView
                  ? 'Historical session cohort'
                  : 'Across configured classes'
            }
            icon={<Users className="w-5 h-5" />}
            color="indigo"
          />
        )}

        {capabilities?.teachers !== false && (
          <StatCard
            title="Teaching Staff"
            value={isLoading ? '...' : metrics.teachersCount === null ? 'Unavailable' : metrics.teachersCount}
            description={isHistoricalView ? 'Assigned during session' : 'Active faculty profiles'}
            icon={<UserCheck className="w-5 h-5" />}
            color="sky"
          />
        )}

        {capabilities?.finance !== false && (
          <StatCard
            title="Fees Collected"
            value={
              isLoading
                ? '...'
                : feeStatsUnavailable || metrics.totalCollectedRupees === null
                  ? 'Unavailable'
                  : formatCurrency(metrics.totalCollectedRupees)
            }
            description={
              metrics.collectionRate !== null
                ? `Collection rate: ${metrics.collectionRate}%`
                : 'Verified fee receipts'
            }
            icon={<TrendingUp className="w-5 h-5" />}
            color="emerald"
          />
        )}

        {capabilities?.finance !== false && (
          <StatCard
            title="Pending Fee Dues"
            value={
              isLoading
                ? '...'
                : feeStatsUnavailable || metrics.totalOutstandingRupees === null
                  ? 'Unavailable'
                  : formatCurrency(metrics.totalOutstandingRupees)
            }
            description={
              metrics.dueCount !== null
                ? `${metrics.dueCount} fee entries with open balances`
                : 'Outstanding student ledger'
            }
            icon={<AlertCircle className="w-5 h-5" />}
            color={(metrics.totalOutstandingRupees ?? 0) > 0 ? 'rose' : 'emerald'}
          />
        )}
      </div>

      {/* Daily Attention & Tasks Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {capabilities?.admissions && (
          <Link href="/admin/admissions" className="block group">
            <Card className="p-4 border-slate-200 group-hover:border-amber-300 transition-all h-full flex items-center justify-between">
              <div className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Pending Admissions
                </span>
                <p className="text-2xl font-black text-slate-900">
                  {isLoading ? '...' : metrics.pendingAdmissionsCount ?? 'Unavailable'}
                </p>
                <p className="text-[11px] text-slate-500">Applications awaiting review &amp; verification</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <ClipboardList className="w-5 h-5" />
              </div>
            </Card>
          </Link>
        )}

        {capabilities?.attendance && (
          <Link href="/admin/attendance" className="block group">
            <Card className="p-4 border-slate-200 group-hover:border-indigo-300 transition-all h-full flex items-center justify-between">
              <div className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Today&apos;s Attendance Completion
                </span>
                <p className="text-2xl font-black text-slate-900">
                  {isLoading
                    ? '...'
                    : metrics.attendanceMarkedSectionsCount !== null && metrics.sectionsCount !== null
                      ? `${metrics.attendanceMarkedSectionsCount} / ${metrics.sectionsCount}`
                      : 'Unavailable'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {pendingAttendanceSections === null
                    ? 'Section marking status'
                    : pendingAttendanceSections === 0
                      ? 'All sections marked today'
                      : `${pendingAttendanceSections} section(s) pending today`}
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                <CalendarCheck className="w-5 h-5" />
              </div>
            </Card>
          </Link>
        )}

        {capabilities?.exams && (
          <Link href="/admin/results" className="block group">
            <Card className="p-4 border-slate-200 group-hover:border-purple-300 transition-all h-full flex items-center justify-between">
              <div className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Pending Exam Reviews
                </span>
                <p className="text-2xl font-black text-slate-900">
                  {isLoading ? '...' : metrics.pendingExamReviewsCount ?? 'Unavailable'}
                </p>
                <p className="text-[11px] text-slate-500">Unpublished exams awaiting verification</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center shrink-0">
                <Award className="w-5 h-5" />
              </div>
            </Card>
          </Link>
        )}
      </div>

      {/* Quick Actions */}
      {quickActions.length > 0 && (
        <Card className="border-slate-200">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-bold text-slate-800">Quick Daily Actions</CardTitle>
          </CardHeader>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {quickActions.map((act) => {
              const Icon = act.icon;
              return (
                <Link key={act.label} href={act.href}>
                  <Button
                    variant="outline"
                    className="w-full justify-start gap-2 text-xs py-3 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40"
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${act.color}`} />
                    <span className="truncate">{act.label}</span>
                  </Button>
                </Link>
              );
            })}
          </div>
        </Card>
      )}

      {/* Recent Admissions, Enrolled Students & Recent Activities */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {capabilities?.admissions && (
          <Card className="border-slate-200">
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-sm font-bold text-slate-800">Recent Admissions</CardTitle>
              <Link href="/admin/admissions" className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1">
                Review All <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </CardHeader>

            {recentAdmissions.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">No admission applications recorded yet.</p>
            ) : (
              <div className="space-y-2.5">
                {recentAdmissions.map((adm) => (
                  <div key={adm.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        {adm.studentFirstName} {adm.studentLastName}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono truncate">
                        {adm.applicationNumber} • {adm.applyingForClass}
                      </p>
                    </div>
                    <Badge
                      variant={
                        adm.status === 'approved' || adm.status === 'enrolled'
                          ? 'success'
                          : adm.status === 'rejected'
                            ? 'danger'
                            : 'warning'
                      }
                      className="text-[10px] uppercase shrink-0"
                    >
                      {adm.status.replace('_', ' ')}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        {capabilities?.students && (
          <Card className="border-slate-200">
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-sm font-bold text-slate-800">Enrolled Students</CardTitle>
              <Link href="/admin/students" className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1">
                Directory <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </CardHeader>

            {recentStudents.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">No enrolled students found for this session.</p>
            ) : (
              <div className="space-y-2.5">
                {recentStudents.map((stu) => (
                  <div key={stu.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        {stu.firstName} {stu.lastName}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono truncate">
                        {stu.admissionNumber} • {stu.class?.name || 'Class Assigned'}
                      </p>
                    </div>
                    <Badge variant="success" className="text-[10px] uppercase shrink-0">
                      {stu.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        <Card className="border-slate-200">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-sm font-bold text-slate-800">Recent School Activity</CardTitle>
            {capabilities?.academics && (
              <Link href="/admin/classes" className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1">
                Academics <BookOpen className="w-3.5 h-3.5" />
              </Link>
            )}
          </CardHeader>

          {recentActivities.length === 0 ? (
            <div className="py-8 text-center text-slate-400 space-y-1">
              <Clock className="w-6 h-6 mx-auto text-slate-300" />
              <p className="text-xs">No recent office activity recorded in this session.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {recentActivities.map((act) => (
                <Link
                  key={act.id}
                  href={act.href}
                  className="p-2.5 rounded-xl bg-slate-50 hover:bg-indigo-50/40 border border-slate-100 flex items-start justify-between gap-2 text-xs transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="font-bold text-slate-900 truncate">{act.title}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">
                      {act.category}: {act.detail}
                    </p>
                  </div>
                  <span className="text-[10px] text-slate-400 shrink-0">{formatDate(act.timestamp)}</span>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>
    </PortalLayout>
  );
}
