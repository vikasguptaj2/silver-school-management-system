'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Modal } from '../../../components/ui/Modal';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { Plus, Search, UserCheck, Eye, AlertCircle, KeyRound, Power, CheckCircle } from 'lucide-react';

export default function AdminStudentsPage() {
  const [students, setStudents] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<any | null>(null);

  // Password Management State
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isSettingPassword, setIsSettingPassword] = useState(false);
  const [successToast, setSuccessToast] = useState<string | null>(null);

  // New Student Form State
  const [newStudent, setNewStudent] = useState({
    admissionNumber: '',
    rollNumber: '',
    firstName: '',
    middleName: '',
    lastName: '',
    dateOfBirth: '2012-05-15',
    gender: 'male' as 'male' | 'female' | 'other',
    classId: '',
    academicSessionId: '',
    admissionDate: '2026-04-01',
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
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const showToast = (msg: string) => {
    setSuccessToast(msg);
    setTimeout(() => setSuccessToast(null), 4000);
  };

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [stuRes, classRes, sessRes] = await Promise.allSettled([
        api.students.list({ search: search.trim() || undefined, classId: selectedClass || undefined, limit: 100 }),
        api.classes.list(),
        api.classes.getSessions(),
      ]);

      if (stuRes.status === 'fulfilled' && stuRes.value?.data) {
        setStudents(stuRes.value.data);
      }
      if (classRes.status === 'fulfilled' && classRes.value?.data) {
        const activeClasses = classRes.value.data.filter((c: any) => c.status === 'active' || !c.status);
        setClasses(activeClasses);
        if (!newStudent.classId && activeClasses.length > 0) {
          setNewStudent((prev) => ({ ...prev, classId: activeClasses[0].id }));
        }
      }
      if (sessRes.status === 'fulfilled' && sessRes.value?.data) {
        setSessions(sessRes.value.data);
        const current = sessRes.value.data.find((s: any) => s.isCurrent) || sessRes.value.data[0];
        if (current && !newStudent.academicSessionId) {
          setNewStudent((prev) => ({ ...prev, academicSessionId: current.id }));
        }
      }
    } catch (err) {
      console.error('Failed to fetch students data', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
    }, 200);
    return () => clearTimeout(timer);
  }, [search, selectedClass]);

  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setFormError(null);

    try {
      const payload = {
        ...newStudent,
        admissionNumber: newStudent.admissionNumber.trim().toUpperCase(),
      };
      const res = await api.students.create(payload as any);
      if (res.success) {
        setIsModalOpen(false);
        setNewStudent({
          admissionNumber: '',
          rollNumber: '',
          firstName: '',
          middleName: '',
          lastName: '',
          dateOfBirth: '2012-05-15',
          gender: 'male',
          classId: classes.length > 0 ? classes[0].id : '',
          academicSessionId: sessions.length > 0 ? (sessions.find((s) => s.isCurrent)?.id || sessions[0].id) : '',
          admissionDate: '2026-04-01',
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
        showToast(`Student ${payload.firstName} ${payload.lastName} (${payload.admissionNumber}) registered successfully!`);
        loadData();
      }
    } catch (err: unknown) {
      let msg = 'Registration failed';
      if (err && typeof err === 'object') {
        const anyErr = err as any;
        if (anyErr.message) msg = anyErr.message;
        if (anyErr.fields && typeof anyErr.fields === 'object') {
          const fieldDetails = Object.entries(anyErr.fields)
            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v[0] : v}`)
            .join(' • ');
          msg = `${msg} (${fieldDetails})`;
        }
      }
      setFormError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (student: any) => {
    const isCurrentlyActive = (student.status || '').toLowerCase() === 'active';
    const targetStatus = isCurrentlyActive ? 'inactive' : 'active';

    // Optimistic UI update
    setStudents((prev) =>
      prev.map((s) => (s.id === student.id ? { ...s, status: targetStatus } : s))
    );
    if (selectedStudent && selectedStudent.id === student.id) {
      setSelectedStudent((prev: any) => (prev ? { ...prev, status: targetStatus } : null));
    }

    try {
      const res = await api.students.update(student.id, { status: targetStatus as any });
      showToast(res?.message || `Student account ${targetStatus === 'inactive' ? 'deactivated' : 'reactivated'} successfully!`);
    } catch (err: any) {
      console.error('Failed to toggle student status via update:', err);
      try {
        const delRes = await api.students.delete(student.id);
        showToast(delRes?.message || `Student account status updated successfully!`);
      } catch (fallbackErr: any) {
        // Rollback on error
        setStudents((prev) =>
          prev.map((s) => (s.id === student.id ? { ...s, status: student.status } : s))
        );
        if (selectedStudent && selectedStudent.id === student.id) {
          setSelectedStudent((prev: any) => (prev ? { ...prev, status: student.status } : null));
        }
        alert(fallbackErr?.message || err?.message || 'Failed to update student status');
      }
    }
  };

  const handleOpenPasswordModal = (student: any) => {
    setSelectedStudent(student);
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError(null);
    setIsPasswordModalOpen(true);
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) return;

    if (!newPassword || newPassword.length < 6) {
      setPasswordError('Password must be at least 6 characters long.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match. Please re-enter.');
      return;
    }

    setIsSettingPassword(true);
    setPasswordError(null);

    try {
      const res = await api.students.setPassword(selectedStudent.id, newPassword);
      if (res.success) {
        setIsPasswordModalOpen(false);
        showToast(`Password for ${selectedStudent.firstName} ${selectedStudent.lastName} updated successfully!`);
      }
    } catch (err: any) {
      setPasswordError(err?.message || 'Failed to update password');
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
              <option key={c.id} value={c.id}>
                {c.name} {c.stream !== 'General' ? `(${c.stream})` : ''}
              </option>
            ))}
          </select>
        </div>

        <Button onClick={() => setIsModalOpen(true)} className="gap-2 shrink-0 w-full sm:w-auto justify-center bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
          <Plus className="w-4 h-4" /> Register New Student
        </Button>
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
                          onClick={() => setSelectedStudent(stu)}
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
          <form onSubmit={handleSavePassword} className="space-y-4">
            {passwordError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{passwordError}</span>
              </div>
            )}

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1">
              <p className="text-slate-600">
                Setting a new password will immediately update this student&apos;s portal credentials.
              </p>
              <p className="font-semibold text-slate-800">
                Login Identifier: <span className="font-mono text-indigo-600">{selectedStudent.admissionNumber}</span> or <span className="font-mono text-indigo-600">{selectedStudent.user?.email || `${selectedStudent.admissionNumber.toLowerCase()}@sdicusasa.edu.in`}</span>
              </p>
            </div>

            <Input
              label="New Password"
              type="password"
              required
              placeholder="Minimum 6 characters"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />

            <Input
              label="Confirm New Password"
              type="password"
              required
              placeholder="Re-enter new password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />

            <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={() => setIsPasswordModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={isSettingPassword} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                Update Password
              </Button>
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Admission Number"
              required
              placeholder="e.g. ADM2026101"
              value={newStudent.admissionNumber}
              onChange={(e) => setNewStudent({ ...newStudent, admissionNumber: e.target.value })}
            />
            <Input
              label="Roll Number"
              placeholder="e.g. 101"
              value={newStudent.rollNumber}
              onChange={(e) => setNewStudent({ ...newStudent, rollNumber: e.target.value })}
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
              onChange={(e) => setNewStudent({ ...newStudent, classId: e.target.value })}
              options={
                classes.length > 0
                  ? classes.map((c) => ({ value: c.id, label: `${c.name} (${c.stream})` }))
                  : [{ value: '', label: 'Loading classes...' }]
              }
            />
            <Select
              label="Gender"
              value={newStudent.gender}
              onChange={(e) => setNewStudent({ ...newStudent, gender: e.target.value as any })}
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
                <span className="font-bold text-slate-800">{formatDate(selectedStudent.admissionDate)}</span>
              </div>
            </div>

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
    </PortalLayout>
  );
}
