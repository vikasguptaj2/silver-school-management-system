import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor, hashToken } from '../../auth/auth.service';
import {
  assertStudentAcademicAccess,
  assertStudentDocumentAccess,
  assertTeacherSectionScope,
  hasPermission,
  hasTeacherTaskScope,
  requireAnyPermission,
  requirePermission,
} from '../../authorization';
import { getCookieSecret, getServerEnv } from '../../config/env';
import { dbQuery, enforceRateLimit, withTransaction, writeAuditLog } from '../../db/pool';
import {
  buildAdmissionFolderPath,
  buildPurposeFolderPath,
  buildStudentVaultFolderPath,
  destroyCloudinaryAsset,
  fetchProtectedCloudinaryBytes,
  generateProtectedDeliveryUrl,
  getUploadPolicyRule,
  type MediaPurpose,
  moveCloudinaryAssetFolder,
  signCloudinaryUpload,
  validateUploadPolicy,
  verifyRawPdfMagicBytes,
  verifyUploadedResource,
} from '../../integrations/cloudinary';
import { DomainError } from '../../observability/http';

export function hashDraftToken(rawToken: string): string {
  return crypto.createHmac('sha256', getCookieSecret()).update(rawToken).digest('hex');
}

export function verifyDraftTokenMatch(rawToken: string | undefined, expectedHash: string | null | undefined): boolean {
  if (!rawToken || !expectedHash) return false;
  const computed = hashDraftToken(rawToken.trim());
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(expectedHash, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function signAdmissionUploadToken(params: {
  assetId: string;
  schoolId: string;
  publicId: string;
  documentType?: string | null;
  draftId?: string | null;
  academicSessionId?: string | null;
  ttlSeconds?: number;
}): string {
  const exp = Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 3600);
  const payload = [
    'media-upload-v2',
    params.assetId,
    params.schoolId,
    params.publicId,
    params.documentType || '',
    params.draftId || '',
    params.academicSessionId || '',
    String(exp),
  ].join(':');
  const sig = crypto.createHmac('sha256', getCookieSecret()).update(payload).digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyAdmissionUploadToken(
  token: string | undefined,
  expected: {
    assetId: string;
    schoolId: string;
    publicId: string;
    documentType?: string | null;
    draftId?: string | null;
    academicSessionId?: string | null;
  }
): void {
  if (!token) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Valid upload authorization token is required.',
      httpStatus: 403,
    });
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Malformed upload authorization token.',
      httpStatus: 403,
    });
  }
  const exp = Number(parts[0]);
  if (!Number.isInteger(exp) || exp < Math.floor(Date.now() / 1000)) {
    throw new DomainError({
      code: ERROR_CODES.SESSION_EXPIRED,
      message: 'Upload authorization token has expired. Please upload the document again.',
      httpStatus: 401,
    });
  }

  const v2Payload = [
    'media-upload-v2',
    expected.assetId,
    expected.schoolId,
    expected.publicId,
    expected.documentType || '',
    expected.draftId || '',
    expected.academicSessionId || '',
    String(exp),
  ].join(':');
  const expectedSigV2 = crypto.createHmac('sha256', getCookieSecret()).update(v2Payload).digest('base64url');
  const providedBuf = Buffer.from(parts[1]!, 'utf8');
  const expectedBufV2 = Buffer.from(expectedSigV2, 'utf8');

  if (providedBuf.length === expectedBufV2.length && crypto.timingSafeEqual(providedBuf, expectedBufV2)) {
    return;
  }

  // Legacy v1 compatibility check only when draft/type constraints are unspecified
  if (!expected.draftId && !expected.academicSessionId && !expected.documentType) {
    const legacyPayload = `admission-upload:${expected.assetId}:${expected.schoolId}:${expected.publicId}:${exp}`;
    const expectedLegacySig = crypto.createHmac('sha256', getCookieSecret()).update(legacyPayload).digest('base64url');
    const expectedLegacyBuf = Buffer.from(expectedLegacySig, 'utf8');
    if (providedBuf.length === expectedLegacyBuf.length && crypto.timingSafeEqual(providedBuf, expectedLegacyBuf)) {
      return;
    }
  }

  throw new DomainError({
    code: ERROR_CODES.ACCESS_DENIED,
    message: 'Invalid upload authorization token: does not match the bound application, session, or document category.',
    httpStatus: 403,
  });
}

export function signMediaAccessToken(params: {
  assetId: string;
  schoolId: string;
  subjectKey: string;
  download: boolean;
  ttlSeconds?: number;
}): { token: string; expiresInSeconds: number } {
  const ttlSeconds = params.ttlSeconds ?? getServerEnv().DOCUMENT_ACCESS_TTL_SECONDS;
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const subjectB64 = Buffer.from(params.subjectKey, 'utf8').toString('base64url');
  const payload = `media-access:${params.assetId}:${params.schoolId}:${params.subjectKey}:${params.download ? '1' : '0'}:${exp}`;
  const sig = crypto.createHmac('sha256', getCookieSecret()).update(payload).digest('base64url');
  return {
    token: `${subjectB64}.${exp}.${sig}`,
    expiresInSeconds: ttlSeconds,
  };
}

export function verifyMediaAccessToken(
  token: string | undefined,
  expected: { assetId: string; schoolId: string; download: boolean }
): { subjectKey: string; expiresAt: number } {
  if (!token) {
    throw new DomainError({
      code: ERROR_CODES.AUTH_REQUIRED,
      message: 'Valid expiring document access token is required.',
      httpStatus: 401,
    });
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Malformed document access token.',
      httpStatus: 403,
    });
  }
  const [subjectB64, expStr, sig] = parts as [string, string, string];
  const exp = Number(expStr);
  if (!Number.isInteger(exp) || exp < Math.floor(Date.now() / 1000)) {
    throw new DomainError({
      code: ERROR_CODES.SESSION_EXPIRED,
      message: 'Protected document access link has expired. Please request a fresh preview.',
      httpStatus: 401,
    });
  }
  const subjectKey = Buffer.from(subjectB64, 'base64url').toString('utf8');
  const payload = `media-access:${expected.assetId}:${expected.schoolId}:${subjectKey}:${expected.download ? '1' : '0'}:${exp}`;
  const expectedSig = crypto.createHmac('sha256', getCookieSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Invalid document access token.',
      httpStatus: 403,
    });
  }
  return { subjectKey, expiresAt: exp };
}

export async function signUploadRequest(params: {
  actor: AuthenticatedActor | null;
  schoolId: string;
  schoolCode: string;
  purpose: MediaPurpose;
  fileName: string;
  mimeType: string;
  bytes: number;
  documentType?: string;
  draftId?: string;
  draftToken?: string;
  applicationNumber?: string;
  trackingToken?: string;
  academicSessionId?: string;
  ownerType?: string;
  ownerId?: string;
  clientIp: string;
  requestId: string;
}) {
  let effectiveOwnerType = params.ownerType;
  let effectiveOwnerId = params.ownerId;
  let boundDraftId: string | null = null;
  let boundAcademicSessionId: string | null = params.academicSessionId ?? null;
  let boundDocumentType: string | null = params.documentType?.trim().toLowerCase() || null;
  let folderPath: string | undefined;
  let docRequirementAllowedMimeTypes: string[] | undefined;
  let docRequirementMaxBytes: number | undefined;
  let uploadContextMeta: Record<string, unknown> = {};

  if (params.purpose === 'admission_document') {
    await enforceRateLimit(`media:admission:${params.schoolId}:${params.clientIp}`, 20, 900);

    if (!boundDocumentType) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Document category (documentType) is required for admission document uploads.',
        httpStatus: 400,
      });
    }

    // Validate against school's active admission document rules (or fall back safely for known core keys)
    const ruleRes = await dbQuery<{
      document_type: string;
      is_active: boolean;
      allowed_mime_types: string[] | null;
      max_bytes: number | string | null;
    }>(
      `SELECT document_type, is_active, allowed_mime_types, max_bytes
       FROM public.document_requirements
       WHERE school_id = $1 AND scope = 'admission' AND document_type = $2
       LIMIT 1`,
      [params.schoolId, boundDocumentType]
    );
    const reqRule = ruleRes.rows[0];
    if (reqRule) {
      if (!reqRule.is_active) {
        throw new DomainError({
          code: ERROR_CODES.UPLOAD_REJECTED,
          message: `Document category (${boundDocumentType}) is not enabled for admissions.`,
          httpStatus: 422,
        });
      }
      if (Array.isArray(reqRule.allowed_mime_types) && reqRule.allowed_mime_types.length > 0) {
        docRequirementAllowedMimeTypes = reqRule.allowed_mime_types;
      }
      if (reqRule.max_bytes) {
        docRequirementMaxBytes = Number(reqRule.max_bytes);
      }
    }

    if (params.draftId && params.draftToken) {
      const draftRes = await dbQuery<{
        id: string;
        academic_session_id: string;
        session_name: string;
        application_number: string;
        draft_token_hash: string;
        status: string;
        expires_at: Date;
      }>(
        `SELECT d.id, d.academic_session_id, s.name AS session_name, d.application_number, d.draft_token_hash, d.status, d.expires_at
         FROM public.admission_drafts d
         JOIN public.academic_sessions s ON s.id = d.academic_session_id
         WHERE d.id = $1 AND d.school_id = $2
         LIMIT 1`,
        [params.draftId, params.schoolId]
      );
      const draft = draftRes.rows[0];
      if (!draft || !verifyDraftTokenMatch(params.draftToken, draft.draft_token_hash)) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Admission draft authorization is missing or invalid.',
          httpStatus: 403,
        });
      }
      if (draft.status !== 'active' || new Date(draft.expires_at).getTime() <= Date.now()) {
        throw new DomainError({
          code: ERROR_CODES.SESSION_EXPIRED,
          message: 'Admission draft has expired or is already submitted. Please start a fresh application or track status.',
          httpStatus: 401,
        });
      }
      boundDraftId = draft.id;
      boundAcademicSessionId = draft.academic_session_id;
      effectiveOwnerType = 'admission_draft';
      effectiveOwnerId = draft.id;
      folderPath = buildAdmissionFolderPath({
        schoolCode: params.schoolCode,
        academicSession: draft.session_name,
        applicationReference: draft.application_number,
        documentType: boundDocumentType,
      });
      uploadContextMeta = {
        applicationReference: draft.application_number,
        academicSessionName: draft.session_name,
      };
    } else if (params.applicationNumber && params.trackingToken) {
      const admRes = await dbQuery<{
        id: string;
        draft_id: string | null;
        academic_session_id: string;
        session_name: string;
        application_number: string;
        status: string;
      }>(
        `SELECT a.id, a.draft_id, a.academic_session_id, s.name AS session_name, a.application_number, a.status
         FROM public.admissions a
         JOIN public.academic_sessions s ON s.id = a.academic_session_id
         WHERE a.school_id = $1
           AND a.application_number = $2
           AND a.status_lookup_token_hash = $3
         LIMIT 1`,
        [params.schoolId, params.applicationNumber.trim(), hashToken(params.trackingToken.trim())]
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
          code: ERROR_CODES.VALIDATION_FAILED,
          message: `Document uploads are closed for applications in '${adm.status}' status.`,
          httpStatus: 409,
        });
      }
      boundDraftId = adm.draft_id;
      boundAcademicSessionId = adm.academic_session_id;
      effectiveOwnerType = 'admission';
      effectiveOwnerId = adm.id;
      folderPath = buildAdmissionFolderPath({
        schoolCode: params.schoolCode,
        academicSession: adm.session_name,
        applicationReference: adm.application_number,
        documentType: boundDocumentType,
      });
      uploadContextMeta = {
        applicationReference: adm.application_number,
        academicSessionName: adm.session_name,
        correctionUpload: true,
      };
    } else if (params.actor && hasPermission(params.actor, 'admissions.manage') && params.ownerType === 'admission' && params.ownerId) {
      const admRes = await dbQuery<{
        id: string;
        draft_id: string | null;
        academic_session_id: string;
        session_name: string;
        application_number: string;
      }>(
        `SELECT a.id, a.draft_id, a.academic_session_id, s.name AS session_name, a.application_number
         FROM public.admissions a
         JOIN public.academic_sessions s ON s.id = a.academic_session_id
         WHERE a.id = $1 AND a.school_id = $2
         LIMIT 1`,
        [params.ownerId, params.schoolId]
      );
      const adm = admRes.rows[0];
      if (!adm) {
        throw new DomainError({
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: 'Target admission application not found.',
          httpStatus: 404,
        });
      }
      boundDraftId = adm.draft_id;
      boundAcademicSessionId = adm.academic_session_id;
      folderPath = buildAdmissionFolderPath({
        schoolCode: params.schoolCode,
        academicSession: adm.session_name,
        applicationReference: adm.application_number,
        documentType: boundDocumentType,
      });
      uploadContextMeta = {
        applicationReference: adm.application_number,
        academicSessionName: adm.session_name,
      };
    } else {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'A valid server application draft or verified tracking credential is required before uploading admission documents.',
        httpStatus: 403,
      });
    }
  } else {
    if (!params.actor) {
      throw new DomainError({
        code: ERROR_CODES.AUTH_REQUIRED,
        message: 'Authentication required to upload school assets.',
        httpStatus: 401,
      });
    }
    if (
      params.purpose === 'public_website' ||
      params.purpose === 'gallery_image' ||
      params.purpose === 'event_cover' ||
      params.purpose === 'notice_attachment' ||
      params.purpose === 'certificate'
    ) {
      requirePermission(params.actor, 'content.manage');
    } else if (params.purpose === 'report_card') {
      requireAnyPermission(params.actor, ['exams.manage', 'content.manage', 'students.manage']);
    } else if (params.purpose === 'teacher_photo') {
      requirePermission(params.actor, 'teachers.manage');
    } else if (params.purpose === 'student_photo' || params.purpose === 'student_document') {
      requirePermission(params.actor, 'students.manage');
    } else if (params.purpose === 'homework_attachment') {
      if (params.actor.activeRole === 'teacher') {
        if (!hasTeacherTaskScope(params.actor, 'homework')) {
          throw new DomainError({
            code: ERROR_CODES.ACCESS_DENIED,
            message: 'Teacher homework capability is required to attach files.',
            httpStatus: 403,
          });
        }
      } else {
        requirePermission(params.actor, 'academics.manage');
      }
    } else if (params.purpose === 'homework_submission') {
      if (params.actor.activeRole !== 'student' && params.actor.activeRole !== 'guardian') {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Only students or verified guardians can upload homework submissions.',
          httpStatus: 403,
        });
      }
      if (params.ownerId) {
        await assertStudentAcademicAccess(params.actor, params.ownerId);
      }
    }

    if (
      (params.purpose === 'student_photo' ||
        params.purpose === 'student_document' ||
        params.purpose === 'report_card' ||
        params.purpose === 'certificate') &&
      params.ownerType === 'student' &&
      params.ownerId
    ) {
      const stuRes = await dbQuery<{ admission_number: string }>(
        `SELECT admission_number FROM public.students WHERE id = $1 AND school_id = $2 LIMIT 1`,
        [params.ownerId, params.schoolId]
      );
      const stu = stuRes.rows[0];
      if (!stu) {
        throw new DomainError({
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: 'Target student not found for vault upload.',
          httpStatus: 404,
        });
      }
      let sessionName: string | null = null;
      if (params.academicSessionId) {
        const sRes = await dbQuery<{ name: string }>(
          `SELECT name FROM public.academic_sessions WHERE id = $1 AND school_id = $2 LIMIT 1`,
          [params.academicSessionId, params.schoolId]
        );
        sessionName = sRes.rows[0]?.name ?? null;
      }
      boundDocumentType = boundDocumentType || params.purpose;
      folderPath = buildStudentVaultFolderPath({
        schoolCode: params.schoolCode,
        admissionNumber: stu.admission_number,
        academicSession: sessionName,
        documentType: boundDocumentType,
      });
    } else {
      folderPath = buildPurposeFolderPath({
        schoolCode: params.schoolCode,
        purpose: params.purpose,
      });
    }
  }

  effectiveOwnerType =
    effectiveOwnerType ??
    (params.purpose === 'homework_submission' && params.actor?.activeRole === 'student' && params.actor.studentId
      ? 'student'
      : undefined);
  effectiveOwnerId =
    effectiveOwnerId ??
    (params.purpose === 'homework_submission' && params.actor?.activeRole === 'student'
      ? (params.actor.studentId ?? undefined)
      : undefined);

  const policy = validateUploadPolicy(params.purpose, params.mimeType, params.bytes, {
    fileName: params.fileName,
    allowedMimeTypes: docRequirementAllowedMimeTypes,
    maxBytesOverride: docRequirementMaxBytes,
  });

  const assetId = crypto.randomUUID();
  const signed = await signCloudinaryUpload({
    schoolCode: params.schoolCode,
    purpose: params.purpose,
    assetId,
    ext: policy.ext,
    folderPath,
    displayName: `${boundDocumentType || params.purpose}-${assetId.slice(0, 8)}`,
  });

  const sanitizedFileName = params.fileName.replace(/[^\w.\- ]+/g, '_').slice(0, 120);

  await dbQuery(
    `INSERT INTO public.media_assets
       (id, school_id, purpose, delivery_mode, public_id, asset_folder, document_type, application_draft_id,
        resource_type, format, bytes, owner_type, owner_id, uploaded_by, status, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'pending', $15::jsonb)`,
    [
      assetId,
      params.schoolId,
      params.purpose,
      policy.deliveryMode,
      signed.fullPublicId,
      signed.folder,
      boundDocumentType,
      boundDraftId,
      policy.resourceType,
      policy.ext,
      params.bytes,
      effectiveOwnerType ?? null,
      effectiveOwnerId ?? null,
      params.actor?.userId ?? null,
      JSON.stringify({
        originalFileName: sanitizedFileName,
        declaredMimeType: params.mimeType.toLowerCase(),
        folderMode: signed.folderMode,
        academicSessionId: boundAcademicSessionId,
        ...uploadContextMeta,
      }),
    ]
  );

  const uploadToken =
    params.purpose === 'admission_document' || params.purpose === 'student_document'
      ? signAdmissionUploadToken({
          assetId,
          schoolId: params.schoolId,
          publicId: signed.fullPublicId,
          documentType: boundDocumentType,
          draftId: boundDraftId,
          academicSessionId: boundAcademicSessionId,
          ttlSeconds: 3600,
        })
      : undefined;

  return {
    assetId,
    ...signed,
    documentType: boundDocumentType,
    draftId: boundDraftId,
    academicSessionId: boundAcademicSessionId,
    resourceType: policy.resourceType,
    maxBytes: policy.maxBytes,
    allowedFormats: policy.formats,
    ...(uploadToken ? { uploadToken } : {}),
  };
}

export async function finalizeUploadedAsset(params: {
  actor: AuthenticatedActor | null;
  schoolId: string;
  assetId: string;
  publicId: string;
  resourceType: 'image' | 'raw' | 'video';
  format?: string;
  bytes: number;
  width?: number;
  height?: number;
  secureUrl: string;
  cloudinaryAssetId?: string;
  providerVersion?: string | number;
  uploadToken?: string;
  requestId: string;
}) {
  const assetRes = await dbQuery<{
    id: string;
    school_id: string;
    public_id: string;
    asset_folder: string | null;
    document_type: string | null;
    application_draft_id: string | null;
    delivery_mode: 'public' | 'authenticated';
    uploaded_by: string | null;
    purpose: MediaPurpose;
    resource_type: 'image' | 'raw' | 'video';
    format: string;
    status: string;
    metadata: Record<string, unknown> | null;
  }>(
    `SELECT id, school_id, public_id, asset_folder, document_type, application_draft_id,
            delivery_mode, uploaded_by, purpose, resource_type, format, status, metadata
     FROM public.media_assets
     WHERE id = $1 AND school_id = $2
     LIMIT 1`,
    [params.assetId, params.schoolId]
  );

  const asset = assetRes.rows[0];
  if (!asset) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Pending media record not found.',
      httpStatus: 404,
    });
  }

  if (asset.status !== 'pending') {
    throw new DomainError({
      code: ERROR_CODES.VERSION_CONFLICT,
      message: 'Media asset is no longer pending verification.',
      httpStatus: 409,
    });
  }

  const academicSessionId =
    typeof asset.metadata?.academicSessionId === 'string' ? asset.metadata.academicSessionId : null;

  if (asset.purpose === 'admission_document') {
    if (params.uploadToken || !params.actor || !hasPermission(params.actor, 'admissions.manage')) {
      verifyAdmissionUploadToken(params.uploadToken, {
        assetId: asset.id,
        schoolId: asset.school_id,
        publicId: asset.public_id,
        documentType: asset.document_type,
        draftId: asset.application_draft_id,
        academicSessionId,
      });
    }
  } else if (!params.actor) {
    throw new DomainError({ code: ERROR_CODES.AUTH_REQUIRED, message: 'Authentication required.', httpStatus: 401 });
  } else if (asset.uploaded_by && params.actor.userId !== asset.uploaded_by) {
    requirePermission(params.actor, 'content.manage');
  } else if (!asset.uploaded_by) {
    requirePermission(params.actor, 'content.manage');
  }

  if (asset.public_id !== params.publicId) {
    throw new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message: 'Uploaded asset ID does not match signed upload authorization.',
      httpStatus: 422,
    });
  }

  if (params.resourceType !== asset.resource_type) {
    throw new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message: 'Uploaded resource type does not match signed upload policy.',
      httpStatus: 422,
    });
  }

  const rule = getUploadPolicyRule(asset.purpose);
  // Fail closed: inspect authoritative Cloudinary resource metadata
  const cloudInfo = await verifyUploadedResource(asset.public_id, asset.resource_type, asset.delivery_mode);

  if (cloudInfo.resourceType && cloudInfo.resourceType !== asset.resource_type) {
    throw new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message: 'Provider resource type mismatch detected.',
      httpStatus: 422,
    });
  }

  const expectedDeliveryType = asset.delivery_mode === 'authenticated' ? 'authenticated' : 'upload';
  if (cloudInfo.deliveryType && cloudInfo.deliveryType !== expectedDeliveryType) {
    throw new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message: 'Provider delivery type does not match required security posture.',
      httpStatus: 422,
    });
  }

  if (
    asset.asset_folder &&
    cloudInfo.assetFolder &&
    cloudInfo.assetFolder.trim().toLowerCase() !== asset.asset_folder.trim().toLowerCase()
  ) {
    throw new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message: 'Asset folder mismatch detected during verification.',
      httpStatus: 422,
    });
  }

  if (!Number.isFinite(cloudInfo.bytes) || cloudInfo.bytes <= 0) {
    throw new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message: 'Uploaded asset is empty or failed Cloudinary verification.',
      httpStatus: 422,
    });
  }
  if (cloudInfo.bytes > rule.maxBytes) {
    throw new DomainError({
      code: ERROR_CODES.FILE_TOO_LARGE,
      message: `Uploaded file exceeds maximum allowed size of ${Math.round(rule.maxBytes / (1024 * 1024))}MB.`,
      httpStatus: 413,
    });
  }

  const cloudFormat = cloudInfo.format.trim().toLowerCase();
  const effectiveFormat = (cloudFormat || asset.format || '').toLowerCase();
  if (asset.resource_type === 'image') {
    if (!cloudFormat || !(rule.formats as readonly string[]).includes(cloudFormat)) {
      throw new DomainError({
        code: ERROR_CODES.UPLOAD_REJECTED,
        message: `Uploaded image format (${cloudFormat || 'unknown'}) is not permitted for ${asset.purpose}.`,
        httpStatus: 422,
      });
    }
  } else {
    if (
      !(rule.formats as readonly string[]).includes(effectiveFormat) ||
      (cloudFormat && !(rule.formats as readonly string[]).includes(cloudFormat))
    ) {
      throw new DomainError({
        code: ERROR_CODES.UPLOAD_REJECTED,
        message: `Uploaded file format (${effectiveFormat || 'unknown'}) is not permitted for ${asset.purpose}.`,
        httpStatus: 422,
      });
    }
    if (effectiveFormat === 'pdf') {
      if (!asset.public_id.toLowerCase().endsWith('.pdf')) {
        throw new DomainError({
          code: ERROR_CODES.UPLOAD_REJECTED,
          message: 'Raw PDF asset missing mandatory .pdf extension in public ID.',
          httpStatus: 422,
        });
      }
      const isValidPdfHeader = await verifyRawPdfMagicBytes({
        publicId: asset.public_id,
        deliveryMode: asset.delivery_mode,
      });
      if (!isValidPdfHeader) {
        await destroyCloudinaryAsset(asset.public_id, asset.resource_type, asset.delivery_mode).catch(() => undefined);
        await dbQuery(
          `UPDATE public.media_assets SET status = 'quarantined', updated_at = now() WHERE id = $1`,
          [asset.id]
        ).catch(() => undefined);
        throw new DomainError({
          code: ERROR_CODES.UPLOAD_REJECTED,
          message: 'Uploaded file failed PDF content header verification.',
          httpStatus: 422,
        });
      }
    }
  }

  const storedUrl = asset.delivery_mode === 'public' ? cloudInfo.secureUrl : null;
  const resolvedCloudinaryAssetId = cloudInfo.assetId || params.cloudinaryAssetId || null;
  const resolvedFolder = cloudInfo.assetFolder || asset.asset_folder || null;
  const resolvedVersion =
    cloudInfo.version || (params.providerVersion !== undefined ? String(params.providerVersion) : null);

  const updateRes = await dbQuery(
    `UPDATE public.media_assets
     SET resource_type = $3,
         format = $4,
         bytes = $5,
         width = $6,
         height = $7,
         secure_url = $8,
         cloudinary_asset_id = COALESCE($9, cloudinary_asset_id),
         asset_folder = COALESCE($10, asset_folder),
         provider_version = COALESCE($11, provider_version),
         technical_verified_at = now(),
         status = 'verified',
         updated_at = now()
     WHERE id = $1 AND school_id = $2 AND status = 'pending'`,
    [
      asset.id,
      asset.school_id,
      asset.resource_type,
      effectiveFormat,
      cloudInfo.bytes,
      cloudInfo.width ?? null,
      cloudInfo.height ?? null,
      storedUrl,
      resolvedCloudinaryAssetId,
      resolvedFolder,
      resolvedVersion,
    ]
  );

  if ((updateRes.rowCount ?? 0) === 0) {
    throw new DomainError({
      code: ERROR_CODES.VERSION_CONFLICT,
      message: 'Media asset was already finalized concurrently.',
      httpStatus: 409,
    });
  }

  return {
    id: asset.id,
    purpose: asset.purpose,
    documentType: asset.document_type,
    draftId: asset.application_draft_id,
    cloudinaryAssetId: resolvedCloudinaryAssetId,
    assetFolder: resolvedFolder,
    deliveryMode: asset.delivery_mode,
    status: 'verified',
    publicUrl: storedUrl,
    ...(params.uploadToken ? { uploadToken: params.uploadToken } : {}),
  };
}

async function resolveAssetAuthorizationSubject(params: {
  actor: AuthenticatedActor | null;
  asset: {
    id: string;
    school_id: string;
    purpose: MediaPurpose;
    delivery_mode: 'public' | 'authenticated';
    owner_type: string | null;
    owner_id: string | null;
    application_draft_id: string | null;
  };
  draftId?: string;
  draftToken?: string;
  applicationNumber?: string;
  trackingToken?: string;
}): Promise<string> {
  const { actor, asset } = params;

  // 1. Authorized applicant draft preview (pre-submission) using valid draft token
  if (
    asset.application_draft_id &&
    params.draftId &&
    params.draftToken &&
    params.draftId === asset.application_draft_id
  ) {
    const draftRes = await dbQuery<{ draft_token_hash: string; status: string; expires_at: Date }>(
      `SELECT draft_token_hash, status, expires_at
       FROM public.admission_drafts
       WHERE id = $1 AND school_id = $2
       LIMIT 1`,
      [params.draftId, asset.school_id]
    );
    const draft = draftRes.rows[0];
    if (
      draft &&
      draft.status === 'active' &&
      new Date(draft.expires_at).getTime() > Date.now() &&
      verifyDraftTokenMatch(params.draftToken, draft.draft_token_hash)
    ) {
      return `draft:${params.draftId}`;
    }
  }

  // 2. Authorized applicant status/correction preview using applicationNumber + trackingToken
  if (params.applicationNumber && params.trackingToken) {
    const admMatch = await dbQuery<{ id: string }>(
      `SELECT a.id
       FROM public.admissions a
       WHERE a.school_id = $1
         AND a.application_number = $2
         AND a.status_lookup_token_hash = $3
         AND (
           EXISTS (SELECT 1 FROM public.admission_documents ad WHERE ad.admission_id = a.id AND ad.media_asset_id = $4)
           OR EXISTS (
             SELECT 1 FROM public.admission_document_versions adv
             JOIN public.admission_documents ad ON ad.id = adv.admission_document_id
             WHERE ad.admission_id = a.id AND adv.media_asset_id = $4
           )
           OR (a.draft_id IS NOT NULL AND a.draft_id = $5)
         )
       LIMIT 1`,
      [
        asset.school_id,
        params.applicationNumber.trim(),
        hashToken(params.trackingToken.trim()),
        asset.id,
        asset.application_draft_id,
      ]
    );
    if ((admMatch.rowCount ?? 0) > 0) {
      return `app:${admMatch.rows[0]!.id}`;
    }
  }

  // All other protected asset access requires authenticated, password-activated membership inside the same school
  if (!actor || actor.schoolId !== asset.school_id) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Authorized school membership is required to access this document.',
      httpStatus: 403,
    });
  }
  if (actor.mustChangePassword) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Temporary password must be changed before accessing private school documents.',
      httpStatus: 403,
    });
  }

  if (actor.permissions.has('*')) {
    return actor.userId;
  }

  // 3. Student permanent vault binding (student_documents)
  const vaultRes = await dbQuery<{
    student_id: string;
    document_type: string;
    is_visible_to_student: boolean;
    is_visible_to_guardian: boolean;
  }>(
    `SELECT student_id, document_type, is_visible_to_student, is_visible_to_guardian
     FROM public.student_documents
     WHERE school_id = $1 AND media_asset_id = $2 AND status = 'active'
     LIMIT 1`,
    [asset.school_id, asset.id]
  );
  if (vaultRes.rows[0]) {
    await assertStudentDocumentAccess(actor, vaultRes.rows[0].student_id, asset.purpose, {
      studentVisible: vaultRes.rows[0].is_visible_to_student,
      guardianVisible: vaultRes.rows[0].is_visible_to_guardian,
      documentType: vaultRes.rows[0].document_type,
    });
    return actor.userId;
  }

  // 4. Admission document / version binding
  const admDocRes = await dbQuery<{ admission_id: string }>(
    `SELECT ad.admission_id
     FROM public.admission_documents ad
     WHERE ad.school_id = $1 AND ad.media_asset_id = $2
     UNION ALL
     SELECT ad.admission_id
     FROM public.admission_document_versions adv
     JOIN public.admission_documents ad ON ad.id = adv.admission_document_id
     WHERE adv.school_id = $1 AND adv.media_asset_id = $2
     LIMIT 1`,
    [asset.school_id, asset.id]
  );
  if ((admDocRes.rowCount ?? 0) > 0) {
    requirePermission(actor, 'admissions.manage');
    return actor.userId;
  }

  // 5. Direct student owner binding
  if (asset.owner_type === 'student' && asset.owner_id) {
    await assertStudentDocumentAccess(actor, asset.owner_id, asset.purpose);
    return actor.userId;
  }

  // 6. Homework submission strict section scope
  if (asset.purpose === 'homework_submission') {
    const subRes = await dbQuery<{
      student_id: string;
      academic_session_id: string;
      section_id: string;
    }>(
      `SELECT se.student_id, hw.academic_session_id, hw.section_id
       FROM public.homework_submissions hs
       JOIN public.homework hw ON hw.id = hs.homework_id AND hw.school_id = hs.school_id
       JOIN public.student_enrollments se ON se.id = hs.enrollment_id AND se.school_id = hs.school_id
       WHERE hs.school_id = $1 AND hs.attachment_asset_id = $2
       LIMIT 1`,
      [asset.school_id, asset.id]
    );
    const sub = subRes.rows[0];
    if (!sub) {
      requirePermission(actor, 'academics.manage');
      return actor.userId;
    }
    if (actor.activeRole === 'teacher') {
      await assertTeacherSectionScope(actor, sub.academic_session_id, sub.section_id);
      return actor.userId;
    }
    await assertStudentDocumentAccess(actor, sub.student_id, 'homework_submission');
    return actor.userId;
  }

  // 7. Homework attachment strict enrollment/teacher scope
  if (asset.purpose === 'homework_attachment') {
    const hwRes = await dbQuery<{ academic_session_id: string; section_id: string }>(
      `SELECT academic_session_id, section_id
       FROM public.homework
       WHERE school_id = $1 AND attachment_asset_id = $2
       LIMIT 1`,
      [asset.school_id, asset.id]
    );
    const hw = hwRes.rows[0];
    if (!hw) {
      requirePermission(actor, 'academics.manage');
      return actor.userId;
    }
    if (hasPermission(actor, 'academics.manage')) {
      return actor.userId;
    }
    if (actor.activeRole === 'teacher') {
      await assertTeacherSectionScope(actor, hw.academic_session_id, hw.section_id);
      return actor.userId;
    }
    if (actor.activeRole === 'student' && actor.studentId) {
      const enr = await dbQuery(
        `SELECT 1 FROM public.student_enrollments
         WHERE school_id = $1 AND student_id = $2 AND academic_session_id = $3 AND section_id = $4 AND status IN ('active', 'completed', 'retained', 'graduated')
         LIMIT 1`,
        [actor.schoolId, actor.studentId, hw.academic_session_id, hw.section_id]
      );
      if ((enr.rowCount ?? 0) > 0) return actor.userId;
    }
    if (actor.activeRole === 'guardian' && actor.linkedStudentIds.size > 0) {
      const eligibleIds = Array.from(actor.linkedStudentIds).filter((sid) => {
        const sc = actor.linkedStudentScopes.get(sid);
        return sc === 'full' || sc === 'academics_only';
      });
      if (eligibleIds.length > 0) {
        const enr = await dbQuery(
          `SELECT 1 FROM public.student_enrollments
           WHERE school_id = $1 AND student_id = ANY($2::uuid[]) AND academic_session_id = $3 AND section_id = $4
           LIMIT 1`,
          [actor.schoolId, eligibleIds, hw.academic_session_id, hw.section_id]
        );
        if ((enr.rowCount ?? 0) > 0) return actor.userId;
      }
    }
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'You are not assigned or enrolled for this homework attachment.',
      httpStatus: 403,
    });
  }

  // 8. Teacher photo restricted to teachers.manage or self
  if (asset.purpose === 'teacher_photo') {
    if (hasPermission(actor, 'teachers.manage')) return actor.userId;
    if (actor.activeRole === 'teacher' && actor.teacherId && asset.owner_id === actor.teacherId) {
      return actor.userId;
    }
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Access restricted to personnel administrators or the profile owner.',
      httpStatus: 403,
    });
  }

  if (asset.purpose === 'admission_document') {
    requirePermission(actor, 'admissions.manage');
    return actor.userId;
  }
  if (asset.purpose === 'student_photo' || asset.purpose === 'student_document' || asset.purpose === 'certificate') {
    requireAnyPermission(actor, ['students.read', 'students.manage']);
    return actor.userId;
  }
  if (asset.purpose === 'report_card') {
    requirePermission(actor, 'exams.manage');
    return actor.userId;
  }

  requirePermission(actor, 'content.manage');
  return actor.userId;
}

export async function authorizeAssetDownload(params: {
  actor: AuthenticatedActor | null;
  assetId: string;
  download?: boolean;
  draftId?: string;
  draftToken?: string;
  applicationNumber?: string;
  trackingToken?: string;
  requestId?: string;
}) {
  const res = await dbQuery<{
    id: string;
    school_id: string;
    purpose: MediaPurpose;
    delivery_mode: 'public' | 'authenticated';
    public_id: string;
    resource_type: 'image' | 'raw' | 'video';
    format: string | null;
    secure_url: string | null;
    owner_type: string | null;
    owner_id: string | null;
    application_draft_id: string | null;
    metadata: Record<string, unknown> | null;
    status: string;
  }>(
    `SELECT id, school_id, purpose, delivery_mode, public_id, resource_type, format,
            secure_url, owner_type, owner_id, application_draft_id, metadata, status
     FROM public.media_assets
     WHERE id = $1 AND status = 'verified'
     LIMIT 1`,
    [params.assetId]
  );

  const asset = res.rows[0];
  if (!asset) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Requested document or image was not found.',
      httpStatus: 404,
    });
  }

  if (asset.delivery_mode === 'public') {
    return {
      url: generateProtectedDeliveryUrl({
        publicId: asset.public_id,
        resourceType: asset.resource_type,
        deliveryMode: 'public',
        secureUrl: asset.secure_url,
        format: asset.format,
      }),
      deliveryMode: 'public' as const,
      resourceType: asset.resource_type,
      format: asset.format,
      fileName:
        (typeof asset.metadata?.originalFileName === 'string' && asset.metadata.originalFileName) ||
        `${asset.id}.${asset.format || 'bin'}`,
    };
  }

  const subjectKey = await resolveAssetAuthorizationSubject({
    actor: params.actor,
    asset,
    draftId: params.draftId,
    draftToken: params.draftToken,
    applicationNumber: params.applicationNumber,
    trackingToken: params.trackingToken,
  });

  const download = Boolean(params.download);
  const { token, expiresInSeconds } = signMediaAccessToken({
    assetId: asset.id,
    schoolId: asset.school_id,
    subjectKey,
    download,
  });

  await dbQuery(
    `INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, request_id, changes_json)
     VALUES ($1, $2, $3, 'media.access_authorize', 'media_asset', $4, $5, $6::jsonb)`,
    [
      asset.school_id,
      params.actor?.userId ?? null,
      params.actor?.activeRole ?? 'applicant',
      asset.id,
      params.requestId ?? null,
      JSON.stringify({ purpose: asset.purpose, download, subjectKey }),
    ]
  ).catch(() => undefined);

  const fileName =
    (typeof asset.metadata?.originalFileName === 'string' && asset.metadata.originalFileName) ||
    `${asset.id}.${asset.format || (asset.resource_type === 'raw' ? 'pdf' : 'jpg')}`;

  return {
    url: `/api/v1/media/${asset.id}/access?mode=stream&download=${download ? '1' : '0'}&token=${encodeURIComponent(token)}`,
    deliveryMode: 'authenticated' as const,
    expiresInSeconds,
    resourceType: asset.resource_type,
    format: asset.format,
    fileName,
  };
}

export async function streamAuthorizedMediaAsset(params: {
  assetId: string;
  token: string;
  download: boolean;
  requestId: string;
}) {
  const res = await dbQuery<{
    id: string;
    school_id: string;
    purpose: MediaPurpose;
    delivery_mode: 'public' | 'authenticated';
    public_id: string;
    resource_type: 'image' | 'raw' | 'video';
    format: string | null;
    secure_url: string | null;
    metadata: Record<string, unknown> | null;
  }>(
    `SELECT id, school_id, purpose, delivery_mode, public_id, resource_type, format, secure_url, metadata
     FROM public.media_assets
     WHERE id = $1 AND status = 'verified'
     LIMIT 1`,
    [params.assetId]
  );
  const asset = res.rows[0];
  if (!asset) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Requested document was not found or is unavailable.',
      httpStatus: 404,
    });
  }

  const verified = verifyMediaAccessToken(params.token, {
    assetId: asset.id,
    schoolId: asset.school_id,
    download: params.download,
  });

  const downloaded = await fetchProtectedCloudinaryBytes({
    publicId: asset.public_id,
    resourceType: asset.resource_type,
    deliveryMode: asset.delivery_mode,
    format: asset.format,
    secureUrl: asset.secure_url,
  });

  const safeExt = asset.format || (asset.resource_type === 'raw' ? 'pdf' : 'jpg');
  const rawName =
    (typeof asset.metadata?.originalFileName === 'string' && asset.metadata.originalFileName) ||
    `${asset.id}.${safeExt}`;
  const cleanName = rawName.replace(/[^a-zA-Z0-9._-]+/g, '_');

  await dbQuery(
    `INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, request_id, changes_json)
     VALUES ($1, NULL, 'stream_token', 'media.access_stream', 'media_asset', $2, $3, $4::jsonb)`,
    [
      asset.school_id,
      asset.id,
      params.requestId,
      JSON.stringify({ subjectKey: verified.subjectKey, download: params.download }),
    ]
  ).catch(() => undefined);

  return {
    buffer: downloaded.buffer,
    contentType:
      asset.resource_type === 'raw' || asset.format === 'pdf'
        ? 'application/pdf'
        : downloaded.contentType,
    fileName: cleanName,
    download: params.download,
  };
}

export async function fetchAuthorizedMediaBufferForActor(params: {
  actor: AuthenticatedActor;
  assetId: string;
  schoolId: string;
}) {
  const res = await dbQuery<{
    id: string;
    school_id: string;
    purpose: MediaPurpose;
    delivery_mode: 'public' | 'authenticated';
    public_id: string;
    resource_type: 'image' | 'raw' | 'video';
    format: string | null;
    secure_url: string | null;
    owner_type: string | null;
    owner_id: string | null;
    application_draft_id: string | null;
    metadata: Record<string, unknown> | null;
  }>(
    `SELECT id, school_id, purpose, delivery_mode, public_id, resource_type, format,
            secure_url, owner_type, owner_id, application_draft_id, metadata
     FROM public.media_assets
     WHERE id = $1 AND school_id = $2 AND status = 'verified'
     LIMIT 1`,
    [params.assetId, params.schoolId]
  );
  const asset = res.rows[0];
  if (!asset) return null;

  await resolveAssetAuthorizationSubject({ actor: params.actor, asset });

  const downloaded = await fetchProtectedCloudinaryBytes({
    publicId: asset.public_id,
    resourceType: asset.resource_type,
    deliveryMode: asset.delivery_mode,
    format: asset.format,
    secureUrl: asset.secure_url,
  });

  const safeExt = asset.format || (asset.resource_type === 'raw' ? 'pdf' : 'jpg');
  const fileName =
    (typeof asset.metadata?.originalFileName === 'string' && asset.metadata.originalFileName) ||
    `${asset.id}.${safeExt}`;

  return {
    buffer: downloaded.buffer,
    contentType: downloaded.contentType,
    format: safeExt,
    fileName: fileName.replace(/[^a-zA-Z0-9._-]+/g, '_'),
  };
}

export async function migrateAssetDynamicFolder(params: {
  actor: AuthenticatedActor;
  assetId: string;
  targetFolder: string;
  dryRun?: boolean;
  requestId: string;
}) {
  requirePermission(params.actor, 'admissions.manage');
  const res = await dbQuery<{
    id: string;
    school_id: string;
    public_id: string;
    resource_type: 'image' | 'raw' | 'video';
    delivery_mode: 'public' | 'authenticated';
    asset_folder: string | null;
  }>(
    `SELECT id, school_id, public_id, resource_type, delivery_mode, asset_folder
     FROM public.media_assets
     WHERE id = $1 AND school_id = $2 AND status <> 'deleted'
     LIMIT 1`,
    [params.assetId, params.actor.schoolId]
  );
  const asset = res.rows[0];
  if (!asset) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Media asset not found.', httpStatus: 404 });
  }

  const result = await moveCloudinaryAssetFolder({
    publicId: asset.public_id,
    resourceType: asset.resource_type,
    deliveryMode: asset.delivery_mode,
    targetAssetFolder: params.targetFolder,
    dryRun: params.dryRun,
  });

  if (result.moved) {
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE public.media_assets SET asset_folder = $2, updated_at = now() WHERE id = $1`,
        [asset.id, params.targetFolder]
      );
      await writeAuditLog(client, {
        schoolId: params.actor.schoolId,
        actorId: params.actor.userId,
        actorRole: params.actor.activeRole,
        operation: 'media.folder_move',
        resourceType: 'media_asset',
        resourceId: asset.id,
        requestId: params.requestId,
        changes: { previousFolder: asset.asset_folder, targetFolder: params.targetFolder },
      });
    });
  }

  return result;
}

const ORPHAN_ACTIVE_REFERENCES_SQL = (alias: string) => `
  NOT EXISTS (SELECT 1 FROM public.admission_documents ad WHERE ad.media_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.admission_document_versions adv WHERE adv.media_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.student_documents sd WHERE sd.media_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.students st WHERE st.profile_photo_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.profile_photo_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.homework hw WHERE hw.attachment_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.homework_submissions hs WHERE hs.attachment_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.gallery_albums ga WHERE ga.cover_image_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.gallery_images gi WHERE gi.media_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.notices n WHERE n.attachment_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.events ev WHERE ev.image_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.certificates cert WHERE cert.pdf_asset_id = ${alias}.id)
  AND NOT EXISTS (SELECT 1 FROM public.report_cards rc WHERE rc.pdf_asset_id = ${alias}.id)
  AND NOT EXISTS (
    SELECT 1 FROM public.admission_drafts dr
    WHERE dr.id = ${alias}.application_draft_id
      AND dr.status = 'active'
      AND dr.expires_at > now()
  )
  AND ${alias}.owner_type IS DISTINCT FROM 'admission'
`;

export async function assertAttachableMediaAsset(
  client: PoolClient,
  params: {
    schoolId: string;
    assetId: string;
    allowedPurposes?: readonly MediaPurpose[];
  }
) {
  const res = await client.query<{
    id: string;
    school_id: string;
    purpose: MediaPurpose;
    status: string;
  }>(
    `SELECT id, school_id, purpose, status
     FROM public.media_assets
     WHERE id = $1 AND school_id = $2
     FOR UPDATE`,
    [params.assetId, params.schoolId]
  );
  const asset = res.rows[0];
  if (!asset) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Referenced media asset was not found.',
      httpStatus: 404,
    });
  }
  if (asset.status !== 'verified') {
    throw new DomainError({
      code: ERROR_CODES.VERSION_CONFLICT,
      message: `Media asset has status '${asset.status}' and cannot be attached.`,
      httpStatus: 409,
    });
  }
  if (params.allowedPurposes && !params.allowedPurposes.includes(asset.purpose)) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Media asset purpose does not match this target record.',
      httpStatus: 400,
    });
  }
  return asset;
}

export async function cleanupExpiredDraftsAndOrphanMedia(options?: {
  schoolId?: string;
  dryRun?: boolean;
  graceHours?: number;
  batchLimit?: number;
}) {
  const dryRun = options?.dryRun ?? true;
  const graceHours = options?.graceHours ?? getServerEnv().ORPHAN_ASSET_GRACE_HOURS;
  const batchLimit = Math.min(200, Math.max(1, options?.batchLimit ?? 50));
  const schoolIdParam = options?.schoolId ?? null;
  const refSqlMa = ORPHAN_ACTIVE_REFERENCES_SQL('ma');
  const refSqlTarget = ORPHAN_ACTIVE_REFERENCES_SQL('target');

  type CandidateAsset = {
    id: string;
    school_id: string;
    public_id: string;
    resource_type: 'image' | 'raw' | 'video';
    delivery_mode: 'public' | 'authenticated';
    purpose: string;
    status: string;
    previous_status?: string;
  };

  if (dryRun) {
    const expPreview = await dbQuery<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM public.admission_drafts
       WHERE status = 'active'
         AND expires_at < now()
         AND ($1::uuid IS NULL OR school_id = $1)`,
      [schoolIdParam]
    );
    const expiredDraftsCount = Number(expPreview.rows[0]?.count ?? 0);

    const candidateRes = await dbQuery<CandidateAsset>(
      `SELECT ma.id, ma.school_id, ma.public_id, ma.resource_type, ma.delivery_mode, ma.purpose, ma.status
       FROM public.media_assets ma
       WHERE ($2::uuid IS NULL OR ma.school_id = $2)
         AND (
           (ma.status IN ('pending', 'verified') AND ma.created_at < now() - ($1 || ' hours')::interval)
           OR (
             ma.status = 'quarantined'
             AND (
               (NOT (ma.metadata ? 'deletionClaim') AND ma.created_at < now() - ($1 || ' hours')::interval)
               OR (ma.metadata->'deletionClaim'->>'status' = 'failed_retryable')
               OR (
                 NULLIF(ma.metadata->'deletionClaim'->>'claimedAt', '') IS NOT NULL
                 AND (ma.metadata->'deletionClaim'->>'claimedAt')::timestamptz < now() - interval '15 minutes'
               )
             )
           )
         )
         AND ${refSqlMa}
       ORDER BY ma.created_at ASC
       LIMIT $3`,
      [String(graceHours), schoolIdParam, batchLimit]
    );

    return {
      dryRun: true,
      graceHours,
      expiredDrafts: expiredDraftsCount,
      orphanAssets: candidateRes.rows.length,
      cleanedAssets: 0,
      expiredDraftsMarked: expiredDraftsCount,
      orphanCandidatesFound: candidateRes.rows.length,
      cleanedCount: 0,
      failedCount: 0,
      reconciledNotFoundCount: 0,
      skippedDueToLock: false,
      candidateIds: candidateRes.rows.map((c) => c.id),
    };
  }

  // TX1: Acquire overlap lock, expire stale leases/drafts, create running job_run, and atomically claim candidates
  const claimPhase = await withTransaction(async (client) => {
    const lockRes = await client.query<{ acquired: boolean }>(
      `SELECT pg_try_advisory_xact_lock(hashtext('media.orphan_cleanup')) AS acquired`
    );
    if (!lockRes.rows[0]?.acquired) {
      return { skippedDueToLock: true as const, expiredDraftsCount: 0, jobRunId: null, candidates: [] as CandidateAsset[] };
    }

    await client.query(
      `UPDATE public.job_runs
       SET status = 'failed',
           finished_at = now(),
           details_json = COALESCE(details_json, '{}'::jsonb) || jsonb_build_object('error', 'Stale lease expired after 15m')
       WHERE job_name = 'media.orphan_cleanup'
         AND status = 'running'
         AND started_at < now() - interval '15 minutes'`
    );

    const activeRun = await client.query<{ id: string }>(
      `SELECT id FROM public.job_runs
       WHERE job_name = 'media.orphan_cleanup' AND status = 'running'
       LIMIT 1`
    );
    if ((activeRun.rowCount ?? 0) > 0) {
      return { skippedDueToLock: true as const, expiredDraftsCount: 0, jobRunId: null, candidates: [] as CandidateAsset[] };
    }

    const expUpd = await client.query<{ id: string }>(
      `UPDATE public.admission_drafts
       SET status = 'expired', updated_at = now()
       WHERE status = 'active'
         AND expires_at < now()
         AND ($1::uuid IS NULL OR school_id = $1)
       RETURNING id`,
      [schoolIdParam]
    );
    const expiredDraftsCount = expUpd.rowCount ?? 0;

    const jobRunRes = await client.query<{ id: string }>(
      `INSERT INTO public.job_runs (job_name, status, details_json)
       VALUES ('media.orphan_cleanup', 'running', $1::jsonb)
       RETURNING id`,
      [JSON.stringify({ schoolId: schoolIdParam, graceHours, batchLimit })]
    );
    const jobRunId = jobRunRes.rows[0]?.id ?? null;

    const candidateRes = await client.query<CandidateAsset>(
      `SELECT ma.id, ma.school_id, ma.public_id, ma.resource_type, ma.delivery_mode, ma.purpose, ma.status
       FROM public.media_assets ma
       WHERE ($2::uuid IS NULL OR ma.school_id = $2)
         AND (
           (ma.status IN ('pending', 'verified') AND ma.created_at < now() - ($1 || ' hours')::interval)
           OR (
             ma.status = 'quarantined'
             AND (
               (NOT (ma.metadata ? 'deletionClaim') AND ma.created_at < now() - ($1 || ' hours')::interval)
               OR (ma.metadata->'deletionClaim'->>'status' = 'failed_retryable')
               OR (
                 NULLIF(ma.metadata->'deletionClaim'->>'claimedAt', '') IS NOT NULL
                 AND (ma.metadata->'deletionClaim'->>'claimedAt')::timestamptz < now() - interval '15 minutes'
               )
             )
           )
         )
         AND ${refSqlMa}
       ORDER BY ma.created_at ASC
       LIMIT $3
       FOR UPDATE OF ma SKIP LOCKED`,
      [String(graceHours), schoolIdParam, batchLimit]
    );

    const candidates = candidateRes.rows;
    if (candidates.length > 0) {
      await client.query(
        `UPDATE public.media_assets
         SET status = 'quarantined',
             metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
               'deletionClaim', jsonb_build_object(
                 'jobRunId', COALESCE($2::text, 'unknown'),
                 'claimedAt', now()::text,
                 'status', 'claimed',
                 'previousStatus', COALESCE(metadata->'deletionClaim'->>'previousStatus', status),
                 'attempts', COALESCE((metadata->'deletionClaim'->>'attempts')::int, 0) + 1
               )
             ),
             updated_at = now()
         WHERE id = ANY($1::uuid[])`,
        [candidates.map((c) => c.id), jobRunId]
      );
    }

    return {
      skippedDueToLock: false as const,
      expiredDraftsCount,
      jobRunId,
      candidates,
    };
  });

  if (claimPhase.skippedDueToLock) {
    return {
      dryRun: false,
      graceHours,
      expiredDrafts: 0,
      orphanAssets: 0,
      cleanedAssets: 0,
      expiredDraftsMarked: 0,
      orphanCandidatesFound: 0,
      cleanedCount: 0,
      failedCount: 0,
      reconciledNotFoundCount: 0,
      skippedDueToLock: true,
      candidateIds: [] as string[],
    };
  }

  let cleanedCount = 0;
  let failedCount = 0;
  let reconciledNotFoundCount = 0;

  for (const candidate of claimPhase.candidates) {
    try {
      // Defensive re-verify orphan condition right before provider call
      const stillOrphan = await dbQuery<{ id: string; is_unreferenced: boolean }>(
        `SELECT target.id, (${refSqlTarget}) AS is_unreferenced
         FROM public.media_assets target
         WHERE target.id = $1
           AND target.status = 'quarantined'
         LIMIT 1`,
        [candidate.id]
      );
      const checkRow = stillOrphan.rows[0];
      if (!checkRow || !checkRow.is_unreferenced) {
        if (checkRow && !checkRow.is_unreferenced) {
          await dbQuery(
            `UPDATE public.media_assets
             SET status = COALESCE(NULLIF(metadata->'deletionClaim'->>'previousStatus', ''), 'verified'),
                 metadata = COALESCE(metadata, '{}'::jsonb) - 'deletionClaim',
                 updated_at = now()
             WHERE id = $1 AND status = 'quarantined'`,
            [candidate.id]
          );
        }
        continue;
      }

      const destroyRes = await destroyCloudinaryAsset(
        candidate.public_id,
        candidate.resource_type,
        candidate.delivery_mode
      );

      await withTransaction(async (client) => {
        const finalCheck = await client.query<{ id: string; is_unreferenced: boolean }>(
          `SELECT target.id, (${refSqlTarget}) AS is_unreferenced
           FROM public.media_assets target
           WHERE target.id = $1
           FOR UPDATE OF target`,
          [candidate.id]
        );
        const lockedRow = finalCheck.rows[0];
        if (!lockedRow || !lockedRow.is_unreferenced) {
          throw new DomainError({
            code: ERROR_CODES.VERSION_CONFLICT,
            message: 'Asset acquired an active reference before final deletion commit.',
            httpStatus: 409,
          });
        }
        await client.query(
          `UPDATE public.media_assets
           SET status = 'deleted',
               metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
                 'deletedAt', now()::text,
                 'destroyOutcome', $2::text
               ) - 'deletionClaim',
               updated_at = now()
           WHERE id = $1`,
          [candidate.id, destroyRes.outcome]
        );
      });

      cleanedCount++;
      if (destroyRes.outcome === 'not_found') {
        reconciledNotFoundCount++;
      }
    } catch (err) {
      failedCount++;
      const rawMsg = err instanceof Error ? err.message : 'Cloudinary delete failed';
      const safeError = rawMsg.slice(0, 240);
      await dbQuery(
        `UPDATE public.media_assets
         SET status = 'quarantined',
             metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
               'deletionClaim',
               COALESCE(metadata->'deletionClaim', '{}'::jsonb) || jsonb_build_object(
                 'status', 'failed_retryable',
                 'failedAt', now()::text,
                 'lastError', $2::text
               )
             ),
             updated_at = now()
         WHERE id = $1`,
        [candidate.id, safeError]
      ).catch(() => undefined);
    }
  }

  const finalJobStatus =
    failedCount > 0 && cleanedCount === 0 ? 'failed' : failedCount > 0 ? 'partial' : 'succeeded';
  const detailsPayload = JSON.stringify({
    expiredDraftsMarked: claimPhase.expiredDraftsCount,
    candidateCount: claimPhase.candidates.length,
    cleanedCount,
    failedCount,
    reconciledNotFoundCount,
    graceHours,
  });

  if (claimPhase.jobRunId) {
    await dbQuery(
      `UPDATE public.job_runs
       SET status = $2, details_json = $3::jsonb, finished_at = now()
       WHERE id = $1`,
      [claimPhase.jobRunId, finalJobStatus, detailsPayload]
    ).catch(() => undefined);
  } else {
    await dbQuery(
      `INSERT INTO public.job_runs (job_name, status, details_json, finished_at)
       VALUES ('media.orphan_cleanup', $1, $2::jsonb, now())`,
      [finalJobStatus, detailsPayload]
    ).catch(() => undefined);
  }

  return {
    dryRun: false,
    graceHours,
    expiredDrafts: claimPhase.expiredDraftsCount,
    orphanAssets: claimPhase.candidates.length,
    cleanedAssets: cleanedCount,
    expiredDraftsMarked: claimPhase.expiredDraftsCount,
    orphanCandidatesFound: claimPhase.candidates.length,
    cleanedCount,
    failedCount,
    reconciledNotFoundCount,
    skippedDueToLock: false,
    candidateIds: claimPhase.candidates.map((c) => c.id),
  };
}

export async function deleteMediaAsset(params: {
  actor: AuthenticatedActor;
  assetId: string;
  requestId: string;
}) {
  const refSqlTarget = ORPHAN_ACTIVE_REFERENCES_SQL('target');

  const claimedAsset = await withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      purpose: MediaPurpose;
      public_id: string;
      resource_type: 'image' | 'raw' | 'video';
      delivery_mode: 'public' | 'authenticated';
      status: string;
      metadata: Record<string, unknown> | null;
    }>(
      `SELECT id, purpose, public_id, resource_type, delivery_mode, status, metadata
       FROM public.media_assets
       WHERE id = $1 AND school_id = $2 AND status <> 'deleted'
       FOR UPDATE`,
      [params.assetId, params.actor.schoolId]
    );

    const asset = res.rows[0];
    if (!asset) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Media asset not found.', httpStatus: 404 });
    }

    if (asset.purpose === 'teacher_photo') {
      requireAnyPermission(params.actor, ['teachers.manage', 'content.manage']);
    } else if (asset.purpose === 'student_photo' || asset.purpose === 'student_document') {
      requireAnyPermission(params.actor, ['students.manage', 'content.manage']);
    } else if (asset.purpose === 'admission_document') {
      requireAnyPermission(params.actor, ['admissions.manage', 'content.manage']);
    } else if (asset.purpose === 'report_card') {
      requireAnyPermission(params.actor, ['exams.manage', 'content.manage']);
    } else {
      requirePermission(params.actor, 'content.manage');
    }

    const activeClaim =
      asset.metadata && typeof asset.metadata.deletionClaim === 'object' && asset.metadata.deletionClaim !== null
        ? (asset.metadata.deletionClaim as { status?: string; claimedAt?: string })
        : null;
    const claimedAtMs = activeClaim?.claimedAt ? Date.parse(activeClaim.claimedAt) : Number.NaN;
    if (
      activeClaim?.status === 'claimed' &&
      Number.isFinite(claimedAtMs) &&
      Date.now() - claimedAtMs < 15 * 60 * 1000
    ) {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'Media asset deletion is already in progress.',
        httpStatus: 409,
      });
    }

    const refCheck = await client.query<{ id: string }>(
      `SELECT target.id
       FROM public.media_assets target
       WHERE target.id = $1 AND ${refSqlTarget}
       LIMIT 1`,
      [asset.id]
    );
    if ((refCheck.rowCount ?? 0) === 0) {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'Cannot delete a verified media asset that is actively referenced by school records.',
        httpStatus: 409,
      });
    }

    await client.query(
      `UPDATE public.media_assets
       SET status = 'quarantined',
           metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
             'deletionClaim', jsonb_build_object(
               'jobRunId', 'manual',
               'claimedAt', now()::text,
               'status', 'claimed',
               'previousStatus', COALESCE(metadata->'deletionClaim'->>'previousStatus', status),
               'attempts', COALESCE((metadata->'deletionClaim'->>'attempts')::int, 0) + 1
             )
           ),
           updated_at = now()
       WHERE id = $1`,
      [asset.id]
    );

    return asset;
  });

  if (claimedAsset.public_id) {
    try {
      await destroyCloudinaryAsset(
        claimedAsset.public_id,
        claimedAsset.resource_type,
        claimedAsset.delivery_mode
      );
    } catch (err) {
      const safeError = (err instanceof Error ? err.message : 'Cloudinary delete failed').slice(0, 240);
      await dbQuery(
        `UPDATE public.media_assets
         SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
               'deletionClaim',
               COALESCE(metadata->'deletionClaim', '{}'::jsonb) || jsonb_build_object(
                 'status', 'failed_retryable',
                 'failedAt', now()::text,
                 'lastError', $2::text
               )
             ),
             updated_at = now()
         WHERE id = $1`,
        [claimedAsset.id, safeError]
      ).catch(() => undefined);
      throw err;
    }
  }

  await withTransaction(async (client) => {
    const updRes = await client.query(
      `UPDATE public.media_assets target
       SET status = 'deleted',
           metadata = COALESCE(target.metadata, '{}'::jsonb) || jsonb_build_object('deletedAt', now()::text) - 'deletionClaim',
           updated_at = now()
       WHERE target.id = $1 AND target.school_id = $2 AND ${refSqlTarget}`,
      [claimedAsset.id, params.actor.schoolId]
    );
    if ((updRes.rowCount ?? 0) === 0) {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'Media asset could not be deleted because it became referenced concurrently.',
        httpStatus: 409,
      });
    }
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'media.delete',
      resourceType: 'media_asset',
      resourceId: claimedAsset.id,
      requestId: params.requestId,
    });
  });

  return { deleted: true, id: claimedAsset.id };
}
