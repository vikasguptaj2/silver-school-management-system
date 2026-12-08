'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../components/layouts/PortalLayout';
import { StatCard } from '../../components/ui/StatCard';
import { Card, CardHeader, CardTitle } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import { formatDate, formatCurrency } from '../../lib/utils';
import { CalendarCheck, Award, CreditCard, Bell, ArrowRight, User } from 'lucide-react';

export default function StudentDashboardPage() {
  const [profile, setProfile] = useState<any | null>(null);
  const [attendanceSummary, setAttendanceSummary] = useState<any | null>(null);
  const [reportCard, setReportCard] = useState<any | null>(null);
  const [feeLedger, setFeeLedger] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function loadStudentData() {
      try {
        const meRes = await api.auth.me();
        if (meRes.data?.profile) {
          const stu = meRes.data.profile;
          setProfile(stu);

          // Load authenticated student statistics
          const [attRes, repRes, feeRes] = await Promise.all([
            api.attendance.getSummary(stu.id).catch(() => ({ data: null })),
            api.results.getReportCard({ studentId: stu.id }).catch(() => ({ data: null })),
            api.fees.getStudentLedger(stu.id).catch(() => ({ data: null })),
          ]);

          if (attRes?.data) setAttendanceSummary(attRes.data);
          if (repRes?.data) setReportCard(repRes.data);
          if (feeRes?.data) setFeeLedger(feeRes.data);
        }
      } catch (err) {
        console.error('Failed to load student data', err);
      } finally {
        setIsLoading(false);
      }
    }
    loadStudentData();
  }, []);

  const totalDuesPending = (feeLedger?.months || []).filter((f: any) => f.status !== 'paid').length;

  return (
    <PortalLayout
      role="student"
      title={`Welcome, ${profile?.firstName || 'Student'}`}
      subtitle={`Admission No: ${profile?.admissionNumber || '--'} • ${profile?.class?.name || 'Class'}`}
    >
      {/* Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
        <StatCard
          title="Attendance Record"
          value={isLoading ? '...' : (attendanceSummary ? `${attendanceSummary.percentage}%` : 'N/A')}
          description={attendanceSummary ? `${attendanceSummary.presentDays} of ${attendanceSummary.totalDays} days attended` : 'No attendance logs'}
          icon={<CalendarCheck className="w-5 h-5" />}
          color="emerald"
        />
        <StatCard
          title="Academic Performance"
          value={isLoading ? '...' : (reportCard?.summary?.overallGrade ? `Grade ${reportCard.summary.overallGrade}` : 'Pending')}
          description={reportCard?.summary?.percentage ? `Overall Score: ${reportCard.summary.percentage}%` : 'Term exam assessment'}
          icon={<Award className="w-5 h-5" />}
          color="indigo"
        />
        <StatCard
          title="Fee Status"
          value={isLoading ? '...' : (!feeLedger ? 'Up to date' : (totalDuesPending > 0 ? `${totalDuesPending} Months Due` : 'All Paid'))}
          description={feeLedger?.summary?.outstanding > 0 ? `${formatCurrency(feeLedger.summary.outstanding)} outstanding` : 'Fee account cleared'}
          icon={<CreditCard className="w-5 h-5" />}
          color={totalDuesPending > 0 ? 'amber' : 'emerald'}
        />
      </div>

      {/* Profile & Quick Links Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Student Bio */}
        <Card className="lg:col-span-1 p-6 bg-white border-slate-200 space-y-4">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
            <div className="w-12 h-12 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-base">
              {profile?.firstName ? profile.firstName[0] : 'S'}
            </div>
            <div>
              <h3 className="font-bold text-base text-slate-900 leading-tight">
                {profile?.firstName} {profile?.lastName}
              </h3>
              <p className="text-xs font-semibold text-indigo-600">
                {profile?.class?.name}
              </p>
            </div>
          </div>

          <div className="space-y-2 text-xs text-slate-600">
            <p><strong>Admission No:</strong> <span className="font-mono">{profile?.admissionNumber || '--'}</span></p>
            <p><strong>Roll No:</strong> <span className="font-mono">{profile?.rollNumber || '--'}</span></p>
            <p><strong>Date of Birth:</strong> {formatDate(profile?.dateOfBirth)}</p>
            <p><strong>Father:</strong> {profile?.fatherName || 'N/A'}</p>
            <p><strong>Mother:</strong> {profile?.motherName || 'N/A'}</p>
            <p><strong>Academic Session:</strong> {profile?.academicSession?.name || '2026–27'}</p>
          </div>
        </Card>

        {/* Quick Portal Navigation */}
        <Card className="lg:col-span-2 p-6 bg-white border-slate-200 flex flex-col justify-between">
          <div>
            <h3 className="font-bold text-slate-900 text-base mb-1">Academic Records & Services</h3>
            <p className="text-xs text-slate-500 mb-4">View your official attendance history, term report cards, and fee receipts.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Link href="/student/attendance" className="p-4 rounded-xl bg-slate-50 border border-slate-200 hover:border-indigo-300 transition-all block">
              <CalendarCheck className="w-5 h-5 text-emerald-600 mb-2" />
              <strong className="block text-xs text-slate-900 font-bold">Attendance Register</strong>
              <span className="text-[11px] text-slate-500">Day-wise log & summary</span>
            </Link>

            <Link href="/student/results" className="p-4 rounded-xl bg-slate-50 border border-slate-200 hover:border-indigo-300 transition-all block">
              <Award className="w-5 h-5 text-indigo-600 mb-2" />
              <strong className="block text-xs text-slate-900 font-bold">Exam Results</strong>
              <span className="text-[11px] text-slate-500">Subject marks & grades</span>
            </Link>

            <Link href="/student/fees" className="p-4 rounded-xl bg-slate-50 border border-slate-200 hover:border-indigo-300 transition-all block">
              <CreditCard className="w-5 h-5 text-sky-600 mb-2" />
              <strong className="block text-xs text-slate-900 font-bold">Fee Receipts</strong>
              <span className="text-[11px] text-slate-500">Invoices & payments</span>
            </Link>
          </div>
        </Card>
      </div>
    </PortalLayout>
  );
}
