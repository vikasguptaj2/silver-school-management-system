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
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { AcademicContextHeader } from '../../../components/academic/AcademicContextHeader';
import { Calendar, BookOpen, Plus, CheckCircle, AlertCircle, Megaphone, ClipboardCheck } from 'lucide-react';

interface TeacherAllocationItem {
  id: string;
  academicSessionId: string;
  sectionId: string;
  subjectId: string | null;
  class?: { name?: string };
  subject?: { name?: string };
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
  const { selectedSessionId, selectedSession, isReadOnlySession, ensureSessionsLoaded } = useAcademicSession();
  const [allAllocations, setAllAllocations] = useState<TeacherAllocationItem[]>([]);
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [homework, setHomework] = useState<Record<string, unknown>[]>([]);
  const [hwForm, setHwForm] = useState(() => ({
    allocIndex: 0,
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
  const isReadOnly = isReadOnlySession || (selectedSession ? selectedSession.status !== 'active' : false);

  const handlePublishSectionNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    const alloc = allocations[noticeForm.allocIndex] || allocations[0];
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
      const [meRes, ttRes, hwRes] = await Promise.all([
        api.auth.me(),
        api.timetable.get({ academicSessionId: selectedSessionId || undefined }),
        api.homework.list({ academicSessionId: selectedSessionId || undefined }),
      ]);
      setAllAllocations((meRes.data?.profile?.allocations || []) as TeacherAllocationItem[]);
      setSlots((ttRes.data?.slots || []) as SlotItem[]);
      setHomework((hwRes.data || []) as Record<string, unknown>[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load teaching schedule.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function runInitialLoad() {
      setIsLoading(true);
      try {
        const [meRes, ttRes, hwRes] = await Promise.all([
          api.auth.me(),
          api.timetable.get({ academicSessionId: selectedSessionId || undefined }),
          api.homework.list({ academicSessionId: selectedSessionId || undefined }),
        ]);
        if (cancelled) return;
        setAllAllocations((meRes.data?.profile?.allocations || []) as TeacherAllocationItem[]);
        setSlots((ttRes.data?.slots || []) as SlotItem[]);
        setHomework((hwRes.data || []) as Record<string, unknown>[]);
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
  }, [selectedSessionId]);

  const handleAssignHomework = async (e: React.FormEvent) => {
    e.preventDefault();
    const alloc = allocations[hwForm.allocIndex] || allocations[0];
    if (!alloc || !alloc.subjectId || isReadOnly) {
      setError('Select an allocation with an assigned subject in an active session.');
      return;
    }
    setIsSaving(true);
    setError(null);
    setMessage(null);
    try {
      await api.homework.create({
        academicSessionId: alloc.academicSessionId,
        sectionId: alloc.sectionId,
        subjectId: alloc.subjectId,
        title: hwForm.title.trim(),
        instructions: hwForm.instructions.trim(),
        dueDate: hwForm.dueDate,
        status: 'published',
      });
      setHwForm((prev) => ({ ...prev, title: '', instructions: '' }));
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
      <AcademicContextHeader />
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
              value={String(hwForm.allocIndex)}
              onChange={(e) => setHwForm({ ...hwForm, allocIndex: Number(e.target.value) })}
              options={allocations.map((a, idx) => ({
                value: String(idx),
                label: `${a.class?.name || 'Class'} — ${a.subject?.name || 'Subject Required'}`,
              }))}
            />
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
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={isReadOnly || allocations.length === 0} isLoading={isSaving} className="gap-1.5">
                <Plus className="w-3.5 h-3.5" /> {isReadOnly ? 'Read-Only Session' : 'Publish Homework'}
              </Button>
            </div>
          </form>

          <div className="space-y-2 max-h-64 overflow-y-auto">
            {homework.map((hw) => (
              <div key={String(hw.id)} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <strong className="text-slate-900">{String(hw.title)}</strong>
                  <p className="text-[11px] text-slate-500">{String(hw.className || '')} Sec {String(hw.sectionName || '')} • Due {String(hw.dueDate || '')}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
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
            value={String(noticeForm.allocIndex)}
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
