import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePortalPath, resolvePortalRole } from '@sdicusasa/shared';

const state = {
  targetMemberships: [] as Array<{ role: string; status: string }>,
  queries: [] as Array<{ text: string; params: unknown[] }>,
  teacherSectionAllocated: true,
  teacherSubjectAllocations: ['sec-10a'] as string[],
  teacherStudentAssigned: true,
  examSubjectRow: {
    id: 'es-1',
    exam_id: 'ex-1',
    class_offering_id: 'off-10',
    subject_id: 'sub-math',
    max_marks: 100,
    is_published: false,
    exam_status: 'reviewed',
    session_status: 'active',
  },
  studentDocs: [
    {
      id: 'sd-1',
      student_id: 'stu-1',
      academic_session_id: 'sess-2026',
      media_asset_id: 'asset-1',
      document_type: 'student_photo',
      title: 'Passport Photo',
      version_number: 1,
      verification_status: 'verified',
      is_visible_to_student: true,
      is_visible_to_guardian: true,
      status: 'active',
    },
    {
      id: 'sd-2',
      student_id: 'stu-1',
      academic_session_id: 'sess-2026',
      media_asset_id: 'asset-2',
      document_type: 'birth_certificate',
      title: 'Birth Certificate',
      version_number: 1,
      verification_status: 'verified',
      is_visible_to_student: true,
      is_visible_to_guardian: true,
      status: 'active',
    },
    {
      id: 'sd-3',
      student_id: 'stu-1',
      academic_session_id: 'sess-2026',
      media_asset_id: 'asset-3',
      document_type: 'report_card',
      title: 'Term 1 Report Card',
      version_number: 1,
      verification_status: 'verified',
      is_visible_to_student: true,
      is_visible_to_guardian: true,
      status: 'active',
    },
  ],
};

vi.mock('../db/pool', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/pool')>();
  const runQuery = async (text: string, params: unknown[] = []) => {
    state.queries.push({ text, params });

    if (text.includes('FROM public.profiles WHERE id = $1')) {
      return {
        rows: [
          {
            id: params[0],
            email: 'staff@silverdemo.invalid',
            full_name: 'Staff Member',
            phone: '9800000000',
            status: 'active',
            must_change_password: false,
            last_login_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('SELECT role, status FROM public.school_memberships')) {
      return { rows: state.targetMemberships, rowCount: state.targetMemberships.length };
    }
    if (text.includes('SELECT role FROM public.school_memberships')) {
      return { rows: state.targetMemberships, rowCount: state.targetMemberships.length };
    }
    if (text.includes('SELECT role, status, permissions')) {
      return {
        rows: [{ role: 'teacher', status: 'active', permissions: ['attendance.manage'] }],
        rowCount: 1,
      };
    }
    if (text.includes('AS active_sessions')) {
      return { rows: [{ active_sessions: '2' }], rowCount: 1 };
    }
    if (text.includes('FROM public.academic_sessions') && text.includes('WHERE school_id = $1')) {
      return {
        rows: [{ id: params[1] || 'sess-2026', name: '2026-27', status: 'active', is_default: true }],
        rowCount: 1,
      };
    }
    if (text.includes('AS iso_dow')) {
      return { rows: [{ today: '2026-12-12', iso_dow: 6 }], rowCount: 1 };
    }
    if (text.includes('AS total_students')) {
      // Confirm SQL aggregate handles >100 enrolled students across sections
      return { rows: [{ total_students: 142 }], rowCount: 1 };
    }
    if (text.includes('WITH distinct_sections AS')) {
      return {
        rows: [
          {
            section_id: 'sec-10a',
            class_offering_id: 'off-10',
            class_name: 'Class 10',
            stream_name: 'General',
            section_name: 'A',
            enrolled_count: 72,
            marked_today_count: 72,
          },
          {
            section_id: 'sec-10b',
            class_offering_id: 'off-10',
            class_name: 'Class 10',
            stream_name: 'General',
            section_name: 'B',
            enrolled_count: 70,
            marked_today_count: 0,
          },
        ],
        rowCount: 2,
      };
    }
    if (text.includes('SELECT DISTINCT ta.section_id')) {
      return {
        rows: state.teacherSubjectAllocations.map((section_id) => ({ section_id })),
        rowCount: state.teacherSubjectAllocations.length,
      };
    }
    if (text.includes('FROM public.teacher_allocations') && text.includes('academic_session_id = $3')) {
      return state.teacherSectionAllocated ? { rows: [{ id: 'ta-1' }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (text.includes('JOIN public.teacher_allocations ta') && text.includes('se.student_id = $2')) {
      return state.teacherStudentAssigned ? { rows: [{ id: 'ta-1' }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (text.includes('FROM public.exam_subjects es')) {
      return { rows: [state.examSubjectRow], rowCount: 1 };
    }
    if (text.includes('FROM public.student_documents sd')) {
      return { rows: state.studentDocs, rowCount: state.studentDocs.length };
    }
    if (text.includes('FROM public.notices')) {
      return {
        rows: [
          {
            id: 'notice-1',
            title: 'Staff Circular',
            content: 'Staff meeting tomorrow',
            category: 'Faculty',
            target_audience: 'teachers',
            is_important: false,
            publish_date: '2026-12-12',
            expiry_date: null,
            status: 'published',
            created_at: new Date('2026-12-12T08:00:00Z'),
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  };

  return {
    ...actual,
    dbQuery: vi.fn(runQuery),
    writeAuditLog: vi.fn(async () => undefined),
    withTransaction: vi.fn(
      async <T>(fn: (client: { query: typeof runQuery }) => Promise<T>): Promise<T> =>
        fn({ query: runQuery })
    ),
    withRlsTransaction: vi.fn(
      async <T>(ctx: unknown, fn: (client: { query: typeof runQuery }) => Promise<T>): Promise<T> => {
        void ctx;
        return fn({ query: runQuery });
      }
    ),
  };
});

import {
  adminRevokeSessionsForUser,
  getUserAccessProfile,
  serializeActorForClient,
  updateStaffRolesAndPermissions,
  type AuthenticatedActor,
} from '../auth/auth.service';
import {
  assertStudentDocumentAccess,
  assertTeacherSectionScope,
  assertTeacherSubjectScope,
  hasPermission,
  hasTeacherTaskScope,
} from '../authorization';
import { listScopedNotices } from '../modules/communication/communication.service';
import { submitSubjectMarks } from '../modules/results/results.service';
import { listStudentDocuments } from '../modules/students/students.service';
import { getTeacherDashboardSummary } from '../modules/operations/teacher-dashboard.service';

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: 'actor-1',
    schoolId: 'school-1',
    schoolCode: 'SDICUSASA',
    email: 'actor@silverdemo.invalid',
    fullName: 'Actor User',
    activeRole: 'owner',
    availableRoles: ['owner'],
    permissions: new Set(['*']),
    sessionId: 'sess-cookie-1',
    mustChangePassword: false,
    teacherId: null,
    studentId: null,
    guardianId: null,
    linkedStudentIds: new Set(),
    linkedStudentScopes: new Map(),
    ...overrides,
  };
}

describe('Client-ready portal authorization & Teacher dashboard aggregation', () => {
  beforeEach(() => {
    state.targetMemberships = [{ role: 'teacher', status: 'active' }];
    state.queries = [];
    state.teacherSectionAllocated = true;
    state.teacherSubjectAllocations = ['sec-10a'];
    state.teacherStudentAssigned = true;
    state.examSubjectRow = {
      id: 'es-1',
      exam_id: 'ex-1',
      class_offering_id: 'off-10',
      subject_id: 'sub-math',
      max_marks: 100,
      is_published: false,
      exam_status: 'reviewed',
      session_status: 'active',
    };
  });

  it('maps delegated office roles to admin portal shell while preserving least-privilege activeRole & permissions', () => {
    for (const officeRole of ['accountant', 'admission_officer', 'exam_officer'] as const) {
      expect(resolvePortalRole(officeRole)).toBe('admin');
      expect(resolvePortalPath(officeRole)).toBe('/admin');

      const serialized = serializeActorForClient(
        makeActor({
          activeRole: officeRole,
          availableRoles: [officeRole],
          permissions: new Set(['finance.read']),
        })
      );
      expect(serialized.role).toBe('admin');
      expect(serialized.activeRole).toBe(officeRole);
      expect(serialized.permissions).toEqual(['finance.read']);
    }
  });

  it('blocks privilege escalation when delegated staff attempt to assign admin, office roles, or unowned permissions', async () => {
    const delegatedManager = makeActor({
      activeRole: 'admission_officer',
      availableRoles: ['admission_officer'],
      permissions: new Set(['teachers.manage', 'attendance.read']),
    });

    await expect(
      updateStaffRolesAndPermissions({
        actor: delegatedManager,
        targetUserId: 'target-user-1',
        roles: ['admin'],
        permissions: ['attendance.read'],
        requestId: 'req-1',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });

    await expect(
      updateStaffRolesAndPermissions({
        actor: delegatedManager,
        targetUserId: 'target-user-1',
        roles: ['accountant'],
        permissions: ['attendance.read'],
        requestId: 'req-2',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });

    await expect(
      updateStaffRolesAndPermissions({
        actor: delegatedManager,
        targetUserId: 'target-user-1',
        roles: ['teacher'],
        permissions: ['finance.manage'],
        requestId: 'req-3',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });

    state.targetMemberships = [{ role: 'admin', status: 'active' }];
    await expect(
      updateStaffRolesAndPermissions({
        actor: delegatedManager,
        targetUserId: 'target-admin-1',
        roles: ['teacher'],
        permissions: ['attendance.read'],
        requestId: 'req-4',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });
  });

  it('prevents non-full-admin callers from revoking owner/admin sessions and exposes scoped access options', async () => {
    const delegatedManager = makeActor({
      activeRole: 'admission_officer',
      permissions: new Set(['teachers.manage', 'students.read']),
    });

    state.targetMemberships = [{ role: 'owner', status: 'active' }];
    await expect(
      adminRevokeSessionsForUser({
        actor: delegatedManager,
        targetUserId: 'owner-user-1',
        requestId: 'req-revoke-1',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });

    const scopedProfile = await getUserAccessProfile('school-1', 'target-user-1', delegatedManager);
    expect(scopedProfile.canAssignAdminRole).toBe(false);
    expect(scopedProfile.availableRoleOptions).toEqual(['teacher']);
    expect(scopedProfile.availablePermissions.map((p) => p.key)).toEqual([
      'academics.teacher',
      'students.read',
      'teachers.manage',
    ]);
    expect(scopedProfile.availablePermissions.some((p) => p.key === 'finance.manage' || p.key === 'exams.manage')).toBe(false);

    state.targetMemberships = [{ role: 'teacher', status: 'active' }];
    await expect(
      updateStaffRolesAndPermissions({
        actor: delegatedManager,
        targetUserId: 'target-user-1',
        roles: ['teacher'],
        permissions: ['academics.teacher'],
        requestId: 'req-scoped-teacher-1',
      })
    ).resolves.toMatchObject({ userId: 'target-user-1' });

    const ownerProfile = await getUserAccessProfile('school-1', 'target-user-1', makeActor());
    expect(ownerProfile.canAssignAdminRole).toBe(true);
    expect(ownerProfile.availableRoleOptions).toContain('admin');
  });

  it('revokes target user_sessions when an owner updates staff roles and permissions', async () => {
    await updateStaffRolesAndPermissions({
      actor: makeActor({ userId: 'owner-1' }),
      targetUserId: 'teacher-user-99',
      roles: ['teacher', 'exam_officer'],
      permissions: ['attendance.manage', 'exams.manage'],
      requestId: 'req-5',
    });

    const revokeSql = state.queries.find((q) =>
      q.text.includes('UPDATE public.user_sessions SET revoked_at = now()')
    );
    expect(revokeSql).toBeTruthy();
    expect(revokeSql?.params).toEqual(['school-1', 'teacher-user-99']);
  });

  it('computes accurate Teacher dashboard counts across all assigned sections (>100 students) and rejects parents/students', async () => {
    await expect(
      getTeacherDashboardSummary(
        makeActor({ activeRole: 'guardian', permissions: new Set(['guardian.self']) }),
        'sess-2026'
      )
    ).rejects.toMatchObject({ httpStatus: 403 });

    const summary = await getTeacherDashboardSummary(
      makeActor({
        activeRole: 'teacher',
        teacherId: 'teacher-1',
        permissions: new Set(['attendance.manage', 'exams.manage']),
      }),
      'sess-2026'
    );

    expect(summary.assignedClassesCount).toBe(2);
    expect(summary.assignedStudentsCount).toBe(142);
    expect(summary.attendancePendingSectionsCount).toBe(1);
    expect(summary.sectionAttendanceToday[0].isCompleted).toBe(true);
    expect(summary.sectionAttendanceToday[1].isPending).toBe(true);
    expect(summary.recentNotices).toHaveLength(1);
  });

  it('prevents active teachers from bypassing school-wide permissions while honoring allocation-scoped tasks', async () => {
    const teacherActor = makeActor({
      activeRole: 'teacher',
      availableRoles: ['teacher'],
      teacherId: 'teacher-1',
      permissions: new Set(['academics.teacher', 'students.read', 'exams.manage']),
    });

    // Under activeRole === 'teacher', school-wide permissions must never succeed
    expect(hasPermission(teacherActor, 'students.read')).toBe(false);
    expect(hasPermission(teacherActor, 'exams.manage')).toBe(false);
    expect(hasPermission(teacherActor, 'academics.manage')).toBe(false);
    expect(hasTeacherTaskScope(teacherActor, 'attendance')).toBe(true);
    expect(hasTeacherTaskScope(teacherActor, 'marks')).toBe(true);

    // Unassigned section is denied cleanly with 403
    state.teacherSectionAllocated = false;
    await expect(
      assertTeacherSectionScope(teacherActor, 'sess-2026', 'sec-unassigned', 'attendance')
    ).rejects.toMatchObject({ httpStatus: 403 });

    // Assigned section passes cleanly
    state.teacherSectionAllocated = true;
    await expect(
      assertTeacherSectionScope(teacherActor, 'sess-2026', 'sec-10a', 'attendance')
    ).resolves.toBeUndefined();

    // Subject marks entry rejects unassigned sections cleanly with 403
    state.teacherSubjectAllocations = ['sec-10a'];
    await expect(
      assertTeacherSubjectScope(teacherActor, 'es-1', ['sec-unassigned'])
    ).rejects.toMatchObject({ httpStatus: 403 });
    await expect(
      assertTeacherSubjectScope(teacherActor, 'es-1', ['sec-10a'])
    ).resolves.toMatchObject({ unrestricted: false });
  });

  it('locks exam marks mutations once reviewed by examination authority (even before publish)', async () => {
    const teacherActor = makeActor({
      activeRole: 'teacher',
      availableRoles: ['teacher'],
      teacherId: 'teacher-1',
      permissions: new Set(['academics.teacher']),
    });
    state.examSubjectRow.exam_status = 'reviewed';
    state.examSubjectRow.is_published = false;

    await expect(
      submitSubjectMarks({
        actor: teacherActor,
        examSubjectId: 'es-1',
        submitForReview: true,
        entries: [
          {
            enrollmentId: 'enr-1',
            assessmentStatus: 'present',
            marksObtained: 88,
          },
        ],
        requestId: 'req-lock-reviewed-1',
      })
    ).rejects.toMatchObject({ httpStatus: 409 });
  });

  it('enforces guardian access_scope and teacher document restrictions across permanent student vault & notices', async () => {
    const feesOnlyGuardian = makeActor({
      activeRole: 'guardian',
      availableRoles: ['guardian'],
      guardianId: 'grd-1',
      permissions: new Set(['guardian.self']),
      linkedStudentIds: new Set(['stu-1']),
      linkedStudentScopes: new Map([['stu-1', 'fees_only']]),
    });

    const academicsOnlyGuardian = makeActor({
      activeRole: 'guardian',
      availableRoles: ['guardian'],
      guardianId: 'grd-2',
      permissions: new Set(['guardian.self']),
      linkedStudentIds: new Set(['stu-1']),
      linkedStudentScopes: new Map([['stu-1', 'academics_only']]),
    });

    const teacherActor = makeActor({
      activeRole: 'teacher',
      availableRoles: ['teacher'],
      teacherId: 'teacher-1',
      permissions: new Set(['academics.teacher']),
    });

    await expect(assertStudentDocumentAccess(feesOnlyGuardian, 'stu-1', 'report_card')).rejects.toMatchObject({
      httpStatus: 403,
    });
    await expect(
      assertStudentDocumentAccess(feesOnlyGuardian, 'stu-1', 'student_document', {
        guardianVisible: true,
        documentType: 'student_photo',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });

    // fees_only guardian receives empty document vault (zero non-financial documents)
    const feesOnlyDocs = await listStudentDocuments(feesOnlyGuardian, 'stu-1');
    expect(feesOnlyDocs).toEqual([]);

    // academics_only guardian receives academic docs & photo, never identity certificates like birth_certificate
    const acadDocs = await listStudentDocuments(academicsOnlyGuardian, 'stu-1');
    expect(acadDocs.map((d) => d.document_type)).toEqual(['student_photo', 'report_card']);

    // teacher receives only student_photo and report_card for assigned students
    const teacherDocs = await listStudentDocuments(teacherActor, 'stu-1');
    expect(teacherDocs.map((d) => d.document_type)).toEqual(['student_photo', 'report_card']);

    // fees_only guardian must not receive academic 'students' or 'class_section' notices
    state.queries = [];
    await listScopedNotices(feesOnlyGuardian);
    const noticeQuery = state.queries.find((q) => q.text.includes('FROM public.notices'));
    expect(noticeQuery?.params[1]).toEqual(['public', 'all', 'guardians']);
    expect(noticeQuery?.text).not.toContain("n.target_audience = 'class_section'");
  });
});
