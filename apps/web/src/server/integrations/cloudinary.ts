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
  student_document: { folder: 'students', deliveryMode: 'authenticated' as const, formats: ['jpg', 'jpeg', 'png', 'webp', 'pdf'], maxBytes: 8 * 1024 * 1024 },
  admission_document: { folder: 'admissions', deliveryMode: 'authenticated' as const, formats: ['jpg', 'jpeg', 'png', 'webp', 'pdf'], maxBytes: 8 * 1024 * 1024 },
  homework_attachment: { folder: 'homework', deliveryMode: 'authenticated' as const, formats: ['jpg', 'jpeg', 'png', 'webp', 'pdf'], maxBytes: 10 * 1024 * 1024 },
  homework_submission: { folder: 'submissions', deliveryMode: 'authenticated' as const, formats: ['jpg', 'jpeg', 'png', 'webp', 'pdf'], maxBytes: 10 * 1024 * 1024 },
  report_card: { folder: 'report-cards', deliveryMode: 'authenticated' as const, formats: ['pdf', 'png'], maxBytes: 10 * 1024 * 1024 },
  certificate: { folder: 'certificates', deliveryMode: 'authenticated' as const, formats: ['pdf', 'png'], maxBytes: 10 * 1024 * 1024 },
} as const;

export type MediaPurpose = keyof typeof ALLOWED_PURPOSES;
export type CloudinaryFolderMode = 'dynamic' | 'fixed';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const EXT_COMPATIBILITY: Record<string, readonly string[]> = {
  jpg: ['jpg', 'jpeg'],
  png: ['png'],
  webp: ['webp'],
  pdf: ['pdf'],
};

let detectedFolderModeCache: { mode: CloudinaryFolderMode; expiresAt: number } | null = null;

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

export function sanitizeFolderSegment(value: string | undefined | null, fallback = 'general'): string {
  const cleaned = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\.\.+/g, '-')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-./]+|[-./]+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

export function getUploadRootFolder(configuredRoot?: string): string {
  const envRoot = configuredRoot ?? getServerEnv().CLOUDINARY_UPLOAD_FOLDER ?? 'sms-dev';
  return envRoot
    .split('/')
    .map((part) => sanitizeFolderSegment(part, ''))
    .filter(Boolean)
    .join('/') || 'sms-dev';
}

export function buildAdmissionFolderPath(params: {
  schoolCode: string;
  academicSession: string;
  applicationReference: string;
  documentType?: string;
  uploadRoot?: string;
}): string {
  const root = getUploadRootFolder(params.uploadRoot);
  const parts = [
    root,
    'schools',
    sanitizeFolderSegment(params.schoolCode, 'school'),
    'admissions',
    sanitizeFolderSegment(params.academicSession, 'general'),
    sanitizeFolderSegment(params.applicationReference, 'draft'),
  ];
  if (params.documentType) {
    parts.push(sanitizeFolderSegment(params.documentType, 'supporting_document'));
  }
  return parts.join('/');
}

export function buildStudentVaultFolderPath(params: {
  schoolCode: string;
  admissionNumber: string;
  academicSession?: string | null;
  documentType: string;
  uploadRoot?: string;
}): string {
  const root = getUploadRootFolder(params.uploadRoot);
  return [
    root,
    'schools',
    sanitizeFolderSegment(params.schoolCode, 'school'),
    'students',
    sanitizeFolderSegment(params.admissionNumber, 'student'),
    sanitizeFolderSegment(params.academicSession || 'permanent', 'permanent'),
    sanitizeFolderSegment(params.documentType, 'student_document'),
  ].join('/');
}

export function buildPurposeFolderPath(params: {
  schoolCode: string;
  purpose: MediaPurpose;
  subFolder?: string;
  uploadRoot?: string;
}): string {
  const root = getUploadRootFolder(params.uploadRoot);
  const rule = ALLOWED_PURPOSES[params.purpose];
  const base = `${root}/schools/${sanitizeFolderSegment(params.schoolCode, 'school')}/${rule.folder}`;
  if (!params.subFolder) return base;
  const subParts = params.subFolder
    .split('/')
    .map((part) => sanitizeFolderSegment(part, ''))
    .filter(Boolean);
  return subParts.length > 0 ? `${base}/${subParts.join('/')}` : base;
}

export async function resolveCloudinaryFolderMode(): Promise<CloudinaryFolderMode> {
  const env = ensureConfigured();
  if (env.CLOUDINARY_FOLDER_MODE === 'fixed' || env.CLOUDINARY_FOLDER_MODE === 'dynamic') {
    return env.CLOUDINARY_FOLDER_MODE;
  }

  const now = Date.now();
  if (detectedFolderModeCache && detectedFolderModeCache.expiresAt > now) {
    return detectedFolderModeCache.mode;
  }

  let mode: CloudinaryFolderMode = 'dynamic';
  try {
    const apiWithConfig = cloudinary.api as unknown as {
      config?: (options?: Record<string, unknown>) => Promise<{ settings?: { folder_mode?: string } }>;
    };
    if (typeof apiWithConfig.config === 'function') {
      const cfg = await apiWithConfig.config({ settings: true });
      if (cfg?.settings?.folder_mode === 'fixed') {
        mode = 'fixed';
      }
    }
  } catch {
    mode = 'dynamic';
  }

  detectedFolderModeCache = { mode, expiresAt: now + 10 * 60 * 1000 };
  return mode;
}

export function getUploadPolicyRule(purpose: MediaPurpose) {
  return ALLOWED_PURPOSES[purpose];
}

export function validateUploadPolicy(
  purpose: MediaPurpose,
  mimeType: string,
  bytes: number,
  options?: {
    fileName?: string;
    allowedMimeTypes?: string[];
    maxBytesOverride?: number;
  }
) {
  const rule = ALLOWED_PURPOSES[purpose];
  const normalizedMime = mimeType.trim().toLowerCase();
  const ext = MIME_TO_EXT[normalizedMime];
  if (!ext || !(rule.formats as readonly string[]).includes(ext)) {
    throw new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message: `Unsupported file type (${mimeType}) for ${purpose}. Allowed formats: ${rule.formats.join(', ')}.`,
      httpStatus: 422,
    });
  }

  if (options?.allowedMimeTypes && options.allowedMimeTypes.length > 0) {
    const normalizedAllowed = options.allowedMimeTypes.map((m) => m.trim().toLowerCase());
    const jpegAliasOk = normalizedMime === 'image/jpg' && normalizedAllowed.includes('image/jpeg');
    if (!normalizedAllowed.includes(normalizedMime) && !jpegAliasOk) {
      throw new DomainError({
        code: ERROR_CODES.UPLOAD_REJECTED,
        message: `File format (${mimeType}) is not accepted for this document category.`,
        httpStatus: 422,
      });
    }
  }

  if (options?.fileName) {
    const nameMatch = /\.([a-z0-9]{1,10})$/i.exec(options.fileName.trim());
    if (nameMatch) {
      const fileExt = nameMatch[1]!.toLowerCase();
      const compat = EXT_COMPATIBILITY[ext] || [ext];
      if (!compat.includes(fileExt)) {
        throw new DomainError({
          code: ERROR_CODES.UPLOAD_REJECTED,
          message: `File extension (.${fileExt}) does not match declared MIME type (${mimeType}).`,
          httpStatus: 422,
        });
      }
    }
  }

  const effectiveMaxBytes =
    options?.maxBytesOverride && options.maxBytesOverride > 0
      ? Math.min(rule.maxBytes, options.maxBytesOverride)
      : rule.maxBytes;

  if (bytes <= 0 || bytes > effectiveMaxBytes) {
    throw new DomainError({
      code: ERROR_CODES.FILE_TOO_LARGE,
      message: `File size exceeds maximum limit of ${(effectiveMaxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')}MB.`,
      httpStatus: 413,
    });
  }

  return {
    ...rule,
    maxBytes: effectiveMaxBytes,
    ext,
    resourceType: ext === 'pdf' ? ('raw' as const) : ('image' as const),
  };
}

export async function signCloudinaryUpload(params: {
  schoolCode: string;
  purpose: MediaPurpose;
  assetId: string;
  ext: string;
  folderPath?: string;
  displayName?: string;
  folderMode?: CloudinaryFolderMode;
}) {
  const env = ensureConfigured();
  const rule = ALLOWED_PURPOSES[params.purpose];
  const folderMode = params.folderMode ?? (await resolveCloudinaryFolderMode());
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = params.folderPath || buildPurposeFolderPath({ schoolCode: params.schoolCode, purpose: params.purpose });
  // Cloudinary raw uploads require extension inside public_id so downloads retain .pdf MIME/extension
  const publicIdLeaf = params.ext === 'pdf' ? `${params.assetId}.pdf` : params.assetId;
  const displayName = sanitizeFolderSegment(params.displayName || publicIdLeaf, publicIdLeaf);
  const uploadType = rule.deliveryMode === 'authenticated' ? 'authenticated' : 'upload';

  const paramsToSign: Record<string, string | number> =
    folderMode === 'dynamic'
      ? {
          asset_folder: folder,
          display_name: displayName,
          overwrite: 'false',
          public_id: publicIdLeaf,
          timestamp,
          type: uploadType,
        }
      : {
          folder,
          overwrite: 'false',
          public_id: publicIdLeaf,
          timestamp,
          type: uploadType,
        };

  const signature = cloudinary.utils.api_sign_request(paramsToSign, env.CLOUDINARY_API_SECRET!);
  const fullPublicId = folderMode === 'dynamic' ? publicIdLeaf : `${folder}/${publicIdLeaf}`;

  const formFields: Record<string, string> = {
    api_key: env.CLOUDINARY_API_KEY!,
    signature,
    timestamp: String(timestamp),
    public_id: publicIdLeaf,
    type: uploadType,
    overwrite: 'false',
    ...(folderMode === 'dynamic'
      ? { asset_folder: folder, display_name: displayName }
      : { folder }),
  };

  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME!,
    apiKey: env.CLOUDINARY_API_KEY!,
    timestamp,
    signature,
    folder,
    folderMode,
    publicId: publicIdLeaf,
    fullPublicId,
    displayName,
    type: uploadType,
    uploadType,
    overwrite: false,
    formFields,
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/${params.ext === 'pdf' ? 'raw' : 'image'}/upload`,
  };
}

export async function verifyUploadedResource(
  publicId: string,
  resourceType: 'image' | 'raw' | 'video',
  deliveryMode: 'public' | 'authenticated'
): Promise<{
  assetId: string;
  publicId: string;
  assetFolder: string;
  version: string;
  format: string;
  resourceType: string;
  deliveryType: string;
  bytes: number;
  width?: number;
  height?: number;
  secureUrl: string;
}> {
  ensureConfigured();
  const res = await cloudinary.api.resource(publicId, {
    resource_type: resourceType,
    type: deliveryMode === 'authenticated' ? 'authenticated' : 'upload',
  });
  return {
    assetId: String(res.asset_id || ''),
    publicId: String(res.public_id || publicId),
    assetFolder: String((res as { asset_folder?: string }).asset_folder || ''),
    version: res.version ? String(res.version) : '',
    format: String(res.format || ''),
    resourceType: String(res.resource_type || resourceType),
    deliveryType: String((res as { type?: string }).type || (deliveryMode === 'authenticated' ? 'authenticated' : 'upload')),
    bytes: Number(res.bytes || 0),
    width: typeof res.width === 'number' ? res.width : undefined,
    height: typeof res.height === 'number' ? res.height : undefined,
    secureUrl: String(res.secure_url || ''),
  };
}

export async function verifyRawPdfMagicBytes(params: {
  publicId: string;
  deliveryMode: 'public' | 'authenticated';
}): Promise<boolean> {
  ensureConfigured();
  const expiresAt = Math.floor(Date.now() / 1000) + 60;
  const candidateUrl =
    params.deliveryMode === 'authenticated'
      ? cloudinary.utils.private_download_url(params.publicId, '', {
          resource_type: 'raw',
          type: 'authenticated',
          expires_at: expiresAt,
        })
      : cloudinary.url(params.publicId, {
          resource_type: 'raw',
          type: 'upload',
          secure: true,
        });

  try {
    const resp = await fetch(candidateUrl, {
      headers: { Range: 'bytes=0-15' },
    });
    if (!resp.ok) {
      return false;
    }
    if (resp.body) {
      const reader = resp.body.getReader();
      const firstChunk = await reader.read();
      void reader.cancel().catch(() => undefined);
      const bytes = firstChunk.value;
      if (!bytes || bytes.byteLength < 5) return false;
      const header = String.fromCharCode(...bytes.slice(0, 5));
      return header === '%PDF-';
    }
    const buf = new Uint8Array(await resp.arrayBuffer());
    if (buf.byteLength < 5) return false;
    const header = String.fromCharCode(...buf.slice(0, 5));
    return header === '%PDF-';
  } catch {
    return false;
  }
}

export function generateProtectedDeliveryUrl(params: {
  publicId: string;
  resourceType: 'image' | 'raw' | 'video';
  deliveryMode: 'public' | 'authenticated';
  secureUrl?: string | null;
  ttlSeconds?: number;
  format?: string | null;
}): string {
  ensureConfigured();
  if (params.deliveryMode === 'public') {
    if (params.secureUrl) return params.secureUrl;
    return cloudinary.url(params.publicId, {
      resource_type: params.resourceType,
      secure: true,
    });
  }
  const expiresAt = Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 120);
  if (params.resourceType === 'raw') {
    return cloudinary.utils.private_download_url(params.publicId, '', {
      resource_type: 'raw',
      type: 'authenticated',
      expires_at: expiresAt,
    });
  }
  return cloudinary.url(params.publicId, {
    resource_type: params.resourceType,
    type: 'authenticated',
    sign_url: true,
    secure: true,
    expires_at: expiresAt,
    ...(params.format ? { format: params.format } : {}),
  });
}

export async function fetchProtectedCloudinaryBytes(params: {
  publicId: string;
  resourceType: 'image' | 'raw' | 'video';
  deliveryMode: 'public' | 'authenticated';
  format?: string | null;
  secureUrl?: string | null;
}): Promise<{ buffer: Buffer; contentType: string }> {
  ensureConfigured();
  const expiresAt = Math.floor(Date.now() / 1000) + 120;
  const downloadFormat = params.resourceType === 'raw' ? '' : (params.format || '');

  const primaryUrl =
    params.deliveryMode === 'authenticated'
      ? cloudinary.utils.private_download_url(params.publicId, downloadFormat, {
          resource_type: params.resourceType,
          type: 'authenticated',
          expires_at: expiresAt,
        })
      : params.secureUrl ||
        cloudinary.url(params.publicId, {
          resource_type: params.resourceType,
          secure: true,
        });

  let resp = await fetch(primaryUrl);
  if (!resp.ok && params.deliveryMode === 'authenticated') {
    const fallbackUrl = cloudinary.url(params.publicId, {
      resource_type: params.resourceType,
      type: 'authenticated',
      sign_url: true,
      secure: true,
      expires_at: expiresAt,
    });
    resp = await fetch(fallbackUrl);
  }

  if (!resp.ok) {
    throw new DomainError({
      code: ERROR_CODES.PROVIDER_UNAVAILABLE,
      message: `Unable to retrieve protected document from media storage (HTTP ${resp.status}).`,
      httpStatus: resp.status === 404 ? 404 : 502,
      retryable: resp.status >= 500,
    });
  }

  const arrayBuffer = await resp.arrayBuffer();
  const inferredMime =
    params.resourceType === 'raw' || params.format === 'pdf'
      ? 'application/pdf'
      : params.format === 'png'
        ? 'image/png'
        : params.format === 'webp'
          ? 'image/webp'
          : 'image/jpeg';

  return {
    buffer: Buffer.from(arrayBuffer),
    contentType: resp.headers.get('content-type') || inferredMime,
  };
}

export async function moveCloudinaryAssetFolder(params: {
  publicId: string;
  resourceType: 'image' | 'raw' | 'video';
  deliveryMode: 'public' | 'authenticated';
  targetAssetFolder: string;
  dryRun?: boolean;
}): Promise<{ publicId: string; targetAssetFolder: string; moved: boolean }> {
  const mode = await resolveCloudinaryFolderMode();
  if (mode !== 'dynamic') {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Asset folder updates without changing public_id are only supported in dynamic folder mode.',
      httpStatus: 400,
    });
  }
  if (params.dryRun) {
    return { publicId: params.publicId, targetAssetFolder: params.targetAssetFolder, moved: false };
  }
  await cloudinary.api.update(params.publicId, {
    resource_type: params.resourceType,
    type: params.deliveryMode === 'authenticated' ? 'authenticated' : 'upload',
    asset_folder: params.targetAssetFolder,
  });
  return { publicId: params.publicId, targetAssetFolder: params.targetAssetFolder, moved: true };
}

export async function destroyCloudinaryAsset(
  publicId: string,
  resourceType: 'image' | 'raw' | 'video',
  deliveryMode: 'public' | 'authenticated'
): Promise<{ outcome: 'deleted' | 'not_found'; rawResult: string }> {
  ensureConfigured();
  const response = (await cloudinary.uploader.destroy(publicId, {
    resource_type: resourceType,
    type: deliveryMode === 'authenticated' ? 'authenticated' : 'upload',
    invalidate: true,
  })) as { result?: string; error?: { message?: string } } | undefined;

  const rawResult = String(response?.result ?? '').trim().toLowerCase();
  if (rawResult === 'ok') {
    return { outcome: 'deleted', rawResult };
  }
  if (rawResult === 'not found' || rawResult === 'not_found') {
    return { outcome: 'not_found', rawResult };
  }

  const detail = response?.error?.message || response?.result || 'Unexpected Cloudinary delete response';
  throw new DomainError({
    code: ERROR_CODES.PROVIDER_UNAVAILABLE,
    message: `Cloudinary asset deletion failed: ${detail}`,
    httpStatus: 502,
    retryable: true,
  });
}
