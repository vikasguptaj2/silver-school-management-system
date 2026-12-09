import crypto from 'node:crypto';
import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import {
  assertStudentAcademicAccess,
  assertStudentDocumentAccess,
  hasPermission,
  requireAnyPermission,
  requirePermission,
} from '../../authorization';
import { getCookieSecret } from '../../config/env';
import { dbQuery, enforceRateLimit, withTransaction, writeAuditLog } from '../../db/pool';
import {
  destroyCloudinaryAsset,
  generateProtectedDeliveryUrl,
  getUploadPolicyRule,
  type MediaPurpose,
  signCloudinaryUpload,
  validateUploadPolicy,
  verifyUploadedResource,
} from '../../integrations/cloudinary';
import { DomainError } from '../../observability/http';

export function signAdmissionUploadToken(params: {
  assetId: string;
  schoolId: string;
  publicId: string;
  ttlSeconds?: number;
}): string {
  const exp = Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 3600);
  const payload = `admission-upload:${params.assetId}:${params.schoolId}:${params.publicId}:${exp}`;
  const sig = crypto.createHmac('sha256', getCookieSecret()).update(payload).digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyAdmissionUploadToken(
  token: string | undefined,
  expected: { assetId: string; schoolId: string; publicId: string }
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
  const payload = `admission-upload:${expected.assetId}:${expected.schoolId}:${expected.publicId}:${exp}`;
  const expectedSig = crypto.createHmac('sha256', getCookieSecret()).update(payload).digest('base64url');
  const providedBuf = Buffer.from(parts[1]!, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Invalid upload authorization token.',
      httpStatus: 403,
    });
  }
}

export async function signUploadRequest(params: {
  actor: AuthenticatedActor | null;
  schoolId: string;
  schoolCode: string;
  purpose: MediaPurpose;
  fileName: string;
  mimeType: string;
  bytes: number;
  ownerType?: string;
  ownerId?: string;
  clientIp: string;
  requestId: string;
}) {
  // Authorization checks before signing
  if (params.purpose === 'admission_document') {
    await enforceRateLimit(`media:admission:${params.schoolId}:${params.clientIp}`, 15, 900);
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
      requireAnyPermission(params.actor, ['exams.manage', 'content.manage']);
    } else if (params.purpose === 'teacher_photo') {
      requirePermission(params.actor, 'teachers.manage');
    } else if (params.purpose === 'student_photo') {
      requirePermission(params.actor, 'students.manage');
    } else if (params.purpose === 'homework_attachment') {
      if (params.actor.activeRole !== 'teacher') {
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
  }

  const effectiveOwnerType =
    params.ownerType ??
    (params.purpose === 'homework_submission' && params.actor?.activeRole === 'student' && params.actor.studentId
      ? 'student'
      : undefined);
  const effectiveOwnerId =
    params.ownerId ??
    (params.purpose === 'homework_submission' && params.actor?.activeRole === 'student'
      ? (params.actor.studentId ?? undefined)
      : undefined);

  const policy = validateUploadPolicy(params.purpose, params.mimeType, params.bytes);
  const assetId = crypto.randomUUID();
  const signed = signCloudinaryUpload({
    schoolCode: params.schoolCode,
    purpose: params.purpose,
    assetId,
    ext: policy.ext,
  });

  await dbQuery(
    `INSERT INTO public.media_assets
       (id, school_id, purpose, delivery_mode, public_id, resource_type, format, bytes, owner_type, owner_id, uploaded_by, status, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending', $12::jsonb)`,
    [
      assetId,
      params.schoolId,
      params.purpose,
      policy.deliveryMode,
      signed.fullPublicId,
      policy.resourceType,
      policy.ext,
      params.bytes,
      effectiveOwnerType ?? null,
      effectiveOwnerId ?? null,
      params.actor?.userId ?? null,
      JSON.stringify({ originalFileName: params.fileName.replace(/[^\w.\- ]+/g, '_').slice(0, 120) }),
    ]
  );

  const uploadToken =
    params.purpose === 'admission_document'
      ? signAdmissionUploadToken({
          assetId,
          schoolId: params.schoolId,
          publicId: signed.fullPublicId,
          ttlSeconds: 3600,
        })
      : undefined;

  return {
    assetId,
    ...signed,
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
  format: string;
  bytes: number;
  width?: number;
  height?: number;
  secureUrl: string;
  uploadToken?: string;
  requestId: string;
}) {
  const assetRes = await dbQuery<{
    id: string;
    school_id: string;
    public_id: string;
    delivery_mode: 'public' | 'authenticated';
    uploaded_by: string | null;
    purpose: MediaPurpose;
    resource_type: 'image' | 'raw' | 'video';
    format: string;
    status: string;
  }>(
    `SELECT id, school_id, public_id, delivery_mode, uploaded_by, purpose, resource_type, format, status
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

  if (!params.actor) {
    if (asset.purpose !== 'admission_document' || asset.uploaded_by !== null) {
      throw new DomainError({ code: ERROR_CODES.AUTH_REQUIRED, message: 'Authentication required.', httpStatus: 401 });
    }
    verifyAdmissionUploadToken(params.uploadToken, {
      assetId: asset.id,
      schoolId: asset.school_id,
      publicId: asset.public_id,
    });
  } else if (asset.uploaded_by && params.actor.userId !== asset.uploaded_by) {
    requirePermission(
      params.actor,
      asset.purpose === 'admission_document' ? 'admissions.manage' : 'content.manage'
    );
  } else if (!asset.uploaded_by) {
    if (asset.purpose !== 'admission_document') {
      requirePermission(params.actor, 'content.manage');
    } else if (!hasPermission(params.actor, 'admissions.manage')) {
      verifyAdmissionUploadToken(params.uploadToken, {
        assetId: asset.id,
        schoolId: asset.school_id,
        publicId: asset.public_id,
      });
    }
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
  // Fail closed: always verify with authoritative Cloudinary resource metadata
  const cloudInfo = await verifyUploadedResource(asset.public_id, asset.resource_type, asset.delivery_mode);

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
  } else if (
    !(rule.formats as readonly string[]).includes(effectiveFormat) ||
    (cloudFormat && !(rule.formats as readonly string[]).includes(cloudFormat))
  ) {
    throw new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message: `Uploaded file format (${effectiveFormat || 'unknown'}) is not permitted for ${asset.purpose}.`,
      httpStatus: 422,
    });
  }

  const storedUrl = asset.delivery_mode === 'public' ? cloudInfo.secureUrl : null;

  const updateRes = await dbQuery(
    `UPDATE public.media_assets
     SET resource_type = $3, format = $4, bytes = $5, width = $6, height = $7, secure_url = $8, status = 'verified', updated_at = now()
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
    deliveryMode: asset.delivery_mode,
    status: 'verified',
    publicUrl: storedUrl,
  };
}

export async function authorizeAssetDownload(params: {
  actor: AuthenticatedActor | null;
  assetId: string;
}) {
  const res = await dbQuery<{
    id: string;
    school_id: string;
    purpose: MediaPurpose;
    delivery_mode: 'public' | 'authenticated';
    public_id: string;
    resource_type: 'image' | 'raw' | 'video';
    secure_url: string | null;
    owner_type: string | null;
    owner_id: string | null;
    uploaded_by: string | null;
    status: string;
  }>(
    `SELECT id, school_id, purpose, delivery_mode, public_id, resource_type, secure_url, owner_type, owner_id, uploaded_by, status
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
      }),
      deliveryMode: 'public' as const,
    };
  }

  // Protected asset delivery requires verified actor in same school and scope (MEDIA-03, MEDIA-05)
  if (!params.actor || params.actor.schoolId !== asset.school_id) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Authorized school membership is required to access this document.',
      httpStatus: 403,
    });
  }

  const isSuperOrUploader =
    params.actor.permissions.has('*') ||
    (asset.uploaded_by !== null && params.actor.userId === asset.uploaded_by);

  if (!isSuperOrUploader) {
    if (asset.owner_type === 'student' && asset.owner_id) {
      await assertStudentDocumentAccess(params.actor, asset.owner_id, asset.purpose);
    } else if (asset.purpose === 'admission_document') {
      requirePermission(params.actor, 'admissions.manage');
    } else if (asset.purpose === 'student_photo' || asset.purpose === 'certificate') {
      requireAnyPermission(params.actor, ['students.read', 'students.manage']);
    } else if (asset.purpose === 'report_card') {
      requirePermission(params.actor, 'exams.manage');
    } else if (asset.purpose === 'homework_submission') {
      if (params.actor.activeRole !== 'teacher') {
        requirePermission(params.actor, 'academics.manage');
      }
    } else if (asset.purpose === 'homework_attachment' || asset.purpose === 'teacher_photo') {
      // School member read check already verified by actor.schoolId === asset.school_id
    } else {
      requirePermission(params.actor, 'content.manage');
    }
  }

  return {
    url: generateProtectedDeliveryUrl({
      publicId: asset.public_id,
      resourceType: asset.resource_type,
      deliveryMode: 'authenticated',
      ttlSeconds: 180,
    }),
    deliveryMode: 'authenticated' as const,
    expiresInSeconds: 180,
  };
}

export async function deleteMediaAsset(params: {
  actor: AuthenticatedActor;
  assetId: string;
  requestId: string;
}) {
  const res = await dbQuery<{
    id: string;
    purpose: MediaPurpose;
    public_id: string;
    resource_type: 'image' | 'raw' | 'video';
    delivery_mode: 'public' | 'authenticated';
    status: string;
  }>(
    `SELECT id, purpose, public_id, resource_type, delivery_mode, status
     FROM public.media_assets
     WHERE id = $1 AND school_id = $2 AND status <> 'deleted'
     LIMIT 1`,
    [params.assetId, params.actor.schoolId]
  );

  const asset = res.rows[0];
  if (!asset) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Media asset not found.', httpStatus: 404 });
  }

  if (asset.purpose === 'teacher_photo') {
    requireAnyPermission(params.actor, ['teachers.manage', 'content.manage']);
  } else if (asset.purpose === 'student_photo') {
    requireAnyPermission(params.actor, ['students.manage', 'content.manage']);
  } else if (asset.purpose === 'admission_document') {
    requireAnyPermission(params.actor, ['admissions.manage', 'content.manage']);
  } else if (asset.purpose === 'report_card') {
    requireAnyPermission(params.actor, ['exams.manage', 'content.manage']);
  } else {
    requirePermission(params.actor, 'content.manage');
  }

  if (asset.status === 'verified') {
    await destroyCloudinaryAsset(asset.public_id, asset.resource_type, asset.delivery_mode);
  }

  await withTransaction(async (client) => {
    await client.query(`UPDATE public.media_assets SET status = 'deleted', updated_at = now() WHERE id = $1`, [asset.id]);
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'media.delete',
      resourceType: 'media_asset',
      resourceId: asset.id,
      requestId: params.requestId,
    });
  });

  return { deleted: true, id: asset.id };
}
