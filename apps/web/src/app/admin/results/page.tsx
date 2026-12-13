'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { AdminWorkspaceTabs } from '../../../components/admin/AdminWorkspaceTabs';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Modal } from '../../../components/ui/Modal';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { Award, Plus, Calendar, BookOpen, Trash2, Pencil, CheckCircle2 } from 'lucide-react';
import { EXAM_TYPES, parseAcademicSession, type ExamType } from '@sdicusasa/shared';

interface AdminExamItem {
  id: string;
  name: string;
  examType: ExamType;
  startDate?: string;
  endDate?: string;
  academicSessionId?: string;
  academicSession?: { name?: string } | null;
  isPublished?: boolean;
  status?: string;
  subjectCount?: number;
  subjects?: unknown[];
}

interface EditingExamForm {
  id: string;
  name: string;
  examType: ExamType;
  startDate: string;
  endDate: string;
  academicSessionId: string;
  isPublished: boolean;
}

export default function AdminResultsPage() {
  const { sessions, selectedSessionId, selectedSession, isReadOnlySession } = useAcademicSession();
  const [exams, setExams] = useState<AdminExamItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  const defaultSessionYear = parseAcademicSession(selectedSession).startYear;
  const [newExam, setNewExam] = useState(() => ({
    academicSessionId: '',
    name: `Mid-Term Examinations ${defaultSessionYear}`,
    examType: 'Mid Term / Half Yearly' as ExamType,
    startDate: `${defaultSessionYear}-09-20`,
    endDate: `${defaultSessionYear}-09-30`,
    isPublished: true,
  }));

  const [editingExam, setEditingExam] = useState<EditingExamForm | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadExams = useCallback(async () => {
    setIsLoading(true);
    try {
      const examRes = await api.results.getExams(selectedSessionId || undefined);
      if (examRes.data) setExams(examRes.data);
    } catch (err) {
      console.error('Failed to load exams', err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedSessionId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadExams();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadExams]);

  useEffect(() => {
    if (!selectedSessionId) return;
    const yr = parseAcademicSession(selectedSession).startYear;
    const timer = setTimeout(() => {
      setNewExam((prev) => ({
        ...prev,
        academicSessionId: selectedSessionId,
        name: /^Mid-Term Examinations \d{4}$/.test(prev.name) ? `Mid-Term Examinations ${yr}` : prev.name,
        startDate: /^\d{4}-09-20$/.test(prev.startDate) ? `${yr}-09-20` : prev.startDate,
        endDate: /^\d{4}-09-30$/.test(prev.endDate) ? `${yr}-09-30` : prev.endDate,
      }));
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedSessionId, selectedSession]);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await api.results.createExam({
        academicSessionId: newExam.academicSessionId,
        name: newExam.name,
        examType: newExam.examType,
        startDate: newExam.startDate,
        endDate: newExam.endDate,
      });
      setIsModalOpen(false);
      showToast('Examination schedule created & subjects mapped cleanly!');
      loadExams();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to schedule exam');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePublishExam = async (examId: string) => {
    if (!confirm('Publish exam results and generate official report cards? Draft marks will become immutable.')) return;
    setIsSubmitting(true);
    try {
      const res = await api.results.publishExam(examId);
      showToast(`Exam published! Report cards generated: ${res.data?.reportCards ?? 0}`);
      loadExams();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to publish exam');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReviewExam = async (examId: string, decision: 'reviewed' | 'correction_requested') => {
    let reason: string | undefined;
    if (decision === 'correction_requested') {
      const promptReason = prompt('Optional reason for returning marks to teacher for correction:');
      if (promptReason === null) return;
      reason = promptReason.trim() || undefined;
    }
    setIsSubmitting(true);
    try {
      await api.results.reviewExam(examId, decision, reason);
      showToast(
        decision === 'reviewed'
          ? 'Exam marks marked as reviewed and verified.'
          : 'Correction requested — marks unlocked for teacher revision.'
      );
      loadExams();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to update exam review state');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenEdit = (exam: AdminExamItem) => {
    setEditingExam({
      id: exam.id,
      name: exam.name,
      examType: exam.examType,
      startDate: exam.startDate ? exam.startDate.split('T')[0] : '',
      endDate: exam.endDate ? exam.endDate.split('T')[0] : '',
      academicSessionId: exam.academicSessionId || sessions[0]?.id || '',
      isPublished: Boolean(exam.isPublished),
    });
    setIsEditModalOpen(true);
  };

  const handleUpdateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExam) return;

    setIsSubmitting(true);
    try {
      const payload = {
        name: editingExam.name,
        examType: editingExam.examType,
        startDate: editingExam.startDate,
        endDate: editingExam.endDate,
        academicSessionId: editingExam.academicSessionId,
        isPublished: editingExam.isPublished,
      };

      await api.results.updateExam(editingExam.id, payload);
      setIsEditModalOpen(false);
      showToast('Examination schedule updated successfully!');
      loadExams();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to update exam');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteExam = async (id: string) => {
    setExams((prev) => prev.filter((e) => e.id !== id));
    try {
      const res = await api.results.deleteExam(id);
      showToast(res?.message || 'Exam schedule deleted successfully.');
      loadExams();
    } catch (err: unknown) {
      console.error('Failed to delete exam:', err);
      loadExams();
    }
  };

  return (
    <PortalLayout role="admin" title="Examinations & Results" subtitle="Manage School Examination Schedules & Result Publishing">
      <AdminWorkspaceTabs group="academics" />
      {/* Toast */}
      {toastMessage && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between shadow-xs animate-in fade-in">
          <span>{toastMessage}</span>
          <button onClick={() => setToastMessage(null)} className="text-emerald-700 hover:text-emerald-900 cursor-pointer font-bold">✕</button>
        </div>
      )}

      <div className="flex items-center justify-between">
        <div className="text-xs text-slate-500 font-medium">
          U.P. Board Assessment & Grading System (Classes 1 to 12)
        </div>
        {!isReadOnlySession && (
          <Button onClick={() => setIsModalOpen(true)} className="gap-2 shrink-0">
            <Plus className="w-4 h-4" /> Schedule New Examination
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {isLoading ? (
          <div className="col-span-full py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading examinations...</p>
          </div>
        ) : exams.length === 0 ? (
          <div className="col-span-full py-16 text-center text-slate-500">
            <Award className="w-10 h-10 mx-auto text-slate-300 mb-2" />
            <h4 className="font-bold text-slate-700">No exams configured</h4>
          </div>
        ) : (
          exams.map((exam) => (
            <Card key={exam.id} className="p-6 bg-white border-slate-200 hover:border-indigo-200 transition-all flex flex-col justify-between space-y-4 shadow-xs">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Badge variant="info">{exam.examType}</Badge>
                  <div className="flex items-center gap-1.5">
                    <Badge
                      variant={
                        exam.isPublished || exam.status === 'published'
                          ? 'success'
                          : exam.status === 'reviewed'
                          ? 'info'
                          : exam.status === 'correction_requested'
                          ? 'danger'
                          : 'warning'
                      }
                      className="capitalize"
                    >
                      {exam.isPublished ? 'Published' : String(exam.status || 'draft').replace('_', ' ')}
                    </Badge>
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(exam)}
                      className="p-1 rounded-md text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
                      title="Edit Examination Schedule"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteExam(exam.id)}
                      className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                      title="Delete Examination Schedule"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <h4 className="font-bold text-lg text-slate-900 leading-tight">{exam.name}</h4>
                <p className="text-xs text-slate-500 mt-1">Session: {exam.academicSession?.name || '2026–27'}</p>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-2 text-xs text-slate-600">
                <p className="flex items-center gap-2">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <strong>Schedule:</strong> {formatDate(exam.startDate)} – {formatDate(exam.endDate)}
                </p>
                <p className="flex items-center gap-2">
                  <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                  <strong>Subjects Mapped:</strong> {exam.subjectCount ?? exam.subjects?.length ?? 0}
                </p>
                {!exam.isPublished && (
                  <div className="pt-2 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        size="sm"
                        type="button"
                        variant="outline"
                        disabled={isSubmitting || exam.status === 'reviewed'}
                        onClick={() => void handleReviewExam(exam.id, 'reviewed')}
                        className="text-[11px] justify-center cursor-pointer"
                      >
                        Approve Review
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        variant="outline"
                        disabled={isSubmitting}
                        onClick={() => void handleReviewExam(exam.id, 'correction_requested')}
                        className="text-[11px] justify-center text-rose-700 border-rose-200 hover:bg-rose-50 cursor-pointer"
                      >
                        Request Fix
                      </Button>
                    </div>
                    <Button
                      size="sm"
                      type="button"
                      isLoading={isSubmitting}
                      onClick={() => handlePublishExam(exam.id)}
                      className="w-full justify-center bg-emerald-600 hover:bg-emerald-700 text-white text-xs gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Publish Report Cards
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          ))
        )}
      </div>

      {/* 1. Schedule Exam Modal */}
      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title="Schedule School Examination">
        <form onSubmit={handleCreateExam} className="space-y-4 text-xs">
          <Input
            label="Exam Title"
            required
            placeholder="e.g. Annual Final Examinations 2027"
            value={newExam.name}
            onChange={(e) => setNewExam({ ...newExam, name: e.target.value })}
          />

          <Select
            label="Exam Category"
            required
            value={newExam.examType}
            onChange={(e) => setNewExam({ ...newExam, examType: e.target.value as ExamType })}
            options={EXAM_TYPES.map((t) => ({ label: t, value: t }))}
          />

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Start Date"
              type="date"
              required
              value={newExam.startDate}
              onChange={(e) => setNewExam({ ...newExam, startDate: e.target.value })}
            />
            <Input
              label="End Date"
              type="date"
              required
              value={newExam.endDate}
              onChange={(e) => setNewExam({ ...newExam, endDate: e.target.value })}
            />
          </div>

          <Select
            label="Academic Session"
            required
            value={newExam.academicSessionId}
            onChange={(e) => setNewExam({ ...newExam, academicSessionId: e.target.value })}
            options={sessions.map((s) => ({ label: s.name, value: s.id }))}
          />

          <div className="flex items-center gap-2 pt-2">
            <input
              type="checkbox"
              id="isPublishedNew"
              checked={newExam.isPublished}
              onChange={(e) => setNewExam({ ...newExam, isPublished: e.target.checked })}
              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
            />
            <label htmlFor="isPublishedNew" className="text-xs font-bold text-slate-700">
              Publish Term for Teacher Marks Entry
            </label>
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>Cancel</Button>
            <Button type="submit" isLoading={isSubmitting}>Schedule Exam</Button>
          </div>
        </form>
      </Modal>

      {/* 2. Edit Exam Modal */}
      <Modal isOpen={isEditModalOpen} onClose={() => setIsEditModalOpen(false)} title="Edit Examination Schedule">
        {editingExam && (
          <form onSubmit={handleUpdateExam} className="space-y-4 text-xs">
            <Input
              label="Exam Title"
              required
              placeholder="e.g. Annual Final Examinations 2027"
              value={editingExam.name}
              onChange={(e) => setEditingExam({ ...editingExam, name: e.target.value })}
            />

            <Select
              label="Exam Category"
              required
              value={editingExam.examType}
              onChange={(e) => setEditingExam({ ...editingExam, examType: e.target.value as ExamType })}
              options={EXAM_TYPES.map((t) => ({ label: t, value: t }))}
            />

            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Start Date"
                type="date"
                required
                value={editingExam.startDate}
                onChange={(e) => setEditingExam({ ...editingExam, startDate: e.target.value })}
              />
              <Input
                label="End Date"
                type="date"
                required
                value={editingExam.endDate}
                onChange={(e) => setEditingExam({ ...editingExam, endDate: e.target.value })}
              />
            </div>

            <Select
              label="Academic Session"
              required
              value={editingExam.academicSessionId}
              onChange={(e) => setEditingExam({ ...editingExam, academicSessionId: e.target.value })}
              options={sessions.map((s) => ({ label: s.name, value: s.id }))}
            />

            <div className="flex items-center gap-2 pt-2">
              <input
                type="checkbox"
                id="isPublishedEdit"
                checked={editingExam.isPublished}
                onChange={(e) => setEditingExam({ ...editingExam, isPublished: e.target.checked })}
                className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
              />
              <label htmlFor="isPublishedEdit" className="text-xs font-bold text-slate-700">
                Published & Active for Grading
              </label>
            </div>

            <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={() => setIsEditModalOpen(false)}>Cancel</Button>
              <Button type="submit" isLoading={isSubmitting} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                Save Changes
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </PortalLayout>
  );
}
