'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../components/layouts/PortalLayout';
import { StatCard } from '../../components/ui/StatCard';
import { Card, CardHeader, CardTitle } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import { formatCurrency } from '../../lib/utils';
import { useAcademicSession } from '../../hooks/useAcademicSession';
import { AcademicContextHeader } from '../../components/academic/AcademicContextHeader';
import {
  Users,
  UserCheck,
  CreditCard,
  ArrowRight,
  PlusCircle,
  TrendingUp,
  AlertCircle,
  BookOpen,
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

export default function AdminDashboardPage() {
  const { selectedSessionId, selectedSession, ensureSessionsLoaded } = useAcademicSession();
  const [stats, setStats] = useState({
    totalStudents: 0,
    totalTeachers: 0,
    admissionsPending: 0,
    classesCount: 0,
    totalCollected: 0,
    totalOutstanding: 0,
    collectionRate: 0,
    pendingApprovalsCount: 0,
    dueCount: 0,
  });
  const [recentAdmissions, setRecentAdmissions] = useState<RecentAdmissionRow[]>([]);
  const [recentStudents, setRecentStudents] = useState<RecentStudentRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    void ensureSessionsLoaded();
  }, [ensureSessionsLoaded]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadDashboardData() {
      setIsLoading(true);
      setLoadError(null);
      try {
        const [dashRes, feeStatsRes, admissionsRes, studentsRes] = await Promise.allSettled([
          api.admin.getDashboard(selectedSessionId || undefined, controller.signal),
          api.fees.getStats(
            selectedSessionId ? { academicSessionId: selectedSessionId } : undefined,
            undefined,
            controller.signal
          ),
          api.admissions.list({ limit: 5 }, controller.signal),
          api.students.list(
            {
              academicSessionId: selectedSessionId || undefined,
              limit: 5,
            },
            controller.signal
          ),
        ]);

        if (controller.signal.aborted) return;

        const dash = dashRes.status === 'fulfilled' ? dashRes.value.data || {} : {};
        const feeData = feeStatsRes.status === 'fulfilled' ? feeStatsRes.value.data || {} : {};
        const admissionsList = admissionsRes.status === 'fulfilled' ? admissionsRes.value.data || [] : [];
        const studentsList = studentsRes.status === 'fulfilled' ? studentsRes.value.data || [] : [];
        const studentsTotal =
          studentsRes.status === 'fulfilled' ? studentsRes.value.pagination?.total ?? studentsList.length : 0;

        setStats({
          totalStudents: dash.studentsCount ?? studentsTotal ?? 0,
          totalTeachers: dash.teachersCount ?? 0,
          admissionsPending: dash.pendingAdmissionsCount ?? 0,
          classesCount: 0,
          totalCollected: feeData.totalPaid ?? 0,
          totalOutstanding: feeData.totalDue ?? 0,
          collectionRate: feeData.collectionRate ?? 0,
          pendingApprovalsCount: dash.reconciliationOpenCount ?? 0,
          dueCount: feeData.dueCount ?? 0,
        });

        setRecentAdmissions(admissionsList);
        setRecentStudents(studentsList);

        if (
          dashRes.status === 'rejected' &&
          (dashRes.reason as { name?: string })?.name !== 'AbortError' &&
          (dashRes.reason as { status?: number })?.status !== 403
        ) {
          setLoadError(
            dashRes.reason instanceof Error ? dashRes.reason.message : 'Unable to load dashboard metrics.'
          );
        }
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setLoadError(err instanceof Error ? err.message : 'Unable to load dashboard metrics.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadDashboardData();
    return () => controller.abort();
  }, [selectedSessionId]);

  const isHistoricalView =
    selectedSession?.status === 'archived' || selectedSession?.status === 'closing';

  return (
    <PortalLayout
      role="admin"
      title="Administrative ERP Overview"
      subtitle={`Samudri Devi Inter College — Academic Session ${selectedSession?.name || 'Active'} Operational Metrics`}
    >
      <AcademicContextHeader />
      {loadError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}
      {/* Top Real Stats Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <StatCard
          title="Total Enrolled Students"
          value={isLoading ? '...' : stats.totalStudents}
          description={isHistoricalView ? 'Historical cohort across Classes 1–12' : 'Distributed across Classes 1–12'}
          icon={<Users className="w-5 h-5" />}
          color="indigo"
        />
        <StatCard
          title="Teaching Staff"
          value={isLoading ? '...' : stats.totalTeachers}
          description={isHistoricalView ? 'Allocated teachers in session' : 'Active Subject Teachers'}
          icon={<UserCheck className="w-5 h-5" />}
          color="sky"
        />
        <StatCard
          title="Total Fee Collection"
          value={isLoading ? '...' : formatCurrency(stats.totalCollected)}
          description={`Collection Rate: ${stats.collectionRate}%`}
          icon={<TrendingUp className="w-5 h-5" />}
          color="emerald"
        />
        <StatCard
          title="Outstanding Fees"
          value={isLoading ? '...' : formatCurrency(stats.totalOutstanding)}
          description={`${stats.dueCount || 0} students with pending balances`}
          icon={<AlertCircle className="w-5 h-5" />}
          color={stats.totalOutstanding > 0 ? 'rose' : 'emerald'}
        />
      </div>

      {/* Quick Action Shortcuts */}
      <Card className="border-slate-200">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-bold text-slate-800">
            Administrative Shortcuts & Operations
          </CardTitle>
        </CardHeader>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <Link href="/admin/students">
            <Button variant="outline" className="w-full justify-start gap-2 text-xs py-3 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50">
              <PlusCircle className="w-4 h-4 text-indigo-600" />
              Register Student
            </Button>
          </Link>
          <Link href="/admin/teachers">
            <Button variant="outline" className="w-full justify-start gap-2 text-xs py-3 border-slate-200 hover:border-sky-300 hover:bg-sky-50/50">
              <UserCheck className="w-4 h-4 text-sky-600" />
              Add Faculty
            </Button>
          </Link>
          <Link href="/admin/classes">
            <Button variant="outline" className="w-full justify-start gap-2 text-xs py-3 border-slate-200 hover:border-purple-300 hover:bg-purple-50/50">
              <BookOpen className="w-4 h-4 text-purple-600" />
              Class Management
            </Button>
          </Link>
          <Link href="/admin/fees">
            <Button variant="outline" className="w-full justify-start gap-2 text-xs py-3 border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/50">
              <CreditCard className="w-4 h-4 text-emerald-600" />
              Fee Management
            </Button>
          </Link>
        </div>
      </Card>

      {/* Recent Admissions & Enrolled Students Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Pending Admissions Applications */}
        <Card className="border-slate-200">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-sm font-bold text-slate-800">
              Recent Admission Inquiries
            </CardTitle>
            <Link href="/admin/admissions" className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1">
              View All <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </CardHeader>

          {recentAdmissions.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">No new admission inquiries recorded.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                    <th className="pb-2.5">App No</th>
                    <th className="pb-2.5">Applicant</th>
                    <th className="pb-2.5">Class</th>
                    <th className="pb-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentAdmissions.map((adm) => (
                    <tr key={adm.id} className="hover:bg-slate-50/60">
                      <td className="py-2.5 font-mono text-slate-500 font-bold">{adm.applicationNumber}</td>
                      <td className="py-2.5 font-bold text-slate-800">
                        {adm.studentFirstName} {adm.studentLastName}
                      </td>
                      <td className="py-2.5 text-slate-600 font-semibold">{adm.applyingForClass}</td>
                      <td className="py-2.5">
                        <Badge
                          variant={
                            adm.status === 'approved'
                              ? 'success'
                              : adm.status === 'rejected'
                              ? 'danger'
                              : 'warning'
                          }
                          className="text-[10px] uppercase"
                        >
                          {adm.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* Recently Enrolled Students */}
        <Card className="border-slate-200">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-sm font-bold text-slate-800">
              Recently Enrolled Students
            </CardTitle>
            <Link href="/admin/students" className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1">
              View All <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </CardHeader>

          {recentStudents.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">No student records found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                    <th className="pb-2.5">Adm No</th>
                    <th className="pb-2.5">Student Name</th>
                    <th className="pb-2.5">Class</th>
                    <th className="pb-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentStudents.map((stu) => (
                    <tr key={stu.id} className="hover:bg-slate-50/60">
                      <td className="py-2.5 font-mono text-indigo-600 font-bold">{stu.admissionNumber}</td>
                      <td className="py-2.5 font-bold text-slate-800">
                        {stu.firstName} {stu.lastName}
                      </td>
                      <td className="py-2.5 text-slate-600 font-semibold">
                        {stu.class?.name}
                      </td>
                      <td className="py-2.5">
                        <Badge variant="success" className="text-[10px] uppercase">
                          {stu.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </PortalLayout>
  );
}
