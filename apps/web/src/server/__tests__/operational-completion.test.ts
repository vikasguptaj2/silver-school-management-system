import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedActor } from '../auth/auth.service';
import { resetServerEnvCacheForTests } from '../config/env';

const {
  mockDbQuery,
  mockWithTransaction,
  mockCreateUser,
  mockUpdateUserById,
  mockWriteAuditLog,
  mockEnqueueOutboxEvent,
} = vi.hoisted(() => ({
  mockDbQuery: vi.fn(),
  mockWithTransaction: vi.fn(),
  mockCreateUser: vi.fn(),
  mockUpdateUserById: vi.fn(),
  mockWriteAuditLog: vi.fn(),
  mockEnqueueOutboxEvent: vi.fn(),
}));

vi.mock('../db/pool', async () => {
  const actual = await vi.importActual<typeof import('../db/pool')>('../db/pool');
  return {
    ...actual,
    dbQuery: mockDbQuery,
    withTransaction: mockWithTransaction,
    writeAuditLog: mockWriteAuditLog,
    enqueueOutboxEvent: mockEnqueueOutboxEvent,
  };
});

vi.mock('../integrations/supabase', () => ({
  createSupabaseAdminClient: () => ({
    auth: {
      admin: {
        createUser: mockCreateUser,
        updateUserById: mockUpdateUserById,
        listUsers: vi.fn().mockResolvedValue({ data: { users: [] } }),
        generateLink: vi.fn().mockResolvedValue({ data: null }),
      },
    },
  }),
  createSupabaseEphemeralAuthClient: vi.fn(),
}));

import { provisionEnrolledStudentAccount } from '../modules/admissions/admissions.service';
import { bulkImportStudents } from '../modules/students/students.service';

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_SESSION_ID = '22222222-2222-4222-8222-222222222222';
const SEC_ACTIVE_ID = '33333333-3333-4333-8333-333333333333';
const SEC_OTHER_SESS_ID = '44444444-4444-4444-8444-444444444444';
const SCHOOL_ID = '55555555-5555-4555-8555-555555555555';
const EXISTING_USER_ID = '66666666-6666-4666-8666-666666666666';

const adminActor: AuthenticatedActor = {
  sessionId: 'sess-1',
  userId: '77777777-7777-4777-8777-777777777777',
  email: 'admin@gmail.com',
  fullName: 'School Principal',
  activeRole: 'owner',
  availableRoles: ['owner'],
  schoolId: SCHOOL_ID,
  schoolCode: 'SDICUSASA',
  permissions: new Set(['*']),
  mustChangePassword: false,
  teacherId: null,
  studentId: null,
  guardianId: null,
  linkedStudentIds: new Set(),
  linkedStudentScopes: new Map(),
};

beforeEach(() => {
  vi.clearAllMocks();
  resetServerEnvCacheForTests();
  process.env.APP_ENV = 'staging';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://demo.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_demo';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_demo';
});

describe('Account Provisioning Preservation & Bulk Import Guards (Task 5)', () => {
  it('anchors provisionEnrolledStudentAccount on existing profile_id without creating a new auth user or overwriting password', async () => {
    const txQueries: string[] = [];
    mockWithTransaction.mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => {
      const client = {
        query: vi.fn(async (sql: string) => {
          txQueries.push(sql);
          if (sql.includes('FROM public.login_identifiers')) {
            return { rows: [{ user_id: EXISTING_USER_ID }] };
          }
          return { rows: [] };
        }),
      };
      return fn(client);
    });

    mockDbQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM public.students s')) {
        return {
          rows: [
            {
              first_name: 'Aarav',
              last_name: 'Verma',
              admission_number: 'ADM-2026-001',
              contact_phone: '9876543210',
              profile_id: EXISTING_USER_ID,
            },
          ],
        };
      }
      if (sql.includes('FROM public.login_identifiers')) {
        return {
          rows: [
            {
              user_id: EXISTING_USER_ID,
              identifier_normalized: 'adm-2026-001',
              identifier_type: 'admission_number',
            },
          ],
        };
      }
      if (sql.includes('UPDATE public.students')) {
        return { rows: [] };
      }
      return { rows: [] };
    });

    const result = await provisionEnrolledStudentAccount({
      schoolId: SCHOOL_ID,
      schoolCode: 'SDICUSASA',
      studentId: '88888888-8888-4888-8888-888888888888',
    });

    expect(result.provisioningStatus).toBe('ready');
    expect(result.provisioningMode).toBe('existing_linked');
    expect(result.temporaryPassword).toBeNull();
    expect(mockCreateUser).not.toHaveBeenCalled();
    expect(mockUpdateUserById).not.toHaveBeenCalled();
    expect(txQueries.some((q) => q.includes('INSERT INTO public.profiles'))).toBe(true);
  });

  it('detects DB duplicates, existing student identity collisions, session mismatch, roll conflict, and capacity overflow in bulkImportStudents dryRun', async () => {
    let insertedJobArgs: unknown[] = [];

    mockDbQuery.mockImplementation(async (sql: string, values: unknown[] = []) => {
      if (sql.includes('FROM public.academic_sessions')) {
        return { rows: [{ status: 'active' }] };
      }
      if (sql.includes('FROM public.sections sec')) {
        return {
          rows: [
            {
              section_id: SEC_ACTIVE_ID,
              section_name: 'A',
              section_status: 'active',
              capacity: 3,
              academic_session_id: SESSION_ID,
              class_name: 'Class 7',
              occupied_count: 1,
            },
            {
              section_id: SEC_OTHER_SESS_ID,
              section_name: 'B',
              section_status: 'active',
              capacity: 40,
              academic_session_id: OTHER_SESSION_ID,
              class_name: 'Class 7',
              occupied_count: 0,
            },
          ],
        };
      }
      if (sql.includes('FROM public.student_enrollments')) {
        return {
          rows: [{ section_id: SEC_ACTIVE_ID, roll_norm: '01' }],
        };
      }
      if (sql.includes('lower(trim(admission_number)) = ANY')) {
        return {
          rows: [{ adm_norm: 'adm-exist-1', admission_number: 'ADM-EXIST-1' }],
        };
      }
      if (sql.includes('date_of_birth = ANY')) {
        return {
          rows: [
            {
              admission_number: 'ADM-EXIST-2',
              fn_norm: 'priya',
              ln_norm: 'sharma',
              dob_str: '2014-05-10',
            },
          ],
        };
      }
      if (sql.includes('INSERT INTO public.import_jobs')) {
        insertedJobArgs = values;
        return {
          rows: [
            {
              id: 'job-1',
              status: 'previewed',
              total_rows: values[2],
              valid_rows: values[3],
              failed_rows: values[4],
              error_report_json: JSON.parse(String(values[5] || '[]')),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const preview = await bulkImportStudents({
      actor: adminActor,
      academicSessionId: SESSION_ID,
      dryRun: true,
      provisionAccounts: false,
      requestId: 'req-1',
      rows: [
        // Row 1: valid (takes 1st of 2 remaining seats in SEC_ACTIVE_ID)
        {
          rowNumber: 1,
          firstName: 'Kiran',
          lastName: 'Rao',
          dateOfBirth: '2014-02-11',
          gender: 'male',
          sectionId: SEC_ACTIVE_ID,
          rollNumber: '02',
          contactPhone: '9876543211',
          addressLine1: 'Line 1',
          city: 'City',
          state: 'State',
          pincode: '200001',
        },
        // Row 2: existing roll number collision (01) while a seat is still open
        {
          rowNumber: 2,
          firstName: 'Ritu',
          lastName: 'Sen',
          dateOfBirth: '2014-07-15',
          gender: 'female',
          sectionId: SEC_ACTIVE_ID,
          rollNumber: '01',
          contactPhone: '9876543216',
          addressLine1: 'Line 6',
          city: 'City',
          state: 'State',
          pincode: '200001',
        },
        // Row 3: existing admission number collision
        {
          rowNumber: 3,
          admissionNumber: 'ADM-EXIST-1',
          firstName: 'Aman',
          lastName: 'Das',
          dateOfBirth: '2014-04-13',
          gender: 'male',
          sectionId: SEC_ACTIVE_ID,
          contactPhone: '9876543213',
          addressLine1: 'Line 3',
          city: 'City',
          state: 'State',
          pincode: '200001',
        },
        // Row 4: existing name+DOB identity match in DB
        {
          rowNumber: 4,
          firstName: 'Priya',
          lastName: 'Sharma',
          dateOfBirth: '2014-05-10',
          gender: 'female',
          sectionId: SEC_ACTIVE_ID,
          contactPhone: '9876543214',
          addressLine1: 'Line 4',
          city: 'City',
          state: 'State',
          pincode: '200001',
        },
        // Row 5: section from wrong session
        {
          rowNumber: 5,
          firstName: 'Vikas',
          lastName: 'Pal',
          dateOfBirth: '2014-06-14',
          gender: 'male',
          sectionId: SEC_OTHER_SESS_ID,
          contactPhone: '9876543215',
          addressLine1: 'Line 5',
          city: 'City',
          state: 'State',
          pincode: '200001',
        },
        // Row 6: valid (consumes final remaining seat in SEC_ACTIVE_ID)
        {
          rowNumber: 6,
          firstName: 'Meera',
          lastName: 'Joshi',
          dateOfBirth: '2014-08-19',
          gender: 'female',
          sectionId: SEC_ACTIVE_ID,
          rollNumber: '03',
          contactPhone: '9876543217',
          addressLine1: 'Line 7',
          city: 'City',
          state: 'State',
          pincode: '200001',
        },
        // Row 7: capacity overflow now that all 3 seats are occupied
        {
          rowNumber: 7,
          firstName: 'Neha',
          lastName: 'Gupta',
          dateOfBirth: '2014-03-12',
          gender: 'female',
          sectionId: SEC_ACTIVE_ID,
          rollNumber: '04',
          contactPhone: '9876543212',
          addressLine1: 'Line 2',
          city: 'City',
          state: 'State',
          pincode: '200001',
        },
      ],
    });

    expect(preview.valid_rows).toBe(2);
    expect(preview.failed_rows).toBe(5);
    expect(mockWithTransaction).not.toHaveBeenCalled();

    const errors = JSON.parse(String(insertedJobArgs[5] || '[]')) as Array<{ rowNumber: number; message: string }>;
    expect(errors.find((e) => e.rowNumber === 2)?.message).toContain('Roll number');
    expect(errors.find((e) => e.rowNumber === 3)?.message).toContain('already exists');
    expect(errors.find((e) => e.rowNumber === 4)?.message).toContain('already exists');
    expect(errors.find((e) => e.rowNumber === 5)?.message).toContain('target academic session');
    expect(errors.find((e) => e.rowNumber === 7)?.message).toContain('full');
  });

  it('refuses dryRun=false commit whenever row errors exist and never provisions accounts automatically', async () => {
    mockDbQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM public.academic_sessions')) return { rows: [{ status: 'active' }] };
      if (sql.includes('FROM public.sections sec')) {
        return {
          rows: [
            {
              section_id: SEC_ACTIVE_ID,
              section_name: 'A',
              section_status: 'active',
              capacity: 40,
              academic_session_id: SESSION_ID,
              class_name: 'Class 7',
              occupied_count: 1,
            },
          ],
        };
      }
      if (sql.includes('lower(trim(admission_number)) = ANY')) {
        return { rows: [{ adm_norm: 'adm-exist-1', admission_number: 'ADM-EXIST-1' }] };
      }
      return { rows: [] };
    });

    await expect(
      bulkImportStudents({
        actor: adminActor,
        academicSessionId: SESSION_ID,
        dryRun: false,
        provisionAccounts: true,
        requestId: 'req-2',
        rows: [
          {
            rowNumber: 1,
            admissionNumber: 'ADM-EXIST-1',
            firstName: 'Duplicate',
            lastName: 'Student',
            dateOfBirth: '2014-01-01',
            gender: 'male',
            sectionId: SEC_ACTIVE_ID,
            contactPhone: '9876543210',
            addressLine1: 'Address',
            city: 'City',
            state: 'State',
            pincode: '200001',
          },
        ],
      })
    ).rejects.toThrow(/invalid rows/i);

    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockCreateUser).not.toHaveBeenCalled();
  });
});
