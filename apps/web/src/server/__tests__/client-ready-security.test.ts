import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePortalPath, resolvePortalRole } from '@sdicusasa/shared';

const state = {
  targetMemberships: [] as Array<{ role: string; status: string }>,
  queries: [] as Array<{ text: string; params: unknown[] }>,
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
    expect(scopedProfile.availablePermissions.map((p) => p.key)).toEqual(['students.read', 'teachers.manage']);
    expect(scopedProfile.availablePermissions.some((p) => p.key === 'finance.manage' || p.key === 'exams.manage')).toBe(false);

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
});
