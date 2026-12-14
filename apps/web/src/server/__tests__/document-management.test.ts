import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  cloudinaryConfig: vi.fn(),
  cloudinaryApiResource: vi.fn(),
  cloudinaryApiUpdate: vi.fn(),
  cloudinaryApiConfig: vi.fn(async () => ({ settings: { folder_mode: 'dynamic' } })),
  cloudinaryDestroy: vi.fn(async () => ({ result: 'ok' })),
  dbQueries: [] as Array<{ text: string; params: unknown[] }>,
  schoolId: '11111111-1111-1111-1111-111111111111',
  sessionId: '22222222-2222-2222-2222-222222222222',
  draftId: '33333333-3333-3333-3333-333333333333',
  assetId: '44444444-4444-4444-4444-444444444444',
  assetId2: '55555555-5555-5555-5555-555555555555',
  draftTokenHash: '',
  draftStatus: 'active' as 'active' | 'submitted' | 'expired',
  draftExpiresAt: new Date(Date.now() + 86_400_000),
  assetPurpose: 'admission_document' as string,
  assetStatus: 'verified' as string,
  assetDocumentType: 'birth_certificate' as string | null,
  assetDraftId: '33333333-3333-3333-3333-333333333333' as string | null,
  assetPublicId: '44444444-4444-4444-4444-444444444444.pdf',
  assetOwnerType: null as string | null,
  assetOwnerId: null as string | null,
  assetMetadata: { originalFileName: 'birth_certificate.pdf' } as Record<string, unknown>,
  assetIsUnreferenced: true,
  assetIsUnreferencedAtCommit: true,
  teacherAssignedToSection: false,
  studentVaultDocVisibleToGuardian: true,
  admissionDocsForApproval: [] as Array<{ id: string; document_type: string; verification_status: string; media_asset_id: string }>,
  orphanCandidateRows: [] as Array<{
    id: string;
    school_id: string;
    public_id: string;
    resource_type: 'image' | 'raw' | 'video';
    delivery_mode: 'public' | 'authenticated';
    purpose: string;
    status: string;
  }>,
}));

vi.mock('cloudinary', () => ({
  v2: {
    config: mockState.cloudinaryConfig,
    utils: {
      api_sign_request: vi.fn((params: Record<string, unknown>, secret: string) =>
        `sig_${Object.keys(params).sort().join('_')}_${secret.slice(0, 4)}`
      ),
      private_download_url: vi.fn((publicId: string) => `https://api.cloudinary.com/v1_1/demo/raw/download?public_id=${publicId}`),
    },
    api: {
      resource: mockState.cloudinaryApiResource,
      update: mockState.cloudinaryApiUpdate,
      config: mockState.cloudinaryApiConfig,
    },
    uploader: {
      destroy: mockState.cloudinaryDestroy,
    },
    url: vi.fn((publicId: string) => `https://res.cloudinary.com/demo/authenticated/${publicId}`),
  },
}));

vi.mock('../db/pool', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/pool')>();
  const runSql = async (text: string, params: unknown[] = []) => {
    mockState.dbQueries.push({ text, params });

    if (text.includes('FROM public.schools') && text.includes('status = \'active\'')) {
      return {
        rows: [{ id: mockState.schoolId, code: 'SDICUSASA', name: 'Silver School' }],
        rowCount: 1,
      };
    }
    if (text.includes('INSERT INTO public.rate_limit_buckets')) {
      return { rows: [{ attempt_count: 1, retry_after_sec: 1 }], rowCount: 1 };
    }
    if (text.includes('FROM public.document_requirements')) {
      return {
        rows: [
          {
            id: 'req-1',
            document_type: 'birth_certificate',
            display_label: 'Birth Certificate',
            description: 'Birth certificate',
            is_required: true,
            is_active: true,
            min_class_order: null,
            max_class_order: null,
            allowed_mime_types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
            max_bytes: 5 * 1024 * 1024,
            display_order: 10,
          },
          {
            id: 'req-2',
            document_type: 'student_photo',
            display_label: 'Student Passport Photograph',
            description: 'Student photo',
            is_required: true,
            is_active: true,
            min_class_order: null,
            max_class_order: null,
            allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'],
            max_bytes: 3 * 1024 * 1024,
            display_order: 20,
          },
        ],
        rowCount: 2,
      };
    }
    if (text.includes('FROM public.academic_sessions') && text.includes('school_id = $1')) {
      return {
        rows: [{ id: mockState.sessionId, name: '2026-27' }],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.class_offerings co')) {
      return { rows: [{ id: 'off-1', class_order: 1 }], rowCount: 1 };
    }
    if (text.includes('UPDATE public.media_assets target')) {
      return { rows: [], rowCount: mockState.assetIsUnreferencedAtCommit ? 1 : 0 };
    }
    if (text.includes('FROM public.media_assets target')) {
      return {
        rows: mockState.assetIsUnreferenced ? [{ id: String(params[0] || ''), is_unreferenced: true }] : [],
        rowCount: mockState.assetIsUnreferenced ? 1 : 0,
      };
    }
    if (
      !text.includes('FROM public.media_assets') &&
      !text.includes('UPDATE public.media_assets') &&
      text.includes('FROM public.admission_drafts d')
    ) {
      return {
        rows: [
          {
            id: mockState.draftId,
            school_id: mockState.schoolId,
            academic_session_id: mockState.sessionId,
            session_name: '2026-27',
            application_number: 'APP-2026-00042',
            draft_token_hash: mockState.draftTokenHash,
            folder_path: 'sms-dev/schools/sdicusasa/admissions/2026-27/app-2026-00042',
            form_snapshot_json: {},
            current_step: 1,
            status: mockState.draftStatus,
            submitted_admission_id: null,
            expires_at: mockState.draftExpiresAt,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('SELECT draft_token_hash, status, expires_at') && text.includes('FROM public.admission_drafts')) {
      return {
        rows: [
          {
            draft_token_hash: mockState.draftTokenHash,
            status: mockState.draftStatus,
            expires_at: mockState.draftExpiresAt,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('pg_try_advisory_xact_lock')) {
      return { rows: [{ acquired: true }], rowCount: 1 };
    }
    if (text.includes('INSERT INTO public.job_runs')) {
      return { rows: [{ id: 'job-run-1' }], rowCount: 1 };
    }
    if (text.includes("status <> 'deleted'") && text.includes('FROM public.media_assets')) {
      return {
        rows: [
          {
            id: String(params[0]),
            purpose: mockState.assetPurpose,
            public_id: mockState.assetPublicId,
            resource_type: 'raw',
            delivery_mode: 'authenticated',
            status: mockState.assetStatus,
            metadata: mockState.assetMetadata,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.media_assets ma') && text.includes('NOT EXISTS (SELECT 1 FROM public.admission_documents')) {
      return { rows: mockState.orphanCandidateRows, rowCount: mockState.orphanCandidateRows.length };
    }
    if (text.includes('FROM public.media_assets m') && text.includes('FOR UPDATE OF m')) {
      const requestedId = String(params[0] || '');
      return {
        rows: [
          {
            id: requestedId,
            school_id: mockState.schoolId,
            public_id: mockState.assetPublicId,
            document_type: mockState.assetDocumentType,
            application_draft_id: mockState.assetDraftId,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.media_assets') && text.includes('status = \'verified\'')) {
      return {
        rows: [
          {
            id: String(params[0]),
            school_id: mockState.schoolId,
            purpose: mockState.assetPurpose,
            delivery_mode: 'authenticated',
            public_id: mockState.assetPublicId,
            resource_type: 'raw',
            format: 'pdf',
            secure_url: null,
            owner_type: mockState.assetOwnerType,
            owner_id: mockState.assetOwnerId,
            application_draft_id: mockState.assetDraftId,
            metadata: { originalFileName: 'birth_certificate.pdf' },
            status: mockState.assetStatus,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.student_documents') && text.includes('media_asset_id = $2')) {
      if (mockState.assetPurpose === 'student_document') {
        return {
          rows: [
            {
              student_id: 'stu-1',
              is_visible_to_student: true,
              is_visible_to_guardian: mockState.studentVaultDocVisibleToGuardian,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }
    if (text.includes('FROM public.homework_submissions hs')) {
      return {
        rows: [{ student_id: 'stu-1', academic_session_id: mockState.sessionId, section_id: 'sec-1' }],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.teacher_allocations')) {
      return {
        rows: mockState.teacherAssignedToSection ? [{ id: 'ta-1' }] : [],
        rowCount: mockState.teacherAssignedToSection ? 1 : 0,
      };
    }
    if (text.includes('FROM public.admissions WHERE id = $1')) {
      return {
        rows: [
          {
            id: 'adm-1',
            application_number: 'APP-2026-00042',
            status: 'under_review',
            academic_session_id: mockState.sessionId,
            class_offering_id: 'off-1',
            applying_for_class: 'Class 1',
            student_first_name: 'Aarav',
            student_middle_name: null,
            student_last_name: 'Sharma',
            date_of_birth: '2019-05-10',
            gender: 'male',
            blood_group: 'O+',
            parent_name: 'Rajesh Sharma',
            parent_relationship: 'father',
            email: 'rajesh@example.com',
            phone: '9876543210',
            occupation: 'Farmer',
            emergency_contact: '9876543210',
            address_line1: 'Usasa',
            address_line2: null,
            city: 'Ballia',
            state: 'Uttar Pradesh',
            pincode: '277124',
            converted_student_id: null,
            converted_enrollment_id: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.classes c ON c.id = co.class_id')) {
      return { rows: [{ display_order: 1 }], rowCount: 1 };
    }
    if (text.includes('FROM public.admission_documents') && text.includes('FOR UPDATE')) {
      return { rows: mockState.admissionDocsForApproval, rowCount: mockState.admissionDocsForApproval.length };
    }
    if (
      !text.includes('FROM public.media_assets') &&
      text.includes('FROM public.admission_drafts') &&
      text.includes("status = 'active'")
    ) {
      return { rows: [{ count: '2' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  return {
    ...actual,
    dbQuery: vi.fn(runSql),
    enforceRateLimit: vi.fn(async () => undefined),
    writeAuditLog: vi.fn(async () => undefined),
    enqueueOutboxEvent: vi.fn(async () => undefined),
    claimIdempotencyKey: vi.fn(async () => ({ claimed: true })),
    completeIdempotencyKey: vi.fn(async () => undefined),
    withRlsTransaction: vi.fn(
      async <T>(_ctx: unknown, fn: (client: { query: typeof runSql }) => Promise<T>): Promise<T> =>
        fn({ query: runSql })
    ),
    withTransaction: vi.fn(
      async <T>(fn: (client: { query: typeof runSql }) => Promise<T>): Promise<T> =>
        fn({ query: runSql })
    ),
  };
});

import { resetServerEnvCacheForTests } from '../config/env';
import {
  buildAdmissionFolderPath,
  buildStudentVaultFolderPath,
  signCloudinaryUpload,
  validateUploadPolicy,
} from '../integrations/cloudinary';
import {
  authorizeAssetDownload,
  cleanupExpiredDraftsAndOrphanMedia,
  deleteMediaAsset,
  hashDraftToken,
  signAdmissionUploadToken,
  signUploadRequest,
  verifyMediaAccessToken,
} from '../modules/media/media.service';
import { approveAndEnrollAdmission, submitPublicAdmission } from '../modules/admissions/admissions.service';
import { buildZipArchive } from '../utils/zip';

describe('Document Management System (Phases 2–8)', () => {
  const baselineEnv = { ...process.env };

  beforeEach(() => {
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = 'demo-key';
    process.env.CLOUDINARY_API_SECRET = 'demo-secret-12345';
    process.env.CLOUDINARY_UPLOAD_FOLDER = 'sms-dev';
    process.env.CLOUDINARY_FOLDER_MODE = 'dynamic';
    process.env.AUTH_COOKIE_SECRET = 'test-cookie-secret-minimum-32-characters-long';
    resetServerEnvCacheForTests();

    mockState.dbQueries = [];
    mockState.draftTokenHash = hashDraftToken('valid-draft-token-123456');
    mockState.draftStatus = 'active';
    mockState.draftExpiresAt = new Date(Date.now() + 86_400_000);
    mockState.assetPurpose = 'admission_document';
    mockState.assetStatus = 'verified';
    mockState.assetDocumentType = 'birth_certificate';
    mockState.assetDraftId = mockState.draftId;
    mockState.assetPublicId = `${mockState.assetId}.pdf`;
    mockState.assetOwnerType = null;
    mockState.assetOwnerId = null;
    mockState.assetMetadata = { originalFileName: 'birth_certificate.pdf' };
    mockState.assetIsUnreferenced = true;
    mockState.assetIsUnreferencedAtCommit = true;
    mockState.teacherAssignedToSection = false;
    mockState.studentVaultDocVisibleToGuardian = true;
    mockState.admissionDocsForApproval = [];
    mockState.orphanCandidateRows = [];
  });

  afterEach(() => {
    process.env = { ...baselineEnv };
    resetServerEnvCacheForTests();
    vi.clearAllMocks();
  });

  it('builds sanitized PII-free Cloudinary admission and permanent student vault paths', () => {
    const admFolder = buildAdmissionFolderPath({
      schoolCode: 'SDICUSASA',
      academicSession: '2026-27',
      applicationReference: 'APP-2026-00042',
      documentType: 'birth_certificate',
    });
    expect(admFolder).toBe('sms-dev/schools/sdicusasa/admissions/2026-27/app-2026-00042/birth_certificate');

    const stuFolder = buildStudentVaultFolderPath({
      schoolCode: 'SDICUSASA',
      admissionNumber: 'ADM-2026-00099',
      academicSession: '2027-28',
      documentType: 'report_card',
    });
    expect(stuFolder).toBe('sms-dev/schools/sdicusasa/students/adm-2026-00099/2027-28/report_card');
  });

  it('supports both dynamic (asset_folder + .pdf public_id) and fixed (folder) upload signing without overwrite', async () => {
    const folderPath = 'sms-dev/schools/sdicusasa/admissions/2026-27/app-2026-00042/birth_certificate';

    const dynamicSigned = await signCloudinaryUpload({
      schoolCode: 'SDICUSASA',
      purpose: 'admission_document',
      assetId: mockState.assetId,
      ext: 'pdf',
      folderPath,
      folderMode: 'dynamic',
    });
    expect(dynamicSigned.formFields.asset_folder).toBe(folderPath);
    expect(dynamicSigned.formFields.folder).toBeUndefined();
    expect(dynamicSigned.formFields.public_id).toBe(`${mockState.assetId}.pdf`);
    expect(dynamicSigned.formFields.overwrite).toBe('false');
    expect(dynamicSigned.uploadUrl).toContain('/raw/upload');

    const fixedSigned = await signCloudinaryUpload({
      schoolCode: 'SDICUSASA',
      purpose: 'admission_document',
      assetId: mockState.assetId,
      ext: 'pdf',
      folderPath,
      folderMode: 'fixed',
    });
    expect(fixedSigned.formFields.folder).toBe(folderPath);
    expect(fixedSigned.formFields.asset_folder).toBeUndefined();
    expect(fixedSigned.fullPublicId).toBe(`${folderPath}/${mockState.assetId}.pdf`);
    expect(fixedSigned.formFields.overwrite).toBe('false');
  });

  it('rejects mismatched file extension / MIME spoofing', () => {
    expect(() =>
      validateUploadPolicy('admission_document', 'application/pdf', 1024, {
        fileName: 'payload.exe',
      })
    ).toThrow(/does not match declared MIME/i);
  });

  it('requires active draft authorization before signing admission uploads and prevents token-less attachment', async () => {
    await expect(
      signUploadRequest({
        actor: null,
        schoolId: mockState.schoolId,
        schoolCode: 'SDICUSASA',
        purpose: 'admission_document',
        fileName: 'birth_cert.pdf',
        mimeType: 'application/pdf',
        bytes: 2048,
        documentType: 'birth_certificate',
        clientIp: '127.0.0.1',
        requestId: 'req-1',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });

    const validSigned = await signUploadRequest({
      actor: null,
      schoolId: mockState.schoolId,
      schoolCode: 'SDICUSASA',
      purpose: 'admission_document',
      fileName: 'birth_cert.pdf',
      mimeType: 'application/pdf',
      bytes: 2048,
      documentType: 'birth_certificate',
      draftId: mockState.draftId,
      draftToken: 'valid-draft-token-123456',
      clientIp: '127.0.0.1',
      requestId: 'req-2',
    });
    expect(validSigned.folder).toBe('sms-dev/schools/sdicusasa/admissions/2026-27/app-2026-00042/birth_certificate');
    expect(validSigned.uploadToken).toBeTruthy();

    // Token omission MUST be rejected (no optional bypass)
    await expect(
      submitPublicAdmission({
        draftId: mockState.draftId,
        draftToken: 'valid-draft-token-123456',
        applyingForClass: 'Class 1',
        studentFirstName: 'Aarav',
        studentLastName: 'Sharma',
        dateOfBirth: '2019-05-10',
        gender: 'male',
        parentName: 'Rajesh Sharma',
        parentRelationship: 'father',
        email: 'rajesh@example.com',
        phone: '9876543210',
        addressLine1: 'Village Usasa',
        city: 'Ballia',
        state: 'Uttar Pradesh',
        pincode: '277124',
        documentAssetIds: [mockState.assetId],
        documentUploadTokens: {},
        clientIp: '127.0.0.1',
        requestId: 'req-3',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });
  });

  it('rejects cross-draft asset hijacking and missing mandatory documents on submission', async () => {
    const tokenForBirthCert = signAdmissionUploadToken({
      assetId: mockState.assetId,
      schoolId: mockState.schoolId,
      publicId: mockState.assetPublicId,
      documentType: 'birth_certificate',
      draftId: mockState.draftId,
      academicSessionId: mockState.sessionId,
    });

    // Missing student_photo mandatory requirement
    await expect(
      submitPublicAdmission({
        draftId: mockState.draftId,
        draftToken: 'valid-draft-token-123456',
        applyingForClass: 'Class 1',
        studentFirstName: 'Aarav',
        studentLastName: 'Sharma',
        dateOfBirth: '2019-05-10',
        gender: 'male',
        parentName: 'Rajesh Sharma',
        parentRelationship: 'father',
        email: 'rajesh@example.com',
        phone: '9876543210',
        addressLine1: 'Village Usasa',
        city: 'Ballia',
        state: 'Uttar Pradesh',
        pincode: '277124',
        documents: [
          {
            mediaAssetId: mockState.assetId,
            documentType: 'birth_certificate',
            uploadToken: tokenForBirthCert,
          },
        ],
        clientIp: '127.0.0.1',
        requestId: 'req-missing-photo',
      })
    ).rejects.toMatchObject({ httpStatus: 422 });

    // Cross-draft hijacking attempt fails with 403
    mockState.assetDraftId = '99999999-9999-9999-9999-999999999999';
    await expect(
      submitPublicAdmission({
        draftId: mockState.draftId,
        draftToken: 'valid-draft-token-123456',
        applyingForClass: 'Class 1',
        studentFirstName: 'Aarav',
        studentLastName: 'Sharma',
        dateOfBirth: '2019-05-10',
        gender: 'male',
        parentName: 'Rajesh Sharma',
        parentRelationship: 'father',
        email: 'rajesh@example.com',
        phone: '9876543210',
        addressLine1: 'Village Usasa',
        city: 'Ballia',
        state: 'Uttar Pradesh',
        pincode: '277124',
        documents: [
          {
            mediaAssetId: mockState.assetId,
            documentType: 'birth_certificate',
            uploadToken: tokenForBirthCert,
          },
        ],
        clientIp: '127.0.0.1',
        requestId: 'req-cross-draft',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });
  });

  it('blocks admission approval when mandatory documents are pending or rejected', async () => {
    mockState.admissionDocsForApproval = [
      {
        id: 'doc-1',
        document_type: 'birth_certificate',
        verification_status: 'verified',
        media_asset_id: mockState.assetId,
      },
      {
        id: 'doc-2',
        document_type: 'student_photo',
        verification_status: 'pending',
        media_asset_id: mockState.assetId2,
      },
    ];

    const adminActor = {
      userId: 'admin-1',
      schoolId: mockState.schoolId,
      schoolCode: 'SDICUSASA',
      email: 'admin@gmail.com',
      fullName: 'Admin',
      activeRole: 'owner',
      availableRoles: ['owner'],
      permissions: new Set(['*']),
      sessionId: 'sess-1',
      mustChangePassword: false,
      teacherId: null,
      studentId: null,
      guardianId: null,
      linkedStudentIds: new Set<string>(),
      linkedStudentScopes: new Map<string, string>(),
    };

    await expect(
      approveAndEnrollAdmission({
        actor: adminActor,
        admissionId: 'adm-1',
        idempotencyKey: 'idem-adm-approve-blocked',
        requestId: 'req-approve-blocked',
      })
    ).rejects.toMatchObject({ httpStatus: 422 });
  });

  it('enforces resource-level private media access and expiring stream tokens', async () => {
    mockState.assetPurpose = 'homework_submission';
    mockState.teacherAssignedToSection = false;

    const unassignedTeacher = {
      userId: 'teach-unassigned',
      schoolId: mockState.schoolId,
      schoolCode: 'SDICUSASA',
      email: 't@gmail.com',
      fullName: 'Teacher',
      activeRole: 'teacher',
      availableRoles: ['teacher'],
      permissions: new Set(['attendance.mark']),
      sessionId: 'sess-t',
      mustChangePassword: false,
      teacherId: 'teacher-1',
      studentId: null,
      guardianId: null,
      linkedStudentIds: new Set<string>(),
      linkedStudentScopes: new Map<string, string>(),
    };

    await expect(
      authorizeAssetDownload({ actor: unassignedTeacher, assetId: mockState.assetId })
    ).rejects.toMatchObject({ httpStatus: 403 });

    // Restricted guardian ('fees_only') denied access to confidential student_document vault record
    mockState.assetPurpose = 'student_document';
    const feesOnlyGuardian = {
      ...unassignedTeacher,
      userId: 'guard-1',
      activeRole: 'guardian',
      availableRoles: ['guardian'],
      permissions: new Set(['fees.read']),
      teacherId: null,
      guardianId: 'g-1',
      linkedStudentIds: new Set(['stu-1']),
      linkedStudentScopes: new Map([['stu-1', 'fees_only']]),
    };

    await expect(
      authorizeAssetDownload({ actor: feesOnlyGuardian, assetId: mockState.assetId })
    ).rejects.toMatchObject({ httpStatus: 403 });

    // Full guardian succeeds and gets expiring proxy URL
    const fullGuardian = {
      ...feesOnlyGuardian,
      linkedStudentScopes: new Map([['stu-1', 'full']]),
    };
    const access = await authorizeAssetDownload({ actor: fullGuardian, assetId: mockState.assetId });
    expect(access.url).toContain(`/api/v1/media/${mockState.assetId}/access?mode=stream`);
    const urlObj = new URL(`http://localhost${access.url}`);
    const streamToken = urlObj.searchParams.get('token')!;

    expect(
      verifyMediaAccessToken(streamToken, {
        assetId: mockState.assetId,
        schoolId: mockState.schoolId,
        download: false,
      })
    ).toMatchObject({ subjectKey: 'guard-1' });

    // Tampered/expired stream token fails closed
    const parts = streamToken.split('.');
    const expiredToken = `${parts[0]}.${Math.floor(Date.now() / 1000) - 60}.${parts[2]}`;
    expect(() =>
      verifyMediaAccessToken(expiredToken, {
        assetId: mockState.assetId,
        schoolId: mockState.schoolId,
        download: false,
      })
    ).toThrow(/expired/i);
  });

  it('produces valid PKZIP buffers and supports safe orphan cleanup dry-run', async () => {
    const zipBuf = buildZipArchive([
      { name: 'APP-2026-00042/01_birth_certificate_v1.pdf', data: Buffer.from('%PDF-1.4\n%test', 'utf8') },
    ]);
    // Local header PK\x03\x04 and End of Central Directory PK\x05\x06
    expect(zipBuf.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    expect(zipBuf.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]))).toBe(true);

    mockState.orphanCandidateRows = [
      {
        id: 'orphan-1',
        school_id: mockState.schoolId,
        public_id: 'orphan-1.pdf',
        resource_type: 'raw',
        delivery_mode: 'authenticated',
        purpose: 'admission_document',
        status: 'pending',
      },
    ];
    const dryRes = await cleanupExpiredDraftsAndOrphanMedia({ dryRun: true });
    expect(dryRes.orphanCandidatesFound).toBe(1);
    expect(dryRes.cleanedCount).toBe(0);
    expect(mockState.cloudinaryDestroy).not.toHaveBeenCalled();

    const liveRes = await cleanupExpiredDraftsAndOrphanMedia({ dryRun: false });
    expect(liveRes.cleanedCount).toBe(1);
    expect(mockState.cloudinaryDestroy).toHaveBeenCalledTimes(1);
  });

  it('RC-04: deletes pending unfinalized Cloudinary assets cleanly, blocks concurrent active deletion claims, and rechecks references at commit', async () => {
    const admin = {
      userId: 'admin-1',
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
    };

    // Pending asset still triggers Cloudinary destroy rather than leaking provider objects
    mockState.assetStatus = 'pending';
    mockState.assetMetadata = { originalFileName: 'abandoned.pdf' };
    mockState.cloudinaryDestroy.mockResolvedValueOnce({ result: 'not found' });
    const pendingDeleteRes = await deleteMediaAsset({
      actor: admin,
      assetId: mockState.assetId,
      requestId: 'req-del-pending',
    });
    expect(pendingDeleteRes).toEqual({ deleted: true, id: mockState.assetId });
    expect(mockState.cloudinaryDestroy).toHaveBeenCalledTimes(1);

    // Concurrent active deletion claim within 15 minutes fails closed with 409
    mockState.assetStatus = 'quarantined';
    mockState.assetMetadata = {
      deletionClaim: { status: 'claimed', claimedAt: new Date().toISOString() },
    };
    await expect(
      deleteMediaAsset({ actor: admin, assetId: mockState.assetId, requestId: 'req-del-race' })
    ).rejects.toMatchObject({ httpStatus: 409 });

    // Reference attached right before final commit fails closed with 409 instead of deleting active record
    mockState.assetMetadata = {};
    mockState.assetStatus = 'verified';
    mockState.assetIsUnreferencedAtCommit = false;
    await expect(
      deleteMediaAsset({ actor: admin, assetId: mockState.assetId, requestId: 'req-del-ref-race' })
    ).rejects.toMatchObject({ httpStatus: 409 });
  });
});
