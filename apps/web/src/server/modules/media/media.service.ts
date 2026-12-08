import crypto from 'node:crypto';
import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import { assertStudentScopeAccess, requirePermission } from '../../auth/guards';
import { isCloudinaryConfigured } from '../../config/env';
import { dbQuery, enforceRateLimit, withTransaction, writeAuditLog } from '../../db/pool';
import {
  destroyCloudinaryAsset,
  generateProtectedDeliveryUrl,
  type MediaPurpose,
  signCloudinaryUpload,
  validateUploadPolicy,
  verifyUploadedResource,
} from '../../integrations/cloudinary';
import { DomainError } from '../../observability/http';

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
      params.purpose === 'certificate' ||
      params.purpose === 'report_card'
    ) {
      requirePermission(params.actor, 'content.manage');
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
    }
  }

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
      params.ownerType ?? null,
      params.ownerId ?? null,
      params.actor?.userId ?? null,
      JSON.stringify({ originalFileName: params.fileName.replace(/[^\w.\- ]+/g, '_').slice(0, 120) }),
    ]
  );

  return {
    assetId,
    ...signed,
    resourceType: policy.resourceType,
    maxBytes: policy.maxBytes,
    allowedFormats: policy.formats,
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
  requestId: string;
}) {
  const assetRes = await dbQuery<{
    id: string;
    school_id: string;
    public_id: string;
    delivery_mode: 'public' | 'authenticated';
    uploaded_by: string | null;
    purpose: MediaPurpose;
    status: string;
  }>(
    `SELECT id, school_id, public_id, delivery_mode, uploaded_by, purpose, status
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

  if (asset.uploaded_by && params.actor?.userId !== asset.uploaded_by) {
    if (!params.actor) {
      throw new DomainError({ code: ERROR_CODES.AUTH_REQUIRED, message: 'Authentication required.', httpStatus: 401 });
    }
    requirePermission(params.actor, 'content.manage');
  }

  if (asset.public_id !== params.publicId) {
    throw new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message: 'Uploaded asset ID does not match signed upload authorization.',
      httpStatus: 422,
    });
  }

  let verifiedMeta = {
    bytes: params.bytes,
    format: params.format,
    width: params.width,
    height: params.height,
    secureUrl: params.secureUrl,
  };

  if (isCloudinaryConfigured()) {
    const cloudInfo = await verifyUploadedResource(asset.public_id, params.resourceType, asset.delivery_mode);
    verifiedMeta = {
      bytes: cloudInfo.bytes,
      format: cloudInfo.format,
      width: cloudInfo.width,
      height: cloudInfo.height,
      secureUrl: cloudInfo.secureUrl,
    };
  }

  const storedUrl = asset.delivery_mode === 'public' ? verifiedMeta.secureUrl : null;

  await dbQuery(
    `UPDATE public.media_assets
     SET resource_type = $3, format = $4, bytes = $5, width = $6, height = $7, secure_url = $8, status = 'verified', updated_at = now()
     WHERE id = $1 AND school_id = $2`,
    [
      asset.id,
      asset.school_id,
      params.resourceType,
      verifiedMeta.format,
      verifiedMeta.bytes,
      verifiedMeta.width ?? null,
      verifiedMeta.height ?? null,
      storedUrl,
    ]
  );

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

  const isPrivileged =
    params.actor.permissions.has('*') ||
    params.actor.permissions.has('admissions.manage') ||
    params.actor.permissions.has('students.read') ||
    params.actor.permissions.has('content.manage') ||
    params.actor.userId === asset.uploaded_by;

  if (!isPrivileged) {
    if (asset.owner_type === 'student' && asset.owner_id) {
      assertStudentScopeAccess(params.actor, asset.owner_id);
    } else if (asset.purpose === 'homework_attachment' || asset.purpose === 'teacher_photo') {
      // School member read check already verified by actor.schoolId === asset.school_id
    } else {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'You are not authorized to access this protected document.',
        httpStatus: 403,
      });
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
  requirePermission(params.actor, 'content.manage');
  const res = await dbQuery<{
    id: string;
    public_id: string;
    resource_type: 'image' | 'raw' | 'video';
    delivery_mode: 'public' | 'authenticated';
  }>(
    `SELECT id, public_id, resource_type, delivery_mode
     FROM public.media_assets
     WHERE id = $1 AND school_id = $2 AND status <> 'deleted'
     LIMIT 1`,
    [params.assetId, params.actor.schoolId]
  );

  const asset = res.rows[0];
  if (!asset) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Media asset not found.', httpStatus: 404 });
  }

  await destroyCloudinaryAsset(asset.public_id, asset.resource_type, asset.delivery_mode);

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
