import { api } from './api';

export interface SignedUploadPayload {
  assetId: string;
  uploadUrl: string;
  uploadToken?: string;
  apiKey: string;
  signature: string;
  timestamp: number;
  folder: string;
  publicId: string;
  type?: string;
  uploadType?: string;
  formFields?: Record<string, string>;
}

export function buildCloudinaryFormData(file: File, signedData: SignedUploadPayload): FormData {
  const uploadData = new FormData();
  uploadData.append('file', file);
  if (signedData.formFields && typeof signedData.formFields === 'object') {
    for (const [k, v] of Object.entries(signedData.formFields)) {
      uploadData.append(k, String(v));
    }
  } else {
    uploadData.append('api_key', signedData.apiKey);
    uploadData.append('timestamp', String(signedData.timestamp));
    uploadData.append('signature', signedData.signature);
    uploadData.append('folder', signedData.folder);
    uploadData.append('public_id', signedData.publicId);
    uploadData.append('type', signedData.type || signedData.uploadType || 'authenticated');
  }
  return uploadData;
}

export async function uploadSignedMediaFile(
  file: File,
  signInput: Omit<Parameters<typeof api.media.signUpload>[0], 'fileName' | 'mimeType' | 'bytes'> & {
    fileName?: string;
    mimeType?: string;
    bytes?: number;
  }
) {
  const signRes = await api.media.signUpload({
    ...signInput,
    fileName: signInput.fileName || file.name,
    mimeType: signInput.mimeType || file.type || 'application/octet-stream',
    bytes: signInput.bytes ?? file.size,
  });

  const signedData = signRes.data as SignedUploadPayload | undefined;
  if (!signedData?.assetId || !signedData?.uploadUrl) {
    throw new Error('Could not retrieve signed upload parameters from server.');
  }

  const uploadRes = await fetch(signedData.uploadUrl, {
    method: 'POST',
    body: buildCloudinaryFormData(file, signedData),
  });
  const json = (await uploadRes.json().catch(() => null)) as Record<string, unknown> | null;
  if (!uploadRes.ok || !json?.secure_url || !json?.public_id) {
    const cloudErr = (json?.error as { message?: string } | undefined)?.message;
    throw new Error(cloudErr || 'Cloud file upload failed. Please verify the file format and try again.');
  }

  const fallbackFormat = file.type === 'application/pdf' ? 'pdf' : file.name.split('.').pop() || 'jpg';
  const resourceType =
    (json.resource_type as 'image' | 'raw' | 'video' | undefined) ||
    (file.type === 'application/pdf' ? 'raw' : 'image');

  await api.media.finalize({
    assetId: signedData.assetId,
    publicId: String(json.public_id),
    resourceType,
    format: String(json.format || fallbackFormat),
    bytes: Number(json.bytes || file.size),
    width: typeof json.width === 'number' ? json.width : undefined,
    height: typeof json.height === 'number' ? json.height : undefined,
    secureUrl: String(json.secure_url),
    cloudinaryAssetId: typeof json.asset_id === 'string' ? json.asset_id : undefined,
    providerVersion:
      typeof json.version === 'string' || typeof json.version === 'number' ? json.version : undefined,
    uploadToken: signedData.uploadToken,
  });

  return {
    assetId: signedData.assetId,
    uploadToken: signedData.uploadToken,
    publicId: String(json.public_id),
    secureUrl: String(json.secure_url),
    resourceType,
    format: String(json.format || fallbackFormat),
    size: Number(json.bytes || file.size),
  };
}
