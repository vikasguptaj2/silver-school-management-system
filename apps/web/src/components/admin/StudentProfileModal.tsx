'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Modal } from '../ui/Modal';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { api, formatApiError } from '../../lib/api';
import { formatCurrency, formatDate } from '../../lib/utils';
import { resolveAccountLifecycle } from '@sdicusasa/shared';
import {
  FileText,
  Download,
  ExternalLink,
  UploadCloud,
  Power,
  KeyRound,
  CalendarCheck,
  Award,
  CreditCard,
  Users,
  BookOpen,
  User,
  ShieldCheck,
  LogOut,
  Search,
  UserPlus,
} from 'lucide-react';

export interface UnifiedStudentItem {
  id: string;
  profileId?: string | null;
  admissionNumber: string;
  rollNumber?: string | null;
  firstName: string;
  middleName?: string | null;
  lastName: string;
  dateOfBirth: string;
  gender: string;
  admissionDate?: string;
  initialAdmittedAt?: string;
  fatherName?: string | null;
  contactPhone?: string | null;
  emergencyContact?: string | null;
  status: string;
  identityStatus?: string;
  email?: string | null;
  accountStatus?: string | null;
  membershipStatus?: string | null;
  mustChangePassword?: boolean | null;
  lastLoginAt?: string | null;
  activeSessionsCount?: number;
  provisioningStatus?: string;
  provisioningError?: string | null;
  class?: { name?: string } | null;
  user?: { email?: string } | null;
}

export interface StudentEnrollmentHistory {
  id: string;
  academicSessionId?: string;
  sessionName?: string;
  className?: string;
  sectionName?: string;
  rollNumber?: string | null;
  status: string;
}

export interface StudentGuardianItem {
  linkId: string;
  guardianId?: string;
  guardianCode?: string | null;
  fullName: string;
  relationship: string;
  phone: string;
  verificationStatus: string;
  accessScope?: string;
}

export interface StudentVaultDocumentItem {
  id: string;
  academicSessionId?: string | null;
  sessionName?: string | null;
  sourceApplicationNumber?: string | null;
  mediaAssetId: string;
  documentType: string;
  title: string;
  versionNumber: number;
  verificationStatus: string;
  fileName?: string | null;
  resourceType?: string;
  format?: string | null;
}

type ProfileTab =
  | 'overview'
  | 'academics'
  | 'attendance'
  | 'results'
  | 'fees'
  | 'documents'
  | 'parents'
  | 'account';

interface Props {
  student: UnifiedStudentItem | null;
  selectedSessionId: string;
  isReadOnlySession: boolean;
  studentDetail: {
    student?: Partial<UnifiedStudentItem> | null;
    enrollments: StudentEnrollmentHistory[];
    guardians: StudentGuardianItem[];
  } | null;
  studentVaultDocs: StudentVaultDocumentItem[];
  vaultUploading: boolean;
  vaultDocType: string;
  setVaultDocType: (v: string) => void;
  vaultDocTitle: string;
  setVaultDocTitle: (v: string) => void;
  vaultError: string | null;
  guardianForm: {
    fullName: string;
    phone: string;
    email: string;
    relationship: 'father' | 'mother' | 'legal_guardian' | 'sibling' | 'grandparent' | 'other';
    accessScope: 'full' | 'academics_only' | 'fees_only';
    initialPassword: string;
  };
  setGuardianForm: React.Dispatch<
    React.SetStateAction<{
      fullName: string;
      phone: string;
      email: string;
      relationship: 'father' | 'mother' | 'legal_guardian' | 'sibling' | 'grandparent' | 'other';
      accessScope: 'full' | 'academics_only' | 'fees_only';
      initialPassword: string;
    }>
  >;
  onClose: () => void;
  onInviteGuardian: (e: React.FormEvent) => void;
  onLinkExistingGuardian: (guardianId: string, relationship: 'father' | 'mother' | 'legal_guardian' | 'sibling' | 'grandparent' | 'other', accessScope: 'full' | 'academics_only' | 'fees_only') => void;
  onRevokeGuardian: (linkId: string) => void;
  onOpenVaultDoc: (mediaAssetId: string, download?: boolean) => void;
  onUploadVaultDoc: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onIssueCertificate: (type: 'bonafide' | 'transfer' | 'character' | 'fee_clearance') => void;
  onLifecycleWithdraw: () => void;
  onRetryProvisioning: (stu: UnifiedStudentItem, initialPassword?: string) => void;
  onToggleStatus: (stu: UnifiedStudentItem) => void;
  onToggleSuspend: (stu: UnifiedStudentItem) => void;
  onRevokeSessions: (stu: UnifiedStudentItem) => void;
  onOpenPasswordModal: (stu: UnifiedStudentItem) => void;
}

export function StudentProfileModal({
  student,
  selectedSessionId,
  isReadOnlySession,
  studentDetail,
  studentVaultDocs,
  vaultUploading,
  vaultDocType,
  setVaultDocType,
  vaultDocTitle,
  setVaultDocTitle,
  vaultError,
  guardianForm,
  setGuardianForm,
  onClose,
  onInviteGuardian,
  onLinkExistingGuardian,
  onRevokeGuardian,
  onOpenVaultDoc,
  onUploadVaultDoc,
  onIssueCertificate,
  onLifecycleWithdraw,
  onRetryProvisioning,
  onToggleStatus,
  onToggleSuspend,
  onRevokeSessions,
  onOpenPasswordModal,
}: Props) {
  const prevStudentIdRef = useRef<string | null>(null);
  const [activeTab, setActiveTab] = useState<ProfileTab>('overview');
  const [attSummary, setAttSummary] = useState<{
    percentage: number | null;
    presentDays: number;
    absentDays: number;
    lateDays: number;
    records: Array<{ id: string; attendance_date?: string; status: string }>;
  } | null>(null);
  const [resultsList, setResultsList] = useState<Array<{
    id: string;
    exam_name: string;
    session_name?: string;
    snapshot_json?: { percentage?: number; totalObtained?: number; totalMax?: number };
  }>>([]);
  const [feeStatement, setFeeStatement] = useState<{
    summary: { totalDuePaise: number; totalPaidPaise: number; totalOutstandingPaise: number };
    charges: Array<{ id: string; description_snapshot: string; balancePaise: number; status: string }>;
  } | null>(null);
  const [tabLoading, setTabLoading] = useState(false);
  const [tabError, setTabError] = useState<string | null>(null);
  const [guardianSearchQuery, setGuardianSearchQuery] = useState('');
  const [matchedExistingGuardians, setMatchedExistingGuardians] = useState<
    Array<{ id: string; guardianCode?: string | null; fullName: string; phone: string; email?: string | null; linkedStudents?: Array<{ studentName: string }> }>
  >([]);
  const [isSearchingGuardians, setIsSearchingGuardians] = useState(false);
  const [provisionTempPassword, setProvisionTempPassword] = useState('');

  useEffect(() => {
    if (activeTab !== 'parents' || !guardianSearchQuery.trim()) {
      const clearTimer = setTimeout(() => {
        setMatchedExistingGuardians([]);
        setIsSearchingGuardians(false);
      }, 0);
      return () => clearTimeout(clearTimer);
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearchingGuardians(true);
      try {
        const res = await api.guardians.listAdmin({ search: guardianSearchQuery.trim() }, controller.signal);
        if (!controller.signal.aborted && Array.isArray(res.data)) {
          setMatchedExistingGuardians(res.data.slice(0, 6));
        }
      } catch {
        // Ignore transient cancellation
      } finally {
        if (!controller.signal.aborted) setIsSearchingGuardians(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeTab, guardianSearchQuery]);

  useEffect(() => {
    if (!student?.id) return;
    const studentId = student.id;
    const controller = new AbortController();

    const timer = setTimeout(() => {
      if (prevStudentIdRef.current !== studentId) {
        prevStudentIdRef.current = studentId;
        setActiveTab('overview');
      }
      setAttSummary(null);
      setResultsList([]);
      setFeeStatement(null);
      setTabError(null);
      setTabLoading(true);

      void (async () => {
        try {
          const [attRes, resRes, feeRes] = await Promise.allSettled([
            api.attendance.getSummary(studentId, selectedSessionId || undefined, controller.signal),
            api.results.getReportCards(studentId, selectedSessionId || undefined, controller.signal),
            api.fees.getStudentStatement(studentId, selectedSessionId || undefined, controller.signal),
          ]);
          if (controller.signal.aborted) return;

          if (attRes.status === 'fulfilled' && attRes.value?.data) {
            setAttSummary(attRes.value.data);
          }
          if (resRes.status === 'fulfilled' && Array.isArray(resRes.value?.data)) {
            setResultsList(resRes.value.data);
          }
          if (feeRes.status === 'fulfilled' && feeRes.value?.data) {
            setFeeStatement(feeRes.value.data);
          }
        } catch (err: unknown) {
          if ((err as Error)?.name !== 'AbortError') {
            setTabError(formatApiError(err, 'Unable to load student academic/financial records.'));
          }
        } finally {
          if (!controller.signal.aborted) setTabLoading(false);
        }
      })();
    }, 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [student?.id, selectedSessionId]);

  const tabs: Array<{ id: ProfileTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: User },
    { id: 'academics', label: 'Academics', icon: BookOpen },
    { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
    { id: 'results', label: 'Results', icon: Award },
    { id: 'fees', label: 'Fees', icon: CreditCard },
    { id: 'documents', label: 'Documents', icon: FileText },
    { id: 'parents', label: 'Parents', icon: Users },
    { id: 'account', label: 'Account', icon: ShieldCheck },
  ];

  const mergedStudent: UnifiedStudentItem | null = student
    ? {
        ...student,
        ...(studentDetail?.student || {}),
        identityStatus: studentDetail?.student?.identityStatus ?? student.identityStatus ?? student.status,
      }
    : null;

  const accountLifecycle = mergedStudent
    ? resolveAccountLifecycle({
        profileId: mergedStudent.profileId,
        provisioningStatus: mergedStudent.provisioningStatus,
        entityStatus: mergedStudent.identityStatus ?? mergedStudent.status,
        accountStatus: mergedStudent.accountStatus,
        membershipStatus: mergedStudent.membershipStatus,
        mustChangePassword: mergedStudent.mustChangePassword,
        provisioningError: mergedStudent.provisioningError,
      })
    : null;

  return (
    <Modal
      isOpen={Boolean(mergedStudent)}
      onClose={onClose}
      title={mergedStudent ? `${mergedStudent.firstName} ${mergedStudent.lastName} — Unified Profile` : 'Student Profile'}
      maxWidth="xl"
    >
      {mergedStudent && accountLifecycle && (
        <div className="space-y-4 text-xs">
          {/* Student Header Card */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-slate-900 text-white rounded-2xl">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-black text-base shadow-sm shrink-0">
                {mergedStudent.firstName?.[0]}{mergedStudent.lastName?.[0]}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="font-black text-sm">{mergedStudent.firstName} {mergedStudent.middleName || ''} {mergedStudent.lastName}</h4>
                  <Badge variant={accountLifecycle.badgeVariant} className="text-[10px]">
                    {accountLifecycle.label}
                  </Badge>
                </div>
                <p className="font-mono text-indigo-300 font-bold text-[11px] mt-0.5">
                  {mergedStudent.admissionNumber} • {mergedStudent.class?.name || 'Enrolled'} • Roll: {mergedStudent.rollNumber || '--'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="px-2.5 py-1.5 rounded-lg bg-white/10">
                <span className="text-slate-300 block">Attendance</span>
                <strong>{attSummary?.percentage !== null && attSummary?.percentage !== undefined ? `${attSummary.percentage}%` : '--'}</strong>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-white/10">
                <span className="text-slate-300 block">Fee Dues</span>
                <strong>{feeStatement ? formatCurrency((feeStatement.summary.totalOutstandingPaise || 0) / 100) : '--'}</strong>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-white/10">
                <span className="text-slate-300 block">Documents</span>
                <strong>{studentVaultDocs.length}</strong>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-white/10">
                <span className="text-slate-300 block">Parents</span>
                <strong>{studentDetail?.guardians?.length ?? 0}</strong>
              </div>
            </div>
          </div>

          {/* 8-Tab Navigation Strip */}
          <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto pb-1">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-lg font-bold whitespace-nowrap transition-all cursor-pointer ${
                    active ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {tabError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
              {tabError}
            </div>
          )}

          {/* Tab Panels */}
          <div className="max-h-[55vh] overflow-y-auto pr-1 space-y-4">
            {activeTab === 'overview' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-slate-400 font-semibold block">Date of Birth / Gender</span>
                  <strong className="text-slate-800">{formatDate(mergedStudent.dateOfBirth)} ({mergedStudent.gender})</strong>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-slate-400 font-semibold block">Father / Guardian</span>
                  <strong className="text-slate-800">{mergedStudent.fatherName || 'Not specified'}</strong>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-slate-400 font-semibold block">Primary &amp; Emergency Phone</span>
                  <strong className="text-slate-800 font-mono">{mergedStudent.contactPhone || mergedStudent.emergencyContact || 'N/A'}</strong>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-slate-400 font-semibold block">Initial Admission Date</span>
                  <strong className="text-slate-800">{formatDate(mergedStudent.admissionDate || mergedStudent.initialAdmittedAt)}</strong>
                </div>
              </div>
            )}

            {activeTab === 'academics' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <h5 className="font-bold text-slate-800">Multi-Year Enrollment History</h5>
                  {!studentDetail || studentDetail.enrollments.length === 0 ? (
                    <p className="text-slate-400 italic">No enrollment history loaded.</p>
                  ) : (
                    studentDetail.enrollments.map((enr) => (
                      <div key={enr.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                        <div>
                          <strong className="text-slate-900">{enr.sessionName}</strong>
                          <p className="text-slate-600">{enr.className} (Section {enr.sectionName}) {enr.rollNumber ? `• Roll #${enr.rollNumber}` : ''}</p>
                        </div>
                        <Badge variant={enr.status === 'active' ? 'success' : 'default'}>{enr.status}</Badge>
                      </div>
                    ))
                  )}
                </div>

                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <h5 className="font-bold text-slate-800">Official Certificates &amp; Enrollment Status</h5>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => onIssueCertificate('bonafide')}>
                      Issue Bonafide Certificate
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => onIssueCertificate('fee_clearance')}>
                      Fee Clearance Certificate
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => onIssueCertificate('transfer')}>
                      Issue Transfer Certificate (TC)
                    </Button>
                    {mergedStudent.status === 'active' && !isReadOnlySession && (
                      <Button type="button" size="sm" variant="outline" onClick={onLifecycleWithdraw} className="text-rose-700 border-rose-200 hover:bg-rose-50">
                        Withdraw Student
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'attendance' && (
              <div className="space-y-3">
                {tabLoading ? (
                  <p className="text-slate-400">Loading attendance summary...</p>
                ) : !attSummary ? (
                  <p className="text-slate-400 italic">No attendance records recorded for this academic session.</p>
                ) : (
                  <>
                    <div className="grid grid-cols-3 gap-3">
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                        <span className="text-emerald-700 block">Present</span>
                        <strong className="text-base text-emerald-900">{attSummary.presentDays} days</strong>
                      </div>
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                        <span className="text-rose-700 block">Absent</span>
                        <strong className="text-base text-rose-900">{attSummary.absentDays} days</strong>
                      </div>
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                        <span className="text-amber-700 block">Late / Half Day</span>
                        <strong className="text-base text-amber-900">{attSummary.lateDays} days</strong>
                      </div>
                    </div>
                    <div className="space-y-1">
                      {(attSummary.records || []).slice(0, 10).map((rec) => (
                        <div key={rec.id} className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-100 flex justify-between">
                          <span className="font-mono font-semibold">{formatDate(rec.attendance_date)}</span>
                          <Badge variant={rec.status === 'present' ? 'success' : rec.status === 'absent' ? 'danger' : 'warning'}>
                            {rec.status}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {activeTab === 'results' && (
              <div className="space-y-2">
                {resultsList.length === 0 ? (
                  <p className="text-slate-400 italic py-4 text-center">No published examination report cards for this session yet.</p>
                ) : (
                  resultsList.map((card) => (
                    <div key={card.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                      <div>
                        <strong className="text-slate-900 block">{card.exam_name}</strong>
                        <span className="text-slate-500">{card.session_name}</span>
                      </div>
                      <div className="text-right">
                        <strong className="text-sm text-indigo-700">
                          {card.snapshot_json?.percentage ?? '--'}%
                        </strong>
                        <span className="block text-[11px] text-slate-500">
                          {card.snapshot_json?.totalObtained ?? 0} / {card.snapshot_json?.totalMax ?? 0}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'fees' && (
              <div className="space-y-3">
                {!feeStatement ? (
                  <p className="text-slate-400 italic py-4 text-center">No fee charges generated for this student in this session.</p>
                ) : (
                  <>
                    <div className="grid grid-cols-3 gap-3">
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                        <span className="text-slate-500 block">Total Billed</span>
                        <strong>{formatCurrency((feeStatement.summary.totalDuePaise || 0) / 100)}</strong>
                      </div>
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                        <span className="text-emerald-700 block">Paid</span>
                        <strong className="text-emerald-900">{formatCurrency((feeStatement.summary.totalPaidPaise || 0) / 100)}</strong>
                      </div>
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                        <span className="text-rose-700 block">Outstanding</span>
                        <strong className="text-rose-900">{formatCurrency((feeStatement.summary.totalOutstandingPaise || 0) / 100)}</strong>
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <Link href={`/admin/fees?studentId=${encodeURIComponent(mergedStudent.id)}`}>
                        <Button size="sm" variant="outline">Open in Fee Collection Workspace</Button>
                      </Link>
                    </div>
                  </>
                )}
              </div>
            )}

            {activeTab === 'documents' && (
              <div className="space-y-3">
                {vaultError && <p className="text-rose-600 font-medium">{vaultError}</p>}
                {studentVaultDocs.length === 0 ? (
                  <p className="text-slate-400 italic">No permanent vault documents archived yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {studentVaultDocs.map((vdoc) => (
                      <div key={vdoc.id} className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-800 block truncate">
                            <FileText className="w-3.5 h-3.5 inline mr-1 text-indigo-600" />
                            {vdoc.title} <span className="font-mono text-[10px] text-slate-500">v{vdoc.versionNumber}</span>
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {vdoc.sessionName || 'Permanent'}
                            {vdoc.sourceApplicationNumber ? ` • From ${vdoc.sourceApplicationNumber}` : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button type="button" onClick={() => onOpenVaultDoc(vdoc.mediaAssetId, false)} className="text-indigo-600 font-semibold hover:underline cursor-pointer inline-flex items-center gap-0.5">
                            View <ExternalLink className="w-3 h-3" />
                          </button>
                          <button type="button" onClick={() => onOpenVaultDoc(vdoc.mediaAssetId, true)} className="text-slate-600 font-semibold hover:underline cursor-pointer">
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                  <select
                    value={vaultDocType}
                    onChange={(e) => setVaultDocType(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    aria-label="Document category"
                  >
                    <option value="student_document">General Document</option>
                    <option value="student_photo">Student Photo</option>
                    <option value="birth_certificate">Birth Certificate</option>
                    <option value="transfer_certificate">Transfer Certificate</option>
                    <option value="report_card">Report Card</option>
                    <option value="certificate">Certificate</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Document title (e.g. Transfer Certificate)"
                    value={vaultDocTitle}
                    onChange={(e) => setVaultDocTitle(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200"
                  />
                  <label className={`px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 font-semibold flex items-center justify-center gap-1 cursor-pointer hover:bg-indigo-100 ${vaultUploading ? 'opacity-50 pointer-events-none' : ''}`}>
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>{vaultUploading ? 'Uploading...' : 'Add Document'}</span>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={onUploadVaultDoc}
                      className="sr-only"
                      disabled={vaultUploading}
                    />
                  </label>
                </div>
              </div>
            )}

            {activeTab === 'parents' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h5 className="font-bold text-slate-800">Verified Parent &amp; Guardian Links ({studentDetail?.guardians.length || 0})</h5>
                  <Link href="/admin/students?tab=guardians" onClick={onClose} className="text-indigo-600 font-semibold hover:underline">
                    Open Global Parent Directory →
                  </Link>
                </div>

                {(studentDetail?.guardians || []).map((g) => (
                  <div key={g.linkId} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                    <span>
                      <strong>{g.fullName}</strong> ({g.relationship.replace('_', ' ')}) • {g.phone}
                      {g.guardianCode ? <span className="ml-1.5 font-mono text-indigo-600">[{g.guardianCode}]</span> : null}{' '}
                      <Badge variant={g.verificationStatus === 'verified' ? 'success' : 'default'}>{g.verificationStatus}</Badge>
                    </span>
                    {g.verificationStatus === 'verified' && (
                      <button type="button" onClick={() => onRevokeGuardian(g.linkId)} className="text-rose-600 font-semibold hover:underline cursor-pointer shrink-0">
                        Revoke
                      </button>
                    )}
                  </div>
                ))}

                {/* Search Existing Guardian Before Creating Duplicate */}
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <label className="font-bold text-slate-700 flex items-center gap-1.5">
                    <Search className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Search Existing Parent Account (Prevent Duplicates for Siblings)</span>
                  </label>
                  <input
                    type="text"
                    value={guardianSearchQuery}
                    onChange={(e) => setGuardianSearchQuery(e.target.value)}
                    placeholder="Search existing guardian by name, phone, GRD code, or email..."
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                  {isSearchingGuardians && <p className="text-slate-400">Searching parent directory...</p>}
                  {matchedExistingGuardians.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {matchedExistingGuardians.map((mg) => (
                        <div key={mg.id} className="p-2 rounded-lg bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <strong className="text-slate-900">{mg.fullName}</strong>{' '}
                            {mg.guardianCode && <span className="font-mono text-[10px] text-indigo-600">({mg.guardianCode})</span>}
                            <span className="block text-[11px] text-slate-500">
                              Phone: {mg.phone}{mg.email ? ` • ${mg.email}` : ''}
                              {mg.linkedStudents?.length ? ` • Linked: ${mg.linkedStudents.map((c) => c.studentName).join(', ')}` : ''}
                            </span>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              onLinkExistingGuardian(mg.id, guardianForm.relationship, guardianForm.accessScope);
                              setGuardianSearchQuery('');
                              setMatchedExistingGuardians([]);
                            }}
                            className="gap-1 text-indigo-700 border-indigo-200"
                          >
                            <UserPlus className="w-3 h-3" /> Link Existing Parent
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <form onSubmit={onInviteGuardian} className="p-3 rounded-xl bg-indigo-50/50 border border-indigo-200 space-y-2">
                  <strong className="text-indigo-950 block">Or Register &amp; Link New Parent Account</strong>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Parent Name"
                      value={guardianForm.fullName}
                      onChange={(e) => setGuardianForm({ ...guardianForm, fullName: e.target.value })}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Mobile Phone"
                      value={guardianForm.phone}
                      onChange={(e) => setGuardianForm({ ...guardianForm, phone: e.target.value })}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                    <select
                      value={guardianForm.relationship}
                      onChange={(e) =>
                        setGuardianForm({
                          ...guardianForm,
                          relationship: e.target.value as 'father' | 'mother' | 'legal_guardian' | 'sibling' | 'grandparent' | 'other',
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="father">Father</option>
                      <option value="mother">Mother</option>
                      <option value="legal_guardian">Legal Guardian</option>
                      <option value="other">Other</option>
                    </select>
                    <select
                      value={guardianForm.accessScope}
                      onChange={(e) =>
                        setGuardianForm({
                          ...guardianForm,
                          accessScope: e.target.value as 'full' | 'academics_only' | 'fees_only',
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="full">Full Scope</option>
                      <option value="academics_only">Academics Only</option>
                      <option value="fees_only">Fees Only</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="email"
                      placeholder="Email (optional)"
                      value={guardianForm.email}
                      onChange={(e) => setGuardianForm({ ...guardianForm, email: e.target.value })}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                    <input
                      type="password"
                      minLength={8}
                      placeholder="Temp Password (auto if blank)"
                      value={guardianForm.initialPassword}
                      onChange={(e) => setGuardianForm({ ...guardianForm, initialPassword: e.target.value })}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                    <Button type="submit" size="sm">Link Parent Account</Button>
                  </div>
                </form>
              </div>
            )}

            {activeTab === 'account' && (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-slate-200/70">
                    <span className="font-bold text-slate-800">Portal Access Status</span>
                    <Badge variant={accountLifecycle.badgeVariant}>{accountLifecycle.label}</Badge>
                  </div>
                  <p className="text-[11px] text-slate-500">{accountLifecycle.description}</p>
                  <p><strong>Login Admission ID:</strong> <span className="font-mono text-indigo-700">{mergedStudent.admissionNumber}</span></p>
                  <p><strong>Account Email:</strong> {mergedStudent.email || mergedStudent.user?.email || <span className="text-slate-400 italic">Not yet provisioned</span>}</p>
                  <p><strong>Active Browser Sessions:</strong> {mergedStudent.profileId ? (mergedStudent.activeSessionsCount ?? 0) : 0}</p>
                  {mergedStudent.lastLoginAt && (
                    <p><strong>Last Sign-In:</strong> {formatDate(mergedStudent.lastLoginAt)}</p>
                  )}
                  {mergedStudent.provisioningError && (
                    <p className="text-rose-700 font-medium"><strong>Last Provisioning Error:</strong> {mergedStudent.provisioningError}</p>
                  )}
                </div>

                {!mergedStudent.profileId || accountLifecycle.state === 'failed' || accountLifecycle.state === 'pending' || accountLifecycle.state === 'not_provisioned' ? (
                  <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-2">
                    <strong className="text-indigo-950 block">Issue Student Portal Login Credentials</strong>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        minLength={8}
                        placeholder="Temp password (min 8 chars, auto-generated if blank)"
                        value={provisionTempPassword}
                        onChange={(e) => setProvisionTempPassword(e.target.value)}
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                      />
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          onRetryProvisioning(mergedStudent, provisionTempPassword.trim() || undefined);
                          setProvisionTempPassword('');
                        }}
                      >
                        <KeyRound className="w-3.5 h-3.5 mr-1" />
                        {accountLifecycle.state === 'failed' ? 'Retry Portal Account Setup' : 'Provision Portal Credentials'}
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-2">
                  {mergedStudent.profileId && (
                    <>
                      <Button type="button" size="sm" variant="outline" onClick={() => onOpenPasswordModal(mergedStudent)} className="gap-1.5">
                        <KeyRound className="w-3.5 h-3.5" /> Reset Temporary Password
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => onRevokeSessions(mergedStudent)} className="gap-1.5 text-amber-800 border-amber-300 hover:bg-amber-50">
                        <LogOut className="w-3.5 h-3.5" /> Sign Out Active Sessions
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onToggleSuspend(mergedStudent)}
                        className={accountLifecycle.state === 'suspended' ? 'text-emerald-700 border-emerald-200' : 'text-amber-800 border-amber-200'}
                      >
                        {accountLifecycle.state === 'suspended' ? 'Unsuspend Login' : 'Suspend Login'}
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onToggleStatus(mergedStudent)}
                    className={mergedStudent.status === 'active' ? 'text-rose-700 border-rose-200' : 'text-emerald-700 border-emerald-200'}
                  >
                    <Power className="w-3.5 h-3.5 mr-1" />
                    {mergedStudent.status === 'active' ? 'Deactivate Student' : 'Reactivate Student'}
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 flex justify-end">
            <Button variant="outline" onClick={onClose}>Close Profile</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
