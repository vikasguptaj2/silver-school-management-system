'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { api } from '../../../lib/api';
import { Calendar, BookOpen, Award, Plus, CheckCircle, AlertCircle } from 'lucide-react';

interface PeriodItem {
  id: string;
  name: string;
  periodOrder: number;
  startTime: string;
  endTime: string;
  isBreak: boolean;
}

interface SlotItem {
  id: string;
  dayOfWeek: number;
  periodId: string;
  periodName: string;
  startTime: string;
  endTime: string;
  sectionName: string;
  className: string;
  subjectName: string | null;
  teacherName: string | null;
  roomLabel: string | null;
}

const DAY_LABELS: Record<number, string> = {
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
};

export default function AdminAcademicsOpsPage() {
  const [activeTab, setActiveTab] = useState<'timetable' | 'homework' | 'certificates'>('timetable');
  const [periods, setPeriods] = useState<PeriodItem[]>([]);
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [homeworkList, setHomeworkList] = useState<Record<string, unknown>[]>([]);
  const [certificates, setCertificates] = useState<Record<string, unknown>[]>([]);
  const [sessions, setSessions] = useState<{ id: string; name: string; isDefault?: boolean }[]>([]);
  const [classes, setClasses] = useState<{ id: string; name: string; offeringId: string | null; sections: { id: string; name: string }[] }[]>([]);
  const [subjects, setSubjects] = useState<{ id: string; name: string; code: string }[]>([]);
  const [teachers, setTeachers] = useState<{ id: string; firstName: string; lastName: string }[]>([]);

  const [slotForm, setSlotForm] = useState({
    academicSessionId: '',
    sectionId: '',
    periodId: '',
    dayOfWeek: 1,
    subjectId: '',
    teacherId: '',
    roomLabel: '',
  });

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [ttRes, hwRes, certRes, sessRes, clsRes, subRes, teachRes] = await Promise.all([
        api.timetable.get(),
        api.homework.list(),
        api.certificates.list(),
        api.classes.getSessions(),
        api.classes.list(),
        api.classes.getSubjects(),
        api.teachers.list(),
      ]);

      const fetchedPeriods = (ttRes.data?.periods || []) as PeriodItem[];
      setPeriods(fetchedPeriods);
      setSlots((ttRes.data?.slots || []) as SlotItem[]);
      setHomeworkList((hwRes.data || []) as Record<string, unknown>[]);
      setCertificates((certRes.data || []) as Record<string, unknown>[]);

      const sessList = (sessRes.data || []) as { id: string; name: string; isDefault?: boolean }[];
      setSessions(sessList);
      const curSess = sessList.find((s) => s.isDefault) || sessList[0];

      const clsList = (clsRes.data || []) as { id: string; name: string; offeringId: string | null; sections: { id: string; name: string }[] }[];
      setClasses(clsList);
      const firstSec = clsList.flatMap((c) => c.sections || [])[0];

      const subList = (subRes.data || []) as { id: string; name: string; code: string }[];
      setSubjects(subList);
      const teachList = (teachRes.data || []) as { id: string; firstName: string; lastName: string }[];
      setTeachers(teachList);

      setSlotForm((prev) => ({
        ...prev,
        academicSessionId: prev.academicSessionId || curSess?.id || '',
        sectionId: prev.sectionId || firstSec?.id || '',
        periodId: prev.periodId || fetchedPeriods[0]?.id || '',
        subjectId: prev.subjectId || subList[0]?.id || '',
        teacherId: prev.teacherId || teachList[0]?.id || '',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load academic operations data.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAll();
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const handleCreateSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);
    setMessage(null);
    try {
      await api.timetable.createSlot({
        academicSessionId: slotForm.academicSessionId,
        sectionId: slotForm.sectionId,
        periodId: slotForm.periodId,
        dayOfWeek: Number(slotForm.dayOfWeek),
        subjectId: slotForm.subjectId || null,
        teacherId: slotForm.teacherId || null,
        roomLabel: slotForm.roomLabel.trim() || undefined,
      });
      setMessage('Timetable slot added without scheduling conflicts.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scheduling conflict detected or invalid input.');
    } finally {
      setIsSaving(false);
    }
  };

  const sectionOptions = classes.flatMap((c) =>
    (c.sections || []).map((s) => ({
      value: s.id,
      label: `${c.name} — Sec ${s.name}`,
    }))
  );

  return (
    <PortalLayout
      role="admin"
      title="Timetable, Homework & Certificates"
      subtitle="Manage Conflict-Free Class Schedules, Faculty Homework & Issued Official Certificates"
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

      <Card className="p-0 overflow-hidden border-slate-200">
        <div className="flex border-b border-slate-200 bg-slate-50 px-4 sm:px-6 pt-3 gap-6 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('timetable')}
            className={`pb-3 text-xs font-bold border-b-2 flex items-center gap-2 cursor-pointer ${
              activeTab === 'timetable' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500'
            }`}
          >
            <Calendar className="w-4 h-4" /> Weekly Timetable
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('homework')}
            className={`pb-3 text-xs font-bold border-b-2 flex items-center gap-2 cursor-pointer ${
              activeTab === 'homework' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500'
            }`}
          >
            <BookOpen className="w-4 h-4" /> Homework Log ({homeworkList.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('certificates')}
            className={`pb-3 text-xs font-bold border-b-2 flex items-center gap-2 cursor-pointer ${
              activeTab === 'certificates' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500'
            }`}
          >
            <Award className="w-4 h-4" /> Issued Certificates ({certificates.length})
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 text-xs">
          {isLoading ? (
            <div className="py-12 text-center text-slate-400">Loading academic operations...</div>
          ) : activeTab === 'timetable' ? (
            <>
              <form
                onSubmit={handleCreateSlot}
                className="p-4 rounded-2xl bg-indigo-50/50 border border-indigo-100 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end"
              >
                <Select
                  label="Session"
                  required
                  value={slotForm.academicSessionId}
                  onChange={(e) => setSlotForm({ ...slotForm, academicSessionId: e.target.value })}
                  options={sessions.map((s) => ({ value: s.id, label: s.name }))}
                />
                <Select
                  label="Class & Section"
                  required
                  value={slotForm.sectionId}
                  onChange={(e) => setSlotForm({ ...slotForm, sectionId: e.target.value })}
                  options={sectionOptions.length > 0 ? sectionOptions : [{ value: '', label: 'No sections' }]}
                />
                <Select
                  label="Day"
                  value={String(slotForm.dayOfWeek)}
                  onChange={(e) => setSlotForm({ ...slotForm, dayOfWeek: Number(e.target.value) })}
                  options={Object.entries(DAY_LABELS).map(([k, label]) => ({ value: k, label }))}
                />
                <Select
                  label="Period"
                  required
                  value={slotForm.periodId}
                  onChange={(e) => setSlotForm({ ...slotForm, periodId: e.target.value })}
                  options={periods.map((p) => ({ value: p.id, label: `${p.name} (${p.startTime.slice(0, 5)})` }))}
                />
                <Select
                  label="Subject"
                  value={slotForm.subjectId}
                  onChange={(e) => setSlotForm({ ...slotForm, subjectId: e.target.value })}
                  options={subjects.map((sub) => ({ value: sub.id, label: sub.name }))}
                />
                <div className="space-y-2">
                  <Select
                    label="Faculty"
                    value={slotForm.teacherId}
                    onChange={(e) => setSlotForm({ ...slotForm, teacherId: e.target.value })}
                    options={teachers.map((t) => ({ value: t.id, label: `${t.firstName} ${t.lastName}` }))}
                  />
                </div>
                <div className="sm:col-span-3 lg:col-span-6 flex justify-between items-center gap-3 pt-1">
                  <div className="w-48">
                    <Input
                      placeholder="Room e.g. R-201"
                      value={slotForm.roomLabel}
                      onChange={(e) => setSlotForm({ ...slotForm, roomLabel: e.target.value })}
                    />
                  </div>
                  <Button type="submit" size="sm" isLoading={isSaving} className="gap-1.5">
                    <Plus className="w-3.5 h-3.5" /> Assign Timetable Slot
                  </Button>
                </div>
              </form>

              <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px]">
                    <tr>
                      <th className="py-3 px-4">Day</th>
                      <th className="py-3 px-4">Period & Time</th>
                      <th className="py-3 px-4">Class / Section</th>
                      <th className="py-3 px-4">Subject</th>
                      <th className="py-3 px-4">Faculty</th>
                      <th className="py-3 px-4">Room</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {slots.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-400">
                          No timetable slots scheduled yet.
                        </td>
                      </tr>
                    ) : (
                      slots.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-bold text-slate-800">{DAY_LABELS[s.dayOfWeek] || `Day ${s.dayOfWeek}`}</td>
                          <td className="py-3 px-4 font-mono">{s.periodName} ({s.startTime?.slice(0, 5)}–{s.endTime?.slice(0, 5)})</td>
                          <td className="py-3 px-4 font-semibold">{s.className} — Sec {s.sectionName}</td>
                          <td className="py-3 px-4 text-indigo-700 font-semibold">{s.subjectName || '—'}</td>
                          <td className="py-3 px-4">{s.teacherName || '—'}</td>
                          <td className="py-3 px-4 font-mono">{s.roomLabel || '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : activeTab === 'homework' ? (
            <div className="space-y-3">
              {homeworkList.length === 0 ? (
                <div className="py-10 text-center text-slate-400">No homework posted yet.</div>
              ) : (
                homeworkList.map((hw) => (
                  <Card key={String(hw.id)} className="p-4 border-slate-200 flex items-center justify-between gap-4">
                    <div>
                      <h4 className="font-bold text-slate-900">{String(hw.title)}</h4>
                      <p className="text-slate-600 mt-1">{String(hw.instructions)}</p>
                      <p className="text-[11px] text-slate-400 mt-1">
                        {String(hw.className || '')} Sec {String(hw.sectionName || '')} • {String(hw.subjectName || '')} • Due: {String(hw.dueDate || '')}
                      </p>
                    </div>
                    <Badge variant={hw.status === 'published' ? 'success' : 'default'}>{String(hw.status)}</Badge>
                  </Card>
                ))
              )}
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px]">
                  <tr>
                    <th className="py-3 px-4">Certificate No</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Student Details</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Issued On</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {certificates.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">No certificates issued yet.</td>
                    </tr>
                  ) : (
                    certificates.map((c) => {
                      const snap = (c.snapshotJson || {}) as Record<string, unknown>;
                      return (
                        <tr key={String(c.id)}>
                          <td className="py-3 px-4 font-mono font-bold text-indigo-700">{String(c.certificateNumber)}</td>
                          <td className="py-3 px-4 uppercase font-semibold">{String(c.certificateType).replace('_', ' ')}</td>
                          <td className="py-3 px-4">
                            {String(snap.first_name || '')} {String(snap.last_name || '')} ({String(snap.admission_number || '')})
                          </td>
                          <td className="py-3 px-4"><Badge variant="success">{String(c.status)}</Badge></td>
                          <td className="py-3 px-4">{String(c.issuedAt || c.createdAt || '').slice(0, 10)}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </PortalLayout>
  );
}
