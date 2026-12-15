import crypto from 'node:crypto';
import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor, generateStrongTempPassword, hashToken, resolveDefaultSchool } from '../../auth/auth.service';
import { requirePermission } from '../../auth/guards';
import {
  assertAuthRuntimeConfigured,
  getServerEnv,
  isSupabaseAuthConfigured,
} from '../../config/env';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  dbQuery,
  enqueueOutboxEvent,
  enforceRateLimit,
  withTransaction,
  writeAuditLog,
} from '../../db/pool';
import { buildAdmissionFolderPath } from '../../integrations/cloudinary';
import { createSupabaseAdminClient } from '../../integrations/supabase';
import { DomainError } from '../../observability/http';
import { buildZipArchive } from '../../utils/zip';
import { extractSessionStartYear, resolveSessionYearCode } from '../academics/session-year';
import {
  fetchAuthorizedMediaBufferForActor,
  hashDraftToken,
  signAdmissionUploadToken,
  verifyAdmissionUploadToken,
  verifyDraftTokenMatch,
} from '../media/media.service';
import { generateInitialEnrollmentFeesTx } from '../finance/finance.service';
import { assertSectionCapacityAvailable } from '../promotion/promotion.service';

export interface DocumentRequirementRule {
  id?: string;
  documentType: string;
  displayLabel: string;
  description: string | null;
  isRequired: boolean;
  isActive: boolean;
  minClassOrder: number | null;
  maxClassOrder: number | null;
  allowedMimeTypes: string[];
  maxBytes: number;
  displayOrder: number;
}

const FALLBACK_ADMISSION_REQUIREMENTS: DocumentRequirementRule[] = [
  {
    documentType: 'birth_certificate',
    displayLabel: 'Birth Certificate',
    description: 'Official municipality or hospital birth certificate',
    isRequired: true,
    isActive: true,
    minClassOrder: null,
    maxClassOrder: null,
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 5 * 1024 * 1024,
    displayOrder: 10,
  },
  {
    documentType: 'student_photo',
    displayLabel: 'Student Passport Photograph',
    description: 'Recent clear colour photograph of the applicant',
    isRequired: true,
    isActive: true,
    minClassOrder: null,
    maxClassOrder: null,
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 3 * 1024 * 1024,
    displayOrder: 20,
  },
  {
    documentType: 'previous_marksheet',
    displayLabel: 'Previous Class Marksheet',
    description: 'Latest report card or marksheet if applicable',
    isRequired: false,
    isActive: true,
    minClassOrder: null,
    maxClassOrder: null,
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 5 * 1024 * 1024,
    displayOrder: 30,
  },
  {
    documentType: 'transfer_certificate',
    displayLabel: 'Transfer Certificate (TC)',
    description: 'Original TC from previous recognized school',
    isRequired: false,
    isActive: true,
    minClassOrder: null,
    maxClassOrder: null,
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 5 * 1024 * 1024,
    displayOrder: 40,
  },
  {
    documentType: 'aadhaar_card',
    displayLabel: 'Student / Parent Aadhaar Card',
    description: 'Identity verification document',
    isRequired: false,
    isActive: true,
    minClassOrder: null,
    maxClassOrder: null,
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 5 * 1024 * 1024,
    displayOrder: 50,
  },
  {
    documentType: 'supporting_document',
    displayLabel: 'Other Supporting Document',
    description: 'Additional school-approved verification record',
    isRequired: false,
    isActive: true,
    minClassOrder: null,
    maxClassOrder: null,
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 5 * 1024 * 1024,
    displayOrder: 60,
  },
];

async function querySchoolDocumentRequirements(
  schoolId: string,
  scope: 'admission' | 'student_vault' = 'admission',
  queryRunner?: { query: typeof dbQuery }
): Promise<DocumentRequirementRule[]> {
  const exec = queryRunner ? queryRunner.query.bind(queryRunner) : dbQuery;
  const res = await exec<{
    id: string;
    document_type: string;
    display_label: string;
    description: string | null;
    is_required: boolean;
    is_active: boolean;
    min_class_order: number | null;
    max_class_order: number | null;
    allowed_mime_types: string[] | null;
    max_bytes: number | string;
    display_order: number;
  }>(
    `SELECT id, document_type, display_label, description, is_required, is_active,
            min_class_order, max_class_order, allowed_mime_types, max_bytes, display_order
     FROM public.document_requirements
     WHERE school_id = $1 AND scope = $2
     ORDER BY display_order ASC, document_type ASC`,
    [schoolId, scope]
  );

  if (res.rows.length === 0 && scope === 'admission') {
    return FALLBACK_ADMISSION_REQUIREMENTS;
  }

  return res.rows.map((r) => ({
    id: r.id,
    documentType: r.document_type,
    displayLabel: r.display_label,
    description: r.description,
    isRequired: Boolean(r.is_required),
    isActive: Boolean(r.is_active),
    minClassOrder: r.min_class_order,
    maxClassOrder: r.max_class_order,
    allowedMimeTypes: Array.isArray(r.allowed_mime_types)
      ? r.allowed_mime_types
      : ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: Number(r.max_bytes || 5 * 1024 * 1024),
    displayOrder: Number(r.display_order || 100),
  }));
}

function getRequiredDocumentRulesForClass(
  rules: DocumentRequirementRule[],
  classOrder: number | null
): DocumentRequirementRule[] {
  return rules.filter((r) => {
    if (!r.isActive || !r.isRequired) return false;
    if (classOrder !== null) {
      if (r.minClassOrder !== null && classOrder < r.minClassOrder) return false;
      if (r.maxClassOrder !== null && classOrder > r.maxClassOrder) return false;
    }
    return true;
  });
}

export async function listDocumentRequirements(params: {
  schoolCode?: string;
  schoolId?: string;
  scope?: 'admission' | 'student_vault';
  includeInactive?: boolean;
}) {
  const schoolId = params.schoolId || (await resolveDefaultSchool(params.schoolCode)).id;
  const all = await querySchoolDocumentRequirements(schoolId, params.scope ?? 'admission');
  return params.includeInactive ? all : all.filter((r) => r.isActive);
}

export async function updateDocumentRequirements(params: {
  actor: AuthenticatedActor;
  scope: 'admission' | 'student_vault';
  requirements: Array<{
    documentType: string;
    displayLabel: string;
    description?: string | null;
    isRequired: boolean;
    isActive: boolean;
    maxBytes?: number;
    displayOrder?: number;
  }>;
  requestId: string;
}) {
  requirePermission(params.actor, 'admissions.manage');
  return withTransaction(async (client) => {
    for (const [index, item] of params.requirements.entries()) {
      await client.query(
        `INSERT INTO public.document_requirements (
           school_id, scope, document_type, display_label, description,
           is_required, is_active, max_bytes, display_order, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
         ON CONFLICT (school_id, scope, document_type)
         DO UPDATE SET
           display_label = EXCLUDED.display_label,
           description = EXCLUDED.description,
           is_required = EXCLUDED.is_required,
           is_active = EXCLUDED.is_active,
           max_bytes = EXCLUDED.max_bytes,
           display_order = EXCLUDED.display_order,
           updated_at = now()`,
        [
          params.actor.schoolId,
          params.scope,
          item.documentType.trim().toLowerCase(),
          item.displayLabel.trim(),
          item.description?.trim() || null,
          item.isRequired,
          item.isActive,
          item.maxBytes ?? 5 * 1024 * 1024,
          item.displayOrder ?? (index + 1) * 10,
        ]
      );
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'document_requirements.update',
      resourceType: 'document_requirements',
      resourceId: params.scope,
      requestId: params.requestId,
      changes: { count: params.requirements.length, scope: params.scope },
    });

    return querySchoolDocumentRequirements(params.actor.schoolId, params.scope, client);
  });
}

export async function createAdmissionDraft(params: {
  schoolCode?: string;
  academicSessionId?: string;
  academicSession?: string;
  clientIp: string;
  requestId: string;
}) {
  const school = await resolveDefaultSchool(params.schoolCode);
  await enforceRateLimit(`admission:draft:${school.id}:${params.clientIp}`, 20, 900);

  const ttlDays = getServerEnv().ADMISSION_DRAFT_TTL_DAYS;
  const rawToken = crypto.randomBytes(24).toString('base64url');
  const tokenHash = hashDraftToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);

  return withTransaction(async (client) => {
    const sessRes = await client.query<{ id: string; name: string }>(
      params.academicSessionId
        ? `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND id = $2 AND status IN ('active', 'draft') LIMIT 1`
        : params.academicSession
          ? `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND name = $2 AND status IN ('active', 'draft') LIMIT 1`
          : `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
      params.academicSessionId
        ? [school.id, params.academicSessionId]
        : params.academicSession
          ? [school.id, params.academicSession]
          : [school.id]
    );
    const session = sessRes.rows[0];
    if (!session) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Target academic session is not accepting draft applications.',
        httpStatus: 400,
      });
    }

    const appYear = extractSessionStartYear(session.name);
    const appNoRes = await client.query<{ app_no: string }>(
      `SELECT public.app_next_sequence_number($1, 'admission', $2) AS app_no`,
      [school.id, `APP-${appYear}-`]
    );
    const applicationNumber = appNoRes.rows[0]!.app_no;
    const folderPath = buildAdmissionFolderPath({
      schoolCode: school.code,
      academicSession: session.name,
      applicationReference: applicationNumber,
    });

    const insertRes = await client.query<{ id: string; expires_at: Date }>(
      `INSERT INTO public.admission_drafts (
         school_id, academic_session_id, application_number, draft_token_hash,
         folder_path, form_snapshot_json, current_step, status, expires_at
       ) VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, 1, 'active', $6)
       RETURNING id, expires_at`,
      [school.id, session.id, applicationNumber, tokenHash, folderPath, expiresAt]
    );

    const reqs = await querySchoolDocumentRequirements(school.id, 'admission', client);
    return {
      draftId: insertRes.rows[0]!.id,
      draftToken: rawToken,
      applicationNumber,
      academicSessionId: session.id,
      academicSession: session.name,
      folderPath,
      expiresAt: insertRes.rows[0]!.expires_at,
      currentStep: 1,
      formSnapshot: {},
      documents: [],
      documentRequirements: reqs.filter((r) => r.isActive),
    };
  });
}

async function loadDraftUploadedDocuments(params: {
  schoolId: string;
  draftId: string;
  academicSessionId: string;
}) {
  const docsRes = await dbQuery<{
    id: string;
    public_id: string;
    document_type: string | null;
    resource_type: string;
    format: string | null;
    bytes: number | null;
    created_at: Date;
    file_name: string | null;
  }>(
    `SELECT id, public_id, document_type, resource_type, format, bytes, created_at,
            metadata->>'originalFileName' AS file_name
     FROM public.media_assets
     WHERE school_id = $1
       AND application_draft_id = $2
       AND status = 'verified'
     ORDER BY created_at ASC`,
    [params.schoolId, params.draftId]
  );

  // Keep latest upload per specific category alongside any multiple supporting_document uploads
  const byKey = new Map<string, (typeof docsRes.rows)[number]>();
  for (const row of docsRes.rows) {
    const docType = row.document_type || 'supporting_document';
    const mapKey = docType === 'supporting_document' ? `supporting:${row.id}` : docType;
    byKey.set(mapKey, row);
  }

  return Array.from(byKey.values()).map((row) => {
    const documentType = row.document_type || 'supporting_document';
    const uploadToken = signAdmissionUploadToken({
      assetId: row.id,
      schoolId: params.schoolId,
      publicId: row.public_id,
      documentType,
      draftId: params.draftId,
      academicSessionId: params.academicSessionId,
      ttlSeconds: 3600,
    });
    return {
      mediaAssetId: row.id,
      documentType,
      fileName: row.file_name || `${documentType}.${row.format || 'bin'}`,
      resourceType: row.resource_type,
      format: row.format,
      bytes: row.bytes ? Number(row.bytes) : null,
      uploadedAt: row.created_at,
      uploadToken,
    };
  });
}

export async function getAdmissionDraft(params: {
  draftId: string;
  draftToken: string;
  schoolCode?: string;
}) {
  const school = await resolveDefaultSchool(params.schoolCode);
  const res = await dbQuery<{
    id: string;
    school_id: string;
    academic_session_id: string;
    session_name: string;
    application_number: string;
    draft_token_hash: string;
    folder_path: string;
    form_snapshot_json: Record<string, unknown>;
    current_step: number;
    status: string;
    submitted_admission_id: string | null;
    expires_at: Date;
  }>(
    `SELECT d.id, d.school_id, d.academic_session_id, s.name AS session_name,
            d.application_number, d.draft_token_hash, d.folder_path,
            d.form_snapshot_json, d.current_step, d.status, d.submitted_admission_id, d.expires_at
     FROM public.admission_drafts d
     JOIN public.academic_sessions s ON s.id = d.academic_session_id
     WHERE d.id = $1 AND d.school_id = $2
     LIMIT 1`,
    [params.draftId, school.id]
  );

  const draft = res.rows[0];
  if (!draft || !verifyDraftTokenMatch(params.draftToken, draft.draft_token_hash)) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Draft authorization is invalid or could not be verified.',
      httpStatus: 403,
    });
  }

  if (draft.status !== 'active' || new Date(draft.expires_at).getTime() <= Date.now()) {
    if (draft.status === 'active') {
      await dbQuery(`UPDATE public.admission_drafts SET status = 'expired', updated_at = now() WHERE id = $1`, [
        draft.id,
      ]).catch(() => undefined);
    }
    throw new DomainError({
      code: ERROR_CODES.SESSION_EXPIRED,
      message: 'This admission draft has expired or was already submitted.',
      httpStatus: 401,
    });
  }

  const [documents, reqs] = await Promise.all([
    loadDraftUploadedDocuments({
      schoolId: school.id,
      draftId: draft.id,
      academicSessionId: draft.academic_session_id,
    }),
    querySchoolDocumentRequirements(school.id, 'admission'),
  ]);

  return {
    draftId: draft.id,
    applicationNumber: draft.application_number,
    academicSessionId: draft.academic_session_id,
    academicSession: draft.session_name,
    folderPath: draft.folder_path,
    currentStep: draft.current_step,
    expiresAt: draft.expires_at,
    formSnapshot: draft.form_snapshot_json || {},
    documents,
    documentRequirements: reqs.filter((r) => r.isActive),
  };
}

export async function updateAdmissionDraft(params: {
  draftId: string;
  draftToken: string;
  schoolCode?: string;
  currentStep?: number;
  formSnapshot?: Record<string, unknown>;
}) {
  const school = await resolveDefaultSchool(params.schoolCode);
  return withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      draft_token_hash: string;
      status: string;
      expires_at: Date;
      form_snapshot_json: Record<string, unknown>;
      current_step: number;
    }>(
      `SELECT id, draft_token_hash, status, expires_at, form_snapshot_json, current_step
       FROM public.admission_drafts
       WHERE id = $1 AND school_id = $2
       FOR UPDATE`,
      [params.draftId, school.id]
    );
    const draft = res.rows[0];
    if (!draft || !verifyDraftTokenMatch(params.draftToken, draft.draft_token_hash)) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Draft authorization is invalid.',
        httpStatus: 403,
      });
    }
    if (draft.status !== 'active' || new Date(draft.expires_at).getTime() <= Date.now()) {
      throw new DomainError({
        code: ERROR_CODES.SESSION_EXPIRED,
        message: 'Admission draft has expired or was already submitted.',
        httpStatus: 401,
      });
    }

    const sanitizedSnapshot = {
      ...(draft.form_snapshot_json || {}),
      ...(params.formSnapshot || {}),
    };
    delete sanitizedSnapshot.aadhaarNumber;

    const upd = await client.query<{ current_step: number; last_activity_at: Date }>(
      `UPDATE public.admission_drafts
       SET current_step = COALESCE($2, current_step),
           form_snapshot_json = $3::jsonb,
           last_activity_at = now(),
           updated_at = now()
       WHERE id = $1
       RETURNING current_step, last_activity_at`,
      [draft.id, params.currentStep ?? null, JSON.stringify(sanitizedSnapshot)]
    );

    return {
      draftId: draft.id,
      currentStep: upd.rows[0]!.current_step,
      lastActivityAt: upd.rows[0]!.last_activity_at,
    };
  });
}

export interface AdmissionDocSubmissionItem {
  mediaAssetId: string;
  documentType: string;
  uploadToken: string;
}

export interface SubmitAdmissionParams {
  schoolCode?: string;
  draftId?: string;
  draftToken?: string;
  academicSession?: string;
  applyingForClass: string;
  stream?: string;
  studentFirstName: string;
  studentMiddleName?: string;
  studentLastName: string;
  dateOfBirth: string;
  gender: 'male' | 'female' | 'other';
  nationality?: string;
  bloodGroup?: string;
  parentName: string;
  parentRelationship: string;
  email: string;
  phone: string;
  alternatePhone?: string;
  occupation?: string;
  emergencyContact?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  pincode: string;
  previousSchool?: string;
  previousClass?: string;
  previousClassMarks?: string;
  previousBoard?: string;
  transferCertificateNumber?: string;
  notes?: string;
  documents?: AdmissionDocSubmissionItem[];
  documentAssetIds?: string[];
  documentUploadTokens?: Record<string, string>;
  clientIp: string;
  requestId: string;
}

export async function submitPublicAdmission(params: SubmitAdmissionParams) {
  const school = await resolveDefaultSchool(params.schoolCode);
  await enforceRateLimit(`admission:submit:${school.id}:${params.clientIp}`, 10, 900);

  const trackingToken = crypto.randomBytes(24).toString('base64url');
  const tokenHash = hashToken(trackingToken);

  // Normalize submitted document descriptors without silently flattening document types
  const normalizedDocs: Array<{ mediaAssetId: string; documentType?: string; uploadToken?: string }> = [];
  const seenAssetIds = new Set<string>();
  if (Array.isArray(params.documents) && params.documents.length > 0) {
    for (const item of params.documents) {
      if (seenAssetIds.has(item.mediaAssetId)) continue;
      seenAssetIds.add(item.mediaAssetId);
      normalizedDocs.push({
        mediaAssetId: item.mediaAssetId,
        documentType: item.documentType.trim().toLowerCase(),
        uploadToken: item.uploadToken,
      });
    }
  } else if (Array.isArray(params.documentAssetIds) && params.documentAssetIds.length > 0) {
    for (const assetId of params.documentAssetIds) {
      if (seenAssetIds.has(assetId)) continue;
      seenAssetIds.add(assetId);
      normalizedDocs.push({
        mediaAssetId: assetId,
        uploadToken: params.documentUploadTokens?.[assetId],
      });
    }
  }

  const result = await withTransaction(async (client) => {
    let lockedDraft: {
      id: string;
      academic_session_id: string;
      session_name: string;
      application_number: string;
      folder_path: string;
    } | null = null;

    if (params.draftId) {
      const draftRes = await client.query<{
        id: string;
        academic_session_id: string;
        session_name: string;
        application_number: string;
        draft_token_hash: string;
        folder_path: string;
        status: string;
        submitted_admission_id: string | null;
        expires_at: Date;
      }>(
        `SELECT d.id, d.academic_session_id, s.name AS session_name, d.application_number,
                d.draft_token_hash, d.folder_path, d.status, d.submitted_admission_id, d.expires_at
         FROM public.admission_drafts d
         JOIN public.academic_sessions s ON s.id = d.academic_session_id
         WHERE d.id = $1 AND d.school_id = $2
         FOR UPDATE OF d`,
        [params.draftId, school.id]
      );
      const draft = draftRes.rows[0];
      if (!draft || !verifyDraftTokenMatch(params.draftToken, draft.draft_token_hash)) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Application draft authorization token is missing or invalid.',
          httpStatus: 403,
        });
      }
      if (draft.status !== 'active' || draft.submitted_admission_id) {
        throw new DomainError({
          code: ERROR_CODES.VERSION_CONFLICT,
          message: 'This application draft has already been submitted or closed.',
          httpStatus: 409,
        });
      }
      if (new Date(draft.expires_at).getTime() <= Date.now()) {
        await client.query(`UPDATE public.admission_drafts SET status = 'expired', updated_at = now() WHERE id = $1`, [
          draft.id,
        ]);
        throw new DomainError({
          code: ERROR_CODES.SESSION_EXPIRED,
          message: 'Your admission draft has expired. Please start a fresh draft.',
          httpStatus: 401,
        });
      }
      lockedDraft = {
        id: draft.id,
        academic_session_id: draft.academic_session_id,
        session_name: draft.session_name,
        application_number: draft.application_number,
        folder_path: draft.folder_path,
      };
    }

    if (normalizedDocs.length > 0 && !lockedDraft) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Uploaded documents require an authorized server application draft.',
        httpStatus: 403,
      });
    }

    const sessRes = lockedDraft
      ? { rows: [{ id: lockedDraft.academic_session_id, name: lockedDraft.session_name }] }
      : await client.query<{ id: string; name: string }>(
          params.academicSession
            ? `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND name = $2 AND status IN ('active', 'draft') LIMIT 1`
            : `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
          params.academicSession ? [school.id, params.academicSession] : [school.id]
        );
    const session = sessRes.rows[0];
    if (!session) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Target academic session is not accepting applications.',
        httpStatus: 400,
      });
    }

    const offRes = await client.query<{ id: string; class_order: number | null }>(
      `SELECT co.id, c.display_order AS class_order
       FROM public.class_offerings co
       JOIN public.classes c ON c.id = co.class_id
       LEFT JOIN public.streams st ON st.id = co.stream_id
       WHERE co.school_id = $1
         AND co.academic_session_id = $2
         AND co.status = 'active'
         AND (lower(c.name) = lower($3) OR lower(c.code) = lower($3))
       ORDER BY
         CASE
           WHEN $4::text IS NOT NULL AND lower(COALESCE(st.name, 'General')) = lower($4::text) THEN 0
           ELSE 1
         END ASC,
         co.created_at ASC
       LIMIT 1`,
      [school.id, session.id, params.applyingForClass, params.stream ?? null]
    );
    const targetClassOrder = offRes.rows[0]?.class_order ?? null;

    // Validate all attached assets & tokens first before creating permanent admission record
    const rules = await querySchoolDocumentRequirements(school.id, 'admission', client);
    const ruleByType = new Map(rules.map((r) => [r.documentType, r]));
    const requiredRules = getRequiredDocumentRulesForClass(rules, targetClassOrder);

    const verifiedAttachments: Array<{
      assetId: string;
      documentType: string;
      isRequired: boolean;
    }> = [];
    const attachedTypes = new Set<string>();

    for (const docInput of normalizedDocs) {
      const assetCheck = await client.query<{
        id: string;
        school_id: string;
        public_id: string;
        document_type: string | null;
        application_draft_id: string | null;
      }>(
        `SELECT m.id, m.school_id, m.public_id, m.document_type, m.application_draft_id
         FROM public.media_assets m
         WHERE m.id = $1
           AND m.school_id = $2
           AND m.purpose = 'admission_document'
           AND m.status = 'verified'
           AND NOT EXISTS (
             SELECT 1 FROM public.admission_documents ad WHERE ad.media_asset_id = m.id
           )
         FOR UPDATE OF m
         LIMIT 1`,
        [docInput.mediaAssetId, school.id]
      );
      const verifiedAsset = assetCheck.rows[0];
      if (!verifiedAsset) {
        throw new DomainError({
          code: ERROR_CODES.UPLOAD_REJECTED,
          message: 'One or more admission documents could not be verified or were already attached.',
          httpStatus: 422,
        });
      }

      if (lockedDraft && verifiedAsset.application_draft_id !== lockedDraft.id) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Cross-application document attachment rejected: asset does not belong to this draft.',
          httpStatus: 403,
        });
      }

      const resolvedDocType = (docInput.documentType || verifiedAsset.document_type || '').trim().toLowerCase();
      if (!resolvedDocType) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: 'Document type metadata is required for every attached admission file.',
          httpStatus: 422,
        });
      }
      if (verifiedAsset.document_type && verifiedAsset.document_type !== resolvedDocType) {
        throw new DomainError({
          code: ERROR_CODES.UPLOAD_REJECTED,
          message: `Document type mismatch (${resolvedDocType} vs signed ${verifiedAsset.document_type}).`,
          httpStatus: 422,
        });
      }

      // Never allow attachment when the signed upload authorization token is omitted or mismatched
      verifyAdmissionUploadToken(docInput.uploadToken, {
        assetId: verifiedAsset.id,
        schoolId: verifiedAsset.school_id,
        publicId: verifiedAsset.public_id,
        documentType: resolvedDocType,
        draftId: verifiedAsset.application_draft_id ?? lockedDraft?.id ?? null,
        academicSessionId: session.id,
      });

      attachedTypes.add(resolvedDocType);
      const matchedRule = ruleByType.get(resolvedDocType);
      verifiedAttachments.push({
        assetId: verifiedAsset.id,
        documentType: resolvedDocType,
        isRequired: matchedRule ? matchedRule.isRequired : false,
      });
    }

    const missingRequired = requiredRules.filter((r) => !attachedTypes.has(r.documentType));
    if (missingRequired.length > 0) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Missing required admission document(s): ${missingRequired.map((r) => r.displayLabel).join(', ')}.`,
        httpStatus: 422,
      });
    }

    let applicationNumber = lockedDraft?.application_number;
    if (!applicationNumber) {
      const appYear = extractSessionStartYear(session.name);
      const appNoRes = await client.query<{ app_no: string }>(
        `SELECT public.app_next_sequence_number($1, 'admission', $2) AS app_no`,
        [school.id, `APP-${appYear}-`]
      );
      applicationNumber = appNoRes.rows[0]!.app_no;
    }

    const folderPath =
      lockedDraft?.folder_path ||
      buildAdmissionFolderPath({
        schoolCode: school.code,
        academicSession: session.name,
        applicationReference: applicationNumber,
      });

    const admRes = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO public.admissions (
         school_id, application_number, draft_id, folder_path, status_lookup_token_hash,
         academic_session_id, class_offering_id,
         applying_for_class, stream, student_first_name, student_middle_name, student_last_name,
         date_of_birth, gender, nationality, blood_group, parent_name, parent_relationship,
         email, phone, alternate_phone, occupation, emergency_contact,
         address_line1, address_line2, city, state, pincode,
         previous_school, previous_class, previous_class_marks, previous_board,
         transfer_certificate_number, notes, status
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
         $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23,
         $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, 'received'
       ) RETURNING id, created_at`,
      [
        school.id,
        applicationNumber,
        lockedDraft?.id ?? null,
        folderPath,
        tokenHash,
        session.id,
        offRes.rows[0]?.id ?? null,
        params.applyingForClass,
        params.stream ?? null,
        params.studentFirstName,
        params.studentMiddleName ?? null,
        params.studentLastName,
        params.dateOfBirth,
        params.gender,
        params.nationality ?? 'Indian',
        params.bloodGroup ?? null,
        params.parentName,
        params.parentRelationship,
        params.email.toLowerCase(),
        params.phone,
        params.alternatePhone ?? null,
        params.occupation ?? null,
        params.emergencyContact ?? null,
        params.addressLine1,
        params.addressLine2 ?? null,
        params.city,
        params.state,
        params.pincode,
        params.previousSchool ?? null,
        params.previousClass ?? null,
        params.previousClassMarks ?? null,
        params.previousBoard ?? null,
        params.transferCertificateNumber ?? null,
        params.notes ?? null,
      ]
    );
    const admissionId = admRes.rows[0]!.id;

    for (const docItem of verifiedAttachments) {
      const insertedDoc = await client.query<{ id: string }>(
        `INSERT INTO public.admission_documents (
           school_id, admission_id, media_asset_id, document_type, verification_status,
           current_version_number, is_required
         ) VALUES ($1, $2, $3, $4, 'pending', 1, $5)
         RETURNING id`,
        [school.id, admissionId, docItem.assetId, docItem.documentType, docItem.isRequired]
      );
      await client.query(
        `INSERT INTO public.admission_document_versions (
           school_id, admission_document_id, version_number, media_asset_id,
           document_type, verification_status, uploaded_by_context, is_active
         ) VALUES ($1, $2, 1, $3, $4, 'pending', 'applicant', true)`,
        [school.id, insertedDoc.rows[0]!.id, docItem.assetId, docItem.documentType]
      );
      await client.query(
        `UPDATE public.media_assets
         SET owner_type = 'admission', owner_id = $2, updated_at = now()
         WHERE id = $1`,
        [docItem.assetId, admissionId]
      );
    }

    if (lockedDraft) {
      await client.query(
        `UPDATE public.admission_drafts
         SET status = 'submitted', submitted_admission_id = $2, updated_at = now()
         WHERE id = $1`,
        [lockedDraft.id, admissionId]
      );
    }

    await client.query(
      `INSERT INTO public.admission_status_history (school_id, admission_id, from_status, to_status, reason)
       VALUES ($1, $2, NULL, 'received', 'Submitted online application')`,
      [school.id, admissionId]
    );

    await writeAuditLog(client, {
      schoolId: school.id,
      operation: 'admission.submit',
      resourceType: 'admission',
      resourceId: admissionId,
      requestId: params.requestId,
      changes: {
        applicationNumber,
        draftId: lockedDraft?.id ?? null,
        documentTypes: verifiedAttachments.map((d) => d.documentType),
      },
    });

    await enqueueOutboxEvent(client, {
      schoolId: school.id,
      eventType: 'admission.received',
      eventKey: `admission.received:${admissionId}`,
      payload: { admissionId, applicationNumber },
    });

    return {
      id: admissionId,
      applicationNumber,
      folderPath,
      trackingToken,
      status: 'received',
      createdAt: admRes.rows[0]!.created_at,
    };
  });

  return result;
}

export async function lookupAdmissionStatus(params: {
  applicationNumber: string;
  trackingToken: string;
  clientIp: string;
  schoolCode?: string;
}) {
  const school = await resolveDefaultSchool(params.schoolCode);
  await enforceRateLimit(`admission:status:${school.id}:${params.clientIp}`, 15, 300);

  const tokenHash = hashToken(params.trackingToken.trim());
  const res = await dbQuery<{
    id: string;
    application_number: string;
    applying_for_class: string;
    student_first_name: string;
    student_last_name: string;
    status: string;
    admin_remarks: string | null;
    updated_at: Date;
    academic_session_id: string;
  }>(
    `SELECT id, application_number, applying_for_class, student_first_name, student_last_name,
            status, admin_remarks, updated_at, academic_session_id
     FROM public.admissions
     WHERE school_id = $1 AND application_number = $2 AND status_lookup_token_hash = $3
     LIMIT 1`,
    [school.id, params.applicationNumber.trim(), tokenHash]
  );

  const row = res.rows[0];
  if (!row) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Application record or tracking token could not be verified.',
      httpStatus: 404,
    });
  }

  const docsRes = await dbQuery<{
    id: string;
    media_asset_id: string;
    document_type: string;
    verification_status: string;
    reviewer_remarks: string | null;
    remarks: string | null;
    current_version_number: number;
    is_required: boolean;
    format: string | null;
    file_name: string | null;
  }>(
    `SELECT ad.id, ad.media_asset_id, ad.document_type, ad.verification_status,
            ad.reviewer_remarks, ad.remarks, ad.current_version_number, ad.is_required,
            ma.format, COALESCE(ma.metadata->>'originalFileName', ad.document_type || '.' || COALESCE(ma.format, 'bin')) AS file_name
     FROM public.admission_documents ad
     JOIN public.media_assets ma ON ma.id = ad.media_asset_id
     WHERE ad.school_id = $1 AND ad.admission_id = $2
     ORDER BY ad.created_at ASC`,
    [school.id, row.id]
  );

  const rules = await querySchoolDocumentRequirements(school.id, 'admission');

  return {
    application_number: row.application_number,
    applying_for_class: row.applying_for_class,
    student_first_name: row.student_first_name,
    student_last_name: row.student_last_name,
    status: row.status,
    admin_remarks: row.admin_remarks,
    updated_at: row.updated_at,
    documents: docsRes.rows,
    document_requirements: rules.filter((r) => r.isActive),
  };
}

export async function resubmitAdmissionDocuments(params: {
  schoolCode?: string;
  applicationNumber: string;
  trackingToken: string;
  documents: AdmissionDocSubmissionItem[];
  applicantRemarks?: string;
  clientIp: string;
  requestId: string;
}) {
  const school = await resolveDefaultSchool(params.schoolCode);
  await enforceRateLimit(`admission:resubmit:${school.id}:${params.clientIp}`, 12, 900);

  const tokenHash = hashToken(params.trackingToken.trim());

  return withTransaction(async (client) => {
    const admRes = await client.query<{
      id: string;
      application_number: string;
      academic_session_id: string;
      draft_id: string | null;
      status: string;
    }>(
      `SELECT id, application_number, academic_session_id, draft_id, status
       FROM public.admissions
       WHERE school_id = $1 AND application_number = $2 AND status_lookup_token_hash = $3
       FOR UPDATE`,
      [school.id, params.applicationNumber.trim(), tokenHash]
    );
    const adm = admRes.rows[0];
    if (!adm) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Application reference or tracking token could not be verified.',
        httpStatus: 403,
      });
    }
    if (!['received', 'under_review', 'correction_requested'].includes(adm.status)) {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: `Document updates are disabled because this application is '${adm.status}'.`,
        httpStatus: 409,
      });
    }

    const updatedDocTypes: string[] = [];
    for (const item of params.documents) {
      const normalizedType = item.documentType.trim().toLowerCase();
      const assetCheck = await client.query<{
        id: string;
        school_id: string;
        public_id: string;
        document_type: string | null;
        owner_type: string | null;
        owner_id: string | null;
        application_draft_id: string | null;
      }>(
        `SELECT m.id, m.school_id, m.public_id, m.document_type, m.owner_type, m.owner_id, m.application_draft_id
         FROM public.media_assets m
         WHERE m.id = $1
           AND m.school_id = $2
           AND m.purpose = 'admission_document'
           AND m.status = 'verified'
           AND NOT EXISTS (SELECT 1 FROM public.admission_documents ad WHERE ad.media_asset_id = m.id)
           AND NOT EXISTS (SELECT 1 FROM public.admission_document_versions adv WHERE adv.media_asset_id = m.id)
         FOR UPDATE OF m
         LIMIT 1`,
        [item.mediaAssetId, school.id]
      );
      const asset = assetCheck.rows[0];
      if (!asset) {
        throw new DomainError({
          code: ERROR_CODES.UPLOAD_REJECTED,
          message: 'Replacement document could not be verified or was already attached.',
          httpStatus: 422,
        });
      }
      if (
        (asset.owner_type === 'admission' && asset.owner_id !== adm.id) ||
        (asset.owner_type === 'admission_draft' && asset.owner_id !== adm.draft_id)
      ) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Cross-application replacement rejected.',
          httpStatus: 403,
        });
      }
      if (asset.document_type && asset.document_type !== normalizedType) {
        throw new DomainError({
          code: ERROR_CODES.UPLOAD_REJECTED,
          message: `Document category mismatch (${normalizedType} vs ${asset.document_type}).`,
          httpStatus: 422,
        });
      }

      verifyAdmissionUploadToken(item.uploadToken, {
        assetId: asset.id,
        schoolId: school.id,
        publicId: asset.public_id,
        documentType: normalizedType,
        draftId: asset.application_draft_id ?? adm.draft_id ?? null,
        academicSessionId: adm.academic_session_id,
      });

      const existingDocRes =
        normalizedType === 'supporting_document'
          ? { rows: [] }
          : await client.query<{ id: string; current_version_number: number }>(
              `SELECT id, current_version_number
               FROM public.admission_documents
               WHERE admission_id = $1 AND school_id = $2 AND document_type = $3
               FOR UPDATE
               LIMIT 1`,
              [adm.id, school.id, normalizedType]
            );

      const existingDoc = existingDocRes.rows[0];
      if (existingDoc) {
        const nextVersion = existingDoc.current_version_number + 1;
        const newVerRes = await client.query<{ id: string }>(
          `INSERT INTO public.admission_document_versions (
             school_id, admission_document_id, version_number, media_asset_id,
             document_type, verification_status, uploaded_by_context, is_active
           ) VALUES ($1, $2, $3, $4, $5, 'pending', 'applicant_correction', true)
           RETURNING id`,
          [school.id, existingDoc.id, nextVersion, asset.id, normalizedType]
        );
        await client.query(
          `UPDATE public.admission_document_versions
           SET is_active = false,
               replaced_by_version_id = $2,
               verification_status = CASE WHEN verification_status = 'pending' THEN 'superseded' ELSE verification_status END
           WHERE admission_document_id = $1 AND id <> $2 AND is_active = true`,
          [existingDoc.id, newVerRes.rows[0]!.id]
        );
        await client.query(
          `UPDATE public.admission_documents
           SET media_asset_id = $2,
               current_version_number = $3,
               verification_status = 'pending',
               verified_by = NULL,
               verified_at = NULL,
               reviewer_remarks = NULL,
               remarks = NULL,
               replaced_at = now(),
               updated_at = now()
           WHERE id = $1`,
          [existingDoc.id, asset.id, nextVersion]
        );
      } else {
        const docIns = await client.query<{ id: string }>(
          `INSERT INTO public.admission_documents (
             school_id, admission_id, media_asset_id, document_type, verification_status, current_version_number
           ) VALUES ($1, $2, $3, $4, 'pending', 1)
           RETURNING id`,
          [school.id, adm.id, asset.id, normalizedType]
        );
        await client.query(
          `INSERT INTO public.admission_document_versions (
             school_id, admission_document_id, version_number, media_asset_id,
             document_type, verification_status, uploaded_by_context, is_active
           ) VALUES ($1, $2, 1, $3, $4, 'pending', 'applicant_correction', true)`,
          [school.id, docIns.rows[0]!.id, asset.id, normalizedType]
        );
      }

      await client.query(
        `UPDATE public.media_assets
         SET owner_type = 'admission', owner_id = $2, updated_at = now()
         WHERE id = $1`,
        [asset.id, adm.id]
      );
      updatedDocTypes.push(normalizedType);
    }

    if (adm.status === 'correction_requested' || adm.status === 'received') {
      await client.query(
        `UPDATE public.admissions
         SET status = 'under_review', version = version + 1, updated_at = now()
         WHERE id = $1`,
        [adm.id]
      );
      await client.query(
        `INSERT INTO public.admission_status_history (school_id, admission_id, from_status, to_status, reason)
         VALUES ($1, $2, $3, 'under_review', $4)`,
        [
          school.id,
          adm.id,
          adm.status,
          params.applicantRemarks?.trim() || `Applicant uploaded corrected document(s): ${updatedDocTypes.join(', ')}`,
        ]
      );
    }

    await writeAuditLog(client, {
      schoolId: school.id,
      operation: 'admission.documents_resubmitted',
      resourceType: 'admission',
      resourceId: adm.id,
      requestId: params.requestId,
      changes: { documentTypes: updatedDocTypes },
    });

    return {
      applicationNumber: adm.application_number,
      status: 'under_review',
      updatedDocumentTypes: updatedDocTypes,
    };
  });
}

export async function listAdmissions(
  actor: AuthenticatedActor,
  filters: {
    status?: string;
    classId?: string;
    applyingForClass?: string;
    academicSessionId?: string;
    search?: string;
    page?: number;
    limit?: number;
  }
) {
  requirePermission(actor, 'admissions.manage');
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
  const offset = (page - 1) * limit;

  const conditions = ['a.school_id = $1'];
  const values: unknown[] = [actor.schoolId];
  let idx = 2;

  if (filters.academicSessionId) {
    conditions.push(`a.academic_session_id = $${idx++}`);
    values.push(filters.academicSessionId);
  }
  if (filters.status) {
    conditions.push(`a.status = $${idx++}`);
    values.push(filters.status);
  }
  const classTerm = filters.applyingForClass?.trim() || filters.classId?.trim();
  if (classTerm) {
    conditions.push(
      `(lower(a.applying_for_class) = lower($${idx}) OR a.class_offering_id::text = $${idx} OR EXISTS (SELECT 1 FROM public.class_offerings co2 WHERE co2.id = a.class_offering_id AND co2.class_id::text = $${idx}))`
    );
    values.push(classTerm);
    idx++;
  }
  if (filters.search) {
    conditions.push(
      `(a.application_number ILIKE $${idx} OR a.student_first_name ILIKE $${idx} OR a.student_last_name ILIKE $${idx} OR a.phone ILIKE $${idx})`
    );
    values.push(`%${filters.search.trim()}%`);
    idx++;
  }

  const whereSql = conditions.join(' AND ');
  const countRes = await dbQuery<{ total: string }>(
    `SELECT count(*)::text AS total FROM public.admissions a WHERE ${whereSql}`,
    values
  );

  const rowsRes = await dbQuery(
    `SELECT a.*, s.name AS academic_session_name,
       (SELECT count(*)::int FROM public.admission_documents d WHERE d.admission_id = a.id) AS document_count,
       (SELECT count(*)::int FROM public.admission_documents d WHERE d.admission_id = a.id AND d.verification_status = 'verified') AS verified_document_count,
       (SELECT count(*)::int FROM public.admission_documents d WHERE d.admission_id = a.id AND d.verification_status IN ('rejected', 'correction_requested')) AS attention_document_count
     FROM public.admissions a
     JOIN public.academic_sessions s ON s.id = a.academic_session_id
     WHERE ${whereSql}
     ORDER BY a.created_at DESC
     LIMIT $${idx++} OFFSET $${idx++}`,
    [...values, limit, offset]
  );

  const total = Number(countRes.rows[0]?.total ?? 0);
  return {
    items: rowsRes.rows,
    meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function updateAdmissionReviewStatus(params: {
  actor: AuthenticatedActor;
  admissionId: string;
  nextStatus: 'under_review' | 'correction_requested' | 'rejected' | 'cancelled';
  remarks?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'admissions.manage');

  return withTransaction(async (client) => {
    const existing = await client.query<{ status: string }>(
      `SELECT status FROM public.admissions WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.admissionId, params.actor.schoolId]
    );
    const cur = existing.rows[0];
    if (!cur) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Admission application not found.', httpStatus: 404 });
    }
    if (cur.status === 'enrolled') {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'Enrolled application cannot be downgraded via review status.',
        httpStatus: 409,
      });
    }

    const updated = await client.query(
      `UPDATE public.admissions
       SET status = $3, admin_remarks = COALESCE($4, admin_remarks), reviewed_by = $5, reviewed_at = now(), version = version + 1, updated_at = now()
       WHERE id = $1 AND school_id = $2
       RETURNING *`,
      [params.admissionId, params.actor.schoolId, params.nextStatus, params.remarks ?? null, params.actor.userId]
    );

    await client.query(
      `INSERT INTO public.admission_status_history (school_id, admission_id, from_status, to_status, reason, actor_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [params.actor.schoolId, params.admissionId, cur.status, params.nextStatus, params.remarks ?? null, params.actor.userId]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: `admission.${params.nextStatus}`,
      resourceType: 'admission',
      resourceId: params.admissionId,
      requestId: params.requestId,
      reason: params.remarks,
    });

    return updated.rows[0];
  });
}

export async function getAdmissionDetailForAdmin(actor: AuthenticatedActor, admissionId: string) {
  requirePermission(actor, 'admissions.manage');
  const admRes = await dbQuery(
    `SELECT a.*, s.name AS academic_session_name
     FROM public.admissions a
     JOIN public.academic_sessions s ON s.id = a.academic_session_id
     WHERE a.id = $1 AND a.school_id = $2
     LIMIT 1`,
    [admissionId, actor.schoolId]
  );
  if (admRes.rowCount === 0) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Admission application not found.', httpStatus: 404 });
  }

  const docsRes = await dbQuery<{
    id: string;
    media_asset_id: string;
    document_type: string;
    verification_status: string;
    current_version_number: number;
    is_required: boolean;
    verified_by: string | null;
    verified_by_name: string | null;
    verified_at: Date | null;
    reviewer_remarks: string | null;
    remarks: string | null;
    replaced_at: Date | null;
    resource_type: string;
    format: string | null;
    bytes: number | null;
    cloudinary_asset_id: string | null;
    asset_folder: string | null;
    public_id: string;
    file_name: string;
  }>(
    `SELECT ad.id, ad.media_asset_id, ad.document_type, ad.verification_status,
            COALESCE(ad.current_version_number, 1) AS current_version_number,
            COALESCE(ad.is_required, false) AS is_required,
            ad.verified_by, p.full_name AS verified_by_name, ad.verified_at,
            COALESCE(ad.reviewer_remarks, ad.remarks) AS reviewer_remarks,
            ad.remarks, ad.replaced_at,
            ma.resource_type, ma.format, ma.bytes, ma.cloudinary_asset_id, ma.asset_folder, ma.public_id,
            COALESCE(ma.metadata->>'originalFileName', ad.document_type || '.' || COALESCE(ma.format, 'bin')) AS file_name
     FROM public.admission_documents ad
     JOIN public.media_assets ma ON ma.id = ad.media_asset_id AND ma.school_id = ad.school_id
     LEFT JOIN public.profiles p ON p.id = ad.verified_by
     WHERE ad.admission_id = $1 AND ad.school_id = $2
     ORDER BY ad.created_at ASC`,
    [admissionId, actor.schoolId]
  );

  const versionsRes = await dbQuery<{
    id: string;
    admission_document_id: string;
    version_number: number;
    media_asset_id: string;
    document_type: string;
    verification_status: string;
    uploaded_by_context: string;
    reviewer_id: string | null;
    reviewer_name: string | null;
    reviewed_at: Date | null;
    review_remarks: string | null;
    is_active: boolean;
    created_at: Date;
    resource_type: string;
    format: string | null;
    bytes: number | null;
    file_name: string;
  }>(
    `SELECT adv.id, adv.admission_document_id, adv.version_number, adv.media_asset_id,
            adv.document_type, adv.verification_status, adv.uploaded_by_context,
            adv.reviewer_id, p.full_name AS reviewer_name, adv.reviewed_at, adv.review_remarks,
            adv.is_active, adv.created_at,
            ma.resource_type, ma.format, ma.bytes,
            COALESCE(ma.metadata->>'originalFileName', adv.document_type || '.' || COALESCE(ma.format, 'bin')) AS file_name
     FROM public.admission_document_versions adv
     JOIN public.admission_documents ad ON ad.id = adv.admission_document_id
     JOIN public.media_assets ma ON ma.id = adv.media_asset_id
     LEFT JOIN public.profiles p ON p.id = adv.reviewer_id
     WHERE ad.admission_id = $1 AND ad.school_id = $2
     ORDER BY adv.version_number DESC, adv.created_at DESC`,
    [admissionId, actor.schoolId]
  );

  const versionsByDocId = new Map<string, typeof versionsRes.rows>();
  for (const ver of versionsRes.rows) {
    const arr = versionsByDocId.get(ver.admission_document_id) || [];
    arr.push(ver);
    versionsByDocId.set(ver.admission_document_id, arr);
  }

  const enrichedDocs = docsRes.rows.map((doc) => ({
    ...doc,
    versions: versionsByDocId.get(doc.id) || [],
  }));

  const histRes = await dbQuery(
    `SELECT id, from_status, to_status, reason, created_at
     FROM public.admission_status_history
     WHERE admission_id = $1 AND school_id = $2
     ORDER BY created_at ASC`,
    [admissionId, actor.schoolId]
  );

  const admRow = admRes.rows[0] as {
    academic_session_id: string;
    class_offering_id: string | null;
    applying_for_class: string;
  };
  let classOrder: number | null = null;
  if (admRow.class_offering_id) {
    const clsOrderRes = await dbQuery<{ display_order: number | null }>(
      `SELECT c.display_order
       FROM public.class_offerings co
       JOIN public.classes c ON c.id = co.class_id
       WHERE co.id = $1 LIMIT 1`,
      [admRow.class_offering_id]
    );
    classOrder = clsOrderRes.rows[0]?.display_order ?? null;
  }

  const rules = await querySchoolDocumentRequirements(actor.schoolId, 'admission');
  const requiredRules = getRequiredDocumentRulesForClass(rules, classOrder);
  const missingRequired: string[] = [];
  const unverifiedRequired: string[] = [];
  const rejectedOrCorrection: string[] = [];

  for (const reqRule of requiredRules) {
    const matched = enrichedDocs.find((d) => d.document_type === reqRule.documentType);
    if (!matched) {
      missingRequired.push(reqRule.displayLabel);
    } else if (matched.verification_status !== 'verified') {
      unverifiedRequired.push(reqRule.displayLabel);
    }
  }
  for (const doc of enrichedDocs) {
    if (doc.verification_status === 'rejected' || doc.verification_status === 'correction_requested') {
      rejectedOrCorrection.push(doc.document_type);
    }
  }

  return {
    ...admRes.rows[0],
    documents: enrichedDocs,
    document_requirements: rules.filter((r) => r.isActive),
    approval_readiness: {
      ready: missingRequired.length === 0 && unverifiedRequired.length === 0 && rejectedOrCorrection.length === 0,
      missing_required_labels: missingRequired,
      unverified_required_labels: unverifiedRequired,
      rejected_or_correction_types: rejectedOrCorrection,
    },
    status_history: histRes.rows,
  };
}

export async function reviewAdmissionDocument(params: {
  actor: AuthenticatedActor;
  admissionId: string;
  documentId: string;
  status: 'pending' | 'verified' | 'rejected' | 'correction_requested';
  remarks?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'admissions.manage');
  if (
    (params.status === 'rejected' || params.status === 'correction_requested') &&
    (!params.remarks || params.remarks.trim().length < 3)
  ) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Review remarks (minimum 3 characters) are mandatory when rejecting or requesting correction.',
      httpStatus: 400,
    });
  }

  return withTransaction(async (client) => {
    const docRes = await client.query<{
      id: string;
      admission_id: string;
      document_type: string;
      verification_status: string;
      admission_status: string;
      media_asset_id: string;
    }>(
      `SELECT ad.id, ad.admission_id, ad.document_type, ad.verification_status,
              a.status AS admission_status, ad.media_asset_id
       FROM public.admission_documents ad
       JOIN public.admissions a ON a.id = ad.admission_id AND a.school_id = ad.school_id
       WHERE ad.id = $1 AND ad.admission_id = $2 AND ad.school_id = $3
       FOR UPDATE OF ad`,
      [params.documentId, params.admissionId, params.actor.schoolId]
    );
    const doc = docRes.rows[0];
    if (!doc) {
      throw new DomainError({
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: 'Admission document not found.',
        httpStatus: 404,
      });
    }
    if (doc.admission_status === 'cancelled') {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'Cannot review documents for a cancelled admission.',
        httpStatus: 409,
      });
    }

    const cleanRemarks = params.remarks?.trim() || null;
    await client.query(
      `UPDATE public.admission_documents
       SET verification_status = $2,
           reviewer_remarks = $3,
           remarks = $3,
           verified_by = $4,
           verified_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [doc.id, params.status, cleanRemarks, params.actor.userId]
    );

    await client.query(
      `UPDATE public.admission_document_versions
       SET verification_status = $2,
           review_remarks = $3,
           reviewer_id = $4,
           reviewed_at = now()
       WHERE admission_document_id = $1 AND is_active = true`,
      [doc.id, params.status, cleanRemarks, params.actor.userId]
    );

    // If reviewer requests correction on a non-enrolled application, move admission into correction_requested cleanly
    if (
      params.status === 'correction_requested' &&
      (doc.admission_status === 'received' || doc.admission_status === 'under_review')
    ) {
      await client.query(
        `UPDATE public.admissions
         SET status = 'correction_requested',
             admin_remarks = COALESCE($2, admin_remarks),
             reviewed_by = $3,
             reviewed_at = now(),
             version = version + 1,
             updated_at = now()
         WHERE id = $1`,
        [doc.admission_id, cleanRemarks, params.actor.userId]
      );
      await client.query(
        `INSERT INTO public.admission_status_history (school_id, admission_id, from_status, to_status, reason, actor_id)
         VALUES ($1, $2, $3, 'correction_requested', $4, $5)`,
        [
          params.actor.schoolId,
          doc.admission_id,
          doc.admission_status,
          `Document ${doc.document_type}: ${cleanRemarks || 'Correction requested'}`,
          params.actor.userId,
        ]
      );
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: `admission.document_${params.status}`,
      resourceType: 'admission_document',
      resourceId: doc.id,
      requestId: params.requestId,
      reason: cleanRemarks ?? undefined,
      changes: {
        admissionId: doc.admission_id,
        documentType: doc.document_type,
        fromStatus: doc.verification_status,
        toStatus: params.status,
      },
    });

    return {
      documentId: doc.id,
      admissionId: doc.admission_id,
      verificationStatus: params.status,
      reviewerRemarks: cleanRemarks,
      verifiedAt: new Date().toISOString(),
    };
  });
}

export async function buildAdmissionZipExport(params: {
  actor: AuthenticatedActor;
  admissionId: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'admissions.manage');
  const admRes = await dbQuery<{ id: string; application_number: string }>(
    `SELECT id, application_number
     FROM public.admissions
     WHERE id = $1 AND school_id = $2
     LIMIT 1`,
    [params.admissionId, params.actor.schoolId]
  );
  const adm = admRes.rows[0];
  if (!adm) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Admission application not found.',
      httpStatus: 404,
    });
  }

  const docsRes = await dbQuery<{
    id: string;
    media_asset_id: string;
    document_type: string;
    current_version_number: number;
    verification_status: string;
  }>(
    `SELECT id, media_asset_id, document_type, COALESCE(current_version_number, 1) AS current_version_number, verification_status
     FROM public.admission_documents
     WHERE admission_id = $1 AND school_id = $2
     ORDER BY created_at ASC`,
    [adm.id, params.actor.schoolId]
  );

  if (docsRes.rows.length === 0) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'No uploaded documents exist on this application to export.',
      httpStatus: 400,
    });
  }

  const entries: Array<{ name: string; data: Buffer }> = [];
  for (const [idx, doc] of docsRes.rows.entries()) {
    const file = await fetchAuthorizedMediaBufferForActor({
      actor: params.actor,
      assetId: doc.media_asset_id,
      schoolId: params.actor.schoolId,
    });
    if (!file) continue;
    const ext = file.format || 'bin';
    const entryName = `${adm.application_number}/${String(idx + 1).padStart(2, '0')}_${doc.document_type}_v${doc.current_version_number}.${ext}`;
    entries.push({ name: entryName, data: file.buffer });
  }

  if (entries.length === 0) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'No verified document files could be retrieved for export.',
      httpStatus: 404,
    });
  }

  const zipBuffer = buildZipArchive(entries);

  await dbQuery(
    `INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, request_id, changes_json)
     VALUES ($1, $2, $3, 'admission.export_zip', 'admission', $4, $5, $6::jsonb)`,
    [
      params.actor.schoolId,
      params.actor.userId,
      params.actor.activeRole,
      adm.id,
      params.requestId,
      JSON.stringify({ fileCount: entries.length, applicationNumber: adm.application_number }),
    ]
  ).catch(() => undefined);

  return {
    applicationNumber: adm.application_number,
    fileName: `${adm.application_number}-documents.zip`,
    buffer: zipBuffer,
  };
}

export async function provisionAuthProfileIfNeeded(params: {
  schoolId: string;
  email: string;
  fullName: string;
  phone: string;
  role: 'student' | 'teacher' | 'guardian';
  existingUserId?: string | null;
  initialPassword?: string;
  loginIdentifiers: { value: string; type: 'email' | 'employee_code' | 'admission_number' | 'phone' | 'staff_code' }[];
}): Promise<{
  userId: string;
  createdNewAccount: boolean;
  provisioningMode: 'temp_password_issued' | 'recovery_link' | 'existing_linked' | 'local_temp_credential';
  activationLink: string | null;
  temporaryPassword: string | null;
}> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const explicitPassword = (params.initialPassword || '').trim();
  if (explicitPassword && explicitPassword.length < 8) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Initial temporary password must be at least 8 characters long.',
      httpStatus: 400,
    });
  }
  const effectivePassword = explicitPassword || generateStrongTempPassword();

  // Deduplicate identifiers and fail closed before Auth creation if any identifier belongs to another account
  const uniqueIdents = new Map<string, { value: string; type: 'email' | 'employee_code' | 'admission_number' | 'phone' | 'staff_code' }>();
  for (const ident of params.loginIdentifiers) {
    const cleanVal = (ident.value || '').trim().toLowerCase();
    if (!cleanVal) continue;
    uniqueIdents.set(cleanVal, { value: cleanVal, type: ident.type });
  }

  let userId = params.existingUserId ?? undefined;
  if (!userId) {
    const existingProfile = await dbQuery<{ id: string }>(
      `SELECT id FROM public.profiles WHERE lower(email) = $1 LIMIT 1`,
      [normalizedEmail]
    );
    userId = existingProfile.rows[0]?.id;
  }

  const normalizedIdentKeys = Array.from(uniqueIdents.keys());
  if (normalizedIdentKeys.length > 0) {
    const conflictsRes = await dbQuery<{ user_id: string; identifier_normalized: string; identifier_type: string }>(
      `SELECT user_id, identifier_normalized, identifier_type
       FROM public.login_identifiers
       WHERE school_id = $1 AND identifier_normalized = ANY($2::text[])`,
      [params.schoolId, normalizedIdentKeys]
    );
    for (const row of conflictsRes.rows) {
      if (userId && row.user_id !== userId) {
        throw new DomainError({
          code: ERROR_CODES.VERSION_CONFLICT,
          message: `Login identifier '${row.identifier_normalized}' is already assigned to another school account.`,
          httpStatus: 409,
        });
      }
      if (!userId && row.identifier_type !== 'phone' && row.identifier_type !== 'email') {
        throw new DomainError({
          code: ERROR_CODES.VERSION_CONFLICT,
          message: `Login identifier '${row.identifier_normalized}' is already bound to another account.`,
          httpStatus: 409,
        });
      }
    }
    if (!userId && conflictsRes.rows.length > 0) {
      const distinctUsers = Array.from(new Set(conflictsRes.rows.map((r) => r.user_id)));
      if (distinctUsers.length > 1) {
        throw new DomainError({
          code: ERROR_CODES.VERSION_CONFLICT,
          message: 'Supplied email/phone identifiers belong to different existing accounts.',
          httpStatus: 409,
        });
      }
      if (distinctUsers.length === 1 && params.role === 'guardian') {
        userId = distinctUsers[0];
      } else if (distinctUsers.length === 1) {
        throw new DomainError({
          code: ERROR_CODES.VERSION_CONFLICT,
          message: `Identifier '${conflictsRes.rows[0]!.identifier_normalized}' is already assigned to another account.`,
          httpStatus: 409,
        });
      }
    }
  }

  let createdNewAccount = false;
  let provisioningMode: 'temp_password_issued' | 'recovery_link' | 'existing_linked' | 'local_temp_credential' =
    'existing_linked';
  let activationLink: string | null = null;
  let returnedTempPassword: string | null = null;

  if (!userId) {
    const authMode = assertAuthRuntimeConfigured();
    if (authMode === 'supabase' && isSupabaseAuthConfigured()) {
      const admin = createSupabaseAdminClient();
      if (!admin) {
        throw new Error('Supabase admin client unavailable');
      }
      const { data, error } = await admin.auth.admin.createUser({
        email: normalizedEmail,
        password: effectivePassword,
        email_confirm: true,
        app_metadata: { role: params.role },
        user_metadata: { full_name: params.fullName },
      });

      if (error || !data.user) {
        const msg = (error?.message || '').toLowerCase();
        if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
          for (let page = 1; page <= 10; page++) {
            const { data: listed } = await admin.auth.admin.listUsers({ page, perPage: 200 });
            const usersPage = listed?.users ?? [];
            const existingAuthUser = usersPage.find(
              (u) => (u.email || '').toLowerCase() === normalizedEmail
            );
            if (existingAuthUser) {
              userId = existingAuthUser.id;
              provisioningMode = 'existing_linked';
              break;
            }
            if (usersPage.length < 200) break;
          }
        }
        if (!userId) {
          throw new Error(error?.message || 'Auth user creation failed');
        }
      } else {
        createdNewAccount = true;
        userId = data.user.id;
        provisioningMode = 'temp_password_issued';
        returnedTempPassword = effectivePassword;

        try {
          const { data: linkData } = await admin.auth.admin.generateLink({
            type: 'recovery',
            email: normalizedEmail,
          });
          activationLink = linkData?.properties?.action_link ?? null;
        } catch {
          activationLink = null;
        }
      }
    } else {
      createdNewAccount = true;
      const authInsert = await dbQuery<{ id: string }>(
        `INSERT INTO auth.users (email, encrypted_password, raw_app_meta_data, raw_user_meta_data)
         VALUES ($1, crypt($2, gen_salt('bf', 10)), $3::jsonb, $4::jsonb)
         ON CONFLICT (email) DO UPDATE SET updated_at = now()
         RETURNING id`,
        [
          normalizedEmail,
          effectivePassword,
          JSON.stringify({ role: params.role }),
          JSON.stringify({ full_name: params.fullName }),
        ]
      );
      userId = authInsert.rows[0]!.id;
      provisioningMode = 'local_temp_credential';
      returnedTempPassword = effectivePassword;
    }
  }

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO public.profiles (id, email, full_name, phone, status, must_change_password)
       VALUES ($1, $2, $3, $4, 'active', true)
       ON CONFLICT (id) DO UPDATE SET
         full_name = COALESCE(NULLIF($3, ''), public.profiles.full_name),
         phone = COALESCE(NULLIF($4, ''), public.profiles.phone),
         updated_at = now()`,
      [userId, normalizedEmail, params.fullName, params.phone]
    );

    await client.query(
      `INSERT INTO public.school_memberships (school_id, user_id, role, status)
       VALUES ($1, $2, $3, 'active')
       ON CONFLICT (school_id, user_id, role) DO UPDATE SET
         status = 'active',
         revoked_at = NULL,
         updated_at = now()`,
      [params.schoolId, userId, params.role]
    );

    for (const ident of uniqueIdents.values()) {
      const existingRow = await client.query<{ user_id: string }>(
        `SELECT user_id FROM public.login_identifiers
         WHERE school_id = $1 AND identifier_normalized = $2
         FOR UPDATE`,
        [params.schoolId, ident.value]
      );
      if (existingRow.rows[0] && existingRow.rows[0].user_id !== userId) {
        throw new DomainError({
          code: ERROR_CODES.VERSION_CONFLICT,
          message: `Login identifier '${ident.value}' is already assigned to another school account.`,
          httpStatus: 409,
        });
      }
      await client.query(
        `INSERT INTO public.login_identifiers (school_id, user_id, identifier_normalized, identifier_type, is_active)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (school_id, identifier_normalized) DO UPDATE SET
           is_active = true,
           updated_at = now()`,
        [params.schoolId, userId, ident.value, ident.type]
      );
    }
  });

  return {
    userId,
    createdNewAccount,
    provisioningMode,
    activationLink,
    temporaryPassword: returnedTempPassword,
  };
}

export async function approveAndEnrollAdmission(params: {
  actor: AuthenticatedActor;
  admissionId: string;
  sectionId?: string;
  rollNumber?: string;
  remarks?: string;
  initialPassword?: string;
  idempotencyKey?: string | null;
  requestId: string;
}) {
  requirePermission(params.actor, 'admissions.manage');
  const idemKey = params.idempotencyKey || `adm-approve-${params.admissionId}`;

  const enrollmentResult = await withTransaction(async (client) => {
    const claim = await claimIdempotencyKey(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      scope: 'admission.approve',
      key: idemKey,
      payload: { admissionId: params.admissionId, sectionId: params.sectionId ?? null },
    });

    if (!claim.claimed && claim.replayResponse) {
      return claim.replayResponse.body as {
        admissionId: string;
        studentId: string;
        enrollmentId: string;
        admissionNumber: string;
        status: string;
      };
    }

    const admRes = await client.query<{
      id: string;
      status: string;
      academic_session_id: string;
      class_offering_id: string | null;
      applying_for_class: string;
      student_first_name: string;
      student_middle_name: string | null;
      student_last_name: string;
      date_of_birth: string;
      gender: string;
      blood_group: string | null;
      parent_name: string;
      parent_relationship: string;
      email: string;
      phone: string;
      occupation: string | null;
      emergency_contact: string | null;
      address_line1: string;
      address_line2: string | null;
      city: string;
      state: string;
      pincode: string;
      converted_student_id: string | null;
      converted_enrollment_id: string | null;
    }>(
      `SELECT * FROM public.admissions WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.admissionId, params.actor.schoolId]
    );

    const adm = admRes.rows[0];
    if (!adm) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Admission not found.', httpStatus: 404 });
    }

    if (adm.converted_student_id && adm.converted_enrollment_id) {
      const existingStu = await client.query<{ admission_number: string }>(
        `SELECT admission_number FROM public.students WHERE id = $1`,
        [adm.converted_student_id]
      );
      return {
        admissionId: adm.id,
        studentId: adm.converted_student_id,
        enrollmentId: adm.converted_enrollment_id,
        admissionNumber: existingStu.rows[0]?.admission_number || '',
        status: 'enrolled',
      };
    }

    if (adm.status === 'rejected' || adm.status === 'cancelled') {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: `Cannot approve application in status '${adm.status}'.`,
        httpStatus: 409,
      });
    }

    // Resolve class offering and section
    let offeringId = adm.class_offering_id;
    let targetSectionId = params.sectionId;

    if (!offeringId) {
      const offRes = await client.query<{ id: string }>(
        `SELECT co.id FROM public.class_offerings co
         JOIN public.classes c ON c.id = co.class_id
         WHERE co.school_id = $1 AND co.academic_session_id = $2
           AND (lower(c.name) = lower($3) OR lower(c.code) = lower($3))
         LIMIT 1`,
        [params.actor.schoolId, adm.academic_session_id, adm.applying_for_class]
      );
      offeringId = offRes.rows[0]?.id ?? null;
    }

    if (!offeringId) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `No active class offering found for '${adm.applying_for_class}' in target session.`,
        httpStatus: 400,
      });
    }

    // Phase 5 Approval Readiness Gate: block approval if mandatory documents are missing, unverified, or rejected
    const clsOrderRes = await client.query<{ display_order: number | null }>(
      `SELECT c.display_order
       FROM public.class_offerings co
       JOIN public.classes c ON c.id = co.class_id
       WHERE co.id = $1 LIMIT 1`,
      [offeringId]
    );
    const classOrder = clsOrderRes.rows[0]?.display_order ?? null;
    const reqRules = await querySchoolDocumentRequirements(params.actor.schoolId, 'admission', client);
    const requiredRules = getRequiredDocumentRulesForClass(reqRules, classOrder);

    const attachedDocsRes = await client.query<{
      id: string;
      document_type: string;
      verification_status: string;
      media_asset_id: string;
    }>(
      `SELECT id, document_type, verification_status, media_asset_id
       FROM public.admission_documents
       WHERE admission_id = $1 AND school_id = $2
       FOR UPDATE`,
      [adm.id, params.actor.schoolId]
    );
    const attachedDocs = attachedDocsRes.rows;

    const missingLabels: string[] = [];
    const unverifiedLabels: string[] = [];
    for (const rule of requiredRules) {
      const match = attachedDocs.find((d) => d.document_type === rule.documentType);
      if (!match) {
        missingLabels.push(rule.displayLabel);
      } else if (match.verification_status !== 'verified') {
        unverifiedLabels.push(rule.displayLabel);
      }
    }
    const rejectedAttached = attachedDocs.filter(
      (d) => d.verification_status === 'rejected' || d.verification_status === 'correction_requested'
    );

    if (missingLabels.length > 0 || unverifiedLabels.length > 0 || rejectedAttached.length > 0) {
      const reasons: string[] = [];
      if (missingLabels.length > 0) reasons.push(`Missing required: ${missingLabels.join(', ')}`);
      if (unverifiedLabels.length > 0) reasons.push(`Pending verification: ${unverifiedLabels.join(', ')}`);
      if (rejectedAttached.length > 0) {
        reasons.push(`Rejected/needs correction: ${rejectedAttached.map((d) => d.document_type).join(', ')}`);
      }
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Cannot approve and enroll admission until document checklist passes (${reasons.join(' • ')}).`,
        httpStatus: 422,
      });
    }

    if (!targetSectionId) {
      const secRes = await client.query<{ id: string }>(
        `SELECT id FROM public.sections
         WHERE school_id = $1 AND class_offering_id = $2 AND status = 'active'
         ORDER BY name ASC LIMIT 1`,
        [params.actor.schoolId, offeringId]
      );
      targetSectionId = secRes.rows[0]?.id;
    }

    if (!targetSectionId) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Target section must exist before enrolling student.',
        httpStatus: 400,
      });
    }

    const validatedSection = await assertSectionCapacityAvailable(client, {
      schoolId: params.actor.schoolId,
      sectionId: targetSectionId,
      rollNumber: params.rollNumber ?? null,
    });
    if (validatedSection.class_offering_id !== offeringId || validatedSection.academic_session_id !== adm.academic_session_id) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Selected section does not belong to target class offering and academic session.',
        httpStatus: 400,
      });
    }

    const admYear = await resolveSessionYearCode(params.actor.schoolId, {
      academicSessionId: adm.academic_session_id,
      client,
    });
    const admNoRes = await client.query<{ adm_no: string }>(
      `SELECT public.app_next_sequence_number($1, 'student_adm_no', $2) AS adm_no`,
      [params.actor.schoolId, `ADM-${admYear}-`]
    );
    const admissionNumber = admNoRes.rows[0]!.adm_no;

    // 1. Insert Permanent Student Identity
    const stuInsert = await client.query<{ id: string }>(
      `INSERT INTO public.students (
         school_id, admission_number, first_name, middle_name, last_name,
         date_of_birth, gender, blood_group, initial_admitted_at, contact_phone,
         address_line1, address_line2, city, state, pincode, emergency_contact, identity_status,
         provisioning_status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_DATE, $9, $10, $11, $12, $13, $14, $15, 'active', 'pending')
       RETURNING id`,
      [
        params.actor.schoolId,
        admissionNumber,
        adm.student_first_name,
        adm.student_middle_name,
        adm.student_last_name,
        adm.date_of_birth,
        adm.gender,
        adm.blood_group,
        adm.phone,
        adm.address_line1,
        adm.address_line2,
        adm.city,
        adm.state,
        adm.pincode,
        adm.emergency_contact ?? adm.phone,
      ]
    );
    const studentId = stuInsert.rows[0]!.id;

    // 2. Insert Annual Enrollment
    const enrInsert = await client.query<{ id: string }>(
      `INSERT INTO public.student_enrollments (
         school_id, student_id, academic_session_id, class_offering_id, section_id,
         roll_number, enrolled_at, status, entry_type, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_DATE, 'active', 'new_admission', $7)
       RETURNING id`,
      [
        params.actor.schoolId,
        studentId,
        adm.academic_session_id,
        offeringId,
        targetSectionId,
        params.rollNumber ?? null,
        params.actor.userId,
      ]
    );
    const enrollmentId = enrInsert.rows[0]!.id;

    await client.query(
      `INSERT INTO public.enrollment_events (
         school_id, enrollment_id, event_type, to_offering_id, to_section_id, to_status, reason, actor_id
       ) VALUES ($1, $2, 'admitted', $3, $4, 'active', 'Enrolled via approved admission application', $5)`,
      [params.actor.schoolId, enrollmentId, offeringId, targetSectionId, params.actor.userId]
    );

    // 3. Create Pending Guardian Record & Verified Relationship
    const guardInsert = await client.query<{ id: string }>(
      `INSERT INTO public.guardians (school_id, full_name, email, phone, occupation, address_line1, city, state)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        params.actor.schoolId,
        adm.parent_name,
        adm.email,
        adm.phone,
        adm.occupation,
        adm.address_line1,
        adm.city,
        adm.state,
      ]
    );

    const normalizedRel = ['father', 'mother', 'legal_guardian', 'sibling', 'grandparent'].includes(
      adm.parent_relationship.toLowerCase()
    )
      ? adm.parent_relationship.toLowerCase()
      : 'legal_guardian';

    await client.query(
      `INSERT INTO public.student_guardians (
         school_id, student_id, guardian_id, relationship, verification_status, access_scope, is_primary, verified_by, verified_at
       ) VALUES ($1, $2, $3, $4, 'verified', 'full', true, $5, now())`,
      [params.actor.schoolId, studentId, guardInsert.rows[0]!.id, normalizedRel, params.actor.userId]
    );

    // 4. Generate Idempotent Initial Admission / Annual Charges (Frequency-Safe)
    await generateInitialEnrollmentFeesTx(client, {
      schoolId: params.actor.schoolId,
      academicSessionId: adm.academic_session_id,
      classOfferingId: offeringId,
      enrollmentId,
      studentId,
    });

    // 5. Link verified admission documents directly into Permanent Student Document Vault without re-uploading assets
    await client.query(
      `UPDATE public.media_assets ma
       SET owner_type = 'student', owner_id = $3, updated_at = now()
       FROM public.admission_documents ad
       WHERE ad.admission_id = $1 AND ad.school_id = $2 AND ad.media_asset_id = ma.id`,
      [adm.id, params.actor.schoolId, studentId]
    );

    await client.query(
      `INSERT INTO public.student_documents (
         school_id, student_id, academic_session_id, source_admission_id,
         source_admission_document_id, media_asset_id, document_type, title,
         version_number, verification_status, verified_by, verified_at, created_by
       )
       SELECT ad.school_id,
              $3,
              $4,
              ad.admission_id,
              ad.id,
              ad.media_asset_id,
              ad.document_type,
              COALESCE(req.display_label, initcap(replace(ad.document_type, '_', ' '))),
              COALESCE(ad.current_version_number, 1),
              CASE WHEN ad.verification_status IN ('verified', 'rejected') THEN ad.verification_status ELSE 'pending' END,
              ad.verified_by,
              ad.verified_at,
              $5
       FROM public.admission_documents ad
       LEFT JOIN public.document_requirements req
         ON req.school_id = ad.school_id AND req.scope = 'admission' AND req.document_type = ad.document_type
       WHERE ad.admission_id = $1 AND ad.school_id = $2
         AND ad.verification_status <> 'rejected'
       ON CONFLICT (school_id, student_id, media_asset_id) DO NOTHING`,
      [adm.id, params.actor.schoolId, studentId, adm.academic_session_id, params.actor.userId]
    );

    await client.query(
      `UPDATE public.students s
       SET profile_photo_asset_id = COALESCE(
         s.profile_photo_asset_id,
         (
           SELECT ad.media_asset_id
           FROM public.admission_documents ad
           WHERE ad.admission_id = $1 AND ad.school_id = $2
             AND ad.document_type = 'student_photo' AND ad.verification_status = 'verified'
           LIMIT 1
         )
       ),
       updated_at = now()
       WHERE s.id = $3 AND s.school_id = $2`,
      [adm.id, params.actor.schoolId, studentId]
    );

    // 6. Update Admission Row & History
    await client.query(
      `UPDATE public.admissions
       SET status = 'enrolled',
           provisioning_status = 'pending',
           converted_student_id = $3,
           converted_enrollment_id = $4,
           admin_remarks = COALESCE($5, admin_remarks),
           reviewed_by = $6,
           reviewed_at = now(),
           version = version + 1,
           updated_at = now()
       WHERE id = $1 AND school_id = $2`,
      [adm.id, params.actor.schoolId, studentId, enrollmentId, params.remarks ?? null, params.actor.userId]
    );

    await client.query(
      `INSERT INTO public.admission_status_history (school_id, admission_id, from_status, to_status, reason, actor_id)
       VALUES ($1, $2, $3, 'enrolled', 'Approved and converted to permanent student & enrollment', $4)`,
      [params.actor.schoolId, adm.id, adm.status, params.actor.userId]
    );

    const payload = {
      admissionId: adm.id,
      studentId,
      enrollmentId,
      admissionNumber,
      status: 'enrolled',
    };

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'admission.approve_and_enroll',
      resourceType: 'admission',
      resourceId: adm.id,
      requestId: params.requestId,
      changes: payload,
    });

    await enqueueOutboxEvent(client, {
      schoolId: params.actor.schoolId,
      eventType: 'student.enrolled',
      eventKey: `student.enrolled:${enrollmentId}`,
      payload,
    });

    await completeIdempotencyKey(client, {
      schoolId: params.actor.schoolId,
      scope: 'admission.approve',
      key: idemKey,
      status: 'completed',
      responseStatus: 200,
      responseBody: payload,
    });

    return payload;
  });

  const provResult = await provisionEnrolledStudentAccount({
    schoolId: params.actor.schoolId,
    schoolCode: params.actor.schoolCode,
    admissionId: enrollmentResult.admissionId,
    studentId: enrollmentResult.studentId,
    initialPassword: params.initialPassword,
  });

  return {
    ...enrollmentResult,
    provisioningStatus: provResult.provisioningStatus,
    provisioningError: provResult.error ?? null,
    provisioningMode: provResult.provisioningMode ?? null,
    activationLink: provResult.activationLink ?? null,
    temporaryPassword: provResult.temporaryPassword ?? null,
  };
}

export async function provisionEnrolledStudentAccount(params: {
  schoolId: string;
  schoolCode: string;
  admissionId?: string | null;
  studentId: string;
  initialPassword?: string;
  skipOutboxEnqueue?: boolean;
}): Promise<{
  provisioningStatus: 'ready' | 'failed';
  provisioningMode?: 'temp_password_issued' | 'recovery_link' | 'existing_linked' | 'local_temp_credential';
  activationLink?: string | null;
  temporaryPassword?: string | null;
  error?: string;
}> {
  try {
    const stuDetails = await dbQuery<{
      first_name: string;
      last_name: string;
      admission_number: string;
      contact_phone: string;
      profile_id: string | null;
    }>(
      `SELECT s.first_name, s.last_name, s.admission_number, COALESCE(s.contact_phone, '') AS contact_phone, s.profile_id
       FROM public.students s
       WHERE s.id = $1 AND s.school_id = $2 LIMIT 1`,
      [params.studentId, params.schoolId]
    );
    const info = stuDetails.rows[0];
    if (!info) {
      return { provisioningStatus: 'failed', error: 'Student record missing.' };
    }

    const studentAuth = await provisionAuthProfileIfNeeded({
      schoolId: params.schoolId,
      email: `${info.admission_number.toLowerCase()}@student.${params.schoolCode.toLowerCase()}.local`,
      fullName: `${info.first_name} ${info.last_name}`,
      phone: info.contact_phone,
      role: 'student',
      existingUserId: info.profile_id,
      initialPassword: params.initialPassword,
      loginIdentifiers: [{ value: info.admission_number, type: 'admission_number' }],
    });

    await dbQuery(
      `UPDATE public.students
       SET profile_id = COALESCE(profile_id, $2),
           provisioning_status = 'ready',
           provisioning_error = NULL,
           updated_at = now()
       WHERE id = $1 AND school_id = $3`,
      [params.studentId, studentAuth.userId, params.schoolId]
    );

    if (params.admissionId) {
      await dbQuery(
        `UPDATE public.admissions SET provisioning_status = 'ready', provisioning_error = NULL WHERE id = $1`,
        [params.admissionId]
      );
    }

    return {
      provisioningStatus: 'ready',
      provisioningMode: studentAuth.provisioningMode,
      activationLink: studentAuth.activationLink,
      temporaryPassword: studentAuth.temporaryPassword,
    };
  } catch (provErr) {
    const msg = (provErr instanceof Error ? provErr.message : 'Provisioning retry required').slice(0, 400);
    await dbQuery(
      `UPDATE public.students
       SET provisioning_status = 'failed', provisioning_error = $2, updated_at = now()
       WHERE id = $1 AND school_id = $3`,
      [params.studentId, msg, params.schoolId]
    ).catch(() => undefined);

    if (params.admissionId) {
      await dbQuery(
        `UPDATE public.admissions SET provisioning_status = 'failed', provisioning_error = $2 WHERE id = $1`,
        [params.admissionId, msg]
      ).catch(() => undefined);
    }

    if (!params.skipOutboxEnqueue) {
      await dbQuery(
        `INSERT INTO public.outbox_events (school_id, event_type, event_key, payload_json)
         VALUES ($1, 'student.provision_retry', $2, $3::jsonb)
         ON CONFLICT (event_key) DO UPDATE SET
           status = 'pending',
           attempt_count = 0,
           next_attempt_at = now(),
           last_error = EXCLUDED.last_error`,
        [
          params.schoolId,
          `student.provision_retry:${params.studentId}`,
          JSON.stringify({
            studentId: params.studentId,
            admissionId: params.admissionId ?? null,
            schoolCode: params.schoolCode,
          }),
        ]
      ).catch(() => undefined);
    }

    return { provisioningStatus: 'failed', error: msg };
  }
}

export async function retryAdmissionProvisioning(params: {
  actor: AuthenticatedActor;
  admissionId: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'admissions.manage');
  const admRes = await dbQuery<{
    id: string;
    status: string;
    provisioning_status: string;
    converted_student_id: string | null;
  }>(
    `SELECT id, status, provisioning_status, converted_student_id
     FROM public.admissions WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [params.admissionId, params.actor.schoolId]
  );
  const adm = admRes.rows[0];
  if (!adm) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Admission application not found.', httpStatus: 404 });
  }
  if (!adm.converted_student_id || adm.status !== 'enrolled') {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Only enrolled admissions can retry account provisioning.',
      httpStatus: 400,
    });
  }

  const res = await provisionEnrolledStudentAccount({
    schoolId: params.actor.schoolId,
    schoolCode: params.actor.schoolCode,
    admissionId: adm.id,
    studentId: adm.converted_student_id,
  });

  await dbQuery(
    `INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, request_id, changes_json)
     VALUES ($1, $2, $3, 'admission.retry_provisioning', 'admission', $4, $5, $6::jsonb)`,
    [
      params.actor.schoolId,
      params.actor.userId,
      params.actor.activeRole,
      adm.id,
      params.requestId,
      JSON.stringify({ provisioningStatus: res.provisioningStatus, error: res.error ?? null }),
    ]
  );

  return res;
}
