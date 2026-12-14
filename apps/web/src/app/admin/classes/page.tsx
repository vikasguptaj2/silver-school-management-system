'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { AdminWorkspaceTabs } from '../../../components/admin/AdminWorkspaceTabs';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Modal } from '../../../components/ui/Modal';
import { Select } from '../../../components/ui/Select';
import { api } from '../../../lib/api';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import {
  CheckCircle,
  AlertCircle,
  Plus,
  Trash2,
  Power,
  Layers,
} from 'lucide-react';

interface ClassSectionItem {
  id: string;
  name: string;
  roomNumber?: string | null;
}

interface ClassSubjectItem {
  id: string;
  name: string;
  code?: string;
}

interface AdminClassItem {
  id: string;
  name: string;
  numericGrade?: number;
  stream?: string;
  status?: string;
  studentCount?: number;
  teacherCount?: number;
  offeringId?: string | null;
  sections?: ClassSectionItem[];
  subjects?: ClassSubjectItem[];
}

interface ClassStudentItem {
  id: string;
  rollNumber?: string | null;
  admissionNumber?: string;
  firstName?: string;
  lastName?: string;
  fatherName?: string;
  contactPhone?: string;
  emergencyContact?: string;
}

interface ClassTeacherAllocItem {
  id: string;
  teacher?: {
    firstName?: string;
    lastName?: string;
    employeeCode?: string;
    specialization?: string;
  } | null;
  subject?: { name?: string } | null;
  academicSession?: { name?: string } | null;
}

interface TeacherOptionItem {
  id: string;
  firstName?: string;
  lastName?: string;
  employeeCode?: string;
  specialization?: string;
}

export default function AdminClassesPage() {
  const {
    sessions: allSessions,
    selectedSessionId,
    selectedSession,
    isReadOnlySession,
    refreshSessions,
  } = useAcademicSession();
  const [classesList, setClassesList] = useState<AdminClassItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedClass, setSelectedClass] = useState<AdminClassItem | null>(null);
  const [isManageModalOpen, setIsManageModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'students' | 'teachers'>('students');

  // Enrolled Students & Assigned Teachers state for the selected class
  const [classStudents, setClassStudents] = useState<ClassStudentItem[]>([]);
  const [classTeachers, setClassTeachers] = useState<ClassTeacherAllocItem[]>([]);
  const [isDetailsLoading, setIsDetailsLoading] = useState(false);

  // Quick Assign Teacher to this Class State
  const [allTeachers, setAllTeachers] = useState<TeacherOptionItem[]>([]);
  const [assignTeacherId, setAssignTeacherId] = useState('');
  const [assignSectionId, setAssignSectionId] = useState('');
  const [assignSubjectId, setAssignSubjectId] = useState('');
  const [assignSessionId, setAssignSessionId] = useState('');
  const [newSectionName, setNewSectionName] = useState('');
  const [newSectionRoom, setNewSectionRoom] = useState('');
  const [isSessionModalOpen, setIsSessionModalOpen] = useState(false);
  const [isCreateClassOpen, setIsCreateClassOpen] = useState(false);
  const [isBootstrappingCatalog, setIsBootstrappingCatalog] = useState(false);
  const [newClassForm, setNewClassForm] = useState({
    name: '',
    numericGrade: 1,
    streamName: 'General',
    sectionName: 'A',
    capacity: 60,
  });
  const [newSessionForm, setNewSessionForm] = useState({ name: '', startDate: '', endDate: '', setAsDefault: false });
  const [isAssigning, setIsAssigning] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const loadClasses = useCallback(async (): Promise<AdminClassItem[] | null> => {
    setIsLoading(true);
    try {
      const res = await api.classes.list(selectedSessionId || undefined);
      if (res.data) {
        setClassesList(res.data);
        return res.data;
      }
      return null;
    } catch (err) {
      console.error('Failed to load classes', err);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [selectedSessionId]);

  useEffect(() => {
    async function loadMetadata() {
      try {
        const teachersRes = await api.teachers.list({ limit: 100 });
        if (teachersRes.data) setAllTeachers(teachersRes.data);
      } catch (err) {
        console.error('Failed to load assignment metadata', err);
      }
    }
    const timer = setTimeout(() => {
      void loadClasses();
      void loadMetadata();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadClasses]);

  useEffect(() => {
    if (!selectedSessionId) return;
    const timer = setTimeout(() => {
      setAssignSessionId(selectedSessionId);
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedSessionId]);

  const handleOpenManage = async (cls: AdminClassItem) => {
    setSelectedClass(cls);
    setIsManageModalOpen(true);
    setIsDetailsLoading(true);
    setAssignError(null);
    setActiveTab('students');

    try {
      const filterParams = {
        academicSessionId: selectedSessionId || undefined,
        offeringId: cls.offeringId || undefined,
      };
      const [stuRes, teachRes, subRes] = await Promise.all([
        api.classes.getStudents(cls.id, filterParams),
        api.classes.getTeachers(cls.id, filterParams),
        api.classes.getSubjects(cls.offeringId || undefined),
      ]);
      if (stuRes.data) setClassStudents(stuRes.data);
      if (teachRes.data) setClassTeachers(teachRes.data);
      if (subRes.data) {
        setSelectedClass({ ...cls, subjects: subRes.data });
      }
      if (cls.sections && cls.sections.length > 0) {
        setAssignSectionId(cls.sections[0].id);
      } else {
        setAssignSectionId('');
      }
    } catch (err) {
      console.error('Failed to load class roster/faculty', err);
    } finally {
      setIsDetailsLoading(false);
    }
  };

  const handleToggleClassStatus = async (cls: AdminClassItem) => {
    const newStatus = cls.status === 'active' ? 'inactive' : 'active';
    const action = newStatus === 'active' ? 'enable' : 'disable';

    if (!confirm(`Are you sure you want to ${action} ${cls.name}?`)) return;

    try {
      await api.classes.update(cls.id, { status: newStatus });
      showToast(`${cls.name} status changed to ${newStatus}`);
      loadClasses();
      if (selectedClass && selectedClass.id === cls.id) {
        setSelectedClass({ ...selectedClass, status: newStatus });
      }
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to update class status');
    }
  };

  const handleAssignTeacherToClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass || !assignTeacherId || !assignSessionId || !assignSectionId || !selectedClass.offeringId) {
      setAssignError('Please select a Teacher, Section, and Academic Session.');
      return;
    }

    setIsAssigning(true);
    setAssignError(null);

    try {
      await api.classes.assignTeacher({
        teacherId: assignTeacherId,
        academicSessionId: assignSessionId,
        classOfferingId: selectedClass.offeringId,
        sectionId: assignSectionId,
        subjectId: assignSubjectId || null,
        assignmentType: assignSubjectId ? 'subject_teacher' : 'class_teacher',
      });

      showToast('Faculty assigned to class section successfully!');
      setAssignTeacherId('');
      setAssignSubjectId('');

      const freshTeachRes = await api.classes.getTeachers(selectedClass.id, {
        academicSessionId: selectedSessionId || undefined,
        offeringId: selectedClass.offeringId || undefined,
      });
      if (freshTeachRes.data) setClassTeachers(freshTeachRes.data);
      void loadClasses();
    } catch (err: unknown) {
      setAssignError(err instanceof Error ? err.message : 'Failed to assign faculty to class');
    } finally {
      setIsAssigning(false);
    }
  };

  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass?.offeringId || !newSectionName.trim()) return;
    try {
      const sectionNameUpper = newSectionName.trim().toUpperCase();
      await api.classes.createSection({
        classOfferingId: selectedClass.offeringId,
        name: newSectionName.trim(),
        roomNumber: newSectionRoom.trim() || undefined,
      });
      setNewSectionName('');
      setNewSectionRoom('');
      showToast('Section added cleanly!');
      const freshList = await loadClasses();
      const matched = freshList?.find((c) =>
        selectedClass.offeringId ? c.offeringId === selectedClass.offeringId : c.id === selectedClass.id
      );
      if (matched) {
        setSelectedClass((prev) => (prev ? { ...prev, ...matched, subjects: prev.subjects } : matched));
        const addedSec =
          matched.sections?.find((s) => s.name.toUpperCase() === sectionNameUpper) ||
          matched.sections?.[matched.sections.length - 1];
        if (addedSec) {
          setAssignSectionId(addedSec.id);
        }
      }
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to add section');
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.classes.createSession(newSessionForm);
      setIsSessionModalOpen(false);
      setNewSessionForm({ name: '', startDate: '', endDate: '', setAsDefault: false });
      await refreshSessions();
      showToast('Academic session created!');
      void loadClasses();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to create session');
    }
  };

  const handleActivateSession = async (sessionId: string) => {
    if (!confirm('Activate and set this academic session as school default?')) return;
    try {
      await api.classes.activateSession(sessionId);
      await refreshSessions();
      showToast('Active academic session updated cleanly!');
      void loadClasses();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to activate session');
    }
  };

  const handleTransitionSession = async (sessionId: string, status: 'closing' | 'archived') => {
    if (!confirm(`Transition this academic session to "${status.toUpperCase()}" state?`)) return;
    try {
      await api.classes.updateSessionStatus(sessionId, status);
      await refreshSessions();
      showToast(`Academic session marked ${status}.`);
      void loadClasses();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : `Failed to mark session ${status}`);
    }
  };

  const handleRemoveAllocation = async (allocationId: string) => {
    if (!confirm('Are you sure you want to remove this faculty assignment?')) return;

    try {
      await api.classes.revokeAllocation(allocationId);
      showToast('Faculty assignment removed.');

      if (selectedClass) {
        const freshTeachRes = await api.classes.getTeachers(selectedClass.id, {
          academicSessionId: selectedSessionId || undefined,
          offeringId: selectedClass.offeringId || undefined,
        });
        if (freshTeachRes.data) setClassTeachers(freshTeachRes.data);
      }
      void loadClasses();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to remove assignment');
    }
  };

  const handleBootstrapCatalog = async () => {
    setIsBootstrappingCatalog(true);
    try {
      await api.classes.create({
        action: 'bootstrap_catalog',
        academicSessionId: selectedSessionId || undefined,
      });
      showToast('Standard Classes (1–12), Streams, Sections & Subjects initialized cleanly!');
      void loadClasses();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to initialize class catalog');
    } finally {
      setIsBootstrappingCatalog(false);
    }
  };

  const handleCreateClassOffering = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClassForm.name.trim()) return;
    try {
      await api.classes.create({
        action: 'create_class',
        academicSessionId: selectedSessionId || undefined,
        name: newClassForm.name.trim(),
        numericGrade: Number(newClassForm.numericGrade),
        streamName: newClassForm.streamName.trim() || 'General',
        sectionName: newClassForm.sectionName.trim() || 'A',
        capacity: Number(newClassForm.capacity) || 60,
      });
      setIsCreateClassOpen(false);
      setNewClassForm({ name: '', numericGrade: 1, streamName: 'General', sectionName: 'A', capacity: 60 });
      showToast('Class & stream offering created cleanly!');
      void loadClasses();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to create class offering');
    }
  };

  return (
    <PortalLayout
      role="admin"
      title="Class Management"
      subtitle="Configure Academic Classes (Class 1 to 12), Manage Student Enrolment & Teacher Allocations"
    >
      <AdminWorkspaceTabs group="academics" />
      {/* Toast Notification */}
      {toastMessage && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between shadow-xs animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{toastMessage}</span>
          </div>
          <button onClick={() => setToastMessage(null)} className="text-emerald-700 hover:text-emerald-900 cursor-pointer font-bold">✕</button>
        </div>
      )}

      {/* Header Info Banner */}
      <div className="p-4 bg-indigo-50/70 border border-indigo-100 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-indigo-900">
        <div>
          <h4 className="font-bold text-sm text-indigo-950 flex items-center gap-2">
            <Layers className="w-4 h-4 text-indigo-600" />
            Standard Class Hierarchy &amp; Sections
          </h4>
          <p className="text-slate-600 mt-0.5">
            Configure academic sessions, sections, class offerings, and scoped teacher assignments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isReadOnlySession && (
            <>
              <Button
                size="sm"
                variant="outline"
                isLoading={isBootstrappingCatalog}
                onClick={() => void handleBootstrapCatalog()}
                className="text-xs gap-1.5"
              >
                <Layers className="w-3.5 h-3.5" /> Initialize Classes (1–12)
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setIsCreateClassOpen(true)}
                className="text-xs gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Add Class / Stream
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" onClick={() => setIsSessionModalOpen(true)} className="text-xs gap-1.5">
            <Plus className="w-3.5 h-3.5" /> Academic Sessions
          </Button>
          <Badge variant="info" className="font-mono text-xs px-3 py-1 shrink-0">
            {classesList.length} Classes
          </Badge>
        </div>
      </div>

      {/* Classes Table */}
      <Card className="p-0 overflow-hidden border-slate-200 shadow-xs">
        {isLoading ? (
          <div className="py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading classes directory...</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/75 text-slate-500 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3.5">Academic Class</th>
                  <th className="px-6 py-3.5">Grade Level</th>
                  <th className="px-6 py-3.5">Curriculum Stream</th>
                  <th className="px-6 py-3.5 text-center">Status</th>
                  <th className="px-6 py-3.5 text-center">Enrolled Students</th>
                  <th className="px-6 py-3.5 text-center">Assigned Faculty</th>
                  <th className="px-6 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {classesList.map((cls) => (
                  <tr key={cls.offeringId || cls.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-6 py-4 font-bold text-slate-900 text-sm">
                      {cls.name}
                    </td>
                    <td className="px-6 py-4 font-mono text-slate-600 font-semibold">
                      Grade {cls.numericGrade}
                    </td>
                    <td className="px-6 py-4">
                      <span className="inline-block px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 font-medium text-[11px]">
                        {cls.stream || 'General'}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-center">
                      <Badge variant={cls.status === 'active' ? 'success' : 'default'} className="uppercase text-[10px]">
                        {cls.status || 'active'}
                      </Badge>
                    </td>
                    <td className="px-6 py-4 text-center">
                      <span className="font-bold text-indigo-700 font-mono text-sm bg-indigo-50 px-2.5 py-1 rounded-lg">
                        {cls.studentCount || 0} Students
                      </span>
                    </td>
                    <td className="px-6 py-4 text-center">
                      <span className="font-bold text-sky-700 font-mono text-sm bg-sky-50 px-2.5 py-1 rounded-lg">
                        {cls.teacherCount || 0} Faculty
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleOpenManage(cls)}
                          className="text-xs py-1 px-3 border-indigo-200 text-indigo-700 hover:bg-indigo-50 gap-1.5"
                        >
                          Manage Class
                        </Button>
                        <button
                          onClick={() => handleToggleClassStatus(cls)}
                          title={cls.status === 'active' ? 'Disable Class' : 'Enable Class'}
                          className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                            cls.status === 'active'
                              ? 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                              : 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50'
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

      {/* ========================================================================= */}
      {/* MANAGE CLASS MODAL (ROSTER, FACULTY & ASSIGNMENT) */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isManageModalOpen}
        onClose={() => setIsManageModalOpen(false)}
        title={`Class Management — ${selectedClass?.name} (${selectedClass?.stream || 'General'})`}
        maxWidth="xl"
      >
        {selectedClass && (
          <div className="space-y-5">
            {/* Class Metric Highlights */}
            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-center">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">Class Status</span>
                <Badge variant={selectedClass.status === 'active' ? 'success' : 'default'} className="mt-1">
                  {selectedClass.status || 'active'}
                </Badge>
              </div>
              <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-100 text-center">
                <span className="text-[11px] font-bold text-indigo-500 uppercase tracking-wider block">Enrolled Students</span>
                <span className="text-base font-black text-indigo-900">{classStudents.length}</span>
              </div>
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-100 text-center">
                <span className="text-[11px] font-bold text-sky-500 uppercase tracking-wider block">Assigned Faculty</span>
                <span className="text-base font-black text-sky-900">{classTeachers.length}</span>
              </div>
            </div>

            {/* Tab Selector */}
            <div className="flex border-b border-slate-200 gap-4">
              <button
                type="button"
                onClick={() => setActiveTab('students')}
                className={`pb-2.5 text-xs font-bold transition-colors cursor-pointer border-b-2 ${
                  activeTab === 'students'
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-400 hover:text-slate-700'
                }`}
              >
                Enrolled Students ({classStudents.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('teachers')}
                className={`pb-2.5 text-xs font-bold transition-colors cursor-pointer border-b-2 ${
                  activeTab === 'teachers'
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-400 hover:text-slate-700'
                }`}
              >
                Assigned Faculty ({classTeachers.length})
              </button>
            </div>

            {isDetailsLoading ? (
              <div className="py-12 text-center text-slate-400">
                <div className="w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                <p className="text-xs">Loading class data...</p>
              </div>
            ) : activeTab === 'students' ? (
              /* TAB 1: Enrolled Students List */
              <div className="space-y-3">
                {classStudents.length === 0 ? (
                  <div className="py-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200 text-slate-400 text-xs">
                    No active students enrolled in {selectedClass.name}.
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto pr-1">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500 font-semibold uppercase text-[10px] sticky top-0">
                        <tr>
                          <th className="py-2 px-3">Roll No</th>
                          <th className="py-2 px-3">Adm No</th>
                          <th className="py-2 px-3">Student Name</th>
                          <th className="py-2 px-3">Father Name</th>
                          <th className="py-2 px-3">Contact</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {classStudents.map((stu) => (
                          <tr key={stu.id} className="hover:bg-slate-50/60">
                            <td className="py-2 px-3 font-mono font-bold text-slate-700">{stu.rollNumber || '--'}</td>
                            <td className="py-2 px-3 font-mono font-bold text-indigo-600">{stu.admissionNumber}</td>
                            <td className="py-2 px-3 font-bold text-slate-900">{stu.firstName} {stu.lastName}</td>
                            <td className="py-2 px-3 text-slate-600">{stu.fatherName}</td>
                            <td className="py-2 px-3 font-mono text-slate-500">{stu.contactPhone || stu.emergencyContact}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              /* TAB 2: Assigned Faculty & Quick Assign Form */
              <div className="space-y-5">
                {/* Existing Assigned Faculty */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Current Teaching Staff for {selectedClass.name}
                  </h4>

                  {classTeachers.length === 0 ? (
                    <div className="py-6 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200 text-slate-400 text-xs">
                      No faculty members assigned to {selectedClass.name} yet.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                      {classTeachers.map((alloc) => (
                        <div
                          key={alloc.id}
                          className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <strong className="text-slate-900 font-bold">
                                {alloc.teacher?.firstName} {alloc.teacher?.lastName}
                              </strong>
                              <span className="font-mono text-indigo-600 font-semibold text-[11px]">
                                ({alloc.teacher?.employeeCode})
                              </span>
                              <Badge variant="warning" className="text-[10px]">
                                {alloc.subject?.name || 'Class Teacher'}
                              </Badge>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              Specialization: {alloc.teacher?.specialization || 'Academic Faculty'} • Session:{' '}
                              {alloc.academicSession?.name || selectedSession?.name || 'Active Session'}
                            </p>
                          </div>

                          <button
                            onClick={() => handleRemoveAllocation(alloc.id)}
                            title="Remove Assignment"
                            className="p-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Quick Assign Faculty Form */}
                {!isReadOnlySession && (
                <form onSubmit={handleAssignTeacherToClass} className="p-4 bg-indigo-50/60 rounded-2xl border border-indigo-100 space-y-3">
                  <h4 className="text-xs font-bold text-indigo-950 uppercase tracking-wider flex items-center gap-2">
                    <Plus className="w-4 h-4 text-indigo-600" />
                    Assign Faculty Member to {selectedClass.name}
                  </h4>

                  {assignError && (
                    <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{assignError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Select
                      label="Section"
                      required
                      value={assignSectionId}
                      onChange={(e) => setAssignSectionId(e.target.value)}
                      options={[
                        { value: '', label: 'Select Section...' },
                        ...(selectedClass.sections || []).map((sec) => ({
                          value: sec.id,
                          label: `Section ${sec.name}${sec.roomNumber ? ` (${sec.roomNumber})` : ''}`,
                        })),
                      ]}
                    />

                    <Select
                      label="Select Faculty Member"
                      required
                      value={assignTeacherId}
                      onChange={(e) => setAssignTeacherId(e.target.value)}
                      options={[
                        { value: '', label: 'Select Teacher...' },
                        ...allTeachers.map((t) => ({
                          value: t.id,
                          label: `${t.firstName} ${t.lastName} (${t.employeeCode} - ${t.specialization})`,
                        })),
                      ]}
                    />

                    <Select
                      label="Subject Taught (Optional)"
                      value={assignSubjectId}
                      onChange={(e) => setAssignSubjectId(e.target.value)}
                      options={[
                        { value: '', label: 'General / Class Teacher' },
                        ...(selectedClass.subjects || []).map((sub) => ({
                          value: sub.id,
                          label: `${sub.name} (${sub.code})`,
                        })),
                      ]}
                    />
                  </div>

                  <div className="flex justify-end pt-1">
                    <Button type="submit" isLoading={isAssigning} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs py-2">
                      Assign to {selectedClass.name}
                    </Button>
                  </div>
                </form>
                )}

                {selectedClass.offeringId && !isReadOnlySession && (
                  <form onSubmit={handleCreateSection} className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex flex-wrap items-end gap-2 text-xs">
                    <div className="flex-1 min-w-[120px]">
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Add Section</label>
                      <input
                        type="text"
                        placeholder="Section e.g. B or C"
                        value={newSectionName}
                        onChange={(e) => setNewSectionName(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                      />
                    </div>
                    <div className="flex-1 min-w-[120px]">
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Room (Optional)</label>
                      <input
                        type="text"
                        placeholder="e.g. R-204"
                        value={newSectionRoom}
                        onChange={(e) => setNewSectionRoom(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                      />
                    </div>
                    <Button type="submit" size="sm" variant="outline">
                      + Add Section
                    </Button>
                  </form>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button variant="outline" onClick={() => setIsManageModalOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
      <Modal
        isOpen={isSessionModalOpen}
        onClose={() => setIsSessionModalOpen(false)}
        title="Academic Sessions & Year Switching"
        maxWidth="lg"
      >
        <div className="space-y-4 text-xs">
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {allSessions.map((sess) => (
              <div key={sess.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <strong className="text-slate-900">{sess.name}</strong>
                  <p className="text-[11px] text-slate-500">{sess.startDate} to {sess.endDate} • Status: {sess.status}</p>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(sess.isDefault || sess.isCurrent) ? (
                    <Badge variant="success">Active Default</Badge>
                  ) : sess.status !== 'archived' ? (
                    <Button size="sm" variant="outline" onClick={() => handleActivateSession(sess.id)}>
                      Set Active
                    </Button>
                  ) : null}
                  {sess.status === 'active' && (
                    <Button size="sm" variant="outline" onClick={() => handleTransitionSession(sess.id, 'closing')}>
                      Mark Closing
                    </Button>
                  )}
                  {sess.status !== 'archived' && !(sess.isDefault || sess.isCurrent) && (
                    <Button size="sm" variant="outline" onClick={() => handleTransitionSession(sess.id, 'archived')} className="text-rose-600 border-rose-200 hover:bg-rose-50">
                      Archive Year
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <form onSubmit={handleCreateSession} className="p-4 rounded-xl bg-indigo-50/60 border border-indigo-100 space-y-3">
            <h4 className="font-bold text-indigo-950">Create New Academic Session</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                placeholder="Name e.g. 2028-29"
                value={newSessionForm.name}
                onChange={(e) => setNewSessionForm({ ...newSessionForm, name: e.target.value })}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              />
              <input
                type="date"
                required
                value={newSessionForm.startDate}
                onChange={(e) => setNewSessionForm({ ...newSessionForm, startDate: e.target.value })}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              />
              <input
                type="date"
                required
                value={newSessionForm.endDate}
                onChange={(e) => setNewSessionForm({ ...newSessionForm, endDate: e.target.value })}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              />
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm">Create Session</Button>
            </div>
          </form>
        </div>
      </Modal>
      <Modal
        isOpen={isCreateClassOpen}
        onClose={() => setIsCreateClassOpen(false)}
        title="Add Class & Stream Offering"
        maxWidth="md"
      >
        <form onSubmit={handleCreateClassOffering} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Class Name</label>
              <input
                type="text"
                required
                placeholder="e.g. Class 11"
                value={newClassForm.name}
                onChange={(e) => setNewClassForm({ ...newClassForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Numeric Grade (1–12)</label>
              <input
                type="number"
                min={0}
                max={15}
                required
                value={newClassForm.numericGrade}
                onChange={(e) => setNewClassForm({ ...newClassForm, numericGrade: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Stream</label>
              <input
                type="text"
                placeholder="General / Science / Commerce / Arts"
                value={newClassForm.streamName}
                onChange={(e) => setNewClassForm({ ...newClassForm, streamName: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Initial Section & Capacity</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  placeholder="A"
                  value={newClassForm.sectionName}
                  onChange={(e) => setNewClassForm({ ...newClassForm, sectionName: e.target.value })}
                  className="w-1/2 px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={newClassForm.capacity}
                  onChange={(e) => setNewClassForm({ ...newClassForm, capacity: Number(e.target.value) })}
                  className="w-1/2 px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCreateClassOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Class Offering</Button>
          </div>
        </form>
      </Modal>
    </PortalLayout>
  );
}
