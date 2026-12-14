import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveAccountLifecycle } from '@sdicusasa/shared';
import type { AuthenticatedActor } from '../auth/auth.service';

const mockState = vi.hoisted(() => ({
  cloudinaryConfig: vi.fn(),
  cloudinaryApiResource: vi.fn(),
  cloudinaryApiUpdate: vi.fn(),
  cloudinaryApiConfig: vi.fn(async () => ({ settings: { folder_mode: 'dynamic' } })),
  cloudinaryDestroy: vi.fn(async () => ({ result: 'ok' }) as Record<string, unknown>),
  queries: [] as Array<{ text: string; params: unknown[] }>,
  schoolId: '11111111-1111-1111-1111-111111111111',
  sessionId: '22222222-2222-2222-2222-222222222222',
  advisoryLockAcquired: true,
  activeJobRunning: false,
  orphanCandidates: [] as Array<{
    id: string;
    school_id: string;
    public_id: string;
    resource_type: 'image' | 'raw' | 'video';
    delivery_mode: 'public' | 'authenticated';
    purpose: string;
    status: string;
  }>,
  isUnreferenced: true,
  assetStatusForAttach: 'verified' as string,
  assetPurposeForAttach: 'homework_attachment' as string,
  paymentActivityRows: [] as Array<{
    id: string;
    receipt_number: string | null;
    allocated_paise: string;
    method: string;
    posted_at: Date;
  }>,
}));

vi.mock('cloudinary', () => ({
  v2: {
    config: mockState.cloudinaryConfig,
    utils: {
      api_sign_request: vi.fn(() => 'sig'),
      private_download_url: vi.fn(() => 'https://example.invalid/dl'),
    },
    api: {
      resource: mockState.cloudinaryApiResource,
      update: mockState.cloudinaryApiUpdate,
      config: mockState.cloudinaryApiConfig,
    },
    uploader: {
      destroy: mockState.cloudinaryDestroy,
    },
    url: vi.fn(() => 'https://example.invalid/url'),
  },
}));

vi.mock('../db/pool', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/pool')>();
  const runSql = async (text: string, params: unknown[] = []) => {
    mockState.queries.push({ text, params });

    if (text.includes('FROM public.academic_sessions') && text.includes('is_default = true')) {
      return {
        rows: [{ id: mockState.sessionId, name: '2026-27', status: 'active' }],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.fee_payments fp')) {
      return {
        rows: mockState.paymentActivityRows,
        rowCount: mockState.paymentActivityRows.length,
      };
    }
    if (text.includes('FROM public.admissions') && text.includes('ORDER BY updated_at DESC')) {
      return { rows: [], rowCount: 0 };
    }
    if (text.includes('SELECT pg_try_advisory_xact_lock')) {
      return { rows: [{ acquired: mockState.advisoryLockAcquired }], rowCount: 1 };
    }
    if (text.includes('FROM public.job_runs') && text.includes("status = 'running'")) {
      return {
        rows: mockState.activeJobRunning ? [{ id: 'existing-job-run' }] : [],
        rowCount: mockState.activeJobRunning ? 1 : 0,
      };
    }
    if (text.includes('INSERT INTO public.job_runs')) {
      return { rows: [{ id: 'job-run-1' }], rowCount: 1 };
    }
    if (
      !text.includes('FROM public.media_assets') &&
      text.includes('FROM public.admission_drafts') &&
      text.includes("status = 'active'")
    ) {
      return { rows: [{ count: '1' }], rowCount: 1 };
    }
    if (text.includes('FROM public.media_assets ma') && text.includes('NOT EXISTS (SELECT 1 FROM public.admission_documents')) {
      return {
        rows: mockState.orphanCandidates,
        rowCount: mockState.orphanCandidates.length,
      };
    }
    if (text.includes('FROM public.media_assets target')) {
      return {
        rows: [{ id: String(params[0] ?? ''), is_unreferenced: mockState.isUnreferenced }],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.media_assets') && text.includes('FOR UPDATE')) {
      return {
        rows: [
          {
            id: String(params[0] ?? ''),
            school_id: mockState.schoolId,
            purpose: mockState.assetPurposeForAttach,
            status: mockState.assetStatusForAttach,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.academic_sessions sess') && text.includes('JOIN public.sections sec')) {
      return { rows: [{ status: 'active' }], rowCount: 1 };
    }
    if (text.includes('FROM public.subjects WHERE id = $1')) {
      return { rows: [{ id: String(params[0] ?? '') }], rowCount: 1 };
    }
    if (text.includes('FROM public.teacher_allocations')) {
      return { rows: [{ id: 'ta-1', teacher_id: 'teach-1' }], rowCount: 1 };
    }
    if (text.includes('INSERT INTO public.homework')) {
      return { rows: [{ id: 'hw-1', attachment_asset_id: params[8] ?? null }], rowCount: 1 };
    }
    if (text.includes('AS sessions_count')) {
      return {
        rows: [
          {
            sessions_count: '1',
            classes_count: '12',
            subjects_count: '8',
            teachers_count: '12',
            fee_structures_count: '12',
            has_school_settings: true,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [{ c: '0', due_paise: '0', paid_paise: '0' }], rowCount: 1 };
  };

  return {
    ...actual,
    dbQuery: vi.fn(runSql),
    writeAuditLog: vi.fn(async () => undefined),
    withTransaction: vi.fn(
      async <T>(fn: (client: PoolClient) => Promise<T>): Promise<T> =>
        fn({ query: runSql } as unknown as PoolClient)
    ),
  };
});

import { resetServerEnvCacheForTests } from '../config/env';
import { destroyCloudinaryAsset } from '../integrations/cloudinary';
import { cleanupExpiredDraftsAndOrphanMedia } from '../modules/media/media.service';
import { createHomework, getAdminDashboardMetrics } from '../modules/operations/ops.service';
import {
  evaluateDemoSeedSafety,
  isSyntheticDemoEmail,
} from '../../../../../scripts/lib/demo-seed-guard.mjs';

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: 'user-1',
    schoolId: mockState.schoolId,
    schoolCode: 'SDICUSASA',
    email: 'admin@gmail.com',
    fullName: 'School Admin',
    activeRole: 'admin',
    availableRoles: ['admin'],
    permissions: new Set(['*']),
    sessionId: 'sess-1',
    mustChangePassword: false,
    teacherId: null,
    studentId: null,
    guardianId: null,
    linkedStudentIds: new Set<string>(),
    linkedStudentScopes: new Map<string, string>(),
    ...overrides,
  };
}

describe('P00 Foundation Stabilization (ERP-001, ERP-002, ERP-003)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.queries.length = 0;
    mockState.advisoryLockAcquired = true;
    mockState.activeJobRunning = false;
    mockState.isUnreferenced = true;
    mockState.assetStatusForAttach = 'verified';
    mockState.assetPurposeForAttach = 'homework_attachment';
    mockState.orphanCandidates = [];
    mockState.paymentActivityRows = [];
    mockState.cloudinaryDestroy.mockResolvedValue({ result: 'ok' });

    process.env.DATABASE_URL = 'postgresql://sms_user:sms_password@127.0.0.1:5432/sdicusasa_sms_dev';
    process.env.AUTH_COOKIE_SECRET = 'p00_test_cookie_secret_minimum_32_characters_long';
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = 'demo-key';
    process.env.CLOUDINARY_API_SECRET = 'demo-secret';
    process.env.ORPHAN_ASSET_GRACE_HOURS = '24';
    resetServerEnvCacheForTests();
  });

  it('ERP-001: dashboard joins public.receipts, handles missing receipts, aggregates session allocations, and gates non-finance actors', async () => {
    mockState.paymentActivityRows = [
      {
        id: '11111111-aaaa-bbbb-cccc-000000000001',
        receipt_number: 'RCP-2026-001',
        allocated_paise: '500000',
        method: 'cash',
        posted_at: new Date('2026-12-14T10:00:00Z'),
      },
      {
        id: '22222222-aaaa-bbbb-cccc-000000000002',
        receipt_number: null,
        allocated_paise: '250000',
        method: 'upi',
        posted_at: new Date('2026-12-14T09:00:00Z'),
      },
    ];

    const admin = makeActor();
    const res = await getAdminDashboardMetrics(admin);
    const feeQuery = mockState.queries.find((q) => q.text.includes('FROM public.fee_payments fp'));
    expect(feeQuery).toBeDefined();
    expect(feeQuery!.text).toContain('LEFT JOIN public.receipts r');
    expect(feeQuery!.text).toContain('MAX(r.receipt_number)');
    expect(feeQuery!.text).toContain('fp.posted_at');
    expect(feeQuery!.text).toContain('sf.academic_session_id = $2');
    expect(feeQuery!.text).not.toContain('fee_payments.receipt_number');

    expect(res.recentActivities).toHaveLength(2);
    expect(res.recentActivities![0]).toMatchObject({
      title: 'Receipt RCP-2026-001',
      detail: '₹5,000 (CASH · 2026-27)',
    });
    expect(res.recentActivities![1]).toMatchObject({
      title: 'Payment 22222222',
      detail: '₹2,500 (UPI · 2026-27)',
    });
    expect(res.recentActivities![1]!.title).not.toContain('null');

    // Non-finance staff receives null finance KPIs and executes zero payment queries
    mockState.queries.length = 0;
    const admOfficer = makeActor({
      activeRole: 'admission_officer',
      availableRoles: ['admission_officer'],
      permissions: new Set(['admissions.manage']),
    });
    const officerRes = await getAdminDashboardMetrics(admOfficer);
    expect(officerRes.feeDuePaise).toBeNull();
    expect(officerRes.feeCollectedPaise).toBeNull();
    expect(mockState.queries.some((q) => q.text.includes('fee_payments'))).toBe(false);
  });

  it('ERP-001/002: homework rejects quarantined assets claimed for deletion and allows verified attachments', async () => {
    const teacher = makeActor({
      activeRole: 'teacher',
      availableRoles: ['teacher'],
      teacherId: 'teach-1',
      permissions: new Set(['academics.teacher']),
    });

    mockState.assetStatusForAttach = 'quarantined';
    await expect(
      createHomework({
        actor: teacher,
        academicSessionId: mockState.sessionId,
        sectionId: 'sec-1',
        subjectId: 'sub-1',
        title: 'Algebra Sheet',
        instructions: 'Solve exercises 1 to 5.',
        dueDate: '2026-12-20',
        attachmentAssetId: '99999999-9999-9999-9999-999999999999',
        requestId: 'req-1',
      })
    ).rejects.toMatchObject({ httpStatus: 409 });

    mockState.assetStatusForAttach = 'verified';
    const okHw = await createHomework({
      actor: teacher,
      academicSessionId: mockState.sessionId,
      sectionId: 'sec-1',
      subjectId: 'sub-1',
      title: 'Algebra Sheet',
      instructions: 'Solve exercises 1 to 5.',
      dueDate: '2026-12-20',
      attachmentAssetId: '99999999-9999-9999-9999-999999999999',
      requestId: 'req-2',
    });
    expect(okHw).toMatchObject({ id: 'hw-1' });
  });

  it('ERP-002: orphan cleanup defaults to dry-run, preserves quarantined assets on provider failure, reconciles not_found, and prevents overlap', async () => {
    mockState.orphanCandidates = [
      {
        id: 'orphan-1',
        school_id: mockState.schoolId,
        public_id: 'sms-dev/orphan-1.pdf',
        resource_type: 'raw',
        delivery_mode: 'authenticated',
        purpose: 'admission_document',
        status: 'pending',
      },
    ];

    // Default call is dryRun=true
    const defaultDry = await cleanupExpiredDraftsAndOrphanMedia();
    expect(defaultDry.dryRun).toBe(true);
    expect(defaultDry.orphanCandidatesFound).toBe(1);
    expect(defaultDry.cleanedCount).toBe(0);
    expect(mockState.cloudinaryDestroy).not.toHaveBeenCalled();

    // Overlap lock blocks live run
    mockState.advisoryLockAcquired = false;
    const lockedRes = await cleanupExpiredDraftsAndOrphanMedia({ dryRun: false });
    expect(lockedRes.skippedDueToLock).toBe(true);
    expect(lockedRes.cleanedCount).toBe(0);
    expect(mockState.cloudinaryDestroy).not.toHaveBeenCalled();

    // Provider delete failure keeps status='quarantined' (failed_retryable), never 'deleted'
    mockState.advisoryLockAcquired = true;
    mockState.cloudinaryDestroy.mockRejectedValueOnce(new Error('Network timeout'));
    const failedRes = await cleanupExpiredDraftsAndOrphanMedia({ dryRun: false });
    expect(failedRes.failedCount).toBe(1);
    expect(failedRes.cleanedCount).toBe(0);
    const markedDeletedAfterFail = mockState.queries.some((q) => q.text.includes("SET status = 'deleted'"));
    expect(markedDeletedAfterFail).toBe(false);
    const markedRetryable = mockState.queries.some((q) => q.text.includes('failed_retryable'));
    expect(markedRetryable).toBe(true);

    // Retry when provider returns 'not found' reconciles cleanly to 'deleted'
    mockState.queries.length = 0;
    mockState.cloudinaryDestroy.mockResolvedValueOnce({ result: 'not found' });
    const recoveredRes = await cleanupExpiredDraftsAndOrphanMedia({ dryRun: false });
    expect(recoveredRes.cleanedCount).toBe(1);
    expect(recoveredRes.reconciledNotFoundCount).toBe(1);
    expect(mockState.queries.some((q) => q.text.includes("SET status = 'deleted'"))).toBe(true);

    // Direct destroyCloudinaryAsset throws retryable 502 on unexpected error response
    mockState.cloudinaryDestroy.mockResolvedValueOnce({ result: 'denied', error: { message: 'Access denied' } });
    await expect(destroyCloudinaryAsset('id-1', 'raw', 'authenticated')).rejects.toMatchObject({
      httpStatus: 502,
      retryable: true,
    });

    // If reference appears right before destroy, skips Cloudinary destroy
    mockState.queries.length = 0;
    mockState.isUnreferenced = false;
    const callsBeforeRefCheck = mockState.cloudinaryDestroy.mock.calls.length;
    const refProtected = await cleanupExpiredDraftsAndOrphanMedia({ dryRun: false });
    expect(refProtected.cleanedCount).toBe(0);
    expect(mockState.cloudinaryDestroy).toHaveBeenCalledTimes(callsBeforeRefCheck);
  });

  it('ERP-003: demo seed guard enforces production isolation, explicit school/project target, non-demo account protection, and secret-free rules', () => {
    const baseEnv = {
      APP_ENV: 'development',
      NODE_ENV: 'development',
      DEMO_MODE: 'true',
      NEXT_PUBLIC_SUPABASE_URL: 'https://wagvcxzrdxquekkqnnog.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_test',
      DATABASE_URL: 'postgresql://postgres:pass@db.wagvcxzrdxquekkqnnog.supabase.co:5432/postgres',
      DEMO_TARGET_PROJECT_REF: 'wagvcxzrdxquekkqnnog',
      SCHOOL_CODE: 'SDICUSASA',
      DEMO_USER_PASSWORD: 'DemoPassword@2026',
    };

    expect(() =>
      evaluateDemoSeedSafety({ env: { ...baseEnv, APP_ENV: 'production' }, cli: {} })
    ).toThrow(/production/i);

    expect(() =>
      evaluateDemoSeedSafety({ env: { ...baseEnv, NODE_ENV: 'production' }, cli: {} })
    ).toThrow(/production/i);

    expect(() =>
      evaluateDemoSeedSafety({ env: { ...baseEnv, VERCEL_ENV: 'production' }, cli: {} })
    ).toThrow(/production/i);

    // RC-001: Strict local vs hosted isolation — mixed combinations MUST fail
    expect(() =>
      evaluateDemoSeedSafety({
        env: {
          ...baseEnv,
          DATABASE_URL: 'postgresql://sms_user:sms_password@127.0.0.1:5432/sdicusasa_sms_dev',
        },
        cli: {},
      })
    ).toThrow(/mixed local\/hosted/i);

    expect(() =>
      evaluateDemoSeedSafety({
        env: {
          ...baseEnv,
          NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
        },
        cli: {},
      })
    ).toThrow(/mixed local\/hosted/i);

    expect(() =>
      evaluateDemoSeedSafety({
        env: {
          ...baseEnv,
          NEXT_PUBLIC_SUPABASE_URL: 'https://unknown.example.com',
        },
        cli: {},
      })
    ).toThrow(/unable to resolve/i);

    expect(() =>
      evaluateDemoSeedSafety({
        env: {
          ...baseEnv,
          NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
          DATABASE_URL: 'postgresql://sms_user:sms_password@127.0.0.1:5432/sdicusasa_sms_dev',
          DEMO_TARGET_PROJECT_REF: '',
        },
        cli: {},
      })
    ).not.toThrow();

    expect(() =>
      evaluateDemoSeedSafety({ env: { ...baseEnv, DEMO_MODE: 'false' }, cli: {} })
    ).toThrow(/DEMO_MODE=true/i);

    expect(() =>
      evaluateDemoSeedSafety({ env: { ...baseEnv, SCHOOL_CODE: '' }, cli: {} })
    ).toThrow(/school code/i);

    expect(() =>
      evaluateDemoSeedSafety({
        env: {
          ...baseEnv,
          DATABASE_URL: 'postgresql://postgres:pass@db.otherproject12345.supabase.co:5432/postgres',
        },
        cli: {},
      })
    ).toThrow(/mismatch/i);

    expect(() =>
      evaluateDemoSeedSafety({
        env: { ...baseEnv, DEMO_TARGET_PROJECT_REF: '' },
        cli: {},
      })
    ).toThrow(/project-ref/i);

    expect(() =>
      evaluateDemoSeedSafety({
        env: { ...baseEnv, DEMO_USER_PASSWORD: '' },
        cli: {},
      })
    ).toThrow(/DEMO_USER_PASSWORD/i);

    expect(() =>
      evaluateDemoSeedSafety({
        env: baseEnv,
        cli: { 'cleanup-demo': 'true' },
      })
    ).toThrow(/--confirm-cleanup=true/i);

    // Dry-run succeeds cleanly without DEMO_MODE=true or DEMO_USER_PASSWORD if school & project-ref align
    const dryPlan = evaluateDemoSeedSafety({
      env: { ...baseEnv, DEMO_MODE: 'false', DEMO_USER_PASSWORD: '' },
      cli: { 'dry-run': 'true' },
    });
    expect(dryPlan.dryRun).toBe(true);
    expect(dryPlan.projectRef).toBe('wagvcxzrdxquekkqnnog');
    expect(dryPlan.schoolCode).toBe('SDICUSASA');

    // Live seed passes only when all explicit safety boundaries agree
    const livePlan = evaluateDemoSeedSafety({ env: baseEnv, cli: {} });
    expect(livePlan.dryRun).toBe(false);
    expect(livePlan.schoolCode).toBe('SDICUSASA');

    // Synthetic domain verification protects real accounts
    expect(isSyntheticDemoEmail('teacher.1@silverdemo.invalid')).toBe(true);
    expect(isSyntheticDemoEmail('admin@gmail.com')).toBe(false);
    expect(isSyntheticDemoEmail('principal@sdicusasa.org')).toBe(false);
  });

  it('RC-03 & RC-04: verifies Supabase Data API lockdown migration invariants and 7 canonical account lifecycle states', () => {
    const repoRootDir = path.resolve(process.cwd(), '..', '..');
    const lockdownSqlPath = fs.existsSync(
      path.join(repoRootDir, 'supabase', 'migrations', '202612140001_sms2_data_api_lockdown.sql')
    )
      ? path.join(repoRootDir, 'supabase', 'migrations', '202612140001_sms2_data_api_lockdown.sql')
      : path.join(process.cwd(), 'supabase', 'migrations', '202612140001_sms2_data_api_lockdown.sql');
    const sql = fs.readFileSync(lockdownSqlPath, 'utf8');

    expect(sql).toContain('p.must_change_password = false');
    expect(sql).toContain('REVOKE ALL ON FUNCTION app_security.');
    expect(sql).toContain('GRANT UPDATE (is_read, read_at) ON public.notifications TO authenticated');
    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE ON');
    expect(sql).toContain('public.admissions,');
    expect(sql).toContain('public.student_marks,');
    expect(sql).toContain('DROP POLICY IF EXISTS homework_submissions_write ON public.homework_submissions;');
    expect(sql).toContain('CREATE POLICY admissions_admin_read ON public.admissions FOR SELECT TO authenticated');
    expect(sql).not.toContain('FOR ALL TO authenticated USING (app_security.');

    // Canonical 7 account lifecycle states from shared helper
    expect(resolveAccountLifecycle({ entityStatus: 'suspended' }).state).toBe('suspended');
    expect(resolveAccountLifecycle({ entityStatus: 'withdrawn' }).state).toBe('deactivated');
    expect(resolveAccountLifecycle({ provisioningStatus: 'failed' }).state).toBe('failed');
    expect(resolveAccountLifecycle({ profileId: null, provisioningStatus: 'pending' }).state).toBe('pending');
    expect(resolveAccountLifecycle({ profileId: null }).state).toBe('not_provisioned');
    expect(resolveAccountLifecycle({ profileId: 'p-1', mustChangePassword: true }).state).toBe('temp_password');
    expect(
      resolveAccountLifecycle({ profileId: 'p-1', accountStatus: 'active', membershipStatus: 'active', mustChangePassword: false }).state
    ).toBe('active');
  });

  it('TASK 07: verifies security boundary audit migration and BYPASSRLS documentation posture', () => {
    const repoRootDir = path.resolve(process.cwd(), '..', '..');
    const resolveRepoFile = (relPath: string) =>
      fs.existsSync(path.join(repoRootDir, relPath))
        ? path.join(repoRootDir, relPath)
        : path.join(process.cwd(), relPath);

    const auditSql = fs.readFileSync(
      resolveRepoFile('supabase/migrations/202612140002_sms2_security_boundary_audit.sql'),
      'utf8'
    );
    expect(auditSql).toContain('DROP POLICY IF EXISTS job_runs_admin_read ON public.job_runs;');
    expect(auditSql).toContain('p.must_change_password = false');
    expect(auditSql).toContain('DROP POLICY IF EXISTS teachers_read ON public.teachers;');
    expect(auditSql).toContain('DROP POLICY IF EXISTS guardians_read ON public.guardians;');
    expect(auditSql).toContain('DROP POLICY IF EXISTS student_guardians_read ON public.student_guardians;');
    expect(auditSql).toContain('DROP POLICY IF EXISTS payment_intents_read ON public.payment_intents;');
    expect(auditSql).toContain("purpose IN ('public_website', 'gallery_image', 'notice_attachment', 'event_cover')");

    const secModelDoc = fs.readFileSync(resolveRepoFile('docs/DATABASE_SECURITY_MODEL.md'), 'utf8');
    expect(secModelDoc).toContain('BYPASSRLS');
    expect(secModelDoc).toContain('NOBYPASSRLS');
    expect(secModelDoc).toContain('sms_app_runtime');
  });
});
