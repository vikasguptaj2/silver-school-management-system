import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { AuthenticatedActor } from '@/server/auth/auth.service';

const mockState = {
  actor: null as AuthenticatedActor | null,
  allocRows: [] as Array<{ id: string }>,
  studentRows: [] as Array<Record<string, unknown>>,
  queries: [] as Array<{ text: string; params: unknown[] }>,
};

vi.mock('@/server/auth/auth.service', () => ({
  getSessionActor: vi.fn(async () => mockState.actor),
}));

vi.mock('@/server/db/pool', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/server/db/pool')>();
  return {
    ...actual,
    dbQuery: vi.fn(async (text: string, params: unknown[] = []) => {
      mockState.queries.push({ text, params });
      if (text.includes('FROM public.student_enrollments se')) {
        return { rows: mockState.studentRows, rowCount: mockState.studentRows.length };
      }
      if (text.includes('FROM public.teacher_allocations ta')) {
        return { rows: mockState.allocRows, rowCount: mockState.allocRows.length };
      }
      return { rows: [], rowCount: 0 };
    }),
  };
});

import { GET } from '../../app/api/v1/classes/[id]/students/route';

function buildActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: 'user-1',
    schoolId: 'school-1',
    schoolCode: 'SDICUSASA',
    email: 'user@silverdemo.invalid',
    fullName: 'Test User',
    activeRole: 'student',
    availableRoles: ['student'],
    permissions: new Set<string>(),
    sessionId: 'sess-1',
    mustChangePassword: false,
    teacherId: null,
    studentId: null,
    guardianId: null,
    linkedStudentIds: new Set<string>(),
    linkedStudentScopes: new Map(),
    ...overrides,
  };
}

describe('GET /api/v1/classes/[id]/students RBAC and teacher allocation scoping', () => {
  beforeEach(() => {
    mockState.actor = null;
    mockState.allocRows = [];
    mockState.studentRows = [];
    mockState.queries = [];
  });

  it('rejects students, guardians, and unauthorized office roles with HTTP 403', async () => {
    for (const actor of [
      buildActor({ activeRole: 'student', studentId: 'stu-1', permissions: new Set(['student.self']) }),
      buildActor({ activeRole: 'guardian', guardianId: 'grd-1', permissions: new Set(['guardian.self']) }),
      buildActor({ activeRole: 'accountant', permissions: new Set(['finance.read', 'finance.manage']) }),
    ]) {
      mockState.actor = actor;
      const req = new NextRequest('http://localhost:3000/api/v1/classes/cls-1/students');
      const res = await GET(req, { params: Promise.resolve({ id: 'cls-1' }) });
      expect(res.status).toBe(403);
      expect(mockState.queries).toHaveLength(0);
    }
  });

  it('rejects teachers not assigned to the requested class for the session with HTTP 403', async () => {
    mockState.actor = buildActor({
      activeRole: 'teacher',
      availableRoles: ['teacher'],
      teacherId: 'teacher-1',
      permissions: new Set(['academics.teacher']),
    });
    mockState.allocRows = [];

    const req = new NextRequest('http://localhost:3000/api/v1/classes/cls-9/students');
    const res = await GET(req, { params: Promise.resolve({ id: 'cls-9' }) });
    expect(res.status).toBe(403);
  });

  it('allows assigned teachers and restricts roster SQL strictly to allocated sections', async () => {
    mockState.actor = buildActor({
      activeRole: 'teacher',
      availableRoles: ['teacher'],
      teacherId: 'teacher-1',
      permissions: new Set(['academics.teacher']),
    });
    mockState.allocRows = [{ id: 'ta-1' }];
    mockState.studentRows = [
      {
        id: 'stu-10a-1',
        admission_number: 'ADM-2026-0001',
        first_name: 'Aarav',
        last_name: 'Verma',
        contact_phone: '9800000001',
        emergency_contact: null,
        enrollment_id: 'enr-1',
        roll_number: '1',
        status: 'active',
        class_offering_id: 'off-10',
        section_name: 'A',
        father_name: 'Ramesh Verma',
      },
    ];

    const req = new NextRequest('http://localhost:3000/api/v1/classes/cls-10/students');
    const res = await GET(req, { params: Promise.resolve({ id: 'cls-10' }) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; data: Array<{ firstName: string }> };
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]?.firstName).toBe('Aarav');

    const rosterQuery = mockState.queries.find((q) => q.text.includes('FROM public.student_enrollments se'));
    expect(rosterQuery?.text).toContain('EXISTS (');
    expect(rosterQuery?.text).toContain('ta.section_id = se.section_id');
  });

  it('allows authorized students.read staff to read class roster without teacher-section filter', async () => {
    mockState.actor = buildActor({
      activeRole: 'admission_officer',
      availableRoles: ['admission_officer'],
      permissions: new Set(['students.read']),
    });
    mockState.studentRows = [];

    const req = new NextRequest('http://localhost:3000/api/v1/classes/cls-10/students');
    const res = await GET(req, { params: Promise.resolve({ id: 'cls-10' }) });
    expect(res.status).toBe(200);

    const rosterQuery = mockState.queries.find((q) => q.text.includes('FROM public.student_enrollments se'));
    expect(rosterQuery?.text).not.toContain('ta.section_id = se.section_id');
  });
});
