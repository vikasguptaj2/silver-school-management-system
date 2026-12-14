'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { api, formatApiError } from '../../lib/api';
import { useAcademicSession } from '../../hooks/useAcademicSession';
import {
  CheckCircle2,
  School,
  Calendar,
  BookOpen,
  Layers,
  UserCheck,
  CreditCard,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  AlertCircle,
} from 'lucide-react';

const SETUP_STEPS = [
  { id: 1, title: 'School Information', icon: School },
  { id: 2, title: 'Academic Year', icon: Calendar },
  { id: 3, title: 'Classes & Sections', icon: Layers },
  { id: 4, title: 'Subjects', icon: BookOpen },
  { id: 5, title: 'Teachers & Allocation', icon: UserCheck },
  { id: 6, title: 'Fee Structure', icon: CreditCard },
] as const;

export function SchoolSetupWizard() {
  const { sessions, selectedSessionId, refreshSessions } = useAcademicSession();
  const [step, setStep] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Completion flags from server state
  const [stepStatus, setStepStatus] = useState({
    school: false,
    session: false,
    classes: false,
    subjects: false,
    teachers: false,
    fees: false,
  });

  // Form states for each step (no fictional pre-filled values)
  const [schoolForm, setSchoolForm] = useState({
    name: '',
    shortName: '',
    affiliation: '',
    principalName: '',
    phone: '',
    email: '',
    address: '',
  });

  const [sessionForm, setSessionForm] = useState({
    name: '2026-27',
    startDate: '2026-04-01',
    endDate: '2027-03-31',
    setAsDefault: true,
  });

  const [subjectForm, setSubjectForm] = useState({
    code: '',
    name: '',
    isOptional: false,
  });

  const [classesCount, setClassesCount] = useState(0);
  const [subjectsCount, setSubjectsCount] = useState(0);
  const [teachersCount, setTeachersCount] = useState(0);
  const [feeStructuresCount, setFeeStructuresCount] = useState(0);
  const [feeCategories, setFeeCategories] = useState<{ id: string; code: string; name: string }[]>([]);
  const [offerings, setOfferings] = useState<{ id: string; offeringId?: string | null; displayName?: string; name: string; sections?: { id: string; name: string }[] }[]>([]);
  const [subjects, setSubjects] = useState<{ id: string; code: string; name: string }[]>([]);

  const [teacherForm, setTeacherForm] = useState({
    employeeCode: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    qualification: '',
    specialization: '',
    password: '',
  });

  const [allocForm, setAllocForm] = useState({
    teacherId: '',
    classOfferingId: '',
    sectionId: '',
    subjectId: '',
    assignmentType: 'class_teacher' as 'class_teacher' | 'subject_teacher',
  });

  const [feeForm, setFeeForm] = useState({
    classOfferingId: '',
    feeCategoryId: '',
    amountRupees: '850',
    frequency: 'monthly' as 'monthly' | 'term' | 'annual' | 'one_time',
    dueDate: '2026-04-10',
  });

  const [issuedCredential, setIssuedCredential] = useState<{
    employeeCode: string;
    email: string;
    temporaryPassword?: string | null;
    activationLink?: string | null;
    assignmentWarning?: string | null;
  } | null>(null);

  const firstSessionId = sessions[0]?.id || '';
  const hasAnySession = sessions.length > 0;

  const inspectReadiness = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const targetSessionId = selectedSessionId || firstSessionId || undefined;
      const [settingsRes, classesRes, subjectsRes, teachersRes, catRes, structRes] =
        await Promise.allSettled([
          api.schoolSettings.get(),
          api.classes.list(targetSessionId),
          api.classes.getSubjects(),
          api.teachers.list({ limit: 25 }),
          api.fees.getCategories(),
          api.fees.getStructures(targetSessionId),
        ]);

      const settingsData =
        settingsRes.status === 'fulfilled' ? settingsRes.value?.data : null;
      const sObj = (settingsData?.settings || {}) as Record<string, string>;
      if (settingsData) {
        setSchoolForm({
          name: sObj.name || settingsData.schoolName || '',
          shortName: sObj.shortName || '',
          affiliation: sObj.affiliation || '',
          principalName: sObj.principalName || '',
          phone: sObj.phone || '',
          email: sObj.email || '',
          address: sObj.address || '',
        });
      }

      const clsList =
        classesRes.status === 'fulfilled' && Array.isArray(classesRes.value?.data)
          ? classesRes.value.data
          : [];
      const configuredOfferings = clsList.filter((c: { offeringId?: string | null }) => Boolean(c.offeringId));
      setOfferings(configuredOfferings);
      setClassesCount(configuredOfferings.length);

      const subList =
        subjectsRes.status === 'fulfilled' && Array.isArray(subjectsRes.value?.data)
          ? subjectsRes.value.data
          : [];
      setSubjects(subList);
      setSubjectsCount(subList.length);

      const teachList =
        teachersRes.status === 'fulfilled' && Array.isArray(teachersRes.value?.data)
          ? teachersRes.value.data
          : [];
      setTeachersCount(teachList.length);

      const cats =
        catRes.status === 'fulfilled' && Array.isArray(catRes.value?.data)
          ? catRes.value.data
          : [];
      setFeeCategories(cats);

      const structs =
        structRes.status === 'fulfilled' && Array.isArray(structRes.value?.data)
          ? structRes.value.data
          : [];
      setFeeStructuresCount(structs.length);

      const nextStatus = {
        school: Boolean((sObj.name || settingsData?.schoolName) && sObj.phone && sObj.address),
        session: hasAnySession,
        classes: configuredOfferings.length > 0,
        subjects: subList.length > 0,
        teachers: teachList.length > 0,
        fees: structs.length > 0,
      };
      setStepStatus(nextStatus);

      if (configuredOfferings[0]) {
        setAllocForm((prev) => ({
          ...prev,
          classOfferingId: prev.classOfferingId || configuredOfferings[0].offeringId || '',
          sectionId: prev.sectionId || configuredOfferings[0].sections?.[0]?.id || '',
          subjectId: prev.subjectId || subList[0]?.id || '',
          teacherId: prev.teacherId || teachList[0]?.id || '',
        }));
        setFeeForm((prev) => ({
          ...prev,
          classOfferingId: prev.classOfferingId || configuredOfferings[0].offeringId || '',
          feeCategoryId: prev.feeCategoryId || cats[0]?.id || '',
        }));
      }
    } catch (err: unknown) {
      setErrorMsg(formatApiError(err, 'Unable to check current school configuration.'));
    } finally {
      setIsLoading(false);
    }
  }, [selectedSessionId, firstSessionId, hasAnySession]);

  useEffect(() => {
    void refreshSessions();
  }, [refreshSessions]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void inspectReadiness();
    }, 0);
    return () => clearTimeout(timer);
  }, [inspectReadiness]);

  const handleSaveSchoolInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await api.schoolSettings.update({
        settings: {
          ...schoolForm,
          schoolName: schoolForm.name,
        },
      });
      setStatusMsg('School profile details saved.');
      await inspectReadiness();
      setStep(2);
    } catch (err) {
      setErrorMsg(formatApiError(err, 'Could not save school information.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await api.classes.createSession({
        name: sessionForm.name.trim(),
        startDate: sessionForm.startDate,
        endDate: sessionForm.endDate,
        setAsDefault: sessions.length === 0 ? true : sessionForm.setAsDefault,
      });
      await refreshSessions();
      setStatusMsg(`Academic year ${sessionForm.name} configured.`);
      await inspectReadiness();
      setStep(3);
    } catch (err) {
      setErrorMsg(formatApiError(err, 'Unable to create academic session.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleBootstrapClassesAndCatalog = async () => {
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await api.classes.bootstrapCatalog(selectedSessionId || sessions[0]?.id);
      setStatusMsg('Standard Classes 1–12, Section A, core subjects & fee categories initialized without overwriting existing items.');
      await inspectReadiness();
    } catch (err) {
      setErrorMsg(formatApiError(err, 'Unable to initialize standard classes.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await api.classes.createSubject({
        code: subjectForm.code.trim().toUpperCase(),
        name: subjectForm.name.trim(),
        isOptional: subjectForm.isOptional,
      });
      setSubjectForm({ code: '', name: '', isOptional: false });
      setStatusMsg('Subject added cleanly.');
      await inspectReadiness();
    } catch (err) {
      setErrorMsg(formatApiError(err, 'Unable to add subject.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleRegisterAndAssignTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setIssuedCredential(null);
    try {
      const createdRes = await api.teachers.create({
        employeeCode: teacherForm.employeeCode.trim().toUpperCase(),
        firstName: teacherForm.firstName.trim(),
        lastName: teacherForm.lastName.trim(),
        email: teacherForm.email.trim(),
        phone: teacherForm.phone.trim(),
        qualification: teacherForm.qualification.trim(),
        specialization: teacherForm.specialization.trim(),
        initialPassword: teacherForm.password.trim() || undefined,
      });
      const createdData = createdRes.data as {
        id?: string;
        employeeCode?: string;
        email?: string;
        temporaryPassword?: string | null;
        activationLink?: string | null;
      } | null;
      const newTeacherId = createdData?.id;
      let assignmentWarning: string | null = null;
      if (newTeacherId && allocForm.classOfferingId && allocForm.sectionId) {
        try {
          await api.classes.assignTeacher({
            teacherId: newTeacherId,
            academicSessionId: selectedSessionId || firstSessionId || undefined,
            classOfferingId: allocForm.classOfferingId,
            sectionId: allocForm.sectionId,
            subjectId:
              allocForm.assignmentType === 'subject_teacher' ? allocForm.subjectId || null : null,
            assignmentType: allocForm.assignmentType,
          });
        } catch (assignErr) {
          assignmentWarning = formatApiError(
            assignErr,
            'Teacher created, but initial class allocation could not be saved.'
          );
        }
      }
      if (createdData?.temporaryPassword || createdData?.activationLink || assignmentWarning) {
        setIssuedCredential({
          employeeCode: createdData?.employeeCode || teacherForm.employeeCode.trim().toUpperCase(),
          email: createdData?.email || teacherForm.email.trim(),
          temporaryPassword: createdData?.temporaryPassword ?? null,
          activationLink: createdData?.activationLink ?? null,
          assignmentWarning,
        });
      }
      setTeacherForm({
        employeeCode: '',
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        qualification: '',
        specialization: '',
        password: '',
      });
      setStatusMsg(
        assignmentWarning
          ? 'Teacher account provisioned, but initial class assignment requires retry from Teachers.'
          : 'Teacher account provisioned and assigned cleanly.'
      );
      await inspectReadiness();
    } catch (err) {
      setErrorMsg(formatApiError(err, 'Unable to register teacher.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateFeeRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await api.fees.createStructure({
        academicSessionId: selectedSessionId || sessions[0]?.id,
        classOfferingId: feeForm.classOfferingId,
        feeCategoryId: feeForm.feeCategoryId,
        amount: Number(feeForm.amountRupees),
        frequency: feeForm.frequency,
        dueDate: feeForm.dueDate,
        isActive: true,
      });
      setStatusMsg('Fee structure rule saved cleanly.');
      await inspectReadiness();
    } catch (err) {
      setErrorMsg(formatApiError(err, 'Unable to save fee structure rule.'));
    } finally {
      setIsSaving(false);
    }
  };

  const completedCount = Object.values(stepStatus).filter(Boolean).length;

  return (
    <div className="space-y-6">
      {/* Progress Header */}
      <Card className="p-5 bg-white border-slate-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700">
              <Sparkles className="w-4 h-4" /> Step {step} of 6 • {completedCount}/6 Initial Areas Configured
            </div>
            <h2 className="text-lg font-black text-slate-900 mt-0.5">
              Guided School Onboarding Checklist
            </h2>
            <p className="text-xs text-slate-500">
              Safe, resumable setup — existing configured items are preserved automatically.
            </p>
          </div>
          <Link href="/admin">
            <Button variant="outline" size="sm">Return to Dashboard</Button>
          </Link>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {SETUP_STEPS.map((s) => {
            const Icon = s.icon;
            const done =
              (s.id === 1 && stepStatus.school) ||
              (s.id === 2 && stepStatus.session) ||
              (s.id === 3 && stepStatus.classes) ||
              (s.id === 4 && stepStatus.subjects) ||
              (s.id === 5 && stepStatus.teachers) ||
              (s.id === 6 && stepStatus.fees);

            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(s.id)}
                className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                  step === s.id
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : done
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <Icon className="w-4 h-4" />
                  {done && <CheckCircle2 className={`w-3.5 h-3.5 ${step === s.id ? 'text-white' : 'text-emerald-600'}`} />}
                </div>
                <span className="text-[11px] font-bold block leading-tight">{s.id}. {s.title}</span>
              </button>
            );
          })}
        </div>
      </Card>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {isLoading ? (
        <Card className="p-12 text-center text-slate-500 text-xs">Loading current school configuration...</Card>
      ) : (
        <Card className="p-6 bg-white border-slate-200 space-y-5">
          {step === 1 && (
            <form onSubmit={handleSaveSchoolInfo} className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-black text-slate-900 text-base">1. School Profile &amp; Contact Information</h3>
                  <p className="text-xs text-slate-500">Shown on official receipts, report cards, and the public website.</p>
                </div>
                {stepStatus.school && <Badge variant="success">Configured</Badge>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input label="Full School Name" required value={schoolForm.name} onChange={(e) => setSchoolForm({ ...schoolForm, name: e.target.value })} placeholder="e.g. Greenfield Public School" />
                <Input label="Short Name" required value={schoolForm.shortName} onChange={(e) => setSchoolForm({ ...schoolForm, shortName: e.target.value })} placeholder="e.g. GPS" />
                <Input label="Board / Affiliation" value={schoolForm.affiliation} onChange={(e) => setSchoolForm({ ...schoolForm, affiliation: e.target.value })} placeholder="e.g. U.P. Board / CBSE" />
                <Input label="Principal Name" value={schoolForm.principalName} onChange={(e) => setSchoolForm({ ...schoolForm, principalName: e.target.value })} placeholder="Principal full name" />
                <Input label="Official Phone" required value={schoolForm.phone} onChange={(e) => setSchoolForm({ ...schoolForm, phone: e.target.value })} placeholder="10-digit office number" />
                <Input label="Official Email" type="email" required value={schoolForm.email} onChange={(e) => setSchoolForm({ ...schoolForm, email: e.target.value })} placeholder="office@school.edu" />
                <div className="sm:col-span-2">
                  <Input label="Campus Address" required value={schoolForm.address} onChange={(e) => setSchoolForm({ ...schoolForm, address: e.target.value })} placeholder="Street, City, State, PIN" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setStep(2)}>Skip to Next</Button>
                <Button type="submit" isLoading={isSaving}>Save &amp; Continue</Button>
              </div>
            </form>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-black text-slate-900 text-base">2. Academic Year Configuration</h3>
                  <p className="text-xs text-slate-500">Define active or upcoming academic years cleanly.</p>
                </div>
                {stepStatus.session && <Badge variant="success">{sessions.length} Session(s) Configured</Badge>}
              </div>

              {sessions.length > 0 && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <p className="text-xs font-bold text-slate-700">Existing Academic Years (Preserved):</p>
                  <div className="flex flex-wrap gap-2">
                    {sessions.map((s) => (
                      <Badge key={s.id} variant={s.status === 'active' ? 'success' : 'default'}>
                        {s.name} ({s.status})
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={handleCreateSession} className="space-y-4 pt-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <Input label="New Session Label" required value={sessionForm.name} onChange={(e) => setSessionForm({ ...sessionForm, name: e.target.value })} placeholder="e.g. 2027-28" />
                  <Input label="Start Date" type="date" required value={sessionForm.startDate} onChange={(e) => setSessionForm({ ...sessionForm, startDate: e.target.value })} />
                  <Input label="End Date" type="date" required value={sessionForm.endDate} onChange={(e) => setSessionForm({ ...sessionForm, endDate: e.target.value })} />
                </div>
                <div className="flex items-center justify-between pt-2">
                  <Button type="button" variant="outline" onClick={() => setStep(1)} className="gap-1"><ArrowLeft className="w-3.5 h-3.5" /> Back</Button>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" onClick={() => setStep(3)}>Next Step <ArrowRight className="w-3.5 h-3.5 ml-1" /></Button>
                    <Button type="submit" isLoading={isSaving}>Add Session</Button>
                  </div>
                </div>
              </form>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-black text-slate-900 text-base">3. Classes &amp; Sections</h3>
                  <p className="text-xs text-slate-500">Initialize Classes 1–12 and streams without overwriting existing sections.</p>
                </div>
                <Badge variant={classesCount > 0 ? 'success' : 'warning'}>{classesCount} Class Offerings Active</Badge>
              </div>
              <div className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-indigo-950 space-y-1">
                  <p className="font-bold">Idempotent Standard Catalog Setup</p>
                  <p className="text-indigo-800">Safely adds any missing Classes 1–12, Sections, core Subjects, and Fee Categories for the selected academic year.</p>
                </div>
                <Button type="button" onClick={() => void handleBootstrapClassesAndCatalog()} isLoading={isSaving}>
                  Initialize Missing Standard Classes
                </Button>
              </div>
              <div className="flex justify-between pt-2">
                <Button type="button" variant="outline" onClick={() => setStep(2)} className="gap-1"><ArrowLeft className="w-3.5 h-3.5" /> Back</Button>
                <div className="flex gap-2">
                  <Link href="/admin/classes"><Button type="button" variant="outline">Manage Sections Manually</Button></Link>
                  <Button type="button" onClick={() => setStep(4)}>Next: Subjects <ArrowRight className="w-3.5 h-3.5 ml-1" /></Button>
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-black text-slate-900 text-base">4. Subject Templates</h3>
                  <p className="text-xs text-slate-500">Add additional subjects alongside standard school subjects.</p>
                </div>
                <Badge variant={subjectsCount > 0 ? 'success' : 'warning'}>{subjectsCount} Subjects Active</Badge>
              </div>
              {subjects.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {subjects.slice(0, 18).map((sub) => (
                    <Badge key={sub.id} variant="default">{sub.code}: {sub.name}</Badge>
                  ))}
                </div>
              )}
              <form onSubmit={handleAddSubject} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                <Input label="Subject Code" required value={subjectForm.code} onChange={(e) => setSubjectForm({ ...subjectForm, code: e.target.value })} placeholder="e.g. SANS" />
                <Input label="Subject Name" required value={subjectForm.name} onChange={(e) => setSubjectForm({ ...subjectForm, name: e.target.value })} placeholder="e.g. Sanskrit" />
                <label className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer h-[42px]">
                  <input
                    type="checkbox"
                    checked={subjectForm.isOptional}
                    onChange={(e) => setSubjectForm({ ...subjectForm, isOptional: e.target.checked })}
                  />
                  <span>Optional Subject</span>
                </label>
                <Button type="submit" isLoading={isSaving}>Add Subject</Button>
              </form>
              <div className="flex justify-between pt-2">
                <Button type="button" variant="outline" onClick={() => setStep(3)} className="gap-1"><ArrowLeft className="w-3.5 h-3.5" /> Back</Button>
                <Button type="button" onClick={() => setStep(5)}>Next: Teachers <ArrowRight className="w-3.5 h-3.5 ml-1" /></Button>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-black text-slate-900 text-base">5. Teacher Registration &amp; Assignment</h3>
                  <p className="text-xs text-slate-500">Create a faculty account and assign their initial class/section.</p>
                </div>
                <Badge variant={teachersCount > 0 ? 'success' : 'warning'}>{teachersCount} Active Teacher(s)</Badge>
              </div>
              <form onSubmit={handleRegisterAndAssignTeacher} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Input label="Employee ID" required value={teacherForm.employeeCode} onChange={(e) => setTeacherForm({ ...teacherForm, employeeCode: e.target.value })} placeholder="e.g. EMP-2026-001" />
                  <Input label="First Name" required value={teacherForm.firstName} onChange={(e) => setTeacherForm({ ...teacherForm, firstName: e.target.value })} placeholder="First name" />
                  <Input label="Last Name" required value={teacherForm.lastName} onChange={(e) => setTeacherForm({ ...teacherForm, lastName: e.target.value })} placeholder="Last name" />
                  <Input label="Email" type="email" required value={teacherForm.email} onChange={(e) => setTeacherForm({ ...teacherForm, email: e.target.value })} placeholder="teacher@school.edu" />
                  <Input label="Mobile Number" required value={teacherForm.phone} onChange={(e) => setTeacherForm({ ...teacherForm, phone: e.target.value })} placeholder="10-digit mobile" />
                  <Input label="Qualification" required value={teacherForm.qualification} onChange={(e) => setTeacherForm({ ...teacherForm, qualification: e.target.value })} placeholder="e.g. M.Sc., B.Ed." />
                  <Input label="Subject Specialization" required value={teacherForm.specialization} onChange={(e) => setTeacherForm({ ...teacherForm, specialization: e.target.value })} placeholder="e.g. Mathematics" />
                  <Input label="Initial Password (optional)" type="password" value={teacherForm.password} onChange={(e) => setTeacherForm({ ...teacherForm, password: e.target.value })} placeholder="Auto-generated if blank" />
                  {offerings.length > 0 && (
                    <>
                      <Select
                        label="Initial Class Allocation"
                        value={allocForm.classOfferingId}
                        onChange={(e) => {
                          const off = offerings.find((o) => o.offeringId === e.target.value);
                          setAllocForm({
                            ...allocForm,
                            classOfferingId: e.target.value,
                            sectionId: off?.sections?.[0]?.id || '',
                          });
                        }}
                        options={offerings.map((o) => ({
                          value: o.offeringId || '',
                          label: o.displayName || o.name,
                        }))}
                      />
                      <Select
                        label="Section"
                        value={allocForm.sectionId}
                        onChange={(e) => setAllocForm({ ...allocForm, sectionId: e.target.value })}
                        options={(
                          offerings.find((o) => o.offeringId === allocForm.classOfferingId)?.sections ||
                          []
                        ).map((s) => ({
                          value: s.id,
                          label: `Section ${s.name}`,
                        }))}
                      />
                      <Select
                        label="Role in Section"
                        value={allocForm.assignmentType}
                        onChange={(e) =>
                          setAllocForm({
                            ...allocForm,
                            assignmentType: e.target.value as 'class_teacher' | 'subject_teacher',
                          })
                        }
                        options={[
                          { value: 'class_teacher', label: 'Class Teacher' },
                          { value: 'subject_teacher', label: 'Subject Teacher' },
                        ]}
                      />
                      {allocForm.assignmentType === 'subject_teacher' && subjects.length > 0 && (
                        <Select
                          label="Assigned Subject"
                          value={allocForm.subjectId}
                          onChange={(e) => setAllocForm({ ...allocForm, subjectId: e.target.value })}
                          options={subjects.map((sub) => ({
                            value: sub.id,
                            label: `${sub.code}: ${sub.name}`,
                          }))}
                        />
                      )}
                    </>
                  )}
                </div>
                {issuedCredential && (
                  <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 space-y-1">
                    <p className="font-bold">
                      Issued Teacher Credentials — {issuedCredential.employeeCode} ({issuedCredential.email})
                    </p>
                    {issuedCredential.temporaryPassword && (
                      <p>
                        Temporary Password:{' '}
                        <code className="px-1.5 py-0.5 rounded bg-white border border-indigo-200 font-mono font-bold">
                          {issuedCredential.temporaryPassword}
                        </code>
                      </p>
                    )}
                    {issuedCredential.activationLink && (
                      <p className="break-all">
                        Activation Link: <span className="font-mono">{issuedCredential.activationLink}</span>
                      </p>
                    )}
                    {issuedCredential.assignmentWarning && (
                      <p className="text-amber-800 font-semibold">{issuedCredential.assignmentWarning}</p>
                    )}
                  </div>
                )}
                <div className="flex justify-between pt-2">
                  <Button type="button" variant="outline" onClick={() => setStep(4)} className="gap-1"><ArrowLeft className="w-3.5 h-3.5" /> Back</Button>
                  <div className="flex gap-2">
                    <Button type="submit" isLoading={isSaving}>Register &amp; Assign Teacher</Button>
                    <Button type="button" variant="outline" onClick={() => setStep(6)}>Next: Fees <ArrowRight className="w-3.5 h-3.5 ml-1" /></Button>
                  </div>
                </div>
              </form>
            </div>
          )}

          {step === 6 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-black text-slate-900 text-base">6. Fee Structure Configuration</h3>
                  <p className="text-xs text-slate-500">Define class fee charges for cash collection and receipts.</p>
                </div>
                <Badge variant={feeStructuresCount > 0 ? 'success' : 'warning'}>{feeStructuresCount} Fee Rule(s) Active</Badge>
              </div>
              {offerings.length === 0 || feeCategories.length === 0 ? (
                <p className="text-xs text-amber-700 bg-amber-50 p-3 rounded-xl border border-amber-200">
                  Initialize Classes &amp; Standard Categories in Step 3 first before adding fee structure rules.
                </p>
              ) : (
                <form onSubmit={handleCreateFeeRule} className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
                  <Select
                    label="Class"
                    value={feeForm.classOfferingId}
                    onChange={(e) => setFeeForm({ ...feeForm, classOfferingId: e.target.value })}
                    options={offerings.map((o) => ({ value: o.offeringId || '', label: o.displayName || o.name }))}
                  />
                  <Select
                    label="Fee Category"
                    value={feeForm.feeCategoryId}
                    onChange={(e) => setFeeForm({ ...feeForm, feeCategoryId: e.target.value })}
                    options={feeCategories.map((c) => ({ value: c.id, label: c.name }))}
                  />
                  <Input
                    label="Amount (₹)"
                    type="number"
                    min={0}
                    required
                    value={feeForm.amountRupees}
                    onChange={(e) => setFeeForm({ ...feeForm, amountRupees: e.target.value })}
                  />
                  <Select
                    label="Frequency"
                    value={feeForm.frequency}
                    onChange={(e) => setFeeForm({ ...feeForm, frequency: e.target.value as 'monthly' | 'term' | 'annual' | 'one_time' })}
                    options={[
                      { value: 'monthly', label: 'Monthly' },
                      { value: 'term', label: 'Term' },
                      { value: 'annual', label: 'Annual' },
                      { value: 'one_time', label: 'One Time' },
                    ]}
                  />
                  <Input
                    label="Due Date"
                    type="date"
                    required
                    value={feeForm.dueDate}
                    onChange={(e) => setFeeForm({ ...feeForm, dueDate: e.target.value })}
                  />
                  <div className="sm:col-span-5 flex justify-between pt-2">
                    <Button type="button" variant="outline" onClick={() => setStep(5)} className="gap-1"><ArrowLeft className="w-3.5 h-3.5" /> Back</Button>
                    <div className="flex gap-2">
                      <Button type="submit" isLoading={isSaving}>Save Fee Rule</Button>
                      <Link href="/admin">
                        <Button type="button" variant="secondary">Complete &amp; Open Dashboard</Button>
                      </Link>
                    </div>
                  </div>
                </form>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
