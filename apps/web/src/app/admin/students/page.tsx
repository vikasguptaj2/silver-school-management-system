'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Modal } from '../../../components/ui/Modal';
import {
  IssuedCredentialBanner,
  type IssuedCredentialNotice,
} from '../../../components/admin/IssuedCredentialBanner';
import { api, formatApiError } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { Plus, UserCheck, Eye, AlertCircle, KeyRound, Power, CheckCircle, FileText, Download, ExternalLink, UploadCloud } from 'lucide-react';

interface ClassSectionOption {
  id: string;
  name: string;
}

interface AdminClassOption {
  id: string;
  offeringId?: string | null;
  name: string;
  displayName?: string;
  stream?: string;
  status?: string;
  sections?: ClassSectionOption[];
}

interface AdminStudentItem {
  id: string;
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
  provisioningStatus?: string;
  provisioningError?: string | null;
  class?: { name?: string } | null;
  user?: { email?: string } | null;
}

interface StudentEnrollmentHistory {
  id: string;
  sessionName?: string;
  className?: string;
  sectionName?: string;
  status: string;
}

interface StudentGuardianItem {
  linkId: string;
  fullName: string;
  relationship: string;
  phone: string;
  verificationStatus: string;
}

interface BulkImportPreview {
  validRows?: number;
  totalRows?: number;
  failedRows?: number;
}

interface StudentVaultDocumentItem {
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

export default function AdminStudentsPage() {
  const {
    sessions,
    selectedSessionId,
    isReadOnlySession,
  } = useAcademicSession();
  const [students, setStudents] = useState<AdminStudentItem[]>([]);
  const [classes, setClasses] = useState<AdminClassOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<AdminStudentItem | null>(null);

  // Password Management State
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isSettingPassword, setIsSettingPassword] = useState(false);
  const [successToast, setSuccessToast] = useState<string | null>(null);
  const [issuedCredential, setIssuedCredential] = useState<IssuedCredentialNotice | null>(null);

  // New Student Form State
  const [newStudent, setNewStudent] = useState({
    admissionNumber: '',
    rollNumber: '',
    firstName: '',
    middleName: '',
    lastName: '',
    dateOfBirth: '',
    gender: 'male' as 'male' | 'female' | 'other',
    classId: '',
    sectionId: '',
    academicSessionId: '',
    admissionDate: new Date().toISOString().slice(0, 10),
    contactPhone: '',
    addressLine1: 'Village Usasa, Rasra Road',
    city: 'Ballia',
    state: 'Uttar Pradesh',
    pincode: '277124',
    fatherName: '',
    motherName: '',
    emergencyContact: '',
    email: '',
    password: '',
  });
  const [studentDetail, setStudentDetail] = useState<{ enrollments: StudentEnrollmentHistory[]; guardians: StudentGuardianItem[] } | null>(null);
  const [studentVaultDocs, setStudentVaultDocs] = useState<StudentVaultDocumentItem[]>([]);
  const [vaultUploading, setVaultUploading] = useState(false);
  const [vaultDocType, setVaultDocType] = useState('student_document');
  const [vaultDocTitle, setVaultDocTitle] = useState('');
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [guardianForm, setGuardianForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    relationship: 'father' as 'father' | 'mother' | 'legal_guardian' | 'sibling' | 'grandparent' | 'other',
    accessScope: 'full' as 'full' | 'academics_only' | 'fees_only',
    initialPassword: '',
  });
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importCsvText, setImportCsvText] = useState('');
  const [importPreview, setImportPreview] = useState<BulkImportPreview | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const showToast = (msg: string) => {
    setSuccessToast(msg);
    setTimeout(() => setSuccessToast(null), 4000);
  };

  const selectedClassOption = useMemo(
    () => classes.find((c) => (c.offeringId || c.id) === selectedClass || c.id === selectedClass),
    [classes, selectedClass]
  );
  const selectedOfferingFilter = selectedClassOption?.offeringId || undefined;
  const selectedClassIdFilter =
    selectedClassOption && !selectedClassOption.offeringId ? selectedClassOption.id : undefined;

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [stuRes, classRes] = await Promise.allSettled([
        api.students.list({
          academicSessionId: selectedSessionId || undefined,
          search: search.trim() || undefined,
          classOfferingId: selectedOfferingFilter,
          classId: selectedClassIdFilter,
          limit: 100,
        }),
        api.classes.list(selectedSessionId || undefined),
      ]);

      if (stuRes.status === 'fulfilled' && stuRes.value?.data) {
        setStudents(stuRes.value.data);
      }
      if (classRes.status === 'fulfilled' && classRes.value?.data) {
        const activeClasses = classRes.value.data.filter((c: AdminClassOption) => c.status === 'active' || !c.status);
        setClasses(activeClasses);
        if (activeClasses.length > 0) {
          setNewStudent((prev) =>
            prev.classId && activeClasses.some((c: AdminClassOption) => (c.offeringId || c.id) === prev.classId || c.id === prev.classId)
              ? prev
              : {
                  ...prev,
                  classId: activeClasses[0].offeringId || activeClasses[0].id,
                  sectionId: activeClasses[0].sections?.[0]?.id || '',
                  academicSessionId: selectedSessionId || prev.academicSessionId,
                }
          );
        }
      }
    } catch (err) {
      console.error('Failed to fetch students data', err);
    } finally {
      setIsLoading(false);
    }
  }, [search, selectedSessionId, selectedOfferingFilter, selectedClassIdFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadData]);

  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setFormError(null);

    try {
      const targetCls = classes.find((c) => (c.offeringId || c.id) === newStudent.classId || c.id === newStudent.classId);
      const resolvedSectionId = newStudent.sectionId || targetCls?.sections?.[0]?.id || '';
      const payload = {
        ...newStudent,
        academicSessionId: newStudent.academicSessionId || selectedSessionId,
        classId: targetCls?.id || newStudent.classId,
        sectionId: resolvedSectionId,
        admissionNumber: newStudent.admissionNumber.trim()
          ? newStudent.admissionNumber.trim().toUpperCase()
          : undefined,
        initialPassword: newStudent.password.trim() ? newStudent.password.trim() : undefined,
      };
      const res = await api.students.create(payload);
      if (res.success) {
        const created = res.data as {
          admissionNumber?: string;
          provisioningStatus?: string;
          provisioningError?: string | null;
          temporaryPassword?: string | null;
          activationLink?: string | null;
        };
        setIsModalOpen(false);
        setNewStudent({
          admissionNumber: '',
          rollNumber: '',
          firstName: '',
          middleName: '',
          lastName: '',
          dateOfBirth: '',
          gender: 'male',
          classId: classes.length > 0 ? (classes[0].offeringId || classes[0].id) : '',
          sectionId: classes[0]?.sections?.[0]?.id || '',
          academicSessionId: selectedSessionId || sessions.find((s) => s.isCurrent || s.isDefault)?.id || sessions[0]?.id || '',
          admissionDate: new Date().toISOString().slice(0, 10),
          contactPhone: '',
          addressLine1: 'Village Usasa, Rasra Road',
          city: 'Ballia',
          state: 'Uttar Pradesh',
          pincode: '277124',
          fatherName: '',
          motherName: '',
          emergencyContact: '',
          email: '',
          password: '',
        });
        if (created?.temporaryPassword || created?.activationLink) {
          setIssuedCredential({
            title: `Student Portal Account Ready (${payload.firstName} ${payload.lastName})`,
            loginId: created.admissionNumber || 'Assigned Admission No',
            temporaryPassword: created.temporaryPassword,
            activationLink: created.activationLink,
          });
        }
        const provNote =
          created?.provisioningStatus === 'failed'
            ? ` Login provisioning failed (${created.provisioningError || 'retry in directory'}).`
            : '';
        showToast(
          `Student ${payload.firstName} ${payload.lastName} (${created?.admissionNumber || 'Enrolled'}) registered cleanly!${provNote}`
        );
        loadData();
      }
    } catch (err: unknown) {
      let msg = formatApiError(err, 'Registration failed');
      if (err && typeof err === 'object') {
        const apiErr = err as { fields?: Record<string, string | string[]> };
        if (apiErr.fields && typeof apiErr.fields === 'object' && !Array.isArray(apiErr.fields)) {
          const fieldDetails = Object.entries(apiErr.fields)
            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v[0] : v}`)
            .join(' • ');
          if (fieldDetails) msg = `${msg} (${fieldDetails})`;
        }
      }
      setFormError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenStudentOverview = async (stu: AdminStudentItem) => {
    setSelectedStudent(stu);
    setStudentDetail(null);
    setStudentVaultDocs([]);
    setVaultError(null);
    try {
      const [histRes, docsRes] = await Promise.allSettled([
        api.students.getHistory(stu.id),
        api.students.getDocuments(stu.id),
      ]);
      if (histRes.status === 'fulfilled' && histRes.value.data) {
        setStudentDetail({
          enrollments: histRes.value.data.enrollments || [],
          guardians: histRes.value.data.guardians || [],
        });
      }
      if (docsRes.status === 'fulfilled' && Array.isArray(docsRes.value.data)) {
        setStudentVaultDocs(docsRes.value.data as StudentVaultDocumentItem[]);
      }
    } catch {}
  };

  const handleOpenStudentVaultDoc = async (mediaAssetId: string, download = false) => {
    try {
      const res = await api.media.getAccessUrl(mediaAssetId, { download });
      if (res.data?.url) {
        window.open(res.data.url, '_blank', 'noreferrer');
      }
    } catch (err: unknown) {
      setVaultError(err instanceof Error ? err.message : 'Unable to open student document.');
    }
  };

  const handleUploadStudentVaultDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedStudent) return;
    setVaultUploading(true);
    setVaultError(null);
    try {
      const purpose = vaultDocType === 'student_photo' ? 'student_photo' : 'student_document';
      const signRes = await api.media.signUpload({
        purpose,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        bytes: file.size,
        documentType: vaultDocType,
        ownerType: 'student',
        ownerId: selectedStudent.id,
        academicSessionId: selectedSessionId || undefined,
      });
      if (!signRes.data) throw new Error('Unable to authorize vault upload.');
      const { assetId, uploadUrl, formFields, apiKey, signature, timestamp, folder, publicId, type, uploadType } = signRes.data;
      const fd = new FormData();
      fd.append('file', file);
      if (formFields && typeof formFields === 'object') {
        for (const [k, v] of Object.entries(formFields)) fd.append(k, String(v));
      } else {
        fd.append('api_key', apiKey);
        fd.append('timestamp', String(timestamp));
        fd.append('signature', signature);
        fd.append('folder', folder);
        fd.append('public_id', publicId);
        fd.append('type', type || uploadType || 'authenticated');
      }
      const upRes = await fetch(uploadUrl, { method: 'POST', body: fd });
      const json = await upRes.json();
      if (!json.secure_url || !json.public_id) {
        throw new Error(json.error?.message || 'Cloud upload failed');
      }
      await api.media.finalize({
        assetId,
        publicId: json.public_id,
        resourceType: json.resource_type || (file.type === 'application/pdf' ? 'raw' : 'image'),
        format: json.format || (file.type === 'application/pdf' ? 'pdf' : file.name.split('.').pop() || 'jpg'),
        bytes: Number(json.bytes || file.size),
        width: json.width,
        height: json.height,
        secureUrl: json.secure_url,
        cloudinaryAssetId: json.asset_id,
        providerVersion: json.version,
        uploadToken: signRes.data.uploadToken,
      });
      await api.students.attachDocument(selectedStudent.id, {
        mediaAssetId: assetId,
        documentType: vaultDocType,
        title: vaultDocTitle.trim() || file.name,
        academicSessionId: selectedSessionId || null,
      });
      setVaultDocTitle('');
      const refreshed = await api.students.getDocuments(selectedStudent.id);
      if (Array.isArray(refreshed.data)) setStudentVaultDocs(refreshed.data as StudentVaultDocumentItem[]);
      showToast('Document added to permanent student vault.');
    } catch (err: unknown) {
      setVaultError(err instanceof Error ? err.message : 'Failed to upload document into vault.');
    } finally {
      setVaultUploading(false);
      e.target.value = '';
    }
  };

  const handleInviteGuardian = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent || !guardianForm.fullName || !guardianForm.phone) return;
    try {
      const res = await api.guardians.inviteAndLink({
        studentId: selectedStudent.id,
        fullName: guardianForm.fullName,
        phone: guardianForm.phone,
        email: guardianForm.email || undefined,
        relationship: guardianForm.relationship,
        accessScope: guardianForm.accessScope,
        initialPassword: guardianForm.initialPassword.trim() || undefined,
        isPrimary: true,
      });
      const data = res.data as {
        guardianCode?: string;
        loginEmail?: string;
        temporaryPassword?: string | null;
        activationLink?: string | null;
      };
      if (data?.temporaryPassword || data?.guardianCode) {
        setIssuedCredential({
          title: `Guardian Account Linked (${guardianForm.fullName})`,
          loginId: data.guardianCode || guardianForm.phone,
          email: data.loginEmail || guardianForm.email || null,
          temporaryPassword: data.temporaryPassword,
          activationLink: data.activationLink,
        });
      }
      setGuardianForm({ fullName: '', phone: '', email: '', relationship: 'father', accessScope: 'full', initialPassword: '' });
      showToast('Verified guardian linked to student portal!');
      handleOpenStudentOverview(selectedStudent);
    } catch (err: unknown) {
      alert(formatApiError(err, 'Failed to link guardian'));
    }
  };

  const handleRevokeGuardian = async (linkId: string) => {
    const reason = prompt('Reason for revoking guardian portal access (min 3 chars):');
    if (!reason || reason.trim().length < 3 || !selectedStudent) return;
    try {
      await api.guardians.revokeLink(linkId, reason.trim());
      showToast('Guardian portal access revoked cleanly.');
      handleOpenStudentOverview(selectedStudent);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to revoke guardian access');
    }
  };

  const handleRetryProvisioning = async (student: AdminStudentItem) => {
    try {
      const res = await api.students.retryProvisioning(student.id);
      const data = res.data as {
        provisioningStatus?: string;
        error?: string;
        temporaryPassword?: string | null;
        activationLink?: string | null;
      };
      if (data?.temporaryPassword || data?.activationLink) {
        setIssuedCredential({
          title: `Provisioned Login — ${student.firstName} ${student.lastName}`,
          loginId: student.admissionNumber,
          temporaryPassword: data.temporaryPassword,
          activationLink: data.activationLink,
        });
      }
      showToast(
        data?.provisioningStatus === 'ready'
          ? `Student login provisioned cleanly for ${student.admissionNumber}!`
          : `Provisioning retry failed: ${data?.error || 'Check auth settings'}`
      );
      void loadData();
    } catch (err: unknown) {
      alert(formatApiError(err, 'Provisioning retry failed'));
    }
  };

  const handleLifecycleTransfer = async (action: 'section_transfer' | 'withdraw') => {
    if (!selectedStudent) return;
    if (action === 'withdraw') {
      const reason = prompt('Reason for withdrawing student enrollment (min 3 chars):');
      if (!reason || reason.trim().length < 3) return;
      try {
        await api.students.lifecycleAction(selectedStudent.id, {
          action: 'withdraw',
          reason: reason.trim(),
        });
        showToast('Student withdrawn from active cohort.');
        setSelectedStudent(null);
        void loadData();
      } catch (err: unknown) {
        alert(err instanceof Error ? err.message : 'Failed to withdraw student');
      }
    }
  };

  const handleIssueCertificate = async (certType: 'bonafide' | 'transfer' | 'character' | 'fee_clearance') => {
    if (!selectedStudent) return;
    const activeEnr =
      studentDetail?.enrollments?.find((e) => e.status === 'active') || studentDetail?.enrollments?.[0];
    if (!activeEnr?.id) {
      alert('No enrollment record available for certificate issue.');
      return;
    }
    try {
      const res = await api.certificates.issue({
        studentId: selectedStudent.id,
        enrollmentId: activeEnr.id,
        certificateType: certType,
      });
      showToast(`Issued certificate ${res.data?.certificateNumber || ''}`);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to issue certificate');
    }
  };

  const handleRunBulkImport = async (dryRun: boolean) => {
    const activeSess = sessions.find((s) => s.isCurrent || s.isDefault) || sessions[0];
    const defaultSectionId = classes[0]?.sections?.[0]?.id;
    if (!activeSess || !defaultSectionId) {
      alert('Select or configure an active session and class section first.');
      return;
    }
    const lines = importCsvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const rows = lines.map((line, i) => {
      const [firstName = '', lastName = '', dob = '2014-01-01', gender = 'male', phone = '9000000000', rollNumber = ''] =
        line.split(',').map((c) => c.trim());
      return {
        rowNumber: i + 1,
        firstName,
        lastName,
        dateOfBirth: dob,
        gender: (gender === 'female' || gender === 'other' ? gender : 'male') as 'male' | 'female' | 'other',
        sectionId: defaultSectionId,
        rollNumber: rollNumber || undefined,
        contactPhone: phone,
        addressLine1: 'Village Usasa, Rasra Road',
        city: 'Ballia',
        state: 'Uttar Pradesh',
        pincode: '277124',
      };
    });
    try {
      const res = await api.students.bulkImport({
        academicSessionId: activeSess.id,
        dryRun,
        provisionAccounts: true,
        rows,
      });
      setImportPreview(res.data);
      if (!dryRun) {
        const provCount = (res.data as { provisionedCount?: number })?.provisionedCount;
        showToast(
          `Bulk student import committed${typeof provCount === 'number' ? ` (${provCount} accounts provisioned)` : ''}!`
        );
        setIsImportModalOpen(false);
        loadData();
      }
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Bulk import failed');
    }
  };

  const handleToggleStatus = async (student: AdminStudentItem) => {
    const isCurrentlyActive = (student.status || '').toLowerCase() === 'active';
    const targetStatus = isCurrentlyActive ? 'inactive' : 'active';

    // Optimistic UI update
    setStudents((prev) =>
      prev.map((s) => (s.id === student.id ? { ...s, status: targetStatus } : s))
    );
    if (selectedStudent && selectedStudent.id === student.id) {
      setSelectedStudent((prev) => (prev ? { ...prev, status: targetStatus } : null));
    }

    try {
      const res = await api.students.update(student.id, { status: targetStatus });
      showToast(res?.message || `Student account ${targetStatus === 'inactive' ? 'deactivated' : 'reactivated'} successfully!`);
    } catch (err: unknown) {
      console.error('Failed to toggle student status via update:', err);
      try {
        const delRes = await api.students.delete(student.id);
        showToast(delRes?.message || `Student account status updated successfully!`);
      } catch (fallbackErr: unknown) {
        // Rollback on error
        setStudents((prev) =>
          prev.map((s) => (s.id === student.id ? { ...s, status: student.status } : s))
        );
        if (selectedStudent && selectedStudent.id === student.id) {
          setSelectedStudent((prev) => (prev ? { ...prev, status: student.status } : null));
        }
        const fallbackMsg = fallbackErr instanceof Error ? fallbackErr.message : '';
        const errMsg = err instanceof Error ? err.message : '';
        alert(fallbackMsg || errMsg || 'Failed to update student status');
      }
    }
  };

  const handleOpenPasswordModal = (student: AdminStudentItem) => {
    setSelectedStudent(student);
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError(null);
    setIsPasswordModalOpen(true);
  };

  const handleSavePassword = async (e: React.FormEvent | null, autoGenerate = false) => {
    e?.preventDefault();
    if (!selectedStudent) return;

    if (!autoGenerate) {
      if (!newPassword || newPassword.length < 8) {
        setPasswordError('Password must be at least 8 characters long.');
        return;
      }

      if (newPassword !== confirmPassword) {
        setPasswordError('Passwords do not match. Please re-enter.');
        return;
      }
    }

    setIsSettingPassword(true);
    setPasswordError(null);

    try {
      const res = await api.students.setPassword(
        selectedStudent.id,
        autoGenerate ? undefined : newPassword
      );
      if (res.success) {
        setIsPasswordModalOpen(false);
        setIssuedCredential({
          title: `Student Password Reset — ${selectedStudent.firstName} ${selectedStudent.lastName}`,
          loginId: selectedStudent.admissionNumber,
          temporaryPassword: res.data?.temporaryPassword,
        });
        showToast(`Temporary password issued for ${selectedStudent.firstName} ${selectedStudent.lastName}!`);
      }
    } catch (err: unknown) {
      setPasswordError(formatApiError(err, 'Failed to update password'));
    } finally {
      setIsSettingPassword(false);
    }
  };

  return (
    <PortalLayout role="admin" title="Student Directory" subtitle="Manage Student Enrollment, Credentials & Portal Access">
      {/* Toast Notification */}
      {successToast && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between shadow-xs animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successToast}</span>
          </div>
          <button onClick={() => setSuccessToast(null)} className="text-emerald-700 hover:text-emerald-900 cursor-pointer font-bold">✕</button>
        </div>
      )}

      <IssuedCredentialBanner
        credential={issuedCredential}
        onDismiss={() => setIssuedCredential(null)}
      />

      {/* Header Actions & Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full sm:w-auto">
          <div className="w-full sm:w-72">
            <Input
              placeholder="Search by name or Adm No..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
          >
            <option value="">All Classes</option>
            {classes.map((c) => (
              <option key={c.offeringId || c.id} value={c.offeringId || c.id}>
                {c.displayName || `${c.name}${c.stream && c.stream !== 'General' ? ` (${c.stream})` : ''}`}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
          {!isReadOnlySession && (
            <>
              <Button variant="outline" onClick={() => setIsImportModalOpen(true)} className="text-xs shrink-0">
                Bulk Import CSV
              </Button>
              <Button onClick={() => setIsModalOpen(true)} className="gap-2 shrink-0 flex-1 sm:flex-initial justify-center bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                <Plus className="w-4 h-4" /> Register New Student
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Students Data Table */}
      <Card className="p-0 overflow-hidden border-slate-200">
        {isLoading ? (
          <div className="py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading student records...</p>
          </div>
        ) : students.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            <UserCheck className="w-10 h-10 mx-auto text-slate-300 mb-2" />
            <h4 className="font-bold text-slate-700">No students found</h4>
            <p className="text-xs text-slate-400 mt-1">Try refining your search or add a new student.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/75 text-slate-500 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3.5">Adm No</th>
                  <th className="px-6 py-3.5">Student Name</th>
                  <th className="px-6 py-3.5">Academic Class</th>
                  <th className="px-6 py-3.5">Roll No</th>
                  <th className="px-6 py-3.5">Parent Contact</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {students.map((stu) => (
                  <tr key={stu.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-6 py-4 font-mono font-bold text-indigo-600">
                      {stu.admissionNumber}
                    </td>
                    <td className="px-6 py-4">
                      <span className="font-bold text-slate-900 block">
                        {stu.firstName} {stu.middleName || ''} {stu.lastName}
                      </span>
                      <span className="text-[11px] text-slate-400 capitalize">{stu.gender} • DOB: {formatDate(stu.dateOfBirth)}</span>
                    </td>
                    <td className="px-6 py-4 font-semibold text-slate-700">
                      {stu.class?.name}
                    </td>
                    <td className="px-6 py-4 text-slate-600 font-mono font-bold">
                      {stu.rollNumber || '--'}
                    </td>
                    <td className="px-6 py-4">
                      <span className="text-slate-800 font-medium block">{stu.fatherName || 'N/A'}</span>
                      <span className="text-[11px] text-slate-400 font-mono">{stu.contactPhone || stu.emergencyContact || 'N/A'}</span>
                    </td>
                    <td className="px-6 py-4">
                      <Badge variant={stu.status === 'active' ? 'success' : 'danger'} className="text-[10px] uppercase font-bold">
                        {stu.status}
                      </Badge>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => handleOpenPasswordModal(stu)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
                          title="Set / Change Password"
                        >
                          <KeyRound className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleOpenStudentOverview(stu)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
                          title="View Full Profile"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleToggleStatus(stu)}
                          title={stu.status === 'active' ? 'Deactivate Student Account' : 'Reactivate Student Account'}
                          className={`p-1.5 rounded-lg transition-colors cursor-pointer border ${
                            stu.status === 'active'
                              ? 'text-rose-600 border-rose-100 hover:bg-rose-50 hover:border-rose-200'
                              : 'text-emerald-700 border-emerald-100 bg-emerald-50/50 hover:bg-emerald-100 hover:border-emerald-200'
                          }`}
                        >
                          <Power className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Set / Change Password Modal */}
      <Modal
        isOpen={isPasswordModalOpen}
        onClose={() => setIsPasswordModalOpen(false)}
        title={`Set / Change Student Password — ${selectedStudent?.firstName} ${selectedStudent?.lastName} (${selectedStudent?.admissionNumber})`}
        maxWidth="md"
      >
        {selectedStudent && (
          <form onSubmit={(e) => void handleSavePassword(e, false)} className="space-y-4">
            {passwordError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{passwordError}</span>
              </div>
            )}

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1">
              <p className="text-slate-600">
                Setting a temporary password revokes existing sessions and requires the student to set a private password after signing in.
              </p>
              <p className="font-semibold text-slate-800">
                Student Login ID: <span className="font-mono text-indigo-600">{selectedStudent.admissionNumber}</span>
              </p>
            </div>

            <Input
              label="New Temporary Password"
              type="password"
              required
              minLength={8}
              placeholder="Minimum 8 characters"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />

            <Input
              label="Confirm Temporary Password"
              type="password"
              required
              minLength={8}
              placeholder="Re-enter password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />

            <div className="pt-2 flex flex-wrap justify-between gap-2 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                isLoading={isSettingPassword}
                onClick={() => void handleSavePassword(null, true)}
                className="text-xs"
              >
                Auto-Generate Temp Password
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setIsPasswordModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" isLoading={isSettingPassword} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                  Update Password
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* Register Student Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Register New Student"
        maxWidth="xl"
      >
        {formError && (
          <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        <form onSubmit={handleCreateStudent} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="Admission Number (Optional)"
              placeholder="Auto-generated if blank"
              value={newStudent.admissionNumber}
              onChange={(e) => setNewStudent({ ...newStudent, admissionNumber: e.target.value })}
            />
            <Input
              label="Roll Number"
              placeholder="e.g. 101"
              value={newStudent.rollNumber}
              onChange={(e) => setNewStudent({ ...newStudent, rollNumber: e.target.value })}
            />
            <Input
              label="Initial Temp Password (Optional)"
              type="password"
              minLength={8}
              placeholder="Auto-generated if blank"
              value={newStudent.password}
              onChange={(e) => setNewStudent({ ...newStudent, password: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="First Name"
              required
              value={newStudent.firstName}
              onChange={(e) => setNewStudent({ ...newStudent, firstName: e.target.value })}
            />
            <Input
              label="Middle Name"
              value={newStudent.middleName}
              onChange={(e) => setNewStudent({ ...newStudent, middleName: e.target.value })}
            />
            <Input
              label="Last Name"
              required
              value={newStudent.lastName}
              onChange={(e) => setNewStudent({ ...newStudent, lastName: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Select
              label="Class"
              required
              value={newStudent.classId}
              onChange={(e) => {
                const nextCls = classes.find((c) => (c.offeringId || c.id) === e.target.value || c.id === e.target.value);
                setNewStudent({
                  ...newStudent,
                  classId: e.target.value,
                  sectionId: nextCls?.sections?.[0]?.id || '',
                });
              }}
              options={
                classes.length > 0
                  ? classes.map((c) => ({
                      value: c.offeringId || c.id,
                      label: `${c.displayName || c.name}${c.sections?.length ? ` (${c.sections.length} sec)` : ''}`,
                    }))
                  : [{ value: '', label: 'Loading classes...' }]
              }
            />
            <Select
              label="Section"
              required
              value={newStudent.sectionId}
              onChange={(e) => setNewStudent({ ...newStudent, sectionId: e.target.value })}
              options={
                (classes.find((c) => (c.offeringId || c.id) === newStudent.classId || c.id === newStudent.classId)?.sections || []).map((sec) => ({
                  value: sec.id,
                  label: `Section ${sec.name}`,
                }))
              }
            />
            <Select
              label="Gender"
              value={newStudent.gender}
              onChange={(e) =>
                setNewStudent({ ...newStudent, gender: e.target.value as 'male' | 'female' | 'other' })
              }
              options={[
                { value: 'male', label: 'Male' },
                { value: 'female', label: 'Female' },
                { value: 'other', label: 'Other' },
              ]}
            />
            <Input
              label="Date of Birth"
              type="date"
              required
              value={newStudent.dateOfBirth}
              onChange={(e) => setNewStudent({ ...newStudent, dateOfBirth: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Father Name"
              value={newStudent.fatherName}
              onChange={(e) => setNewStudent({ ...newStudent, fatherName: e.target.value })}
            />
            <Input
              label="Mother Name"
              value={newStudent.motherName}
              onChange={(e) => setNewStudent({ ...newStudent, motherName: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Contact Phone"
              value={newStudent.contactPhone}
              onChange={(e) => setNewStudent({ ...newStudent, contactPhone: e.target.value })}
            />
            <Input
              label="Emergency Phone"
              value={newStudent.emergencyContact}
              onChange={(e) => setNewStudent({ ...newStudent, emergencyContact: e.target.value })}
            />
          </div>

          <div className="pt-4 flex justify-end gap-3 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isSubmitting}>
              Register Student
            </Button>
          </div>
        </form>
      </Modal>

      {/* View Student Modal */}
      <Modal
        isOpen={Boolean(selectedStudent) && !isPasswordModalOpen}
        onClose={() => setSelectedStudent(null)}
        title="Student Profile Overview"
        maxWidth="md"
      >
        {selectedStudent && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center gap-3 p-3 bg-slate-50 rounded-xl border border-slate-100">
              <div className="w-12 h-12 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold text-base shadow-sm">
                {selectedStudent.firstName?.[0]}{selectedStudent.lastName?.[0]}
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-sm text-slate-900">
                    {selectedStudent.firstName} {selectedStudent.lastName}
                  </h4>
                  <Badge variant={selectedStudent.status === 'active' ? 'success' : 'default'}>
                    {selectedStudent.status}
                  </Badge>
                </div>
                <p className="font-mono text-indigo-600 font-bold text-[11px]">
                  Adm No: {selectedStudent.admissionNumber} • Roll No: {selectedStudent.rollNumber || '--'}
                </p>
                <p className="text-slate-500 font-semibold">
                  {selectedStudent.class?.name}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 bg-white rounded-xl border border-slate-100 space-y-1">
                <span className="text-slate-400 font-semibold block">Date of Birth</span>
                <span className="font-bold text-slate-800">{formatDate(selectedStudent.dateOfBirth)}</span>
              </div>
              <div className="p-3 bg-white rounded-xl border border-slate-100 space-y-1">
                <span className="text-slate-400 font-semibold block">Father / Guardian</span>
                <span className="font-bold text-slate-800">{selectedStudent.fatherName || 'N/A'}</span>
              </div>
              <div className="p-3 bg-white rounded-xl border border-slate-100 space-y-1">
                <span className="text-slate-400 font-semibold block">Contact Phone</span>
                <span className="font-bold text-slate-800">{selectedStudent.contactPhone || selectedStudent.emergencyContact || 'N/A'}</span>
              </div>
              <div className="p-3 bg-white rounded-xl border border-slate-100 space-y-1">
                <span className="text-slate-400 font-semibold block">Admission Date</span>
                <span className="font-bold text-slate-800">{formatDate(selectedStudent.admissionDate || selectedStudent.initialAdmittedAt)}</span>
              </div>
            </div>

            {studentDetail && (
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                    Enrollment Timeline ({studentDetail.enrollments.length})
                  </span>
                  <div className="space-y-1 max-h-28 overflow-y-auto">
                    {studentDetail.enrollments.map((enr) => (
                      <div key={enr.id} className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-100 flex justify-between text-[11px]">
                        <span>{enr.sessionName} — {enr.className} (Sec {enr.sectionName})</span>
                        <Badge variant={enr.status === 'active' ? 'success' : 'default'}>{enr.status}</Badge>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Verified Guardians ({studentDetail.guardians.length})
                    </span>
                    <Link href="/admin/guardians" className="text-[11px] font-semibold text-indigo-600 hover:underline">
                      Open Guardians Directory →
                    </Link>
                  </div>
                  <div className="space-y-1">
                    {studentDetail.guardians.map((g) => (
                      <div key={g.linkId} className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-between text-[11px]">
                        <span>{g.fullName} ({g.relationship}) • {g.phone} [{g.verificationStatus}]</span>
                        {g.verificationStatus === 'verified' && (
                          <button type="button" onClick={() => handleRevokeGuardian(g.linkId)} className="text-rose-600 font-semibold hover:underline cursor-pointer">
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <form onSubmit={handleInviteGuardian} className="mt-2 space-y-1.5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      <input
                        type="text"
                        required
                        placeholder="Guardian Name"
                        value={guardianForm.fullName}
                        onChange={(e) => setGuardianForm({ ...guardianForm, fullName: e.target.value })}
                        className="px-2 py-1 rounded border border-slate-200 text-[11px]"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Phone"
                        value={guardianForm.phone}
                        onChange={(e) => setGuardianForm({ ...guardianForm, phone: e.target.value })}
                        className="px-2 py-1 rounded border border-slate-200 text-[11px]"
                      />
                      <select
                        value={guardianForm.relationship}
                        onChange={(e) =>
                          setGuardianForm({
                            ...guardianForm,
                            relationship: e.target.value as 'father' | 'mother' | 'legal_guardian' | 'sibling' | 'grandparent' | 'other',
                          })
                        }
                        className="px-2 py-1 rounded border border-slate-200 text-[11px] bg-white"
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
                        className="px-2 py-1 rounded border border-slate-200 text-[11px] bg-white"
                      >
                        <option value="full">Full Scope</option>
                        <option value="academics_only">Academics Only</option>
                        <option value="fees_only">Fees Only</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                      <input
                        type="email"
                        placeholder="Guardian Email (optional)"
                        value={guardianForm.email}
                        onChange={(e) => setGuardianForm({ ...guardianForm, email: e.target.value })}
                        className="px-2 py-1 rounded border border-slate-200 text-[11px]"
                      />
                      <input
                        type="password"
                        minLength={8}
                        placeholder="Temp Password (auto if blank)"
                        value={guardianForm.initialPassword}
                        onChange={(e) => setGuardianForm({ ...guardianForm, initialPassword: e.target.value })}
                        className="px-2 py-1 rounded border border-slate-200 text-[11px]"
                      />
                      <Button type="submit" size="sm" variant="outline" className="text-[11px]">Link Parent Account</Button>
                    </div>
                  </form>
                </div>

                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Permanent Document Vault ({studentVaultDocs.length})
                    </span>
                  </div>
                  {vaultError && <p className="text-[11px] text-rose-600 font-medium">{vaultError}</p>}
                  {studentVaultDocs.length === 0 ? (
                    <p className="text-[11px] text-slate-400 italic">No archived documents linked yet.</p>
                  ) : (
                    <div className="space-y-1 max-h-36 overflow-y-auto">
                      {studentVaultDocs.map((vdoc) => (
                        <div key={vdoc.id} className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0">
                            <span className="font-semibold text-slate-800 block truncate">
                              <FileText className="w-3 h-3 inline mr-1 text-indigo-600" />
                              {vdoc.title} <span className="font-mono text-[10px] text-slate-500">v{vdoc.versionNumber}</span>
                            </span>
                            <span className="text-[10px] text-slate-400">
                              {vdoc.sessionName || 'Permanent'}
                              {vdoc.sourceApplicationNumber ? ` • From ${vdoc.sourceApplicationNumber}` : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleOpenStudentVaultDoc(vdoc.mediaAssetId, false)}
                              className="text-indigo-600 font-semibold hover:underline cursor-pointer inline-flex items-center gap-0.5"
                            >
                              View <ExternalLink className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleOpenStudentVaultDoc(vdoc.mediaAssetId, true)}
                              className="text-slate-600 font-semibold hover:underline cursor-pointer inline-flex items-center gap-0.5"
                            >
                              <Download className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 pt-1">
                    <select
                      value={vaultDocType}
                      onChange={(e) => setVaultDocType(e.target.value)}
                      className="px-2 py-1 rounded border border-slate-200 text-[11px] bg-white"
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
                      placeholder="Document title (e.g. Class 5 TC)"
                      value={vaultDocTitle}
                      onChange={(e) => setVaultDocTitle(e.target.value)}
                      className="px-2 py-1 rounded border border-slate-200 text-[11px]"
                    />
                    <label className={`px-2 py-1 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer hover:bg-indigo-100 ${vaultUploading ? 'opacity-50 pointer-events-none' : ''}`}>
                      <UploadCloud className="w-3 h-3" />
                      <span>{vaultUploading ? 'Uploading...' : 'Add to Vault'}</span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        onChange={(e) => void handleUploadStudentVaultDoc(e)}
                        className="sr-only"
                        disabled={vaultUploading}
                      />
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(selectedStudent.provisioningStatus === 'failed' || selectedStudent.provisioningStatus === 'pending' || selectedStudent.provisioningStatus === 'not_started') && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleRetryProvisioning(selectedStudent)}
                      className="text-[11px] border-amber-300 text-amber-800 hover:bg-amber-50"
                    >
                      Retry Login Provisioning ({selectedStudent.provisioningStatus})
                    </Button>
                  )}
                  <Button type="button" size="sm" variant="outline" onClick={() => handleIssueCertificate('bonafide')} className="text-[11px]">
                    Issue Bonafide
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => handleIssueCertificate('fee_clearance')} className="text-[11px]">
                    Fee Clearance Cert
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => handleIssueCertificate('transfer')} className="text-[11px]">
                    Issue TC
                  </Button>
                  {selectedStudent.status === 'active' && !isReadOnlySession && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleLifecycleTransfer('withdraw')}
                      className="text-[11px] text-rose-700 border-rose-200 hover:bg-rose-50"
                    >
                      Withdraw Enrollment
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="flex justify-between items-center pt-3 border-t border-slate-100">
              <Button
                variant="outline"
                onClick={() => handleToggleStatus(selectedStudent)}
                className={`text-xs gap-1 ${
                  selectedStudent.status === 'active'
                    ? 'text-rose-600 border-rose-200 hover:bg-rose-50'
                    : 'text-emerald-600 border-emerald-200 hover:bg-emerald-50'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                {selectedStudent.status === 'active' ? 'Deactivate Account' : 'Reactivate Account'}
              </Button>

              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setSelectedStudent(null)}>
                  Close
                </Button>
                <Button
                  variant="outline"
                  onClick={() => handleOpenPasswordModal(selectedStudent)}
                  className="gap-1.5 text-xs text-indigo-700 border-indigo-200"
                >
                  <KeyRound className="w-3.5 h-3.5" /> Set Password
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
      <Modal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        title="Bulk Student CSV Import (Dry-Run + Atomic Commit)"
        maxWidth="lg"
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-600">
            Paste rows as <code className="bg-slate-100 px-1 rounded">FirstName, LastName, YYYY-MM-DD, gender, phone, rollNumber</code> (one student per line):
          </p>
          <textarea
            rows={5}
            value={importCsvText}
            onChange={(e) => setImportCsvText(e.target.value)}
            placeholder="Rohan, Sharma, 2013-06-15, male, 9876543210, 14"
            className="w-full p-3 rounded-xl border border-slate-200 font-mono text-xs"
          />
          {importPreview && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              Preview: Valid {importPreview.validRows ?? 0} / Total {importPreview.totalRows ?? 0} • Errors: {importPreview.failedRows ?? 0}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => handleRunBulkImport(true)}>Dry-Run Validate</Button>
            <Button type="button" onClick={() => handleRunBulkImport(false)}>Commit Import</Button>
          </div>
        </div>
      </Modal>
    </PortalLayout>
  );
}
