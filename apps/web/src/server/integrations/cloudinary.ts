import { v2 as cloudinary } from 'cloudinary';
import { ERROR_CODES } from '@sdicusasa/shared';
import { getServerEnv, isCloudinaryConfigured } from '../config/env';
import { DomainError } from '../observability/http';

const ALLOWED_PURPOSES = {
  public_website: { folder: 'public-website', deliveryMode: 'public' as const, formats: ['jpg', 'jpeg', 'png', 'webp'], maxBytes: 5 * 1024 * 1024 },
  gallery_image: { folder: 'gallery', deliveryMode: 'public' as const, formats: ['jpg', 'jpeg', 'png', 'webp'], maxBytes: 8 * 1024 * 1024 },
  event_cover: { folder: 'events', deliveryMode: 'public' as const, formats: ['jpg', 'jpeg', 'png', 'webp'], maxBytes: 5 * 1024 * 1024 },
  notice_attachment: { folder: 'notices', deliveryMode: 'public' as const, formats: ['jpg', 'jpeg', 'png', 'webp', 'pdf'], maxBytes: 10 * 1024 * 1024 },
  teacher_photo: { folder: 'teachers', deliveryMode: 'authenticated' as const, formats: ['jpg', 'jpeg', 'png', 'webp'], maxBytes: 5 * 1024 * 1024 },
  student_photo: { folder: 'students', deliveryMode: 'authenticated' as const, formats: ['jpg', 'jpeg', 'png', 'webp'], maxBytes: 5 * 1024 * 1024 },
  admission_document: { folder: 'admissions', deliveryMode: 'authenticated' as const, formats: ['jpg', 'jpeg', 'png', 'webp', 'pdf'], maxBytes: 8 * 1024 * 1024 },
  homework_attachment: { folder: 'homework', deliveryMode: 'authenticated' as const, formats: ['jpg', 'jpeg', 'png', 'webp', 'pdf'], maxBytes: 10 * 1024 * 1024 },
  homework_submission: { folder: 'submissions', deliveryMode: 'authenticated' as const, formats: ['jpg', 'jpeg', 'png', 'webp', 'pdf'], maxBytes: 10 * 1024 * 1024 },
  report_card: { folder: 'report-cards', deliveryMode: 'authenticated' as const, formats: ['pdf', 'png'], maxBytes: 10 * 1024 * 1024 },
  certificate: { folder: 'certificates', deliveryMode: 'authenticated' as const, formats: ['pdf', 'png'], maxBytes: 10 * 1024 * 1024 },
} as const;

export type MediaPurpose = keyof typeof ALLOWED_PURPOSES;

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

function ensureConfigured() {
  if (!isCloudinaryConfigured()) {
    throw new DomainError({
      code: ERROR_CODES.PROVIDER_UNAVAILABLE,
      message: 'Cloudinary media service is not configured in environment.',
      httpStatus: 503,
      retryable: true,
    });
  }
  const env = getServerEnv();
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  return env;
}

export function getUploadPolicyRule(purpose: MediaPurpose) {
  return ALLOWED_PURPOSES[purpose];
}

export function validateUploadPolicy(purpose: MediaPurpose, mimeType: string, bytes: number) {
  const rule = ALLOWED_PURPOSES[purpose];
  const ext = MIME_TO_EXT[mimeType.toLowerCase()];
  if (!ext || !(rule.formats as readonly string[]).includes(ext)) {
    throw new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message: `Unsupported file type (${mimeType}) for ${purpose}. Allowed formats: ${rule.formats.join(', ')}.`,
      httpStatus: 422,
    });
  }
  if (bytes > rule.maxBytes) {
    throw new DomainError({
      code: ERROR_CODES.FILE_TOO_LARGE,
      message: `File size exceeds maximum limit of ${Math.round(rule.maxBytes / (1024 * 1024))}MB.`,
      httpStatus: 413,
    });
  }
  return { ...rule, ext, resourceType: ext === 'pdf' ? ('raw' as const) : ('image' as const) };
}

export function signCloudinaryUpload(params: {
  schoolCode: string;
  purpose: MediaPurpose;
  assetId: string;
  ext: string;
}) {
  const env = ensureConfigured();
  const rule = ALLOWED_PURPOSES[params.purpose];
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `${env.CLOUDINARY_UPLOAD_FOLDER}/${params.schoolCode.toLowerCase()}/${rule.folder}`;
  const publicId = `${params.assetId}`;
  const uploadType = rule.deliveryMode === 'authenticated' ? 'authenticated' : 'upload';

  const paramsToSign: Record<string, string | number> = {
    folder,
    public_id: publicId,
    timestamp,
    type: uploadType,
  };

  const signature = cloudinary.utils.api_sign_request(paramsToSign, env.CLOUDINARY_API_SECRET!);

  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME!,
    apiKey: env.CLOUDINARY_API_KEY!,
    signature,
    timestamp,
    folder,
    publicId,
    fullPublicId: `${folder}/${publicId}`,
    type: uploadType,
    deliveryMode: rule.deliveryMode,
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/${params.ext === 'pdf' ? 'raw' : 'image'}/upload`,
  };
}

export async function verifyUploadedResource(
  publicId: string,
  resourceType: 'image' | 'raw' | 'video',
  deliveryMode: 'public' | 'authenticated'
) {
  ensureConfigured();
  const type = deliveryMode === 'authenticated' ? 'authenticated' : 'upload';
  const info = await cloudinary.api.resource(publicId, {
    resource_type: resourceType,
    type,
  });
  return {
    publicId: String(info.public_id),
    bytes: Number(info.bytes || 0),
    format: String(info.format || ''),
    width: info.width ? Number(info.width) : undefined,
    height: info.height ? Number(info.height) : undefined,
    secureUrl: String(info.secure_url),
  };
}

export function generateProtectedDeliveryUrl(params: {
  publicId: string;
  resourceType: 'image' | 'raw' | 'video';
  deliveryMode: 'public' | 'authenticated';
  secureUrl?: string | null;
  ttlSeconds?: number;
}): string {
  if (params.deliveryMode === 'public' && params.secureUrl) {
    return params.secureUrl;
  }
  ensureConfigured();
  const ttl = params.ttlSeconds ?? 180;
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  return cloudinary.url(params.publicId, {
    resource_type: params.resourceType,
    type: 'authenticated',
    sign_url: true,
    secure: true,
    expires_at: expiresAt,
  });
}

export async function destroyCloudinaryAsset(
  publicId: string,
  resourceType: 'image' | 'raw' | 'video',
  deliveryMode: 'public' | 'authenticated'
): Promise<void> {
  ensureConfigured();
  await cloudinary.uploader.destroy(publicId, {
    resource_type: resourceType,
    type: deliveryMode === 'authenticated' ? 'authenticated' : 'upload',
    invalidate: true,
  });
}
