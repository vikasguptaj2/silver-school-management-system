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
import { uploadSignedMediaFile } from '../../../lib/media-upload';
import { formatDate } from '../../../lib/utils';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { Calendar, BookOpen, Plus, CheckCircle, AlertCircle, Megaphone, ClipboardCheck, Paperclip, Download } from 'lucide-react';

interface TeacherAllocationItem {
  id: string;
  academicSessionId: string;
  classOfferingId?: string;
  sectionId: string;
  subjectId: string | null;
  assignmentType?: string;
  class?: { name?: string };
  subject?: { name?: string };
}

interface SubjectOptionItem {
  id: string;
  name: string;
  code: string;
}

interface SectionNoticeItem {
  id: string;
  title: string;
  content: string;
  category: string;
  targetAudience: string;
  publishDate: string;
  sectionId?: string | null;
}

interface SlotItem {
  id: string;
  dayOfWeek: number;
  periodName: string;
  startTime: string;
  endTime: string;
  className: string;
  sectionName: string;
  subjectName: string | null;
  roomLabel: string | null;
}

const DAY_NAMES: Record<number, string> = {
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
};

export default function TeacherAcademicsOpsPage() {
  const { sessions, selectedSessionId, selectedSession, isReadOnlySession, isLoadingSessions, ensureSessionsLoaded } = useAcademicSession();
  const [allAllocations, setAllAllocations] = useState<TeacherAllocationItem[]>([]);
  const [schoolSubjects, setSchoolSubjects] = useState<SubjectOptionItem[]>([]);
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [homework, setHomework] = useState<Record<string, unknown>[]>([]);
  const [sectionNotices, setSectionNotices] = useState<SectionNoticeItem[]>([]);
  const [hwAttachmentFile, setHwAttachmentFile] = useState<File | null>(null);
  const [hwForm, setHwForm] = useState(() => ({
    allocIndex: 0,
    subjectId: '',
    title: '',
    instructions: '',
    dueDate: new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10),
  }));
  const [noticeForm, setNoticeForm] = useState({
    allocIndex: 0,
    title: '',
    content: '',
    category: 'Class Circular',
    isImportant: false,
  });
  const [selectedHomework, setSelectedHomework] = useState<Record<string, unknown> | null>(null);
  const [submissions, setSubmissions] = useState<Record<string, unknown>[]>([]);
  const [feedbackDrafts, setFeedbackDrafts] = useState<Record<string, string>>({});
  const [isLoadingSubs, setIsLoadingSubs] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleOpenSubmissions = async (hw: Record<string, unknown>) => {
    setSelectedHomework(hw);
    setIsLoadingSubs(true);
    setSubmissions([]);
    try {
      const res = await api.homework.listSubmissions(String(hw.id));
      const list = (res.data || []) as Record<string, unknown>[];
      setSubmissions(list);
      const nextDrafts: Record<string, string> = {};
      for (const s of list) {
        if (s.teacherFeedback) nextDrafts[String(s.id)] = String(s.teacherFeedback);
      }
      setFeedbackDrafts(nextDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load student submissions.');
    } finally {
      setIsLoadingSubs(false);
    }
  };

  const handleSaveFeedback = async (submissionId: string) => {
    if (!selectedHomework) return;
    const text = (feedbackDrafts[submissionId] || '').trim();
    if (text.length < 2) return;
    setIsSaving(true);
    try {
      await api.homework.reviewSubmission(String(selectedHomework.id), {
        submissionId,
        teacherFeedback: text,
      });
      await handleOpenSubmissions(selectedHomework);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save feedback.');
    } finally {
      setIsSaving(false);
    }
  };

  const allocations = selectedSessionId
    ? allAllocations.filter((a) => a.academicSessionId === selectedSessionId)
    : allAllocations;
  const safeHwAllocIndex = hwForm.allocIndex < allocations.length ? hwForm.allocIndex : 0;
  const safeNoticeAllocIndex = noticeForm.allocIndex < allocations.length ? noticeForm.allocIndex : 0;
  const selectedHwAlloc = allocations[safeHwAllocIndex] || allocations[0] || null;
  const isClassTeacherWithoutSubject = Boolean(selectedHwAlloc && !selectedHwAlloc.subjectId);
  const resolvedHwSubjectId =
    selectedHwAlloc?.subjectId ||
    (schoolSubjects.some((s) => s.id === hwForm.subjectId) ? hwForm.subjectId : schoolSubjects[0]?.id) ||
    '';
  const isReadOnly = isReadOnlySession || (selectedSession ? selectedSession.status !== 'active' : false);

  const handleOpenMediaAsset = async (assetId: string) => {
    setError(null);
    try {
      const res = await api.media.getAccessUrl(assetId, { download: false });
      if (res.data?.url) {
        window.open(res.data.url, '_blank', 'noreferrer');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open homework attachment.');
    }
  };

  const handlePublishSectionNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    const alloc = allocations[safeNoticeAllocIndex] || allocations[0];
    if (!alloc || isReadOnly) {
      setError('Select an assigned class section in an active academic session to publish a notice.');
      return;
    }
    setIsSaving(true);
    setError(null);
    setMessage(null);
    try {
      await api.notices.create({
        title: noticeForm.title.trim(),
        content: noticeForm.content.trim(),
        category: noticeForm.category,
        targetAudience: 'class_section',
        academicSessionId: alloc.academicSessionId,
        sectionId: alloc.sectionId,
        isImportant: noticeForm.isImportant,
        status: 'published',
      });
      setNoticeForm((prev) => ({ ...prev, title: '', content: '', isImportant: false }));
      setMessage('Class-section circular published to students & verified guardians!');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish section circular.');
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    void ensureSessionsLoaded();
  }, [ensureSessionsLoaded]);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [meRes, ttRes, hwRes, subRes, noticeRes] = await Promise.all([
        api.auth.me(),
        api.timetable.get({ academicSessionId: selectedSessionId || undefined }),
        api.homework.list({ academicSessionId: selectedSessionId || undefined }),
        api.classes.getSubjects().catch(() => ({ data: [] })),
        api.notices.list().catch(() => ({ data: [] })),
      ]);
      setAllAllocations((meRes.data?.profile?.allocations || []) as TeacherAllocationItem[]);
      setSlots((ttRes.data?.slots || []) as SlotItem[]);
      setHomework((hwRes.data || []) as Record<string, unknown>[]);
      if (Array.isArray(subRes.data)) setSchoolSubjects(subRes.data as SubjectOptionItem[]);
      if (Array.isArray(noticeRes.data)) {
        setSectionNotices(
          (noticeRes.data as SectionNoticeItem[]).filter((n) => n.targetAudience === 'class_section')
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load teaching schedule.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isLoadingSessions || (!selectedSessionId && sessions.length > 0)) return;
    let cancelled = false;
    async function runInitialLoad() {
      setIsLoading(true);
      try {
        const [meRes, ttRes, hwRes, subRes, noticeRes] = await Promise.all([
          api.auth.me(),
          api.timetable.get({ academicSessionId: selectedSessionId || undefined }),
          api.homework.list({ academicSessionId: selectedSessionId || undefined }),
          api.classes.getSubjects().catch(() => ({ data: [] })),
          api.notices.list().catch(() => ({ data: [] })),
        ]);
        if (cancelled) return;
        setAllAllocations((meRes.data?.profile?.allocations || []) as TeacherAllocationItem[]);
        setSlots((ttRes.data?.slots || []) as SlotItem[]);
        setHomework((hwRes.data || []) as Record<string, unknown>[]);
        if (Array.isArray(subRes.data)) setSchoolSubjects(subRes.data as SubjectOptionItem[]);
        if (Array.isArray(noticeRes.data)) {
          setSectionNotices(
            (noticeRes.data as SectionNoticeItem[]).filter((n) => n.targetAudience === 'class_section')
          );
        }
        setHwForm((prev) => ({ ...prev, allocIndex: 0 }));
        setNoticeForm((prev) => ({ ...prev, allocIndex: 0 }));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load teaching schedule.');
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }
    void runInitialLoad();
    return () => {
      cancelled = true;
    };
  }, [selectedSessionId, isLoadingSessions, sessions.length]);

  const handleAssignHomework = async (e: React.FormEvent) => {
    e.preventDefault();
    const alloc = selectedHwAlloc;
    if (!alloc || !resolvedHwSubjectId || isReadOnly) {
      setError('Select an assigned section and subject in an active session.');
      return;
    }
    if (hwAttachmentFile && hwAttachmentFile.size > 5 * 1024 * 1024) {
      setError('Homework attachment exceeds the 5 MB limit.');
      return;
    }
    setIsSaving(true);
    setError(null);
    setMessage(null);
    try {
      let attachmentAssetId: string | null = null;
      if (hwAttachmentFile) {
        const uploaded = await uploadSignedMediaFile(hwAttachmentFile, {
          purpose: 'homework_attachment',
          academicSessionId: alloc.academicSessionId,
        });
        attachmentAssetId = uploaded.assetId;
      }
      await api.homework.create({
        academicSessionId: alloc.academicSessionId,
        sectionId: alloc.sectionId,
        subjectId: resolvedHwSubjectId,
        title: hwForm.title.trim(),
        instructions: hwForm.instructions.trim(),
        dueDate: hwForm.dueDate,
        attachmentAssetId,
        status: 'published',
      });
      setHwForm((prev) => ({ ...prev, title: '', instructions: '' }));
      setHwAttachmentFile(null);
      setMessage('Homework published to assigned section students cleanly!');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish homework');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <PortalLayout
      role="teacher"
      title="My Timetable & Homework Desk"
      subtitle={`Scheduled Periods & Scoped Section Assignments — ${selectedSession?.name || 'Academic Session'}`}
    >
      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
        <Card className="p-5 border-slate-200 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-indigo-600" /> My Weekly Timetable
          </h3>
          {isLoading ? (
            <p className="text-slate-400">Loading timetable...</p>
          ) : slots.length === 0 ? (
            <p className="text-slate-400">No timetable periods assigned yet.</p>
          ) : (
            <div className="space-y-2">
              {slots.map((s) => (
                <div key={s.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                  <div>
                    <strong className="text-slate-900">{DAY_NAMES[s.dayOfWeek] || `Day ${s.dayOfWeek}`} • {s.periodName}</strong>
                    <p className="text-slate-500 mt-0.5">{s.className} Sec {s.sectionName} — {s.subjectName}</p>
                  </div>
                  <div className="text-right font-mono text-[11px] text-slate-600">
                    <div>{s.startTime?.slice(0, 5)}–{s.endTime?.slice(0, 5)}</div>
                    <div>{s.roomLabel || ''}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5 border-slate-200 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-indigo-600" /> Assign Homework
          </h3>
          <form onSubmit={handleAssignHomework} className="space-y-3 p-4 rounded-xl bg-indigo-50/50 border border-indigo-100">
            <Select
              label="Assigned Class & Subject"
              value={String(safeHwAllocIndex)}
              onChange={(e) => setHwForm({ ...hwForm, allocIndex: Number(e.target.value) })}
              options={allocations.map((a, idx) => ({
                value: String(idx),
                label: `${a.class?.name || 'Class'} — ${a.subject?.name || 'Class Teacher'}`,
              }))}
            />
            {isClassTeacherWithoutSubject && schoolSubjects.length > 0 && (
              <Select
                label="Subject for This Homework"
                value={resolvedHwSubjectId}
                onChange={(e) => setHwForm({ ...hwForm, subjectId: e.target.value })}
                options={schoolSubjects.map((s) => ({
                  value: s.id,
                  label: `${s.name} (${s.code})`,
                }))}
              />
            )}
            <Input
              label="Assignment Title"
              required
              placeholder="e.g. Chapter 4 Practice Sheet"
              value={hwForm.title}
              onChange={(e) => setHwForm({ ...hwForm, title: e.target.value })}
            />
            <Input
              label="Instructions"
              required
              placeholder="Describe pages / exercises due..."
              value={hwForm.instructions}
              onChange={(e) => setHwForm({ ...hwForm, instructions: e.target.value })}
            />
            <Input
              label="Submission Due Date"
              type="date"
              required
              value={hwForm.dueDate}
              onChange={(e) => setHwForm({ ...hwForm, dueDate: e.target.value })}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-white text-indigo-700 font-semibold cursor-pointer hover:bg-indigo-50">
                <Paperclip className="w-3.5 h-3.5" />
                <span>{hwAttachmentFile ? hwAttachmentFile.name : 'Attach Worksheet / PDF (Optional)'}</span>
                <input
                  type="file"
                  accept=".pdf,image/*"
                  className="sr-only"
                  onChange={(e) => setHwAttachmentFile(e.target.files?.[0] || null)}
                />
              </label>
              <Button type="submit" size="sm" disabled={isReadOnly || allocations.length === 0 || !resolvedHwSubjectId} isLoading={isSaving} className="gap-1.5">
                <Plus className="w-3.5 h-3.5" /> {isReadOnly ? 'Read-Only Session' : 'Publish Homework'}
              </Button>
            </div>
          </form>

          <div className="space-y-2 max-h-64 overflow-y-auto">
            {homework.map((hw) => (
              <div key={String(hw.id)} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <strong className="text-slate-900 block truncate">{String(hw.title)}</strong>
                  <p className="text-[11px] text-slate-500">
                    {String(hw.className || '')} Sec {String(hw.sectionName || '')} • {String(hw.subjectName || '')} • Due {String(hw.dueDate || '')}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {hw.attachmentAssetId ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handleOpenMediaAsset(String(hw.attachmentAssetId))}
                      className="text-[11px] py-1 px-2 gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" /> File
                    </Button>
                  ) : null}
                  <Badge variant="success">{String(hw.status)}</Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleOpenSubmissions(hw)}
                    className="text-[11px] py-1 px-2 gap-1 cursor-pointer"
                  >
                    <ClipboardCheck className="w-3 h-3" /> Submissions
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Scoped Class-Section Circular Publisher */}
      <Card className="p-5 border-slate-200 space-y-4 text-xs">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <Megaphone className="w-4 h-4 text-indigo-600" /> Publish Scoped Class-Section Circular
        </h3>
        <form onSubmit={handlePublishSectionNotice} className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Select
            label="Target Assigned Class Section"
            value={String(safeNoticeAllocIndex)}
            onChange={(e) => setNoticeForm({ ...noticeForm, allocIndex: Number(e.target.value) })}
            options={allocations.map((a, idx) => ({
              value: String(idx),
              label: `${a.class?.name || 'Class'}${a.subject?.name ? ` — ${a.subject.name}` : ''}`,
            }))}
          />
          <Input
            label="Circular Title"
            required
            placeholder="e.g. Lab Practical Schedule Tomorrow"
            value={noticeForm.title}
            onChange={(e) => setNoticeForm({ ...noticeForm, title: e.target.value })}
          />
          <div className="md:col-span-2">
            <Input
              label="Message to Section Students & Guardians"
              required
              placeholder="Write instructions visible exclusively to this section..."
              value={noticeForm.content}
              onChange={(e) => setNoticeForm({ ...noticeForm, content: e.target.value })}
            />
          </div>
          <div className="md:col-span-2 flex items-center justify-between pt-1">
            <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={noticeForm.isImportant}
                onChange={(e) => setNoticeForm({ ...noticeForm, isImportant: e.target.checked })}
              />
              Mark as Important Notice
            </label>
            <Button type="submit" size="sm" disabled={isReadOnly || allocations.length === 0} isLoading={isSaving} className="gap-1.5 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> {isReadOnly ? 'Read-Only Session' : 'Publish Section Circular'}
            </Button>
          </div>
        </form>

        {sectionNotices.length > 0 && (
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <h4 className="font-bold text-slate-700 text-[11px] uppercase tracking-wider">
              Published Section Circulars ({sectionNotices.length})
            </h4>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {sectionNotices.map((n) => (
                <div key={n.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-slate-900">{n.title}</strong>
                    <span className="text-[11px] text-slate-500">{formatDate(n.publishDate)}</span>
                  </div>
                  <p className="text-slate-600 text-[11px] line-clamp-2">{n.content}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Homework Submissions Review Modal */}
      <Modal
        isOpen={Boolean(selectedHomework)}
        onClose={() => setSelectedHomework(null)}
        title={`Homework Submissions — ${String(selectedHomework?.title || '')}`}
        maxWidth="lg"
      >
        {isLoadingSubs ? (
          <div className="py-10 text-center text-xs text-slate-400">Loading student submissions...</div>
        ) : submissions.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">
            No students have submitted this homework assignment yet.
          </div>
        ) : (
          <div className="space-y-3 text-xs max-h-[60vh] overflow-y-auto">
            {submissions.map((sub) => {
              const sid = String(sub.id);
              return (
                <div key={sid} className="p-3.5 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <strong className="text-slate-900">
                      {String(sub.firstName)} {String(sub.lastName)}{' '}
                      <span className="font-mono text-slate-400">({String(sub.admissionNumber)})</span>
                    </strong>
                    <Badge variant={sub.status === 'reviewed' ? 'success' : 'info'} className="capitalize">
                      {String(sub.status)}
                    </Badge>
                  </div>
                  <p className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-700">
                    {String(sub.submissionText || '')}
                  </p>
                  {sub.attachmentAssetId ? (
                    <div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleOpenMediaAsset(String(sub.attachmentAssetId))}
                        className="text-[11px] py-1 px-2.5 gap-1 cursor-pointer"
                      >
                        <Download className="w-3 h-3" /> View Student Attachment
                      </Button>
                    </div>
                  ) : null}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Write teacher review / feedback..."
                      value={feedbackDrafts[sid] || ''}
                      onChange={(e) => setFeedbackDrafts((prev) => ({ ...prev, [sid]: e.target.value }))}
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                    <Button
                      size="sm"
                      isLoading={isSaving}
                      onClick={() => void handleSaveFeedback(sid)}
                      className="shrink-0 cursor-pointer"
                    >
                      Mark Reviewed
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Modal>
    </PortalLayout>
  );
}
