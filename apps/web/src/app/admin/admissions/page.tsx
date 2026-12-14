'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Modal } from '../../../components/ui/Modal';
import { Select } from '../../../components/ui/Select';
import { Input } from '../../../components/ui/Input';
import {
  IssuedCredentialBanner,
  type IssuedCredentialNotice,
} from '../../../components/admin/IssuedCredentialBanner';
import { api, formatApiError } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { SCHOOL_CLASSES, type AdmissionStatus } from '@sdicusasa/shared';
import {
  ClipboardList,
  Eye,
  Search,
  FileText,
  Phone,
  User,
  AlertCircle,
  ExternalLink,
  Check,
  Download,
  X,
  History,
  Settings,
  ShieldAlert,
} from 'lucide-react';

interface AdmissionDocumentVersionItem {
  id: string;
  versionNumber: number;
  mediaAssetId: string;
  documentType: string;
  verificationStatus: string;
  uploadedByContext: string;
  reviewerName?: string | null;
  reviewedAt?: string | null;
  reviewRemarks?: string | null;
  isActive: boolean;
  createdAt: string;
  resourceType?: string;
  format?: string | null;
  bytes?: number | null;
  fileName?: string;
}

interface AdmissionDocumentItem {
  id?: string;
  documentType?: string;
  fileName?: string;
  mediaAssetId?: string;
  secureUrl?: string;
  verificationStatus?: string;
  currentVersionNumber?: number;
  isRequired?: boolean;
  verifiedByName?: string | null;
  verifiedAt?: string | null;
  reviewerRemarks?: string | null;
  remarks?: string | null;
  resourceType?: string;
  format?: string | null;
  bytes?: number | null;
  versions?: AdmissionDocumentVersionItem[];
}

interface DocumentRequirementConfig {
  id?: string;
  documentType: string;
  displayLabel: string;
  description?: string | null;
  isRequired: boolean;
  isActive: boolean;
  maxBytes?: number;
  displayOrder?: number;
}

interface ApprovalReadinessState {
  ready: boolean;
  missingRequiredLabels?: string[];
  unverifiedRequiredLabels?: string[];
  rejectedOrCorrectionTypes?: string[];
}

interface ClassSectionOption {
  id: string;
  name: string;
  roomNumber?: string | null;
}

interface ClassListMatch {
  id: string;
  name?: string;
  code?: string;
  stream?: string;
  sections?: ClassSectionOption[];
}

interface AdminAdmissionItem {
  id: string;
  applicationNumber: string;
  studentFirstName: string;
  studentMiddleName?: string | null;
  studentLastName: string;
  dateOfBirth: string;
  gender: string;
  bloodGroup?: string | null;
  applyingForClass: string;
  stream?: string | null;
  parentName: string;
  parentRelationship: string;
  fatherName?: string | null;
  motherName?: string | null;
  phone: string;
  email: string;
  addressLine1: string;
  addressLine2?: string | null;
  city: string;
  state: string;
  pincode: string;
  previousSchool?: string | null;
  previousClass?: string | null;
  previousBoard?: string | null;
  previousClassMarks?: string | null;
  status: string;
  adminRemarks?: string | null;
  provisioningStatus?: string | null;
  provisioningError?: string | null;
  documentCount?: number;
  verifiedDocumentCount?: number;
  attentionDocumentCount?: number;
  academicSessionId?: string;
  academicSessionName?: string;
  folderPath?: string | null;
  documents?: AdmissionDocumentItem[];
  documentRequirements?: DocumentRequirementConfig[];
  approvalReadiness?: ApprovalReadinessState;
}

export default function AdminAdmissionsPage() {
  const { selectedSessionId } = useAcademicSession();
  const [admissions, setAdmissions] = useState<AdminAdmissionItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [classFilter, setClassFilter] = useState('all');

  const [selectedAdmission, setSelectedAdmission] = useState<AdminAdmissionItem | null>(null);
  const [reviewStatus, setReviewStatus] = useState<AdmissionStatus>('approved');
  const [adminRemarks, setAdminRemarks] = useState('Application and documents verified. Approved for enrollment.');
  const [selectedSectionId, setSelectedSectionId] = useState('');
  const [initialPassword, setInitialPassword] = useState('');
  const [sectionsForClass, setSectionsForClass] = useState<ClassSectionOption[]>([]);
  const [isUpdating, setIsUpdating] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [issuedCredential, setIssuedCredential] = useState<IssuedCredentialNotice | null>(null);

  // Document checklist, preview, remarks & rules configuration state
  const [docFilter, setDocFilter] = useState<'all' | 'pending' | 'verified' | 'attention'>('all');
  const [docRemarks, setDocRemarks] = useState<Record<string, string>>({});
  const [docActionLoading, setDocActionLoading] = useState<string | null>(null);
  const [expandedVersionDocId, setExpandedVersionDocId] = useState<string | null>(null);
  const [previewAsset, setPreviewAsset] = useState<{
    url: string;
    fileName: string;
    resourceType: string;
    format?: string | null;
  } | null>(null);
  const [isRulesModalOpen, setIsRulesModalOpen] = useState(false);
  const [rulesList, setRulesList] = useState<DocumentRequirementConfig[]>([]);
  const [rulesSaving, setRulesSaving] = useState(false);

  const loadAdmissions = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await api.admissions.list({
        academicSessionId: selectedSessionId || undefined,
        search: search.trim() || undefined,
        status: statusFilter === 'all' ? undefined : statusFilter,
        classId: classFilter === 'all' ? undefined : classFilter,
        limit: 50,
      });
      if (res.data) setAdmissions(res.data);
    } catch (err) {
      console.error('Failed to load admissions', err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedSessionId, search, statusFilter, classFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAdmissions();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadAdmissions]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const handleOpenReview = async (adm: AdminAdmissionItem) => {
    setSelectedAdmission(adm);
    setReviewStatus(adm.status === 'enrolled' ? 'approved' : ((adm.status as AdmissionStatus) || 'under_review'));
    setAdminRemarks(adm.adminRemarks || (adm.status === 'approved' ? 'Verified and approved.' : ''));
    setSelectedSectionId('');
    setSectionsForClass([]);
    setStatusError(null);
    setDocFilter('all');
    setPreviewAsset(null);
    setExpandedVersionDocId(null);
    setDocRemarks({});
    try {
      const detailRes = await api.admissions.get(adm.id);
      const resolvedDetail: AdminAdmissionItem = detailRes?.data || adm;
      setSelectedAdmission(resolvedDetail);

      const targetSessionId = resolvedDetail.academicSessionId || adm.academicSessionId;
      const structRes = await api.classes.list(targetSessionId || undefined);
      if (structRes?.data) {
        const list = structRes.data as ClassListMatch[];
        const targetClass = String(resolvedDetail.applyingForClass).toLowerCase();
        const targetStream = String(resolvedDetail.stream || '').toLowerCase();
        const classMatches = list.filter(
          (c: ClassListMatch) =>
            String(c.name || '').toLowerCase() === targetClass ||
            String(c.code || '').toLowerCase() === targetClass
        );
        const clsMatch =
          (targetStream
            ? classMatches.find((c) => String(c.stream || '').toLowerCase() === targetStream)
            : undefined) || classMatches[0];
        const secs = clsMatch?.sections || [];
        setSectionsForClass(secs);
        if (secs.length > 0) setSelectedSectionId(secs[0].id);
      }
    } catch {
      // Keep base row data visible if detail fetch fails
    }
  };

  const handleOpenDoc = async (
    doc: { mediaAssetId?: string; secureUrl?: string; fileName?: string; resourceType?: string; format?: string | null },
    options?: { download?: boolean; inlinePreview?: boolean }
  ) => {
    if (!doc.mediaAssetId) {
      if (doc.secureUrl) window.open(doc.secureUrl, '_blank', 'noreferrer');
      return;
    }
    try {
      const res = await api.media.getAccessUrl(doc.mediaAssetId, { download: options?.download });
      if (res.data?.url) {
        if (options?.inlinePreview && !options?.download) {
          setPreviewAsset({
            url: res.data.url,
            fileName: res.data.fileName || doc.fileName || 'Document',
            resourceType: res.data.resourceType || doc.resourceType || 'image',
            format: res.data.format || doc.format,
          });
        } else {
          window.open(res.data.url, '_blank', 'noreferrer');
        }
      }
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : 'Unable to generate secure document preview URL.');
    }
  };

  const handleReviewSingleDoc = async (
    doc: AdmissionDocumentItem,
    nextStatus: 'verified' | 'rejected' | 'correction_requested'
  ) => {
    if (!selectedAdmission || !doc.id) return;
    const remark = (docRemarks[doc.id] ?? doc.reviewerRemarks ?? '').trim();
    if ((nextStatus === 'rejected' || nextStatus === 'correction_requested') && remark.length < 3) {
      setStatusError(`Enter remarks (min 3 chars) for ${doc.documentType?.replace('_', ' ')} before flagging it.`);
      return;
    }
    setDocActionLoading(doc.id);
    setStatusError(null);
    try {
      await api.admissions.reviewDocument(selectedAdmission.id, doc.id, {
        status: nextStatus,
        remarks: remark || undefined,
      });
      const fresh = await api.admissions.get(selectedAdmission.id);
      if (fresh.data) setSelectedAdmission(fresh.data);
      showToast(`Document ${doc.documentType?.replace('_', ' ')} marked as ${nextStatus.replace('_', ' ')}`);
      void loadAdmissions();
    } catch (err: unknown) {
      setStatusError(formatApiError(err, 'Failed to update document verification status.'));
    } finally {
      setDocActionLoading(null);
    }
  };

  const handleOpenRulesModal = async () => {
    setIsRulesModalOpen(true);
    try {
      const res = await api.admissions.getRequirements('admission', true);
      if (Array.isArray(res.data)) {
        setRulesList(res.data as DocumentRequirementConfig[]);
      }
    } catch (err: unknown) {
      setStatusError(formatApiError(err, 'Could not load document rules.'));
    }
  };

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setRulesSaving(true);
    try {
      const res = await api.admissions.updateRequirements({
        scope: 'admission',
        requirements: rulesList.map((r, idx) => ({
          documentType: r.documentType,
          displayLabel: r.displayLabel,
          description: r.description ?? null,
          isRequired: r.isRequired,
          isActive: r.isActive,
          maxBytes: r.maxBytes,
          displayOrder: r.displayOrder ?? (idx + 1) * 10,
        })),
      });
      if (Array.isArray(res.data)) setRulesList(res.data as DocumentRequirementConfig[]);
      showToast('Admission document checklist rules updated.');
      setIsRulesModalOpen(false);
    } catch (err: unknown) {
      setStatusError(formatApiError(err, 'Failed to save document checklist rules.'));
    } finally {
      setRulesSaving(false);
    }
  };

  const handleRetryProvisioning = async (admId: string) => {
    setIsUpdating(true);
    try {
      const res = await api.admissions.retryProvisioning(admId);
      const data = res.data as {
        provisioningStatus?: string;
        temporaryPassword?: string | null;
        activationLink?: string | null;
      };
      if (data?.temporaryPassword || data?.activationLink) {
        setIssuedCredential({
          title: `Provisioned Login — ${selectedAdmission?.studentFirstName || ''} ${selectedAdmission?.studentLastName || ''}`,
          loginId: selectedAdmission?.applicationNumber || 'Student Admission No',
          temporaryPassword: data.temporaryPassword,
          activationLink: data.activationLink,
        });
      }
      showToast(`Provisioning status: ${data?.provisioningStatus || 'updated'}`);
      const fresh = await api.admissions.get(admId);
      if (fresh.data) setSelectedAdmission(fresh.data);
      loadAdmissions();
    } catch (err: unknown) {
      setStatusError(formatApiError(err, 'Retry provisioning failed.'));
    } finally {
      setIsUpdating(false);
    }
  };

  const handleUpdateStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAdmission) return;

    if (reviewStatus === 'rejected' && (!adminRemarks || adminRemarks.trim().length < 3)) {
      setStatusError('A specific rejection reason is mandatory (minimum 3 characters).');
      return;
    }

    setIsUpdating(true);
    setStatusError(null);

    try {
      const res = await api.admissions.updateStatus(selectedAdmission.id, {
        status: reviewStatus,
        remarks: adminRemarks.trim() || undefined,
        sectionId: reviewStatus === 'approved' && selectedSectionId ? selectedSectionId : undefined,
        initialPassword: reviewStatus === 'approved' && initialPassword.trim() ? initialPassword.trim() : undefined,
      });

      if (res.success) {
        const data = res.data as {
          admissionNumber?: string;
          provisioningStatus?: string;
          temporaryPassword?: string | null;
          activationLink?: string | null;
        };
        if (reviewStatus === 'approved' && (data?.temporaryPassword || data?.activationLink)) {
          setIssuedCredential({
            title: `Enrolled Student Credentials — ${selectedAdmission.studentFirstName} ${selectedAdmission.studentLastName}`,
            loginId: data.admissionNumber || 'Assigned Admission No',
            temporaryPassword: data.temporaryPassword,
            activationLink: data.activationLink,
          });
        }
        const suffix =
          reviewStatus === 'approved' && data?.provisioningStatus
            ? ` (Account: ${data.provisioningStatus})`
            : '';
        showToast(`Application ${selectedAdmission.applicationNumber} updated to ${reviewStatus.toUpperCase()}${suffix}`);
        setInitialPassword('');
        setSelectedAdmission(null);
        loadAdmissions();
      }
    } catch (err: unknown) {
      setStatusError(formatApiError(err, 'Failed to update admission status'));
    } finally {
      setIsUpdating(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'enrolled':
      case 'approved':
        return <Badge variant="success">{status === 'enrolled' ? 'Enrolled' : 'Approved'}</Badge>;
      case 'rejected':
      case 'cancelled':
        return <Badge variant="danger">{status}</Badge>;
      case 'under_review':
        return <Badge variant="warning">Under Review</Badge>;
      case 'correction_requested':
        return <Badge variant="info">Correction Needed</Badge>;
      default:
        return <Badge variant="default">Received</Badge>;
    }
  };

  return (
    <PortalLayout role="admin" title="Admissions Desk" subtitle="Review Public Admission Applications, Verify Documents & Enrollment Status">
      {/* Toast */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 p-4 rounded-xl bg-emerald-600 text-white shadow-xl flex items-center gap-3 animate-in fade-in slide-in-from-top-4 duration-300">
          <Check className="w-5 h-5 shrink-0" />
          <span className="text-sm font-semibold">{toastMessage}</span>
        </div>
      )}

      <IssuedCredentialBanner
        credential={issuedCredential}
        onDismiss={() => setIssuedCredential(null)}
      />

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by app no, student, parent..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by application status"
            className="text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-slate-700"
          >
            <option value="all">All Statuses</option>
            <option value="received">Received</option>
            <option value="under_review">Under Review</option>
            <option value="correction_requested">Correction Requested</option>
            <option value="approved">Approved</option>
            <option value="enrolled">Enrolled</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </select>

          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            aria-label="Filter by class"
            className="text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-slate-700"
          >
            <option value="all">All Classes</option>
            {SCHOOL_CLASSES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-3 self-end sm:self-center">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void handleOpenRulesModal()}
            className="text-xs gap-1.5"
          >
            <Settings className="w-3.5 h-3.5" /> Doc Checklist Rules
          </Button>
          <span className="text-xs text-slate-400 font-semibold">
            {admissions.length} Applications Shown
          </span>
        </div>
      </div>

      {/* Applications Table Card */}
      <Card className="p-0 overflow-hidden bg-white border-slate-200">
        {isLoading ? (
          <div className="py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading applications...</p>
          </div>
        ) : admissions.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            <ClipboardList className="w-12 h-12 mx-auto text-slate-300 mb-2" />
            <h4 className="font-bold text-slate-700">No applications found</h4>
            <p className="text-xs text-slate-400 mt-1">Try adjusting your search criteria or filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3.5">Application No.</th>
                  <th className="px-6 py-3.5">Student Applicant</th>
                  <th className="px-6 py-3.5">Applying For</th>
                  <th className="px-6 py-3.5">Parent / Contact</th>
                  <th className="px-6 py-3.5">Docs</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {admissions.map((adm) => (
                  <tr key={adm.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-6 py-4 font-mono font-bold text-indigo-600">
                      {adm.applicationNumber}
                    </td>
                    <td className="px-6 py-4">
                      <span className="font-bold text-slate-900 block">
                        {adm.studentFirstName} {adm.studentLastName}
                      </span>
                      <span className="text-[11px] text-slate-400">DOB: {formatDate(adm.dateOfBirth)} ({adm.gender})</span>
                    </td>
                    <td className="px-6 py-4 font-semibold text-slate-700">
                      {adm.applyingForClass} {adm.stream ? <span className="text-[11px] text-indigo-600 block">({adm.stream})</span> : ''}
                    </td>
                    <td className="px-6 py-4">
                      <span className="text-slate-800 font-medium block">{adm.parentName} ({adm.parentRelationship})</span>
                      <span className="text-[11px] text-slate-400">{adm.phone} • {adm.email}</span>
                    </td>
                    <td className="px-6 py-4">
                      <span className="px-2 py-1 rounded-md bg-slate-100 text-[11px] font-semibold text-slate-700 inline-block">
                        {adm.documentCount ?? adm.documents?.length ?? 0} Files
                      </span>
                      {(adm.verifiedDocumentCount ?? 0) > 0 && (
                        <span className="ml-1 text-[10px] font-bold text-emerald-700">
                          ({adm.verifiedDocumentCount} ✓)
                        </span>
                      )}
                      {(adm.attentionDocumentCount ?? 0) > 0 && (
                        <span className="ml-1 text-[10px] font-bold text-rose-600">
                          • {adm.attentionDocumentCount} !
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      {getStatusBadge(adm.status)}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleOpenReview(adm)}
                        className="gap-1.5 text-xs py-1 px-2.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-indigo-600" /> Review Application
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ========================================================================= */}
      {/* REVIEW APPLICATION MODAL */}
      {/* ========================================================================= */}
      <Modal
        isOpen={Boolean(selectedAdmission)}
        onClose={() => setSelectedAdmission(null)}
        title={`Review Application: ${selectedAdmission?.applicationNumber}`}
        maxWidth="xl"
      >
        {selectedAdmission && (
          <form onSubmit={handleUpdateStatus} className="space-y-6 max-h-[80vh] overflow-y-auto pr-1">
            {statusError && (
              <div className="sticky top-0 z-10 p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs text-rose-700 shadow-xs">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{statusError}</span>
              </div>
            )}

            {/* Clear 5-Step Approval Flow Indicator */}
            <div className="p-3 rounded-xl bg-slate-900 text-white text-[11px] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                <span className="px-2 py-0.5 rounded bg-white/15">1. Review Details</span>
                <span className="text-slate-400">→</span>
                <span className={`px-2 py-0.5 rounded ${selectedAdmission.approvalReadiness?.ready ? 'bg-emerald-500/20 text-emerald-200' : 'bg-amber-500/20 text-amber-200'}`}>
                  2. Verify Docs
                </span>
                <span className="text-slate-400">→</span>
                <span className="px-2 py-0.5 rounded bg-white/15">3. Class &amp; Section</span>
                <span className="text-slate-400">→</span>
                <span className="px-2 py-0.5 rounded bg-white/15">4. Approve</span>
                <span className="text-slate-400">→</span>
                <span className="px-2 py-0.5 rounded bg-white/15">5. Issue Credentials</span>
              </div>
              <Badge variant="info" className="text-[10px]">
                Session: {selectedAdmission.academicSessionName || 'Current'}
              </Badge>
            </div>

            {/* Section 1: Student Information */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
                <User className="w-4 h-4 text-indigo-600" /> 1. Student Details
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-slate-400 block font-medium">Full Name</span>
                  <strong className="text-slate-900">{selectedAdmission.studentFirstName} {selectedAdmission.studentMiddleName || ''} {selectedAdmission.studentLastName}</strong>
                </div>
                <div>
                  <span className="text-slate-400 block font-medium">Date of Birth</span>
                  <span className="text-slate-800 font-semibold">{formatDate(selectedAdmission.dateOfBirth)}</span>
                </div>
                <div>
                  <span className="text-slate-400 block font-medium">Gender / Blood Group</span>
                  <span className="text-slate-800 font-semibold">{selectedAdmission.gender} / {selectedAdmission.bloodGroup || 'N/A'}</span>
                </div>
                <div>
                  <span className="text-slate-400 block font-medium">Applying Class</span>
                  <strong className="text-indigo-600">{selectedAdmission.applyingForClass} {selectedAdmission.stream ? `(${selectedAdmission.stream})` : ''}</strong>
                </div>
              </div>
            </div>

            {/* Section 2: Parent / Guardian */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
                <Phone className="w-4 h-4 text-indigo-600" /> 2. Parent & Contact Details
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <span className="text-slate-400 block font-medium">Primary Guardian</span>
                  <strong className="text-slate-900">{selectedAdmission.parentName} ({selectedAdmission.parentRelationship})</strong>
                </div>
                <div>
                  <span className="text-slate-400 block font-medium">Contact Phone</span>
                  <span className="text-slate-800 font-semibold">{selectedAdmission.phone}</span>
                </div>
                <div>
                  <span className="text-slate-400 block font-medium">Email</span>
                  <span className="text-slate-800 font-semibold">{selectedAdmission.email}</span>
                </div>
                {selectedAdmission.fatherName && (
                  <div>
                    <span className="text-slate-400 block font-medium">Father Name</span>
                    <span className="text-slate-800">{selectedAdmission.fatherName}</span>
                  </div>
                )}
                {selectedAdmission.motherName && (
                  <div>
                    <span className="text-slate-400 block font-medium">Mother Name</span>
                    <span className="text-slate-800">{selectedAdmission.motherName}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Section 3: Residential Address */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 text-xs space-y-1">
              <span className="text-slate-400 block font-medium">3. Residential Address</span>
              <p className="text-slate-800 font-medium">
                {selectedAdmission.addressLine1}, {selectedAdmission.addressLine2 ? `${selectedAdmission.addressLine2}, ` : ''}{selectedAdmission.city}, {selectedAdmission.state} - {selectedAdmission.pincode}
              </p>
            </div>

            {/* Section 4: Academic History */}
            {(selectedAdmission.previousSchool || selectedAdmission.previousClassMarks) && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 text-xs space-y-1">
                <span className="text-slate-400 block font-medium">4. Previous Academic Background</span>
                <p className="text-slate-800">
                  <strong>School:</strong> {selectedAdmission.previousSchool || 'N/A'} • <strong>Class / Board:</strong> {selectedAdmission.previousClass || 'N/A'} ({selectedAdmission.previousBoard || 'N/A'}) • <strong>Marks:</strong> {selectedAdmission.previousClassMarks || 'N/A'}
                </p>
              </div>
            )}

            {/* Section 5: Verification Document Checklist, Versions, Preview & Export */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  5. Verification Documents ({selectedAdmission.documents?.length || 0})
                </h4>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['all', 'pending', 'verified', 'attention'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setDocFilter(f)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize cursor-pointer ${
                        docFilter === f
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {f === 'attention' ? 'Flagged' : f}
                    </button>
                  ))}
                  {(selectedAdmission.documents?.length || 0) > 0 && (
                    <a
                      href={api.admissions.getExportZipUrl(selectedAdmission.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-semibold hover:bg-slate-800"
                    >
                      <Download className="w-3 h-3" /> Export ZIP
                    </a>
                  )}
                </div>
              </div>

              {selectedAdmission.approvalReadiness && !selectedAdmission.approvalReadiness.ready && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold">
                    <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>Approval Gate Incomplete — Verify Required Checklist Before Enrolling</span>
                  </div>
                  {(selectedAdmission.approvalReadiness.missingRequiredLabels?.length ?? 0) > 0 && (
                    <p className="text-[11px]">
                      <strong>Missing Required:</strong> {selectedAdmission.approvalReadiness.missingRequiredLabels?.join(', ')}
                    </p>
                  )}
                  {(selectedAdmission.approvalReadiness.unverifiedRequiredLabels?.length ?? 0) > 0 && (
                    <p className="text-[11px]">
                      <strong>Pending Verification:</strong> {selectedAdmission.approvalReadiness.unverifiedRequiredLabels?.join(', ')}
                    </p>
                  )}
                  {(selectedAdmission.approvalReadiness.rejectedOrCorrectionTypes?.length ?? 0) > 0 && (
                    <p className="text-[11px]">
                      <strong>Needs Correction / Rejected:</strong> {selectedAdmission.approvalReadiness.rejectedOrCorrectionTypes?.join(', ')}
                    </p>
                  )}
                </div>
              )}

              {previewAsset && (
                <div className="p-3 rounded-xl border border-indigo-200 bg-slate-900/5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <strong className="text-slate-900">Inline Preview: {previewAsset.fileName}</strong>
                    <button
                      type="button"
                      onClick={() => setPreviewAsset(null)}
                      className="p-1 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
                      aria-label="Close preview"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {previewAsset.resourceType === 'raw' || previewAsset.format === 'pdf' ? (
                    <iframe
                      src={previewAsset.url}
                      title={previewAsset.fileName}
                      className="w-full h-80 rounded-lg border border-slate-200 bg-white"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={previewAsset.url}
                      alt={previewAsset.fileName}
                      className="max-h-80 mx-auto rounded-lg object-contain border border-slate-200 bg-white"
                    />
                  )}
                </div>
              )}

              {selectedAdmission.documents && selectedAdmission.documents.length > 0 ? (
                <div className="space-y-2.5">
                  {selectedAdmission.documents
                    .filter((doc) => {
                      const st = doc.verificationStatus || 'pending';
                      if (docFilter === 'pending') return st === 'pending';
                      if (docFilter === 'verified') return st === 'verified';
                      if (docFilter === 'attention') return st === 'rejected' || st === 'correction_requested';
                      return true;
                    })
                    .map((doc, i: number) => {
                      const docId = doc.id || `${i}`;
                      const vStatus = doc.verificationStatus || 'pending';
                      const versions = doc.versions || [];
                      const isHistoryOpen = expandedVersionDocId === docId;
                      return (
                        <div
                          key={docId}
                          className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2.5 shadow-2xs"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="text-xs font-bold text-slate-800 capitalize">
                                    {doc.documentType?.replace(/_/g, ' ')}
                                  </p>
                                  {doc.isRequired && (
                                    <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">Required</span>
                                  )}
                                  <span className="text-[10px] font-mono bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                                    v{doc.currentVersionNumber || 1}
                                  </span>
                                  <Badge variant={vStatus === 'verified' ? 'success' : vStatus === 'pending' ? 'warning' : 'danger'}>
                                    {vStatus.replace('_', ' ')}
                                  </Badge>
                                </div>
                                <p className="text-[11px] text-slate-400 truncate">
                                  {doc.fileName}
                                  {doc.bytes ? ` • ${(doc.bytes / 1024).toFixed(0)} KB` : ''}
                                  {doc.verifiedByName ? ` • Verified by ${doc.verifiedByName}` : ''}
                                  {doc.verifiedAt ? ` on ${formatDate(doc.verifiedAt)}` : ''}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleOpenDoc(doc, { inlinePreview: true })}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-[11px] font-semibold hover:bg-indigo-100 cursor-pointer"
                              >
                                Preview <ExternalLink className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleOpenDoc(doc, { download: true })}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 text-slate-700 text-[11px] font-semibold hover:bg-slate-50 cursor-pointer"
                              >
                                <Download className="w-3 h-3" /> Save
                              </button>
                              {versions.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedVersionDocId(isHistoryOpen ? null : docId)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 text-slate-600 text-[11px] font-semibold hover:bg-slate-50 cursor-pointer"
                                >
                                  <History className="w-3 h-3" /> History ({versions.length})
                                </button>
                              )}
                            </div>
                          </div>

                          {doc.id && selectedAdmission.status !== 'enrolled' && selectedAdmission.status !== 'cancelled' && (
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1.5 border-t border-slate-100">
                              <input
                                type="text"
                                placeholder="Reviewer remarks (required for Reject / Correction)..."
                                value={docRemarks[doc.id] ?? doc.reviewerRemarks ?? doc.remarks ?? ''}
                                onChange={(e) => setDocRemarks((prev) => ({ ...prev, [doc.id!]: e.target.value }))}
                                className="flex-1 px-2.5 py-1 text-[11px] border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-indigo-500"
                              />
                              <div className="flex items-center gap-1.5 shrink-0">
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={docActionLoading === doc.id}
                                  onClick={() => void handleReviewSingleDoc(doc, 'verified')}
                                  className="text-[11px] py-1 px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                                >
                                  Verify
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={docActionLoading === doc.id}
                                  onClick={() => void handleReviewSingleDoc(doc, 'correction_requested')}
                                  className="text-[11px] py-1 px-2 border-amber-300 text-amber-800 hover:bg-amber-50"
                                >
                                  Correction
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={docActionLoading === doc.id}
                                  onClick={() => void handleReviewSingleDoc(doc, 'rejected')}
                                  className="text-[11px] py-1 px-2 border-rose-200 text-rose-700 hover:bg-rose-50"
                                >
                                  Reject
                                </Button>
                              </div>
                            </div>
                          )}

                          {isHistoryOpen && versions.length > 0 && (
                            <div className="pt-2 border-t border-slate-100 space-y-1 text-[11px] text-slate-600">
                              <span className="font-bold uppercase tracking-wider text-[10px] text-slate-400 block">
                                Immutable Version History
                              </span>
                              {versions.map((ver) => (
                                <div key={ver.id} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 rounded bg-slate-50">
                                  <span>
                                    <strong>v{ver.versionNumber}</strong> ({ver.uploadedByContext.replace('_', ' ')}) •{' '}
                                    <span className="capitalize">{ver.verificationStatus}</span>
                                    {ver.reviewerName ? ` by ${ver.reviewerName}` : ''}
                                    {ver.reviewRemarks ? ` — "${ver.reviewRemarks}"` : ''}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleOpenDoc(
                                        {
                                          mediaAssetId: ver.mediaAssetId,
                                          fileName: ver.fileName,
                                          resourceType: ver.resourceType,
                                          format: ver.format,
                                        },
                                        { inlinePreview: true }
                                      )
                                    }
                                    className="text-indigo-600 font-semibold hover:underline cursor-pointer"
                                  >
                                    Preview v{ver.versionNumber}
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              ) : (
                <p className="text-xs text-slate-400 italic">No document attachments uploaded.</p>
              )}
            </div>

            {/* Decision Controls */}
            <div className="p-4 rounded-xl bg-indigo-50/50 border border-indigo-200 space-y-4">
              <h4 className="text-xs font-bold text-indigo-900 uppercase tracking-wider">
                Admission Committee Decision
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Select
                  label="Application Decision"
                  required
                  value={reviewStatus}
                  onChange={(e) => setReviewStatus(e.target.value as AdmissionStatus)}
                  options={[
                    { value: 'approved', label: 'Approve & Convert to Enrolled Student' },
                    { value: 'under_review', label: 'Mark Under Review' },
                    { value: 'correction_requested', label: 'Request Document Corrections' },
                    { value: 'rejected', label: 'Reject Application' },
                  ]}
                />

                {reviewStatus === 'approved' && sectionsForClass.length > 0 && (
                  <Select
                    label={`Target Section (${selectedAdmission.academicSessionName || 'Selected Session'})`}
                    value={selectedSectionId}
                    onChange={(e) => setSelectedSectionId(e.target.value)}
                    options={sectionsForClass.map((s) => ({
                      value: s.id,
                      label: `Section ${s.name}${s.roomNumber ? ` (${s.roomNumber})` : ''}`,
                    }))}
                  />
                )}
                {reviewStatus === 'approved' && sectionsForClass.length === 0 && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    No sections configured for <strong>{selectedAdmission.applyingForClass}</strong> in session{' '}
                    <strong>{selectedAdmission.academicSessionName || 'selected session'}</strong>. Configure sections in Academics before approving.
                  </div>
                )}

                <Input
                  label={reviewStatus === 'rejected' ? 'Rejection Reason *' : 'Committee Remarks / Notes'}
                  required={reviewStatus === 'rejected'}
                  placeholder={reviewStatus === 'rejected' ? 'State reason for rejection...' : 'Verification comments...'}
                  value={adminRemarks}
                  onChange={(e) => setAdminRemarks(e.target.value)}
                />

                {reviewStatus === 'approved' && (
                  <Input
                    label="Initial Student Temp Password (Optional)"
                    type="password"
                    minLength={8}
                    placeholder="Auto-generated if left blank"
                    value={initialPassword}
                    onChange={(e) => setInitialPassword(e.target.value)}
                  />
                )}
              </div>

              {selectedAdmission.status === 'enrolled' && selectedAdmission.provisioningStatus === 'failed' && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-3 text-xs text-amber-900">
                  <span>Account provisioning failed: {selectedAdmission.provisioningError || 'retry required'}.</span>
                  <Button type="button" size="sm" onClick={() => handleRetryProvisioning(selectedAdmission.id)} isLoading={isUpdating}>
                    Retry Provisioning
                  </Button>
                </div>
              )}
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
              {reviewStatus === 'approved' && selectedAdmission.approvalReadiness && !selectedAdmission.approvalReadiness.ready ? (
                <span className="text-[11px] font-semibold text-amber-700">
                  Verify all required documents above before approving admission.
                </span>
              ) : (
                <span />
              )}
              <div className="flex justify-end gap-3">
                <Button type="button" variant="outline" onClick={() => setSelectedAdmission(null)}>
                  Close
                </Button>
                <Button
                  type="submit"
                  isLoading={isUpdating}
                  disabled={
                    reviewStatus === 'approved' &&
                    Boolean(selectedAdmission.approvalReadiness && !selectedAdmission.approvalReadiness.ready)
                  }
                  className={reviewStatus === 'rejected' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'}
                >
                  Save Decision & Status
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* Configurable Document Checklist Rules Modal */}
      <Modal
        isOpen={isRulesModalOpen}
        onClose={() => setIsRulesModalOpen(false)}
        title="Configure Required Admission Documents"
        maxWidth="lg"
      >
        <form onSubmit={handleSaveRules} className="space-y-3 text-xs">
          <p className="text-slate-600">
            Configure mandatory vs optional admission document rules enforced on the server before application submission and approval.
          </p>
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {rulesList.map((rule, idx) => (
              <div key={rule.documentType} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <strong className="text-slate-900 block">{rule.displayLabel}</strong>
                  <span className="font-mono text-[10px] text-slate-500">{rule.documentType}</span>
                </div>
                <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rule.isActive}
                    onChange={(e) => {
                      const next = [...rulesList];
                      next[idx] = { ...rule, isActive: e.target.checked };
                      setRulesList(next);
                    }}
                  />
                  Active
                </label>
                <label className="flex items-center gap-1.5 font-semibold text-indigo-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rule.isRequired}
                    onChange={(e) => {
                      const next = [...rulesList];
                      next[idx] = { ...rule, isRequired: e.target.checked };
                      setRulesList(next);
                    }}
                  />
                  Mandatory
                </label>
              </div>
            ))}
          </div>
          <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsRulesModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={rulesSaving}>
              Save Checklist Rules
            </Button>
          </div>
        </form>
      </Modal>
    </PortalLayout>
  );
}
