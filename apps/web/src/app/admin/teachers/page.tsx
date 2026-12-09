'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Modal } from '../../../components/ui/Modal';
import { api, formatApiError } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { INDIAN_STATES } from '@sdicusasa/shared';
import {
  IssuedCredentialBanner,
  type IssuedCredentialNotice,
} from '../../../components/admin/IssuedCredentialBanner';
import {
  Plus,
  UserCheck,
  Search,
  Phone,
  Mail,
  Award,
  AlertCircle,
  Eye,
  Edit2,
  Power,
  CheckCircle,
  Trash2,
  Layers,
  KeyRound,
  ShieldCheck,
  LogOut,
  RefreshCw,
} from 'lucide-react';

interface TeacherAllocationItem {
  id: string;
  class?: { name?: string } | null;
  subject?: { name?: string; code?: string } | null;
  academicSession?: { name?: string } | null;
}

interface AdminTeacherItem {
  id: string;
  profileId?: string | null;
  employeeCode: string;
  firstName: string;
  middleName?: string | null;
  lastName: string;
  email?: string;
  accountStatus?: string | null;
  mustChangePassword?: boolean;
  provisioningStatus?: string | null;
  qualification: string;
  specialization: string;
  experienceYears?: number;
  phone: string;
  joiningDate: string;
  dateOfBirth: string;
  gender?: 'male' | 'female' | 'other';
  addressLine1?: string;
  city?: string;
  state?: string;
  pincode?: string;
  status: string;
  user?: { email?: string } | null;
  allocations?: TeacherAllocationItem[];
  assignedRoles?: string[];
  permissions?: string[];
}

interface TeacherSessionOption {
  id: string;
  name: string;
  isCurrent?: boolean;
}

interface TeacherSectionOption {
  id: string;
  name: string;
  roomNumber?: string | null;
}

interface TeacherClassOption {
  id: string;
  name: string;
  offeringId?: string | null;
  sections?: TeacherSectionOption[];
}

interface TeacherSubjectOption {
  id: string;
  name: string;
  code?: string;
}

interface TeacherFormData {
  employeeCode: string;
  email: string;
  firstName: string;
  middleName: string;
  lastName: string;
  qualification: string;
  specialization: string;
  experienceYears: number;
  phone: string;
  alternatePhone: string;
  joiningDate: string;
  dateOfBirth: string;
  gender: 'male' | 'female' | 'other';
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  pincode: string;
  password?: string;
}

const defaultFormData: TeacherFormData = {
  employeeCode: '',
  email: '',
  firstName: '',
  middleName: '',
  lastName: '',
  qualification: 'M.Sc., B.Ed.',
  specialization: 'Mathematics',
  experienceYears: 3,
  phone: '',
  alternatePhone: '',
  joiningDate: new Date().toISOString().slice(0, 10),
  dateOfBirth: '1990-05-15',
  gender: 'female',
  addressLine1: 'Civil Lines, Main Road',
  addressLine2: '',
  city: 'Ballia',
  state: 'Uttar Pradesh',
  pincode: '277124',
  password: '',
};

export default function AdminTeachersPage() {
  const [teachers, setTeachers] = useState<AdminTeacherItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Modals state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [isPermissionsModalOpen, setIsPermissionsModalOpen] = useState(false);
  const [selectedTeacher, setSelectedTeacher] = useState<AdminTeacherItem | null>(null);
  const [issuedCredential, setIssuedCredential] = useState<IssuedCredentialNotice | null>(null);

  // Permissions & Role Assignment State
  const [permState, setPermState] = useState<{
    userId: string;
    email?: string;
    activeRoles: string[];
    customPermissions: string[];
    accountStatus: 'active' | 'inactive' | 'suspended';
    activeSessions: number;
    availableRoleOptions: string[];
    availablePermissions: { key: string; label: string }[];
  } | null>(null);
  const [isLoadingPerms, setIsLoadingPerms] = useState(false);
  const [isSavingPerms, setIsSavingPerms] = useState(false);
  const [permError, setPermError] = useState<string | null>(null);

  // Password Management State
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isSettingPassword, setIsSettingPassword] = useState(false);

  // Form State
  const [formData, setFormData] = useState<TeacherFormData>(defaultFormData);
  const [editFormData, setEditFormData] = useState<Partial<TeacherFormData>>({});
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successToast, setSuccessToast] = useState<string | null>(null);

  // Allocation State
  const [sessions, setSessions] = useState<TeacherSessionOption[]>([]);
  const [classesList, setClassesList] = useState<TeacherClassOption[]>([]);
  const [subjectsList, setSubjectsList] = useState<TeacherSubjectOption[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSectionId, setSelectedSectionId] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [allocError, setAllocError] = useState<string | null>(null);
  const [isAllocating, setIsAllocating] = useState(false);

  const loadTeachers = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await api.teachers.list({
        search: search.trim() || undefined,
        status: statusFilter === 'all' ? undefined : statusFilter,
        limit: 50,
      });
      if (res.data) setTeachers(res.data);
    } catch (err) {
      console.error('Failed to load faculty list', err);
    } finally {
      setIsLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadTeachers();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadTeachers]);

  // Load academic sessions metadata
  useEffect(() => {
    async function loadSessions() {
      try {
        const sessRes = await api.classes.getSessions();
        if (sessRes.data && sessRes.data.length > 0) {
          setSessions(sessRes.data);
          const current = sessRes.data.find((s: TeacherSessionOption) => Boolean(s.isCurrent)) || sessRes.data[0];
          setSelectedSessionId(current.id);
        }
      } catch (err) {
        console.error('Failed to load academic sessions', err);
      }
    }
    loadSessions();
  }, []);

  // Load class offerings when selectedSessionId changes
  useEffect(() => {
    async function loadClassesForSession() {
      try {
        const classRes = await api.classes.list(selectedSessionId || undefined);
        if (classRes.data && classRes.data.length > 0) {
          setClassesList(classRes.data);
          const firstKey = classRes.data[0].offeringId || classRes.data[0].id;
          setSelectedClassId(firstKey);
          setSelectedSectionId(classRes.data[0].sections?.[0]?.id || '');
        } else {
          setClassesList([]);
          setSelectedClassId('');
          setSelectedSectionId('');
        }
      } catch (err) {
        console.error('Failed to load classes for session', err);
      }
    }
    loadClassesForSession();
  }, [selectedSessionId]);

  // Update subjects when selectedClassId changes
  useEffect(() => {
    if (!selectedClassId) return;
    const clsObj = classesList.find((c) => (c.offeringId || c.id) === selectedClassId || c.id === selectedClassId);
    async function loadClassDetails() {
      try {
        const subRes = await api.classes.getSubjects(clsObj?.offeringId || selectedClassId);
        if (subRes.data) {
          setSubjectsList(subRes.data);
          if (subRes.data.length > 0) setSelectedSubjectId(subRes.data[0].id);
          else setSelectedSubjectId('');
        }
      } catch (err) {
        console.error('Failed to load subjects', err);
      }
    }
    loadClassDetails();
  }, [selectedClassId, classesList]);

  const showToast = (msg: string) => {
    setSuccessToast(msg);
    setTimeout(() => setSuccessToast(null), 4000);
  };

  const validateForm = (data: TeacherFormData) => {
    const errors: Record<string, string> = {};
    if (!data.email.trim() || !/\S+@\S+\.\S+/.test(data.email)) errors.email = 'Valid official email is required';
    if (!data.firstName.trim()) errors.firstName = 'First name is required';
    if (!data.lastName.trim()) errors.lastName = 'Last name is required';
    if (!data.qualification.trim()) errors.qualification = 'Qualification is required';
    if (!data.specialization.trim()) errors.specialization = 'Subject specialization is required';

    const cleanPhone = data.phone.replace(/\D/g, '');
    if (!cleanPhone || cleanPhone.length < 10) {
      errors.phone = 'Valid 10-digit Indian mobile number is required';
    }

    if (data.password && data.password.trim().length > 0 && data.password.trim().length < 8) {
      errors.password = 'Initial temporary password must be at least 8 characters long';
    }

    if (!data.joiningDate) errors.joiningDate = 'Joining date is required';
    return errors;
  };

  const handleCreateTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneralError(null);
    setFormErrors({});

    const clientErrors = validateForm(formData);
    if (Object.keys(clientErrors).length > 0) {
      setFormErrors(clientErrors);
      setGeneralError('Please correct the highlighted fields before submitting.');
      return;
    }

    setIsSubmitting(true);

    try {
      const payload = {
        ...formData,
        employeeCode: formData.employeeCode.trim() ? formData.employeeCode.trim().toUpperCase() : undefined,
        initialPassword: formData.password?.trim() ? formData.password.trim() : undefined,
        email: formData.email.trim().toLowerCase(),
        phone: formData.phone.replace(/\D/g, ''),
        alternatePhone: formData.alternatePhone ? formData.alternatePhone.replace(/\D/g, '') : undefined,
      };

      const res = await api.teachers.create(payload);
      if (res.success && res.data) {
        const created = res.data as {
          firstName?: string;
          lastName?: string;
          employeeCode?: string;
          email?: string;
          temporaryPassword?: string | null;
          activationLink?: string | null;
        };
        setIsAddModalOpen(false);
        setFormData({ ...defaultFormData, joiningDate: new Date().toISOString().slice(0, 10) });
        if (created.temporaryPassword || created.activationLink) {
          setIssuedCredential({
            title: `Faculty Account Created — ${created.firstName || payload.firstName} ${created.lastName || payload.lastName}`,
            loginId: created.employeeCode || payload.employeeCode || 'Assigned Employee ID',
            email: created.email || payload.email,
            temporaryPassword: created.temporaryPassword,
            activationLink: created.activationLink,
          });
        }
        showToast(
          `Faculty member ${payload.firstName} ${payload.lastName} (${created.employeeCode || payload.employeeCode || 'Onboarded'}) added cleanly!`
        );
        loadTeachers();
      }
    } catch (err: unknown) {
      const apiErr = err as { message?: string; fields?: Record<string, string | string[]> };
      setGeneralError(formatApiError(err, apiErr?.message || 'Failed to add faculty member'));
      if (apiErr?.fields && typeof apiErr.fields === 'object') {
        const fieldMap: Record<string, string> = {};
        Object.entries(apiErr.fields).forEach(([k, v]) => {
          fieldMap[k] = Array.isArray(v) ? v[0] : String(v);
        });
        setFormErrors(fieldMap);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenEdit = (teacher: AdminTeacherItem) => {
    setSelectedTeacher(teacher);
    setEditFormData({
      firstName: teacher.firstName,
      middleName: teacher.middleName || '',
      lastName: teacher.lastName,
      email: teacher.user?.email || '',
      phone: teacher.phone,
      qualification: teacher.qualification,
      specialization: teacher.specialization,
      experienceYears: teacher.experienceYears || 0,
      joiningDate: teacher.joiningDate,
      dateOfBirth: teacher.dateOfBirth,
      gender: teacher.gender || 'female',
      addressLine1: teacher.addressLine1 || '',
      city: teacher.city || 'Ballia',
      state: teacher.state || 'Uttar Pradesh',
      pincode: teacher.pincode || '277124',
    });
    setFormErrors({});
    setGeneralError(null);
    setIsEditModalOpen(true);
  };

  const handleUpdateTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTeacher) return;
    setIsSubmitting(true);
    setGeneralError(null);

    try {
      const payload = {
        ...editFormData,
        phone: editFormData.phone ? editFormData.phone.replace(/\D/g, '') : undefined,
      };

      const res = await api.teachers.update(selectedTeacher.id, payload);
      if (res.success) {
        setIsEditModalOpen(false);
        showToast(`Faculty member ${selectedTeacher.firstName} updated successfully!`);
        loadTeachers();
      }
    } catch (err: unknown) {
      setGeneralError(err instanceof Error ? err.message : 'Failed to update faculty member');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (teacher: AdminTeacherItem) => {
    const isCurrentlyActive = (teacher.status || '').toLowerCase() === 'active';
    const targetStatus = isCurrentlyActive ? 'inactive' : 'active';

    // Optimistic UI update
    setTeachers((prev) =>
      prev.map((t) => (t.id === teacher.id ? { ...t, status: targetStatus } : t))
    );
    if (selectedTeacher && selectedTeacher.id === teacher.id) {
      setSelectedTeacher((prev) => (prev ? { ...prev, status: targetStatus } : null));
    }

    try {
      const res = await api.teachers.update(teacher.id, { status: targetStatus });
      showToast(res?.message || `Faculty member ${targetStatus === 'inactive' ? 'deactivated' : 'reactivated'} successfully!`);
    } catch (err: unknown) {
      console.error('Failed to toggle teacher status via update:', err);
      try {
        const delRes = await api.teachers.delete(teacher.id);
        showToast(delRes?.message || `Faculty status updated successfully!`);
      } catch (fallbackErr: unknown) {
        // Rollback on error
        setTeachers((prev) =>
          prev.map((t) => (t.id === teacher.id ? { ...t, status: teacher.status } : t))
        );
        if (selectedTeacher && selectedTeacher.id === teacher.id) {
          setSelectedTeacher((prev) => (prev ? { ...prev, status: teacher.status } : null));
        }
        const fallbackMsg = fallbackErr instanceof Error ? fallbackErr.message : '';
        const errMsg = err instanceof Error ? err.message : '';
        alert(fallbackMsg || errMsg || 'Failed to update faculty status');
      }
    }
  };

  // Password Management Handlers
  const handleOpenPasswordModal = (teacher: AdminTeacherItem) => {
    setSelectedTeacher(teacher);
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError(null);
    setIsPasswordModalOpen(true);
  };

  const handleSavePassword = async (e: React.FormEvent | null, autoGenerate = false) => {
    e?.preventDefault();
    if (!selectedTeacher) return;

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
      const res = await api.teachers.setPassword(
        selectedTeacher.id,
        autoGenerate ? undefined : newPassword
      );
      if (res.success) {
        setIsPasswordModalOpen(false);
        setIssuedCredential({
          title: `Password Reset — ${selectedTeacher.firstName} ${selectedTeacher.lastName}`,
          loginId: selectedTeacher.employeeCode,
          email: selectedTeacher.email || selectedTeacher.user?.email || null,
          temporaryPassword: res.data?.temporaryPassword,
        });
        showToast(`Temporary password updated cleanly for ${selectedTeacher.firstName} ${selectedTeacher.lastName}!`);
      }
    } catch (err: unknown) {
      setPasswordError(formatApiError(err, 'Failed to update password'));
    } finally {
      setIsSettingPassword(false);
    }
  };

  const handleOpenPermissionsModal = async (teacher: AdminTeacherItem) => {
    setSelectedTeacher(teacher);
    setPermState(null);
    setPermError(null);
    setIsPermissionsModalOpen(true);
    setIsLoadingPerms(true);
    try {
      const res = await api.teachers.getPermissions(teacher.id);
      if (res.data) {
        setPermState(res.data);
      }
    } catch (err: unknown) {
      setPermError(formatApiError(err, 'Unable to load roles & permissions profile.'));
    } finally {
      setIsLoadingPerms(false);
    }
  };

  const handleSavePermissions = async () => {
    if (!selectedTeacher || !permState) return;
    setIsSavingPerms(true);
    setPermError(null);
    try {
      const res = await api.teachers.updatePermissions(selectedTeacher.id, {
        roles: permState.activeRoles,
        permissions: permState.customPermissions,
        accountStatus: permState.accountStatus,
      });
      if (res.data) setPermState(res.data);
      showToast(`Roles & operational permissions updated for ${selectedTeacher.firstName}!`);
      setIsPermissionsModalOpen(false);
      loadTeachers();
    } catch (err: unknown) {
      setPermError(formatApiError(err, 'Unable to update roles & permissions.'));
    } finally {
      setIsSavingPerms(false);
    }
  };

  const handleRevokeSessions = async (userId: string, nameLabel: string) => {
    try {
      const res = await api.admin.revokeUserSessions(userId, 'Revoked via faculty workspace');
      showToast(`Revoked ${res.data?.revokedCount ?? 0} active session(s) for ${nameLabel}.`);
      if (permState) {
        setPermState({ ...permState, activeSessions: 0 });
      }
    } catch (err: unknown) {
      setPermError(formatApiError(err, 'Failed to revoke active sessions.'));
    }
  };

  const handleRetryProvisioning = async (teacher: AdminTeacherItem) => {
    try {
      const res = await api.teachers.retryProvisioning(teacher.id);
      const data = res.data as { temporaryPassword?: string | null; activationLink?: string | null };
      if (data?.temporaryPassword || data?.activationLink) {
        setIssuedCredential({
          title: `Provisioned Login — ${teacher.firstName} ${teacher.lastName}`,
          loginId: teacher.employeeCode,
          email: teacher.email || teacher.user?.email || null,
          temporaryPassword: data.temporaryPassword,
          activationLink: data.activationLink,
        });
      }
      showToast(`Account provisioning completed for ${teacher.employeeCode}.`);
      loadTeachers();
    } catch (err: unknown) {
      alert(formatApiError(err, 'Failed to provision teacher account'));
    }
  };

  // Class & Subject Allocation Management
  const handleOpenAssignModal = async (teacher: AdminTeacherItem) => {
    setSelectedTeacher(teacher);
    setAllocError(null);
    setIsAssignModalOpen(true);

    try {
      const freshRes = await api.teachers.get(teacher.id);
      if (freshRes.data) setSelectedTeacher(freshRes.data);
    } catch {}
  };

  const handleAddAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTeacher || !selectedClassId || !selectedSessionId) {
      setAllocError('Please select both Academic Session and Class.');
      return;
    }

    setIsAllocating(true);
    setAllocError(null);

    try {
      const clsObj = classesList.find((c) => (c.offeringId || c.id) === selectedClassId || c.id === selectedClassId);
      if (!clsObj?.offeringId || !selectedSectionId) {
        setAllocError('Please select a class offering with an active section.');
        setIsAllocating(false);
        return;
      }
      const payload = {
        teacherId: selectedTeacher.id,
        academicSessionId: selectedSessionId,
        classOfferingId: clsObj.offeringId,
        sectionId: selectedSectionId,
        subjectId: selectedSubjectId || null,
        assignmentType: selectedSubjectId ? 'subject_teacher' : 'class_teacher',
      };

      await api.classes.assignTeacher(payload);
      showToast('Class and subject assigned to teacher successfully!');

      const freshRes = await api.teachers.get(selectedTeacher.id);
      if (freshRes.data) {
        setSelectedTeacher(freshRes.data);
      }
      loadTeachers();
    } catch (err: unknown) {
      setAllocError(err instanceof Error ? err.message : 'Failed to assign class/subject to teacher');
    } finally {
      setIsAllocating(false);
    }
  };

  const handleRemoveAllocation = async (allocationId: string) => {
    if (!selectedTeacher) return;
    const teacherId = selectedTeacher.id;

    // Optimistic UI update
    setSelectedTeacher((prev) =>
      prev
        ? {
            ...prev,
            allocations: (prev.allocations || []).filter((a) => a.id !== allocationId),
          }
        : null
    );

    setTeachers((prev) =>
      prev.map((t) =>
        t.id === teacherId
          ? {
              ...t,
              allocations: (t.allocations || []).filter((a) => a.id !== allocationId),
            }
          : t
      )
    );

    try {
      const res = await api.classes.revokeAllocation(allocationId);
      showToast(res?.message || 'Class assignment removed successfully.');
    } catch (err: unknown) {
      console.error('Failed to remove allocation:', err);
      // Refresh teacher data
      const freshRes = await api.teachers.get(teacherId);
      if (freshRes.data) setSelectedTeacher(freshRes.data);
      loadTeachers();
    }
  };

  return (
    <PortalLayout
      role="admin"
      title="Faculty & Teachers Management"
      subtitle="Manage Teacher Profiles, Credentials, Passwords & Class Allocations"
    >
      {/* Toast Banner */}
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

      {/* Header Actions & Filter */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full sm:w-auto">
          {/* Search Box */}
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search faculty by name, code, subject..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
            />
          </div>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-slate-700"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Faculty</option>
            <option value="inactive">Inactive / Suspended</option>
          </select>
        </div>

        <Button onClick={() => setIsAddModalOpen(true)} className="gap-2 shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white font-bold w-full sm:w-auto">
          <Plus className="w-4 h-4" /> Add Faculty Member
        </Button>
      </div>

      {/* Faculty Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {isLoading ? (
          <div className="col-span-full py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading faculty directory...</p>
          </div>
        ) : teachers.length === 0 ? (
          <div className="col-span-full py-16 text-center bg-white rounded-2xl border border-slate-200 text-slate-500">
            <UserCheck className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <h3 className="font-bold text-sm text-slate-800">No faculty members found</h3>
            <p className="text-xs text-slate-400 mt-1">Try adjusting your search criteria or add a new faculty member.</p>
          </div>
        ) : (
          teachers.map((teacher) => (
            <Card key={teacher.id} className="p-5 flex flex-col justify-between hover:shadow-md transition-shadow border-slate-200">
              <div>
                {/* Card Header: Avatar, Name & Code */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-indigo-50 border border-indigo-100 text-indigo-700 flex items-center justify-center font-black text-sm shrink-0 shadow-xs">
                      {teacher.firstName?.[0]}{teacher.lastName?.[0]}
                    </div>
                    <div>
                      <h4 className="font-bold text-sm text-slate-900 leading-tight">
                        {teacher.firstName} {teacher.lastName}
                      </h4>
                      <p className="font-mono text-[11px] font-semibold text-indigo-600 mt-0.5">
                        {teacher.employeeCode}
                      </p>
                    </div>
                  </div>
                  <Badge variant={teacher.status === 'active' ? 'success' : 'danger'} className="text-[10px] uppercase font-bold">
                    {teacher.status}
                  </Badge>
                </div>

                {/* Card Body: Qualification & Contact */}
                <div className="mt-4 space-y-2 text-xs text-slate-600">
                  <p className="flex items-center gap-2">
                    <Award className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span><strong>{teacher.specialization}</strong> • {teacher.qualification}</span>
                  </p>
                  <p className="flex items-center gap-2">
                    <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="font-mono">{teacher.phone}</span>
                  </p>
                  <p className="flex items-center gap-2 truncate">
                    <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{teacher.email || teacher.user?.email || 'No login account'}</span>
                  </p>
                  <p className="flex items-center gap-2">
                    <Layers className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span className="font-bold text-indigo-900">
                      {teacher.allocations?.length || 0} Assigned Class{(teacher.allocations?.length || 0) === 1 ? '' : 'es'}
                    </span>
                  </p>
                  {teacher.assignedRoles && teacher.assignedRoles.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {teacher.assignedRoles.map((r) => (
                        <span key={r} className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold uppercase">
                          {r.replace('_', ' ')}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Bottom Card Actions */}
              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleOpenAssignModal(teacher)}
                  className="text-xs py-1 px-2.5 gap-1.5 border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                >
                  <Layers className="w-3.5 h-3.5" /> Classes ({teacher.allocations?.length || 0})
                </Button>

                <div className="flex items-center gap-1">
                  {teacher.provisioningStatus === 'not_started' && (
                    <button
                      type="button"
                      onClick={() => void handleRetryProvisioning(teacher)}
                      title="Provision Teacher Portal Account"
                      className="p-1.5 text-amber-600 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleOpenPermissionsModal(teacher)}
                    title="Manage Roles & Operational Permissions"
                    className="p-1.5 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleOpenPasswordModal(teacher)}
                    title="Set / Reset Temporary Password"
                    className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => { setSelectedTeacher(teacher); setIsViewModalOpen(true); }}
                    title="View Profile"
                    className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleOpenEdit(teacher)}
                    title="Edit Faculty"
                    className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleToggleStatus(teacher)}
                    title={teacher.status === 'active' ? 'Deactivate Faculty Account' : 'Reactivate Faculty Account'}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer border ${
                      teacher.status === 'active'
                        ? 'text-rose-600 border-rose-100 hover:bg-rose-50 hover:border-rose-200'
                        : 'text-emerald-700 border-emerald-100 bg-emerald-50/50 hover:bg-emerald-100 hover:border-emerald-200'
                    }`}
                  >
                    <Power className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </Card>
          ))
        )}
      </div>

      {/* ========================================================================= */}
      {/* 1. ADD FACULTY MEMBER MODAL */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title="Add Faculty Member"
        maxWidth="lg"
      >
        {generalError && (
          <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{generalError}</span>
          </div>
        )}

        <form onSubmit={handleCreateTeacher} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
          {/* Section 1: Identification */}
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80 space-y-3">
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Account & Identification</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Input
                  label="Employee ID (Auto-generated if blank)"
                  placeholder="Leave blank for EMP-YYYY-XXXX"
                  value={formData.employeeCode}
                  onChange={(e) => setFormData({ ...formData, employeeCode: e.target.value })}
                />
                {formErrors.employeeCode && <p className="text-[11px] text-rose-600 mt-1">{formErrors.employeeCode}</p>}
              </div>
              <div>
                <Input
                  label="Official Email (Account Reference)"
                  type="email"
                  required
                  placeholder="faculty@sdicusasa.edu.in"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                />
                {formErrors.email && <p className="text-[11px] text-rose-600 mt-1">{formErrors.email}</p>}
              </div>
            </div>
            <div>
              <Input
                label="Initial Temporary Password (Optional — leave blank to auto-generate)"
                type="password"
                minLength={8}
                placeholder="Minimum 8 chars or leave blank to auto-issue once"
                value={formData.password || ''}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              />
              {formErrors.password && <p className="text-[11px] text-rose-600 mt-1">{formErrors.password}</p>}
            </div>
          </div>

          {/* Section 2: Personal Details */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Personal Information</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Input
                  label="First Name"
                  required
                  placeholder="e.g. Rajesh"
                  value={formData.firstName}
                  onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                />
                {formErrors.firstName && <p className="text-[11px] text-rose-600 mt-1">{formErrors.firstName}</p>}
              </div>
              <div>
                <Input
                  label="Last Name"
                  required
                  placeholder="e.g. Sharma"
                  value={formData.lastName}
                  onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                />
                {formErrors.lastName && <p className="text-[11px] text-rose-600 mt-1">{formErrors.lastName}</p>}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Gender"
                value={formData.gender}
                onChange={(e) =>
                  setFormData({ ...formData, gender: e.target.value as 'male' | 'female' | 'other' })
                }
                options={[
                  { value: 'female', label: 'Female' },
                  { value: 'male', label: 'Male' },
                  { value: 'other', label: 'Other' },
                ]}
              />
              <Input
                label="Date of Birth"
                type="date"
                value={formData.dateOfBirth}
                onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
              />
            </div>
          </div>

          {/* Section 3: Professional & Contact */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Academic & Contact Details</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Input
                  label="Qualification"
                  required
                  placeholder="e.g. M.Sc., B.Ed."
                  value={formData.qualification}
                  onChange={(e) => setFormData({ ...formData, qualification: e.target.value })}
                />
                {formErrors.qualification && <p className="text-[11px] text-rose-600 mt-1">{formErrors.qualification}</p>}
              </div>
              <div>
                <Input
                  label="Subject Specialization"
                  required
                  placeholder="e.g. Mathematics"
                  value={formData.specialization}
                  onChange={(e) => setFormData({ ...formData, specialization: e.target.value })}
                />
                {formErrors.specialization && <p className="text-[11px] text-rose-600 mt-1">{formErrors.specialization}</p>}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Input
                  label="10-digit Mobile Phone"
                  required
                  placeholder="9876543210"
                  maxLength={10}
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                />
                {formErrors.phone && <p className="text-[11px] text-rose-600 mt-1">{formErrors.phone}</p>}
              </div>
              <Input
                label="Joining Date"
                type="date"
                required
                value={formData.joiningDate}
                onChange={(e) => setFormData({ ...formData, joiningDate: e.target.value })}
              />
            </div>
          </div>

          {/* Section 4: Address */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Address</h4>
            <Input
              label="Address Line"
              value={formData.addressLine1}
              onChange={(e) => setFormData({ ...formData, addressLine1: e.target.value })}
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="City"
                value={formData.city}
                onChange={(e) => setFormData({ ...formData, city: e.target.value })}
              />
              <Select
                label="State"
                value={formData.state}
                onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                options={INDIAN_STATES.map((st) => ({ value: st, label: st }))}
              />
              <Input
                label="PIN Code"
                maxLength={6}
                value={formData.pincode}
                onChange={(e) => setFormData({ ...formData, pincode: e.target.value })}
              />
            </div>
          </div>

          <div className="pt-4 flex justify-end gap-3 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsAddModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isSubmitting}>
              Save Faculty Record
            </Button>
          </div>
        </form>
      </Modal>

      {/* ========================================================================= */}
      {/* 2. SET / CHANGE PASSWORD MODAL (ADMIN ONLY) */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isPasswordModalOpen}
        onClose={() => setIsPasswordModalOpen(false)}
        title={`Set / Change Password — ${selectedTeacher?.firstName} ${selectedTeacher?.lastName} (${selectedTeacher?.employeeCode})`}
        maxWidth="md"
      >
        {selectedTeacher && (
          <form onSubmit={(e) => void handleSavePassword(e, false)} className="space-y-4">
            {passwordError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{passwordError}</span>
              </div>
            )}

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1">
              <p className="text-slate-600">
                Setting a temporary password revokes existing sessions and requires the teacher to choose a private password on next sign-in.
              </p>
              <p className="font-semibold text-slate-800">
                Teacher Login ID: <span className="font-mono text-indigo-600">{selectedTeacher.employeeCode}</span> ({selectedTeacher.email || selectedTeacher.user?.email || 'No email'})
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

      {/* ========================================================================= */}
      {/* 3. VIEW FACULTY MEMBER MODAL */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isViewModalOpen}
        onClose={() => setIsViewModalOpen(false)}
        title="Faculty Profile Overview"
        maxWidth="lg"
      >
        {selectedTeacher && (
          <div className="space-y-5">
            <div className="flex items-center gap-4 p-4 rounded-xl bg-slate-50 border border-slate-100">
              <div className="w-14 h-14 rounded-2xl bg-indigo-600 text-white flex items-center justify-center font-bold text-lg shadow-sm">
                {selectedTeacher.firstName?.[0]}{selectedTeacher.lastName?.[0]}
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-base text-slate-900">
                    {selectedTeacher.firstName} {selectedTeacher.lastName}
                  </h3>
                  <Badge variant={selectedTeacher.status === 'active' ? 'success' : 'default'}>
                    {selectedTeacher.status}
                  </Badge>
                </div>
                <p className="font-mono text-xs font-semibold text-indigo-600">{selectedTeacher.employeeCode}</p>
                <p className="text-xs text-slate-500">{selectedTeacher.specialization} • {selectedTeacher.qualification}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div className="p-3 bg-white rounded-xl border border-slate-100 space-y-1">
                <span className="text-slate-400 block font-semibold">Official Email</span>
                <span className="font-medium text-slate-800 break-all">{selectedTeacher.email || selectedTeacher.user?.email || 'N/A'}</span>
              </div>
              <div className="p-3 bg-white rounded-xl border border-slate-100 space-y-1">
                <span className="text-slate-400 block font-semibold">Phone</span>
                <span className="font-medium text-slate-800">{selectedTeacher.phone}</span>
              </div>
              <div className="p-3 bg-white rounded-xl border border-slate-100 space-y-1">
                <span className="text-slate-400 block font-semibold">Joining Date</span>
                <span className="font-medium text-slate-800">{formatDate(selectedTeacher.joiningDate)}</span>
              </div>
              <div className="p-3 bg-white rounded-xl border border-slate-100 space-y-1">
                <span className="text-slate-400 block font-semibold">Date of Birth / Gender</span>
                <span className="font-medium text-slate-800">{formatDate(selectedTeacher.dateOfBirth)} ({selectedTeacher.gender})</span>
              </div>
            </div>

            {/* Assigned Classes Section in View Modal */}
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-indigo-600" />
                  Assigned Classes & Subjects ({selectedTeacher.allocations?.length || 0})
                </h4>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => { setIsViewModalOpen(false); handleOpenAssignModal(selectedTeacher); }}
                  className="text-xs py-1"
                >
                  Manage Assignments
                </Button>
              </div>

              {(!selectedTeacher.allocations || selectedTeacher.allocations.length === 0) ? (
                <p className="text-xs text-slate-400 italic">No classes assigned yet by administration.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {selectedTeacher.allocations.map((alloc) => (
                    <div key={alloc.id} className="p-2.5 rounded-lg bg-white border border-slate-200 text-xs flex justify-between items-center">
                      <div>
                        <strong className="text-slate-900 block">{alloc.class?.name}</strong>
                        <span className="text-indigo-600 font-semibold">{alloc.subject?.name || 'All Subjects'}</span>
                      </div>
                      <Badge variant="default" className="text-[10px] font-mono">
                        {alloc.academicSession?.name || 'Session'}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button variant="outline" onClick={() => setIsViewModalOpen(false)}>
                Close
              </Button>
              <Button
                variant="outline"
                onClick={() => { setIsViewModalOpen(false); handleOpenPasswordModal(selectedTeacher); }}
                className="gap-1.5 text-xs text-indigo-700 border-indigo-200"
              >
                <KeyRound className="w-3.5 h-3.5" /> Set Password
              </Button>
              <Button onClick={() => { setIsViewModalOpen(false); handleOpenEdit(selectedTeacher); }}>
                Edit Faculty
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* ========================================================================= */}
      {/* 4. MANAGE CLASS & SUBJECT ALLOCATIONS MODAL (ADMIN ONLY) */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isAssignModalOpen}
        onClose={() => setIsAssignModalOpen(false)}
        title={`Assign Classes & Subjects — ${selectedTeacher?.firstName} ${selectedTeacher?.lastName} (${selectedTeacher?.employeeCode})`}
        maxWidth="lg"
      >
        {selectedTeacher && (
          <div className="space-y-6">
            {allocError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{allocError}</span>
              </div>
            )}

            {/* Current Active Allocations List */}
            <div className="space-y-3">
              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-600" />
                Current Teaching Allocations ({selectedTeacher.allocations?.length || 0})
              </h4>

              {(!selectedTeacher.allocations || selectedTeacher.allocations.length === 0) ? (
                <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-500">
                  No classes currently assigned to this teacher. Use the form below to assign classes.
                </div>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {selectedTeacher.allocations.map((alloc) => (
                    <div
                      key={alloc.id}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-4 text-xs"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <strong className="text-slate-900 text-sm">
                            {alloc.class?.name}
                          </strong>
                          <Badge variant="warning">
                            {alloc.subject?.name || 'Class Teacher'}
                          </Badge>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Session: <span className="font-mono font-bold text-slate-700">{alloc.academicSession?.name || 'Current'}</span> • Subject Code: <span className="font-mono">{alloc.subject?.code || 'N/A'}</span>
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveAllocation(alloc.id);
                        }}
                        title="Remove Assignment"
                        className="p-2 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Add New Assignment Form */}
            <form onSubmit={handleAddAllocation} className="p-4 bg-indigo-50/50 rounded-2xl border border-indigo-100 space-y-4">
              <h4 className="text-xs font-bold text-indigo-900 uppercase tracking-wider flex items-center gap-2">
                <Plus className="w-4 h-4 text-indigo-600" />
                Add New Class & Subject Assignment
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Academic Session */}
                <Select
                  label="Academic Session"
                  required
                  value={selectedSessionId}
                  onChange={(e) => setSelectedSessionId(e.target.value)}
                  options={sessions.map((s) => ({
                    value: s.id,
                    label: `${s.name} ${s.isCurrent ? '(Current)' : ''}`,
                  }))}
                />

                {/* Class */}
                <Select
                  label="School Class & Stream (1 to 12)"
                  required
                  value={selectedClassId}
                  onChange={(e) => {
                    const nextKey = e.target.value;
                    setSelectedClassId(nextKey);
                    const nextCls = classesList.find((c) => (c.offeringId || c.id) === nextKey || c.id === nextKey);
                    setSelectedSectionId(nextCls?.sections?.[0]?.id || '');
                    if (!nextKey) {
                      setSubjectsList([]);
                      setSelectedSubjectId('');
                    }
                  }}
                  options={classesList.map((c) => ({
                    value: c.offeringId || c.id,
                    label: (c as TeacherClassOption & { displayName?: string }).displayName || c.name,
                  }))}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Section"
                  required
                  value={selectedSectionId}
                  onChange={(e) => setSelectedSectionId(e.target.value)}
                  options={[
                    { value: '', label: 'Select Section...' },
                    ...((classesList.find((c) => (c.offeringId || c.id) === selectedClassId || c.id === selectedClassId)?.sections) || []).map((sec) => ({
                      value: sec.id,
                      label: `Section ${sec.name}${sec.roomNumber ? ` (${sec.roomNumber})` : ''}`,
                    })),
                  ]}
                />
                <Select
                  label="Subject Taught (Optional)"
                  value={selectedSubjectId}
                  onChange={(e) => setSelectedSubjectId(e.target.value)}
                  options={[
                    { value: '', label: 'General / Class Teacher' },
                    ...subjectsList.map((sub) => ({
                      value: sub.id,
                      label: `${sub.name} (${sub.code})`,
                    })),
                  ]}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setIsAssignModalOpen(false)}>
                  Done
                </Button>
                <Button type="submit" isLoading={isAllocating} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                  Save Assignment
                </Button>
              </div>
            </form>
          </div>
        )}
      </Modal>

      {/* ========================================================================= */}
      {/* 5. EDIT FACULTY MEMBER MODAL */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        title={`Edit Faculty — ${selectedTeacher?.firstName} ${selectedTeacher?.lastName}`}
        maxWidth="lg"
      >
        {generalError && (
          <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{generalError}</span>
          </div>
        )}

        <form onSubmit={handleUpdateTeacher} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="First Name"
              required
              value={editFormData.firstName || ''}
              onChange={(e) => setEditFormData({ ...editFormData, firstName: e.target.value })}
            />
            <Input
              label="Last Name"
              required
              value={editFormData.lastName || ''}
              onChange={(e) => setEditFormData({ ...editFormData, lastName: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Qualification"
              required
              value={editFormData.qualification || ''}
              onChange={(e) => setEditFormData({ ...editFormData, qualification: e.target.value })}
            />
            <Input
              label="Subject Specialization"
              required
              value={editFormData.specialization || ''}
              onChange={(e) => setEditFormData({ ...editFormData, specialization: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="10-digit Mobile Phone"
              required
              maxLength={10}
              value={editFormData.phone || ''}
              onChange={(e) => setEditFormData({ ...editFormData, phone: e.target.value })}
            />
            <Input
              label="Official Email"
              type="email"
              value={editFormData.email || ''}
              onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
            />
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Address</h4>
            <Input
              label="Address Line"
              value={editFormData.addressLine1 || ''}
              onChange={(e) => setEditFormData({ ...editFormData, addressLine1: e.target.value })}
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="City"
                value={editFormData.city || ''}
                onChange={(e) => setEditFormData({ ...editFormData, city: e.target.value })}
              />
              <Select
                label="State"
                value={editFormData.state || 'Uttar Pradesh'}
                onChange={(e) => setEditFormData({ ...editFormData, state: e.target.value })}
                options={INDIAN_STATES.map((st) => ({ value: st, label: st }))}
              />
              <Input
                label="PIN Code"
                maxLength={6}
                value={editFormData.pincode || ''}
                onChange={(e) => setEditFormData({ ...editFormData, pincode: e.target.value })}
              />
            </div>
          </div>

          <div className="pt-4 flex justify-end gap-3 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsEditModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isSubmitting}>
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* ========================================================================= */}
      {/* 6. ROLES, OPERATIONAL PERMISSIONS & SESSION CONTROL MODAL */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isPermissionsModalOpen}
        onClose={() => setIsPermissionsModalOpen(false)}
        title={`Roles & Operational Permissions — ${selectedTeacher?.firstName || ''} ${selectedTeacher?.lastName || ''}`}
        maxWidth="lg"
      >
        <div className="space-y-4 text-xs">
          {permError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{permError}</span>
            </div>
          )}

          {isLoadingPerms ? (
            <div className="py-8 text-center text-slate-500">Loading access control profile...</div>
          ) : permState ? (
            <>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="font-bold text-slate-900 block">
                    {selectedTeacher?.employeeCode} • Active Sessions: {permState.activeSessions}
                  </span>
                  <span className="text-[11px] text-slate-500">{permState.email}</span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Account Status"
                    value={permState.accountStatus}
                    onChange={(e) =>
                      setPermState({
                        ...permState,
                        accountStatus: e.target.value as 'active' | 'inactive' | 'suspended',
                      })
                    }
                    className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white font-semibold"
                  >
                    <option value="active">Account Active</option>
                    <option value="inactive">Account Inactive</option>
                    <option value="suspended">Account Suspended</option>
                  </select>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void handleRevokeSessions(
                        permState.userId,
                        `${selectedTeacher?.firstName || ''} ${selectedTeacher?.lastName || ''}`
                      )
                    }
                    className="gap-1 text-amber-800 border-amber-300 hover:bg-amber-50"
                  >
                    <LogOut className="w-3.5 h-3.5" /> Revoke Sessions
                  </Button>
                </div>
              </div>

              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-2">
                  Authorized Staff Roles
                </span>
                <div className="flex flex-wrap gap-2">
                  {permState.availableRoleOptions.map((roleOpt) => {
                    const checked = permState.activeRoles.includes(roleOpt);
                    return (
                      <label
                        key={roleOpt}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border cursor-pointer font-semibold ${
                          checked
                            ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const nextRoles = e.target.checked
                              ? [...permState.activeRoles, roleOpt]
                              : permState.activeRoles.filter((r) => r !== roleOpt);
                            setPermState({ ...permState, activeRoles: nextRoles });
                          }}
                        />
                        <span className="capitalize">{roleOpt.replace('_', ' ')}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-2">
                  Explicit Operational Permissions
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto p-1">
                  {permState.availablePermissions.map((perm) => {
                    const checked = permState.customPermissions.includes(perm.key);
                    return (
                      <label
                        key={perm.key}
                        className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer ${
                          checked
                            ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const nextPerms = e.target.checked
                              ? [...permState.customPermissions, perm.key]
                              : permState.customPermissions.filter((p) => p !== perm.key);
                            setPermState({ ...permState, customPermissions: nextPerms });
                          }}
                        />
                        <div>
                          <span className="font-bold block">{perm.label}</span>
                          <span className="font-mono text-[10px] text-slate-500">{perm.key}</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
                <Button type="button" variant="outline" onClick={() => setIsPermissionsModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="button" isLoading={isSavingPerms} onClick={() => void handleSavePermissions()}>
                  Save Access & Permissions
                </Button>
              </div>
            </>
          ) : null}
        </div>
      </Modal>
    </PortalLayout>
  );
}
