'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { api } from '../../../lib/api';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import {
  BookOpen,
  CalendarCheck,
  Award,
  Users,
  MapPin,
  AlertCircle,
  Layers,
} from 'lucide-react';

interface TeacherAllocation {
  id: string;
  academicSessionId?: string;
  sectionId?: string;
  roomNumber?: string | null;
  classId: string;
  academicSession?: { id?: string; name?: string } | null;
  class?: { id?: string; name?: string; stream?: string } | null;
  subject?: { id?: string; name?: string; code?: string } | null;
}

export default function TeacherClassesPage() {
  const { selectedSessionId, selectedSession, ensureSessionsLoaded } = useAcademicSession();
  const [allAllocations, setAllAllocations] = useState<TeacherAllocation[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    void ensureSessionsLoaded();
  }, [ensureSessionsLoaded]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadAllocations() {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const meRes = await api.auth.me(controller.signal);
        if (!controller.signal.aborted && meRes.data?.profile?.allocations) {
          setAllAllocations(meRes.data.profile.allocations);
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load teaching allocations.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void loadAllocations();
    return () => controller.abort();
  }, []);

  const allocations = selectedSessionId
    ? allAllocations.filter((a) => a.academicSessionId === selectedSessionId)
    : allAllocations;

  return (
    <PortalLayout
      role="teacher"
      title="My Classes & Subjects"
      subtitle={`Teaching Schedule & Allocations — ${selectedSession?.name || 'Academic Session'}`}
    >
      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {isLoading ? (
        <div className="py-16 text-center text-slate-400">
          <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
          <p className="text-xs font-semibold">Loading teaching allocations...</p>
        </div>
      ) : allocations.length === 0 ? (
        <Card className="p-12 text-center bg-slate-50 border-dashed border-slate-200 text-slate-500 space-y-2">
          <AlertCircle className="w-12 h-12 text-amber-500 mx-auto mb-2" />
          <h3 className="font-bold text-base text-slate-800">No Classes Assigned</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            You do not have any class or subject assignments in the system. Class allocations must be configured by the School Administrator.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {allocations.map((alloc) => (
            <Card
              key={alloc.id}
              className="p-6 bg-white border-slate-200 hover:border-indigo-300 hover:shadow-md transition-all flex flex-col justify-between"
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-700 flex items-center justify-center font-bold">
                      <BookOpen className="w-6 h-6" />
                    </div>
                    <div>
                      <h3 className="font-bold text-base text-slate-900 leading-tight">
                        {alloc.class?.name}
                      </h3>
                      <p className="text-xs font-semibold text-slate-500">
                        {alloc.class?.stream || 'General'} Curriculum
                      </p>
                    </div>
                  </div>
                  <Badge variant="info">
                    {alloc.subject?.name || 'Class Teacher'}
                  </Badge>
                </div>

                <div className="space-y-2 text-xs text-slate-600 pt-2 border-t border-slate-100">
                  <p className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>Room: <strong className="font-mono text-slate-800">{alloc.roomNumber || 'Not assigned'}</strong></span>
                  </p>
                  <p className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>Academic Session: <strong className="font-mono text-slate-800">{alloc.academicSession?.name || 'Current'}</strong></span>
                  </p>
                  <p className="flex items-center gap-2">
                    <Award className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>Subject Code: <strong className="font-mono text-slate-800">{alloc.subject?.code || 'N/A'}</strong></span>
                  </p>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <Link href={alloc.sectionId ? `/teacher/students?sectionId=${alloc.sectionId}` : '/teacher/students'}>
                  <Button size="sm" variant="outline" className="text-xs gap-1.5 cursor-pointer">
                    <Users className="w-3.5 h-3.5" /> View Students
                  </Button>
                </Link>
                <div className="flex gap-2">
                  <Link href={alloc.sectionId ? `/teacher/attendance?sectionId=${alloc.sectionId}` : '/teacher/attendance'}>
                    <Button size="sm" variant="outline" className="text-xs gap-1.5 cursor-pointer">
                      <CalendarCheck className="w-3.5 h-3.5 text-emerald-600" /> Attendance
                    </Button>
                  </Link>
                  <Link href={alloc.subject?.id ? `/teacher/results?subjectId=${alloc.subject.id}` : '/teacher/results'}>
                    <Button size="sm" className="text-xs gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer">
                      <Award className="w-3.5 h-3.5" /> Marks Entry
                    </Button>
                  </Link>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </PortalLayout>
  );
}
