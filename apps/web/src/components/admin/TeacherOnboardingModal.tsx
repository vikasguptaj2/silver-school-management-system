'use client';

import React, { useState } from 'react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { Badge } from '../ui/Badge';
import { INDIAN_STATES } from '@sdicusasa/shared';
import { AlertCircle, ChevronDown, ChevronRight, Plus, Trash2, CheckCircle2 } from 'lucide-react';

export interface TeacherOnboardingFormData {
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

export interface PendingAssignmentRow {
  academicSessionId: string;
  classOfferingId: string;
  sectionId: string;
  subjectId: string;
  assignmentType: 'class_teacher' | 'subject_teacher';
  label: string;
}

export const TEACHER_ROLE_PRESETS = {
  subject_teacher: {
    label: 'Subject Teacher',
    description: 'Scoped Classroom Workspace strictly for assigned subjects & sections (roster, attendance, homework & marks).',
    permissions: ['academics.teacher'],
  },
  class_teacher: {
    label: 'Class Teacher',
    description: 'Scoped Classroom Workspace strictly for assigned section leadership (roster, attendance, homework, marks & class notices).',
    permissions: ['academics.teacher'],
  },
  custom: {
    label: 'Custom Responsibilities',
    description: 'Choose specific scoped capabilities the teacher can use inside assigned sections.',
    permissions: ['academics.teacher'],
  },
} as const;

const TEACHER_TASK_LABELS = [
  { key: 'academics.teacher', label: 'Standard Scoped Classroom Workspace (All Assigned Section Tasks)' },
  { key: 'students.read', label: 'View assigned students (read-only)' },
  { key: 'attendance.read', label: 'View section attendance (read-only)' },
  { key: 'attendance.manage', label: 'Mark attendance in assigned sections' },
  { key: 'academics.manage', label: 'Publish & review homework in assigned sections' },
  { key: 'exams.manage', label: 'Enter examination marks for assigned subjects' },
  { key: 'content.manage', label: 'Publish class notices for assigned sections' },
];

interface Props {
  isOpen: boolean;
  onClose: () => void;
  sessions: { id: string; name: string; isCurrent?: boolean }[];
  classesList: { id: string; name: string; displayName?: string; offeringId?: string | null; sections?: { id: string; name: string }[] }[];
  subjectsList: { id: string; name: string; code?: string }[];
  onSubmitTeacher: (payload: {
    form: TeacherOnboardingFormData;
    assignments: PendingAssignmentRow[];
    permissions: string[];
  }) => Promise<void>;
}

const EMPTY_TEACHER_FORM = (): TeacherOnboardingFormData => ({
  employeeCode: '',
  email: '',
  firstName: '',
  middleName: '',
  lastName: '',
  qualification: '',
  specialization: '',
  experienceYears: 0,
  phone: '',
  alternatePhone: '',
  joiningDate: new Date().toISOString().slice(0, 10),
  dateOfBirth: '',
  gender: 'female',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  pincode: '',
  password: '',
});

export function TeacherOnboardingModal({
  isOpen,
  onClose,
  sessions,
  classesList,
  subjectsList,
  onSubmitTeacher,
}: Props) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [showOptional, setShowOptional] = useState(false);
  const [formData, setFormData] = useState<TeacherOnboardingFormData>(EMPTY_TEACHER_FORM);
  const [assignments, setAssignments] = useState<PendingAssignmentRow[]>([]);

  const defaultSession = sessions.find((s) => s.isCurrent) || sessions[0];
  const [draftSessionId, setDraftSessionId] = useState(defaultSession?.id || '');
  const [draftOfferingId, setDraftOfferingId] = useState('');
  const [draftSectionId, setDraftSectionId] = useState('');
  const [draftSubjectId, setDraftSubjectId] = useState('');
  const [draftAssignType, setDraftAssignType] = useState<'class_teacher' | 'subject_teacher'>('subject_teacher');

  const [preset, setPreset] = useState<keyof typeof TEACHER_ROLE_PRESETS>('subject_teacher');
  const [selectedPerms, setSelectedPerms] = useState<string[]>([...TEACHER_ROLE_PRESETS.subject_teacher.permissions]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const selectedClassObj = classesList.find((c) => (c.offeringId || c.id) === draftOfferingId);
  const sectionOptions = selectedClassObj?.sections || [];

  const handleAddAssignment = () => {
    const sessId = draftSessionId || defaultSession?.id || '';
    const offId = draftOfferingId || classesList[0]?.offeringId || '';
    const cls = classesList.find((c) => (c.offeringId || c.id) === offId) || classesList[0];
    const secId = draftSectionId || cls?.sections?.[0]?.id || '';
    if (!sessId || !cls?.offeringId || !secId) {
      setErrorMsg('Select a class with an active section before adding an assignment.');
      return;
    }
    const secName = cls.sections?.find((s) => s.id === secId)?.name || 'A';
    const subName = subjectsList.find((s) => s.id === draftSubjectId)?.name || 'All Subjects';
    setErrorMsg(null);
    setAssignments((prev) => [
      ...prev,
      {
        academicSessionId: sessId,
        classOfferingId: cls.offeringId!,
        sectionId: secId,
        subjectId: draftAssignType === 'class_teacher' ? '' : draftSubjectId,
        assignmentType: draftAssignType,
        label: `${cls.displayName || cls.name} — Sec ${secName} (${draftAssignType === 'class_teacher' ? 'Class Teacher' : subName})`,
      },
    ]);
  };

  const handleNextStep = () => {
    setErrorMsg(null);
    if (step === 1) {
      if (!formData.firstName.trim() || !formData.lastName.trim()) {
        setErrorMsg('First name and last name are required.');
        return;
      }
      const digits = formData.phone.replace(/\D/g, '');
      if (digits.length < 10) {
        setErrorMsg('Please enter a valid 10-digit mobile number.');
        return;
      }
      if (!formData.qualification.trim() || !formData.specialization.trim()) {
        setErrorMsg('Qualification and subject specialization are required.');
        return;
      }
      setStep(2);
    } else if (step === 2) {
      setStep(3);
    }
  };

  const handleFinalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!formData.email.trim() || !/\S+@\S+\.\S+/.test(formData.email)) {
      setErrorMsg('Please enter a valid official email address.');
      return;
    }
    if (formData.password && formData.password.trim().length > 0 && formData.password.trim().length < 8) {
      setErrorMsg('Initial password must be at least 8 characters long.');
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmitTeacher({
        form: formData,
        assignments,
        permissions: selectedPerms,
      });
      setFormData(EMPTY_TEACHER_FORM());
      setAssignments([]);
      setStep(1);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to register faculty member.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Register Teacher"
      maxWidth="lg"
    >
      <div className="space-y-4">
        {/* Stepper */}
        <div className="grid grid-cols-3 gap-2 p-1.5 rounded-xl bg-slate-100 text-[11px] font-bold">
          {[
            { id: 1, title: '1. Personal Details' },
            { id: 2, title: '2. Academic Assignments' },
            { id: 3, title: '3. Account Access' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setStep(item.id as 1 | 2 | 3)}
              className={`py-2 px-2 rounded-lg transition-all cursor-pointer ${
                step === item.id ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:bg-white'
              }`}
            >
              {item.title}
            </button>
          ))}
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleFinalSubmit} className="space-y-4 max-h-[68vh] overflow-y-auto pr-1">
          {step === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="First Name *"
                  required
                  placeholder="Enter first name"
                  value={formData.firstName}
                  onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                />
                <Input
                  label="Last Name *"
                  required
                  placeholder="Enter last name"
                  value={formData.lastName}
                  onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                />
                <Input
                  label="Employee ID (Auto-generated if blank)"
                  placeholder="e.g. EMP-2026-001"
                  value={formData.employeeCode}
                  onChange={(e) => setFormData({ ...formData, employeeCode: e.target.value })}
                />
                <Input
                  label="10-Digit Mobile Number *"
                  required
                  maxLength={10}
                  placeholder="Enter mobile number"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                />
                <Input
                  label="Qualification *"
                  required
                  placeholder="e.g. M.Sc., B.Ed."
                  value={formData.qualification}
                  onChange={(e) => setFormData({ ...formData, qualification: e.target.value })}
                />
                <Input
                  label="Subject Specialization *"
                  required
                  placeholder="e.g. Mathematics"
                  value={formData.specialization}
                  onChange={(e) => setFormData({ ...formData, specialization: e.target.value })}
                />
              </div>

              <button
                type="button"
                onClick={() => setShowOptional((prev) => !prev)}
                className="flex items-center gap-1.5 text-xs font-bold text-indigo-700 hover:underline cursor-pointer"
              >
                {showOptional ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                Optional Personal Details (Experience, DOB, Gender &amp; Address)
              </button>

              {showOptional && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Select
                      label="Gender"
                      value={formData.gender}
                      onChange={(e) => setFormData({ ...formData, gender: e.target.value as 'male' | 'female' | 'other' })}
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
                    <Input
                      label="Joining Date"
                      type="date"
                      value={formData.joiningDate}
                      onChange={(e) => setFormData({ ...formData, joiningDate: e.target.value })}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label="Years of Experience"
                      type="number"
                      min={0}
                      max={60}
                      value={String(formData.experienceYears)}
                      onChange={(e) => setFormData({ ...formData, experienceYears: Number(e.target.value || 0) })}
                    />
                    <Input
                      label="Address Line"
                      placeholder="Street / Locality"
                      value={formData.addressLine1}
                      onChange={(e) => setFormData({ ...formData, addressLine1: e.target.value })}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Input
                      label="City"
                      placeholder="City"
                      value={formData.city}
                      onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    />
                    <Select
                      label="State"
                      value={formData.state}
                      onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                      options={[{ value: '', label: 'Select State (optional)' }, ...INDIAN_STATES.map((st) => ({ value: st, label: st }))]}
                    />
                    <Input
                      label="PIN Code"
                      maxLength={6}
                      placeholder="6-digit PIN"
                      value={formData.pincode}
                      onChange={(e) => setFormData({ ...formData, pincode: e.target.value })}
                    />
                  </div>
                </div>
              )}

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
                <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
                <Button type="button" onClick={handleNextStep}>Next: Academic Assignments</Button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600">
                Assign one or more classes, sections, and subjects now, or add assignments later from the teacher card.
              </p>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Select
                    label="Academic Year"
                    value={draftSessionId || defaultSession?.id || ''}
                    onChange={(e) => setDraftSessionId(e.target.value)}
                    options={sessions.map((s) => ({ value: s.id, label: `${s.name}${s.isCurrent ? ' (Active)' : ''}` }))}
                  />
                  <Select
                    label="Responsibility"
                    value={draftAssignType}
                    onChange={(e) => setDraftAssignType(e.target.value as 'class_teacher' | 'subject_teacher')}
                    options={[
                      { value: 'subject_teacher', label: 'Subject Teacher' },
                      { value: 'class_teacher', label: 'Class Teacher' },
                    ]}
                  />
                  <Select
                    label="Class"
                    value={draftOfferingId || classesList[0]?.offeringId || ''}
                    onChange={(e) => {
                      const nextClass = classesList.find((c) => (c.offeringId || c.id) === e.target.value);
                      setDraftOfferingId(e.target.value);
                      setDraftSectionId(nextClass?.sections?.[0]?.id || '');
                    }}
                    options={classesList
                      .filter((c) => Boolean(c.offeringId))
                      .map((c) => ({ value: c.offeringId || c.id, label: c.displayName || c.name }))}
                  />
                  <Select
                    label="Section"
                    value={draftSectionId || sectionOptions[0]?.id || ''}
                    onChange={(e) => setDraftSectionId(e.target.value)}
                    options={sectionOptions.map((s) => ({ value: s.id, label: `Section ${s.name}` }))}
                  />
                </div>
                {draftAssignType === 'subject_teacher' && (
                  <Select
                    label="Subject"
                    value={draftSubjectId || subjectsList[0]?.id || ''}
                    onChange={(e) => setDraftSubjectId(e.target.value)}
                    options={subjectsList.map((s) => ({ value: s.id, label: `${s.name}${s.code ? ` (${s.code})` : ''}` }))}
                  />
                )}
                <Button type="button" size="sm" variant="outline" onClick={handleAddAssignment} className="gap-1.5">
                  <Plus className="w-3.5 h-3.5" /> Add Assignment
                </Button>
              </div>

              {assignments.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Queued Assignments ({assignments.length})
                  </span>
                  {assignments.map((item, idx) => (
                    <div key={`${item.sectionId}-${idx}`} className="p-2.5 rounded-lg bg-white border border-slate-200 flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">{item.label}</span>
                      <button
                        type="button"
                        onClick={() => setAssignments((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-rose-600 hover:bg-rose-50 p-1 rounded cursor-pointer"
                        aria-label="Remove assignment"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-3 flex justify-between gap-2 border-t border-slate-100">
                <Button type="button" variant="outline" onClick={() => setStep(1)}>Back</Button>
                <Button type="button" onClick={handleNextStep}>Next: Account Access</Button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Official Email *"
                  type="email"
                  required
                  placeholder="teacher@school.edu"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                />
                <Input
                  label="Initial Temporary Password (optional)"
                  type="password"
                  minLength={8}
                  placeholder="Auto-generated if blank"
                  value={formData.password || ''}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block">
                  Responsibility Role Preset
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(Object.keys(TEACHER_ROLE_PRESETS) as Array<keyof typeof TEACHER_ROLE_PRESETS>).map((key) => {
                    const active = preset === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setPreset(key);
                          if (key !== 'custom') {
                            setSelectedPerms([...TEACHER_ROLE_PRESETS[key].permissions]);
                          }
                        }}
                        className={`p-2.5 rounded-xl border text-left text-xs transition-all cursor-pointer ${
                          active ? 'bg-indigo-50 border-indigo-400 text-indigo-950' : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between font-bold">
                          <span>{TEACHER_ROLE_PRESETS[key].label}</span>
                          {active && <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600" />}
                        </div>
                        <p className="text-[10px] text-slate-500 mt-1 leading-snug">
                          {TEACHER_ROLE_PRESETS[key].description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Allowed Tasks (Scoped to Assigned Classes &amp; Subjects)
                  </span>
                  <Badge variant="info">{selectedPerms.length} selected</Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {TEACHER_TASK_LABELS.map((task) => {
                    const checked = selectedPerms.includes(task.key);
                    return (
                      <label
                        key={task.key}
                        className={`flex items-center gap-2 p-2 rounded-xl border text-xs cursor-pointer ${
                          checked ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950 font-semibold' : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setPreset('custom');
                            setSelectedPerms((prev) =>
                              e.target.checked ? [...prev, task.key] : prev.filter((p) => p !== task.key)
                            );
                          }}
                        />
                        <span>{task.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 flex justify-between gap-2 border-t border-slate-100">
                <Button type="button" variant="outline" onClick={() => setStep(2)}>Back</Button>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
                  <Button type="submit" isLoading={isSubmitting}>Create Teacher Account</Button>
                </div>
              </div>
            </div>
          )}
        </form>
      </div>
    </Modal>
  );
}
