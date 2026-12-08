import { v2 as cloudinary } from 'cloudinary';
import { env } from '../../config/env';
import { BadRequestError } from '../../lib/http-errors';

// Initialize Cloudinary instance if credentials exist
if (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export interface CloudinaryUploadResult {
  publicId: string;
  secureUrl: string;
  resourceType: string;
  format?: string;
  width?: number;
  height?: number;
  bytes?: number;
}

export type CloudinaryFolder =
  | 'school/students'
  | 'school/teachers'
  | 'school/gallery'
  | 'school/notices'
  | 'school/events'
  | 'school/general';

export class CloudinaryService {
  private static isConfigured(): boolean {
    return Boolean(
      env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
    );
  }

  /**
   * Upload an image buffer or base64 data string to Cloudinary with automatic optimization.
   */
  static async uploadImage(
    fileBuffer: Buffer | string,
    folder: CloudinaryFolder = 'school/general',
    options?: { publicId?: string; maxBytes?: number }
  ): Promise<CloudinaryUploadResult> {
    const maxBytes = options?.maxBytes || 5 * 1024 * 1024; // 5MB default

    if (Buffer.isBuffer(fileBuffer) && fileBuffer.length > maxBytes) {
      throw new BadRequestError(`File size exceeds maximum allowed limit of ${maxBytes / (1024 * 1024)}MB`);
    }

    if (!this.isConfigured()) {
      // In local dev without credentials, return deterministic structured mock response
      const mockId = `${folder}/${Date.now()}_mock`;
      return {
        publicId: mockId,
        secureUrl: `https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=1000&q=80`,
        resourceType: 'image',
        format: 'jpg',
        width: 1200,
        height: 800,
        bytes: Buffer.isBuffer(fileBuffer) ? fileBuffer.length : 1024,
      };
    }

    try {
      return new Promise<CloudinaryUploadResult>((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
          {
            folder,
            resource_type: 'image',
            public_id: options?.publicId,
            transformation: [{ quality: 'auto', fetch_format: 'auto' }],
          },
          (error, result) => {
            if (error || !result) {
              reject(new BadRequestError(`Cloudinary upload failed: ${error?.message || 'Unknown error'}`));
              return;
            }

            resolve({
              publicId: result.public_id,
              secureUrl: result.secure_url,
              resourceType: result.resource_type,
              format: result.format,
              width: result.width,
              height: result.height,
              bytes: result.bytes,
            });
          }
        );

        if (Buffer.isBuffer(fileBuffer)) {
          uploadStream.end(fileBuffer);
        } else {
          // Base64 or Data URI string
          cloudinary.uploader
            .upload(fileBuffer, {
              folder,
              resource_type: 'image',
              public_id: options?.publicId,
            })
            .then((result) => {
              resolve({
                publicId: result.public_id,
                secureUrl: result.secure_url,
                resourceType: result.resource_type,
                format: result.format,
                width: result.width,
                height: result.height,
                bytes: result.bytes,
              });
            })
            .catch((err) => reject(new BadRequestError(`Cloudinary upload failed: ${err.message}`)));
        }
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new BadRequestError(`Cloudinary service error: ${msg}`);
    }
  }

  /**
   * Delete an asset from Cloudinary by public ID.
   */
  static async deleteImage(
    publicId: string,
    resourceType?: string
  ): Promise<{ success: boolean }> {
    if (!this.isConfigured()) {
      return { success: true };
    }

    const targetResourceType = resourceType || 'image';

    try {
      const result = await cloudinary.uploader.destroy(publicId, {
        resource_type: targetResourceType,
        invalidate: true,
      });

      // Cloudinary returns { result: "ok" } or { result: "not found" } on successful deletion
      if (result.result === 'ok' || result.result === 'not found') {
        return { success: true };
      }

      // Any unexpected result status indicates deletion was not acknowledged
      const failureReason = result.result || 'unknown status';
      console.error(
        `[CloudinaryService] destroy returned non-ok result for publicId: "${publicId}" (resourceType: "${targetResourceType}"):`,
        result
      );
      throw new BadRequestError(`Cloudinary asset deletion failed: ${failureReason}`);
    } catch (err: unknown) {
      if (err instanceof BadRequestError) {
        throw err;
      }

      // Robust Cloudinary SDK error extraction across varied SDK rejection shapes
      let rawMsg = 'Unknown Cloudinary error';
      if (err instanceof Error) {
        rawMsg = err.message;
      } else if (typeof err === 'object' && err !== null) {
        const errObj = err as Record<string, any>;
        rawMsg =
          errObj.error?.message ||
          errObj.message ||
          (errObj.http_code ? `HTTP ${errObj.http_code}` : JSON.stringify(err));
      } else {
        rawMsg = String(err);
      }

      // Security: Scrub API Secret from any log output or client error message
      let safeMsg = rawMsg;
      if (env.CLOUDINARY_API_SECRET) {
        safeMsg = safeMsg.replaceAll(env.CLOUDINARY_API_SECRET, '***REDACTED***');
      }

      console.error(
        `[CloudinaryService] Failed to delete asset (publicId: "${publicId}", resourceType: "${targetResourceType}"):`,
        safeMsg
      );

      throw new BadRequestError(`Failed to delete Cloudinary asset: ${safeMsg}`);
    }
  }

  /**
   * Generate signed parameters for direct-from-client uploads without exposing API Secret.
   * Bound to allowed file formats and optimized transformations for security.
   */
  static generateSignedUploadParams(folder: CloudinaryFolder = 'school/general'): {
    timestamp: number;
    signature: string;
    apiKey: string;
    cloudName: string;
    folder: string;
    allowedFormats: string;
  } {
    const allowedFormats = 'jpg,jpeg,png,webp,pdf';

    if (!this.isConfigured()) {
      return {
        timestamp: Math.floor(Date.now() / 1000),
        signature: 'mock_signature',
        apiKey: env.CLOUDINARY_API_KEY || 'mock_api_key',
        cloudName: env.CLOUDINARY_CLOUD_NAME || 'mock_cloud',
        folder,
        allowedFormats,
      };
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const paramsToSign: Record<string, string | number> = {
      allowed_formats: allowedFormats,
      folder,
      timestamp,
    };

    const signature = cloudinary.utils.api_sign_request(
      paramsToSign,
      env.CLOUDINARY_API_SECRET
    );

    return {
      timestamp,
      signature,
      apiKey: env.CLOUDINARY_API_KEY,
      cloudName: env.CLOUDINARY_CLOUD_NAME,
      folder,
      allowedFormats,
    };
  }

  /**
   * Generate an optimized transformed Cloudinary URL with specified width, height, quality.
   */
  static getOptimizedUrl(
    publicId: string,
    options?: { width?: number; height?: number; crop?: string; quality?: string }
  ): string {
    if (!this.isConfigured() || !publicId || publicId.startsWith('http')) {
      return publicId;
    }

    return cloudinary.url(publicId, {
      secure: true,
      quality: options?.quality || 'auto',
      fetch_format: 'auto',
      width: options?.width,
      height: options?.height,
      crop: options?.crop || (options?.width && options?.height ? 'fill' : undefined),
    });
  }
}
