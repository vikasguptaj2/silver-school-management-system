'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Modal } from '../../../components/ui/Modal';
import { api } from '../../../lib/api';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { AcademicContextHeader } from '../../../components/academic/AcademicContextHeader';
import { formatDate } from '../../../lib/utils';
import {
  Users,
  Search,
  Eye,
  CalendarCheck,
  Award,
} from 'lucide-react';
import Link from 'next/link';

interface TeacherAllocation {
  id: string;
  academicSessionId?: string;
  sectionId?: string;
  classId: string;
  class?: { id?: string; name?: string; stream?: string } | null;
  subject?: { id?: string; name?: string; code?: string } | null;
}

interface TeacherStudentItem {
  id: string;
  admissionNumber?: string;
  firstName?: string;
  lastName?: string;
  gender?: string;
  rollNumber?: string | null;
  status?: string;
  dateOfBirth?: string;
  fatherName?: string;
  guardianName?: string;
  class?: { name?: string } | null;
}

export default function TeacherStudentsPage() {
  const { selectedSessionId, selectedSession, ensureSessionsLoaded } = useAcademicSession();
  const [allocations, setAllocations] = useState<TeacherAllocation[]>([]);
  const [students, setStudents] = useState<TeacherStudentItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('all');
  const [selectedStudent, setSelectedStudent] = useState<TeacherStudentItem | null>(null);

  useEffect(() => {
    void ensureSessionsLoaded();
  }, [ensureSessionsLoaded]);

  // Load teacher profile allocations
  useEffect(() => {
    async function loadTeacherProfile() {
      try {
        const meRes = await api.auth.me();
        if (meRes.data?.profile?.allocations) {
          setAllocations(meRes.data.profile.allocations);
        }
      } catch (err) {
        console.error('Failed to load teacher profile', err);
      }
    }
    loadTeacherProfile();
  }, []);

  const sessionAllocations = selectedSessionId
    ? allocations.filter((a) => a.academicSessionId === selectedSessionId)
    : allocations;

  // Unique assigned classes for filtering within the selected session
  const uniqueAssignedClasses = Array.from(
    new Map(
      sessionAllocations
        .filter((a): a is TeacherAllocation & { class: NonNullable<TeacherAllocation['class']> } => Boolean(a.class))
        .map((a) => [a.classId, { id: a.classId, name: `${a.class.name || 'Class'} (${a.class.stream || 'General'})` }])
    ).values()
  );

  const effectiveClassFilter =
    classFilter === 'all' || uniqueAssignedClasses.some((c) => c.id === classFilter) ? classFilter : 'all';

  const loadStudents = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await api.students.list({
        academicSessionId: selectedSessionId || undefined,
        search: search.trim() || undefined,
        classId: effectiveClassFilter === 'all' ? undefined : effectiveClassFilter,
        limit: 100,
      });
      if (res.data) setStudents(res.data);
    } catch (err) {
      console.error('Failed to load students', err);
    } finally {
      setIsLoading(false);
    }
  }, [search, effectiveClassFilter, selectedSessionId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadStudents();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadStudents]);

  return (
    <PortalLayout
      role="teacher"
      title="My Enrolled Students"
      subtitle={`Enrolled Students in Assigned Classes — ${selectedSession?.name || 'Academic Session'}`}
    >
      <AcademicContextHeader />
      {/* Search & Filters */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          {/* Search Box */}
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search student by name, admission no..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
            />
          </div>

          {/* Assigned Class Filter */}
          <select
            value={effectiveClassFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-slate-700 font-semibold"
          >
            <option value="all">All My Assigned Classes ({uniqueAssignedClasses.length})</option>
            {uniqueAssignedClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/teacher/attendance">
            <Button size="sm" variant="outline" className="gap-1.5 text-xs">
              <CalendarCheck className="w-3.5 h-3.5 text-emerald-600" /> Record Attendance
            </Button>
          </Link>
          <Link href="/teacher/results">
            <Button size="sm" className="gap-1.5 text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
              <Award className="w-3.5 h-3.5" /> Enter Marks
            </Button>
          </Link>
        </div>
      </div>

      {/* Students Directory Table */}
      <Card className="border-slate-200">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-100/75 text-slate-500 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200">
              <tr>
                <th className="py-3 px-4">Student Name</th>
                <th className="py-3 px-4">Admission No</th>
                <th className="py-3 px-4">Academic Class</th>
                <th className="py-3 px-4">Roll No</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="py-16 text-center text-slate-400">
                    <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                    <p className="text-xs font-semibold">Loading assigned students...</p>
                  </td>
                </tr>
              ) : students.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-16 text-center bg-white text-slate-500">
                    <Users className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                    <h4 className="font-bold text-sm text-slate-800">No Students Found</h4>
                    <p className="text-xs text-slate-400 mt-1">
                      {sessionAllocations.length === 0
                        ? 'You do not have any assigned classes for this academic session.'
                        : 'No enrolled students matching your search criteria.'}
                    </p>
                  </td>
                </tr>
              ) : (
                students.map((student) => (
                  <tr key={student.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 flex items-center justify-center font-bold text-xs shrink-0">
                          {student.firstName?.[0]}{student.lastName?.[0]}
                        </div>
                        <div>
                          <strong className="text-slate-900 block font-semibold">
                            {student.firstName} {student.lastName}
                          </strong>
                          <span className="text-[11px] text-slate-400 font-mono">
                            {student.gender ? `${student.gender.toUpperCase()}` : ''}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono font-semibold text-slate-700">
                      {student.admissionNumber}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="font-semibold text-slate-900 block">
                        {student.class?.name || '--'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-slate-800">
                      {student.rollNumber || '--'}
                    </td>
                    <td className="py-3.5 px-4">
                      <Badge variant={student.status === 'active' ? 'success' : 'default'} className="text-[10px]">
                        {student.status}
                      </Badge>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        onClick={() => setSelectedStudent(student)}
                        title="View Student Profile"
                        className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* View Student Overview Modal */}
      <Modal
        isOpen={Boolean(selectedStudent)}
        onClose={() => setSelectedStudent(null)}
        title="Student Academic Overview"
        maxWidth="md"
      >
        {selectedStudent && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center gap-3 p-3 bg-slate-50 rounded-xl border border-slate-100">
              <div className="w-12 h-12 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold text-base shadow-sm">
                {selectedStudent.firstName?.[0]}{selectedStudent.lastName?.[0]}
              </div>
              <div>
                <h4 className="font-bold text-sm text-slate-900">
                  {selectedStudent.firstName} {selectedStudent.lastName}
                </h4>
                <p className="font-mono text-indigo-600 font-bold text-[11px]">
                  Adm No: {selectedStudent.admissionNumber} • Roll No: {selectedStudent.rollNumber || '--'}
                </p>
                <p className="text-slate-500">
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
                <span className="font-bold text-slate-800">{selectedStudent.fatherName || selectedStudent.guardianName || 'N/A'}</span>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button variant="outline" onClick={() => setSelectedStudent(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </PortalLayout>
  );
}
