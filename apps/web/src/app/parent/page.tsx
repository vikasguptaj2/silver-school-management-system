'use client';

import React, { useEffect, useRef, useState } from 'react';
import { PortalLayout } from '../../components/layouts/PortalLayout';
import { StatCard } from '../../components/ui/StatCard';
import { Card, CardHeader, CardTitle } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import { formatCurrency, formatDate } from '../../lib/utils';
import { Users, CalendarCheck, Award, CreditCard, AlertCircle, BookOpen, Layers } from 'lucide-react';
import Link from 'next/link';

interface ChildEnrollment {
  id: string;
  academicSessionId: string;
  sessionName: string;
  sessionStatus: string;
  isDefault?: boolean;
  sectionId: string;
  classOfferingId?: string;
  className: string | null;
  sectionName: string | null;
  rollNumber: string | null;
  status: string;
}

interface LinkedChild {
  studentId: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  relationship: string;
  accessScope: string;
  academicSessionId: string | null;
  currentSectionId: string | null;
  currentEnrollmentStatus?: string | null;
  sessionName: string | null;
  className: string | null;
  sectionName: string | null;
  rollNumber: string | null;
  enrollments?: ChildEnrollment[];
}

export default function ParentPortalPage() {
  const [children, setChildren] = useState<LinkedChild[]>([]);
  const [selectedChildId, setSelectedChildId] = useState<string>('');
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [attendance, setAttendance] = useState<{ percentage: number | null; presentDays: number; totalDays: number } | null>(null);
  const [fees, setFees] = useState<{ summary: { totalOutstandingPaise: number; totalPaidPaise: number }; charges: unknown[] } | null>(null);
  const [reportCards, setReportCards] = useState<{ exam_name: string; snapshot_json?: { percentage?: number } }[]>([]);
  const [homework, setHomework] = useState<{ id: string; title: string; dueDate?: string; due_date?: string; subjectName?: string; subject_name?: string }[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Generation guard prevents stale async responses on rapid child/year switching (SW-08 / SW-11 / SW-17)
  const generationRef = useRef(0);

  const pickDefaultChildSession = (child: LinkedChild | undefined): string => {
    if (!child) return '';
    const enrollments = child.enrollments || [];
    return (
      enrollments.find((e) => e.isDefault || e.status === 'active')?.academicSessionId ||
      enrollments[0]?.academicSessionId ||
      child.academicSessionId ||
      ''
    );
  };

  useEffect(() => {
    const controller = new AbortController();
    async function loadInitialContext() {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const childRes = await api.guardians.myChildren(controller.signal);
        const list = (childRes.data || []) as LinkedChild[];
        setChildren(list);
        if (list[0]) {
          setSelectedChildId(list[0].studentId);
          setSelectedSessionId(pickDefaultChildSession(list[0]));
        }
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load linked family records.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void loadInitialContext();
    return () => controller.abort();
  }, []);

  const activeChild = children.find((c) => c.studentId === selectedChildId);
  const activeScope = activeChild?.accessScope || 'full';
  const canReadAcademics = activeScope === 'full' || activeScope === 'academics_only';
  const canReadFees = activeScope === 'full' || activeScope === 'fees_only';

  const childEnrollments: ChildEnrollment[] = activeChild?.enrollments?.length
    ? activeChild.enrollments
    : activeChild?.academicSessionId
    ? [
        {
          id: activeChild.academicSessionId,
          academicSessionId: activeChild.academicSessionId,
          sessionName: activeChild.sessionName || 'Current Session',
          sessionStatus: 'active',
          sectionId: activeChild.currentSectionId || '',
          className: activeChild.className,
          sectionName: activeChild.sectionName,
          rollNumber: activeChild.rollNumber,
          status: activeChild.currentEnrollmentStatus || 'active',
        },
      ]
    : [];
  const activeEnrollment =
    childEnrollments.find((e) => e.academicSessionId === selectedSessionId) || childEnrollments[0] || null;

  const handleSelectChild = (newChildId: string) => {
    const nextChild = children.find((c) => c.studentId === newChildId);
    setSelectedChildId(newChildId);
    setSelectedSessionId(pickDefaultChildSession(nextChild));
  };

  useEffect(() => {
    if (!selectedChildId || !activeChild) return;
    const gen = ++generationRef.current;
    const controller = new AbortController();

    async function loadSelectedChildScope() {
      setIsLoading(true);
      setErrorMsg(null);
      setAttendance(null);
      setFees(null);
      setReportCards([]);
      setHomework([]);

      const academicRequests = canReadAcademics
        ? Promise.allSettled([
            api.attendance.getSummary(selectedChildId, selectedSessionId || undefined, controller.signal),
            api.results.getReportCards(selectedChildId, selectedSessionId || undefined, controller.signal),
            api.homework.list({ studentId: selectedChildId, academicSessionId: selectedSessionId || undefined }, controller.signal),
          ])
        : Promise.resolve(null);

      const feeRequest = canReadFees
        ? Promise.allSettled([
            api.fees.getStudentStatement(selectedChildId, selectedSessionId || undefined, controller.signal),
          ])
        : Promise.resolve(null);

      try {
        const [acadResults, feeResults] = await Promise.all([academicRequests, feeRequest]);

        if (gen !== generationRef.current || controller.signal.aborted) return;

        const allSettled: PromiseSettledResult<unknown>[] = [];
        if (acadResults) {
          const [attRes, repRes, hwRes] = acadResults;
          allSettled.push(attRes, repRes, hwRes);
          if (attRes.status === 'fulfilled' && attRes.value.data) {
            setAttendance(attRes.value.data);
          }
          if (repRes.status === 'fulfilled' && Array.isArray(repRes.value.data)) {
            setReportCards(repRes.value.data);
          }
          if (hwRes.status === 'fulfilled' && Array.isArray(hwRes.value.data)) {
            setHomework(hwRes.value.data);
          }
        }
        if (feeResults) {
          const [feeRes] = feeResults;
          allSettled.push(feeRes);
          if (feeRes.status === 'fulfilled' && feeRes.value.data) {
            setFees(feeRes.value.data);
          }
        }

        const unexpectedFailures = allSettled.filter(
          (r): r is PromiseRejectedResult =>
            r.status === 'rejected' &&
            (r.reason as { name?: string; status?: number })?.name !== 'AbortError' &&
            (r.reason as { status?: number })?.status !== 403
        );
        if (allSettled.length > 0 && unexpectedFailures.length === allSettled.length) {
          const firstErr = unexpectedFailures[0]?.reason;
          setErrorMsg(firstErr instanceof Error ? firstErr.message : 'Unable to load records for selected child.');
        }
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError' || gen !== generationRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load records for selected child.');
      } finally {
        if (gen === generationRef.current && !controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadSelectedChildScope();
    return () => controller.abort();
  }, [selectedChildId, selectedSessionId, activeChild, canReadAcademics, canReadFees]);

  const childContextQuery = selectedChildId
    ? `?studentId=${encodeURIComponent(selectedChildId)}${
        selectedSessionId ? `&academicSessionId=${encodeURIComponent(selectedSessionId)}` : ''
      }`
    : '';

  return (
    <PortalLayout
      role="parent"
      title="Parent & Guardian Portal"
      subtitle={
        activeChild
          ? `Viewing ${activeChild.firstName} ${activeChild.lastName} (${activeChild.admissionNumber})${
              activeEnrollment
                ? ` • ${activeEnrollment.className || 'N/A'}${
                    activeEnrollment.sectionName ? ` Sec ${activeEnrollment.sectionName}` : ''
                  } (${activeEnrollment.sessionName})`
                : ''
            }`
          : 'Verified Multi-Child Academic & Fee Overview'
      }
    >
      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Child & Session Selectors */}
      <Card className="p-4 border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
            <Users className="w-4 h-4 text-indigo-600" />
            <span>Select Child:</span>
          </div>
          <select
            value={selectedChildId}
            onChange={(e) => handleSelectChild(e.target.value)}
            aria-label="Select Linked Child"
            className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-2 bg-slate-50 text-slate-900"
          >
            {children.map((c) => (
              <option key={c.studentId} value={c.studentId}>
                {c.firstName} {c.lastName} ({c.admissionNumber}) — {c.className || 'N/A'} {c.sectionName || ''}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <Layers className="w-4 h-4 text-indigo-600" />
            <span>Child Session:</span>
          </div>
          <select
            value={selectedSessionId}
            onChange={(e) => setSelectedSessionId(e.target.value)}
            aria-label="Select Child Academic Year"
            disabled={childEnrollments.length === 0}
            className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-2 bg-slate-50 text-slate-900 disabled:opacity-60"
          >
            {childEnrollments.length === 0 ? (
              <option value="">No Enrollment Years</option>
            ) : (
              childEnrollments.map((enr) => (
                <option key={enr.id} value={enr.academicSessionId}>
                  {enr.sessionName} — {enr.className || 'Class'}
                  {enr.sectionName ? ` (${enr.sectionName})` : ''}
                  {enr.status !== 'active' ? ` [${enr.status}]` : ''}
                </option>
              ))
            )}
          </select>
          {activeEnrollment && (
            <div className="flex items-center gap-2 text-[11px] text-slate-600">
              <span className="font-mono font-semibold">Roll: {activeEnrollment.rollNumber || '--'}</span>
              <Badge variant={activeEnrollment.status === 'active' ? 'success' : 'info'} className="capitalize">
                {activeEnrollment.status}
              </Badge>
            </div>
          )}
        </div>
      </Card>

      {/* Child Summary Cards */}
      <div
        className={`grid grid-cols-1 gap-6 ${
          canReadAcademics && canReadFees
            ? 'sm:grid-cols-3'
            : canReadAcademics
            ? 'sm:grid-cols-2'
            : 'sm:grid-cols-1'
        }`}
      >
        {canReadAcademics && (
          <>
            <StatCard
              title="Attendance"
              value={
                isLoading
                  ? '...'
                  : attendance?.percentage !== null && attendance?.percentage !== undefined
                  ? `${attendance.percentage}%`
                  : 'No Logs'
              }
              description={attendance ? `${attendance.presentDays} / ${attendance.totalDays} days` : 'Session attendance'}
              icon={<CalendarCheck className="w-5 h-5" />}
              color="emerald"
            />
            <StatCard
              title="Published Results"
              value={
                isLoading
                  ? '...'
                  : reportCards[0]?.snapshot_json?.percentage !== undefined
                  ? `${reportCards[0].snapshot_json.percentage}%`
                  : 'Pending'
              }
              description={reportCards[0]?.exam_name || 'Latest published examination'}
              icon={<Award className="w-5 h-5" />}
              color="indigo"
            />
          </>
        )}
        {canReadFees && (
          <StatCard
            title="Fee Balance"
            value={
              isLoading
                ? '...'
                : fees
                ? formatCurrency((fees.summary.totalOutstandingPaise || 0) / 100)
                : 'Unavailable'
            }
            description={fees ? `Total Paid: ${formatCurrency((fees.summary.totalPaidPaise || 0) / 100)}` : 'Selected session balance'}
            icon={<CreditCard className="w-5 h-5" />}
            color={fees && fees.summary.totalOutstandingPaise > 0 ? 'amber' : 'emerald'}
          />
        )}
      </div>

      {/* Homework & Actions */}
      <div className={`grid grid-cols-1 gap-6 ${canReadAcademics ? 'lg:grid-cols-2' : ''}`}>
        {canReadAcademics && (
          <Card className="p-6 border-slate-200 space-y-4">
            <CardHeader className="p-0 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-indigo-600" /> Recent Class Homework
              </CardTitle>
              <Badge variant="info">{homework.length}</Badge>
            </CardHeader>
            {homework.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No published homework items for the selected context.</p>
            ) : (
              <div className="space-y-3">
                {homework.slice(0, 5).map((hw) => (
                  <div key={hw.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex justify-between items-center">
                    <div>
                      <strong className="text-slate-900 block">{hw.title}</strong>
                      <span className="text-slate-500">{hw.subjectName || hw.subject_name || ''}</span>
                    </div>
                    <span className="font-mono text-slate-600 text-[11px]">Due {formatDate(hw.dueDate || hw.due_date || '')}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        <Card className="p-6 border-slate-200 flex flex-col justify-between space-y-4">
          <div className="space-y-1.5">
            <h3 className="font-bold text-slate-900 text-sm">Guardian Permissions & Actions</h3>
            <p className="text-xs text-slate-500">
              Authorized Scope: <strong className="uppercase">{activeScope}</strong> • Relationship:{' '}
              <strong className="capitalize">{activeChild?.relationship || 'guardian'}</strong>
            </p>
            {!canReadAcademics && (
              <p className="text-[11px] text-amber-700 font-medium">
                Academic attendance, exam results, and homework are hidden under fees-only guardian access.
              </p>
            )}
            {!canReadFees && (
              <p className="text-[11px] text-amber-700 font-medium">
                Fee statements and online UPI payments are hidden under academics-only guardian access.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            {canReadFees && (
              <Link href={childContextQuery ? `/student/fees${childContextQuery}` : '/student/fees'}>
                <Button size="sm" className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold">
                  View Statement & Pay UPI
                </Button>
              </Link>
            )}
            {canReadAcademics && (
              <>
                <Link href={childContextQuery ? `/student/attendance${childContextQuery}` : '/student/attendance'}>
                  <Button size="sm" variant="outline" className="text-xs">
                    Attendance Log
                  </Button>
                </Link>
                <Link href={childContextQuery ? `/student/results${childContextQuery}` : '/student/results'}>
                  <Button size="sm" variant="outline" className="text-xs">
                    Report Cards
                  </Button>
                </Link>
                <Link href={childContextQuery ? `/student/academics-ops${childContextQuery}` : '/student/academics-ops'}>
                  <Button size="sm" variant="outline" className="text-xs">
                    Timetable & Homework
                  </Button>
                </Link>
              </>
            )}
            <Link href={childContextQuery ? `/student/documents${childContextQuery}` : '/student/documents'}>
              <Button size="sm" variant="outline" className="text-xs">
                Document Vault
              </Button>
            </Link>
            <Link href="/student/notices">
              <Button size="sm" variant="outline" className="text-xs">
                School Circulars
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    </PortalLayout>
  );
}
