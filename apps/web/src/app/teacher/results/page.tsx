'use client';

import React, { useEffect, useRef, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { api } from '../../../lib/api';
import { Award, Save, CheckCircle2, AlertCircle, BookOpen } from 'lucide-react';

interface TeacherExamItem {
  id: string;
  name: string;
  examType?: string;
}

interface TeacherExamSubjectItem {
  id: string;
  maxMarks?: number;
  passMarks?: number;
  subject?: { id?: string; name?: string };
  class?: { id?: string; name?: string };
}

interface ResultRosterStudent {
  id: string;
  enrollmentId?: string;
  studentId?: string;
  rollNumber?: string | null;
  firstName?: string;
  lastName?: string;
  sectionName?: string | null;
  admissionNumber?: string;
  assessmentStatus?: string;
  marksObtained?: number | string | null;
  remarks?: string | null;
}

export default function TeacherResultsPage() {
  const [exams, setExams] = useState<TeacherExamItem[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [examSubjects, setExamSubjects] = useState<TeacherExamSubjectItem[]>([]);
  const [selectedExamSubId, setSelectedExamSubId] = useState('');
  const [students, setStudents] = useState<ResultRosterStudent[]>([]);
  const [marksMap, setMarksMap] = useState<Record<string, number>>({});
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const subjectGenRef = useRef(0);
  const rosterGenRef = useRef(0);

  // 1. Load active exams
  useEffect(() => {
    const controller = new AbortController();
    async function loadExams() {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.results.getExams(undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (res.data && res.data.length > 0) {
          setExams(res.data);
          setSelectedExamId(res.data[0].id);
        }
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load exams.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void loadExams();
    return () => controller.abort();
  }, []);

  // 2. Load teacher's assigned exam subjects for the selected exam
  useEffect(() => {
    if (!selectedExamId) return;
    const gen = ++subjectGenRef.current;
    const controller = new AbortController();

    async function loadAssignedExamSubjects() {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.results.getSubjects(selectedExamId, controller.signal);
        if (gen !== subjectGenRef.current || controller.signal.aborted) return;
        if (res.data && res.data.length > 0) {
          setExamSubjects(res.data);
          setSelectedExamSubId(res.data[0].id);
        } else {
          setExamSubjects([]);
          setSelectedExamSubId('');
          setStudents([]);
          setMarksMap({});
          setRemarksMap({});
        }
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError' && gen === subjectGenRef.current) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load assigned exam subjects.');
        }
      } finally {
        if (gen === subjectGenRef.current && !controller.signal.aborted) setIsLoading(false);
      }
    }
    void loadAssignedExamSubjects();
    return () => controller.abort();
  }, [selectedExamId]);

  const currentExamSub = examSubjects.find((s) => s.id === selectedExamSubId) || null;

  // 3. Load enrolled students and existing marks for this exam subject
  useEffect(() => {
    if (!selectedExamSubId) return;
    const gen = ++rosterGenRef.current;
    const controller = new AbortController();

    async function loadStudentsAndMarks() {
      setIsLoading(true);
      setSuccessMsg(null);
      setErrorMsg(null);

      try {
        const res = await api.results.getSubjectRoster(selectedExamSubId, undefined, controller.signal);
        if (gen !== rosterGenRef.current || controller.signal.aborted) return;
        const roster = res.data?.roster || [];
        setStudents(roster);

        const existingMarks: Record<string, number> = {};
        const existingRemarks: Record<string, string> = {};

        roster.forEach((m: ResultRosterStudent) => {
          const rowKey = m.enrollmentId || m.studentId || m.id;
          if (m.assessmentStatus === 'present' && m.marksObtained !== null && m.marksObtained !== undefined) {
            existingMarks[rowKey] = Number(m.marksObtained);
          }
          if (m.remarks) existingRemarks[rowKey] = m.remarks;
        });

        setMarksMap(existingMarks);
        setRemarksMap(existingRemarks);
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError' || gen !== rosterGenRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load enrolled students and marks.');
      } finally {
        if (gen === rosterGenRef.current && !controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadStudentsAndMarks();
    return () => controller.abort();
  }, [selectedExamSubId]);

  const handleMarkChange = (studentId: string, val: string) => {
    if (val.trim() === '') {
      setMarksMap((prev) => {
        const next = { ...prev };
        delete next[studentId];
        return next;
      });
      return;
    }
    const parsed = Number(val);
    if (!Number.isFinite(parsed)) return;
    const maxAllowed = Number(currentExamSub?.maxMarks || 100);
    const num = Math.min(maxAllowed, Math.max(0, parsed));
    setMarksMap((prev) => ({
      ...prev,
      [studentId]: num,
    }));
  };

  const handleRemarkChange = (studentId: string, val: string) => {
    setRemarksMap((prev) => ({
      ...prev,
      [studentId]: val,
    }));
  };

  const calculateGrade = (score: number) => {
    if (score >= 91) return 'A1';
    if (score >= 81) return 'A2';
    if (score >= 71) return 'B1';
    if (score >= 61) return 'B2';
    if (score >= 51) return 'C1';
    if (score >= 41) return 'C2';
    if (score >= 33) return 'D';
    return 'E';
  };

  const handleSaveMarks = async (submitForReview = false) => {
    if (!currentExamSub) return;
    setIsSaving(true);
    setSuccessMsg(null);
    setErrorMsg(null);

    try {
      const entries = students.map((s) => {
        const rowKey = s.enrollmentId || s.studentId || s.id;
        const hasScore = marksMap[rowKey] !== undefined && Number.isFinite(marksMap[rowKey]);
        return {
          enrollmentId: s.enrollmentId || s.id,
          assessmentStatus: hasScore ? ('present' as const) : ('not_entered' as const),
          marksObtained: hasScore ? marksMap[rowKey]! : null,
          remarks: remarksMap[rowKey] || undefined,
        };
      });

      await api.results.submitMarks({
        examSubjectId: currentExamSub.id,
        submitForReview,
        entries,
      });

      setSuccessMsg(
        submitForReview
          ? `Marks submitted for review (${currentExamSub.subject?.name} - ${currentExamSub.class?.name}).`
          : `Draft marks saved cleanly (${currentExamSub.subject?.name} - ${currentExamSub.class?.name}).`
      );
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit marks');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <PortalLayout
      role="teacher"
      title="Examination Marks Entry"
      subtitle="Enter & Review Examination Scores for Your Assigned Subjects"
    >
      {/* Notifications */}
      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2 shadow-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2 shadow-xs">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Selectors Strip */}
      <Card className="p-5 border-slate-200">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Exam Selector */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-indigo-600" />
              Examination Term
            </label>
            <select
              value={selectedExamId}
              onChange={(e) => setSelectedExamId(e.target.value)}
              className="w-full text-xs font-semibold border border-slate-200 rounded-xl px-3 py-2.5 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-slate-900"
            >
              {exams.map((exam) => (
                <option key={exam.id} value={exam.id}>
                  {exam.name} ({exam.examType})
                </option>
              ))}
            </select>
          </div>

          {/* Assigned Subject Selector */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
              Your Assigned Subject & Class
            </label>
            <select
              value={selectedExamSubId}
              onChange={(e) => setSelectedExamSubId(e.target.value)}
              disabled={examSubjects.length === 0}
              className="w-full text-xs font-semibold border border-slate-200 rounded-xl px-3 py-2.5 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
            >
              {examSubjects.length === 0 ? (
                <option value="">No assigned subjects configured for this exam</option>
              ) : (
                examSubjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.subject?.name} • {sub.class?.name} (Max: {sub.maxMarks})
                  </option>
                ))
              )}
            </select>
          </div>
        </div>
      </Card>

      {/* Marks Table */}
      {currentExamSub ? (
        <Card className="border-slate-200">
          <div className="p-4 bg-slate-50 border-b border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div>
              <h4 className="font-bold text-slate-900 text-sm">
                {currentExamSub.subject?.name} — {currentExamSub.class?.name}
              </h4>
              <p className="text-xs text-slate-500">
                Max Marks: <strong className="text-slate-800">{currentExamSub.maxMarks}</strong> • Pass Marks: <strong className="text-slate-800">{currentExamSub.passMarks}</strong>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleSaveMarks(false)}
                isLoading={isSaving}
                className="gap-1.5 text-xs"
              >
                <Save className="w-3.5 h-3.5" /> Save Draft
              </Button>
              <Button
                type="button"
                onClick={() => handleSaveMarks(true)}
                isLoading={isSaving}
                className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs"
              >
                <Save className="w-4 h-4" /> Submit for Review
              </Button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/75 text-slate-500 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">Roll No</th>
                  <th className="py-3 px-4">Student Name</th>
                  <th className="py-3 px-4">Admission No</th>
                  <th className="py-3 px-4 w-32">Marks Obtained</th>
                  <th className="py-3 px-4 text-center">Calculated Grade</th>
                  <th className="py-3 px-4">Teacher Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      <div className="w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                      Loading students...
                    </td>
                  </tr>
                ) : students.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      No enrolled students found for this class.
                    </td>
                  </tr>
                ) : (
                  students.map((student) => {
                    const rowKey = student.enrollmentId || student.studentId || student.id;
                    const score = marksMap[rowKey];
                    const hasScore = score !== undefined && Number.isFinite(score);
                    const grade = hasScore ? calculateGrade(score) : 'NE';
                    return (
                      <tr key={rowKey} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3.5 px-4 font-mono font-bold text-slate-900">
                          {student.rollNumber || '--'}
                        </td>
                        <td className="py-3.5 px-4 font-bold text-slate-900">
                          {student.firstName} {student.lastName}
                          {student.sectionName ? <span className="ml-1.5 text-[10px] text-slate-400">(Sec {student.sectionName})</span> : null}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-500">
                          {student.admissionNumber}
                        </td>
                        <td className="py-3.5 px-4">
                          <input
                            type="number"
                            min={0}
                            max={currentExamSub.maxMarks || 100}
                            step="0.5"
                            value={hasScore ? score : ''}
                            onChange={(e) => handleMarkChange(rowKey, e.target.value)}
                            placeholder="Not entered"
                            className="w-24 text-xs font-mono font-bold border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                          />
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <Badge
                            variant={!hasScore ? 'default' : score >= 33 ? (score >= 75 ? 'success' : 'info') : 'danger'}
                            className="font-mono text-xs"
                          >
                            {grade}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4">
                          <input
                            type="text"
                            placeholder="Optional performance note..."
                            value={remarksMap[rowKey] || ''}
                            onChange={(e) => handleRemarkChange(rowKey, e.target.value)}
                            className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <Card className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-500 space-y-2">
          <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
          <h4 className="font-bold text-slate-800 text-sm">No Examination Subjects Assigned</h4>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            You can only enter marks for classes and subjects officially assigned to you by the School Administration.
          </p>
        </Card>
      )}
    </PortalLayout>
  );
}
