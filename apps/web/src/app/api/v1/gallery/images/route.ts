import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ERROR_CODES } from '@sdicusasa/shared';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRow, withTransaction, writeAuditLog } from '@/server/db/pool';
import { assertAttachableMediaAsset } from '@/server/modules/media/media.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const createImageSchema = z.object({
  albumId: z.string().uuid(),
  mediaAssetId: z.string().uuid().optional(),
  title: z.string().trim().max(255).optional(),
  caption: z.string().trim().max(2000).optional(),
  secureUrl: z.string().trim().max(700).optional(),
  publicId: z.string().trim().max(300).optional(),
  format: z.string().trim().max(32).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  isFeatured: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    requirePermission(actor, 'content.manage');
    const body = createImageSchema.parse(await req.json().catch(() => null));

    const created = await withTransaction(async (client) => {
      const albumRes = await client.query<{ id: string; cover_image_url: string | null }>(
        `SELECT id, cover_image_url FROM public.gallery_albums WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [body.albumId, actor.schoolId]
      );
      if (albumRes.rowCount === 0) {
        throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Gallery album not found.', httpStatus: 404 });
      }

      let resolvedUrl = body.secureUrl || '';
      let resolvedPublicId = body.publicId ?? null;
      let resolvedFormat = body.format ?? null;
      let resolvedWidth = body.width ?? null;
      let resolvedHeight = body.height ?? null;

      if (body.mediaAssetId) {
        const verifiedAsset = await assertAttachableMediaAsset(client, {
          schoolId: actor.schoolId,
          assetId: body.mediaAssetId,
          allowedPurposes: ['gallery_image'],
        });
        const assetRes = await client.query<{
          public_id: string;
          secure_url: string | null;
          format: string | null;
          width: number | null;
          height: number | null;
        }>(
          `SELECT public_id, secure_url, format, width, height
           FROM public.media_assets
           WHERE id = $1 AND school_id = $2
           LIMIT 1`,
          [verifiedAsset.id, actor.schoolId]
        );
        const asset = assetRes.rows[0];
        if (!asset || !asset.secure_url) {
          throw new DomainError({
            code: ERROR_CODES.UPLOAD_REJECTED,
            message: 'Gallery photo must come from a verified gallery upload with a public URL.',
            httpStatus: 422,
          });
        }
        resolvedUrl = asset.secure_url;
        resolvedPublicId = asset.public_id;
        resolvedFormat = asset.format;
        resolvedWidth = asset.width;
        resolvedHeight = asset.height;
      }

      if (!resolvedUrl || (!resolvedUrl.startsWith('https://') && !resolvedUrl.startsWith('/images/'))) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: 'Valid Cloudinary HTTPS upload or local /images/ path is required.',
          httpStatus: 400,
        });
      }

      const ins = await client.query(
        `INSERT INTO public.gallery_images (
           school_id, album_id, media_asset_id, title, caption, public_id, secure_url, format, width, height, is_featured
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING *`,
        [
          actor.schoolId,
          body.albumId,
          body.mediaAssetId ?? null,
          body.title ?? null,
          body.caption ?? null,
          resolvedPublicId,
          resolvedUrl,
          resolvedFormat,
          resolvedWidth,
          resolvedHeight,
          Boolean(body.isFeatured),
        ]
      );

      if (!albumRes.rows[0]!.cover_image_url) {
        await client.query(
          `UPDATE public.gallery_albums SET cover_image_url = $3, updated_at = now() WHERE id = $1 AND school_id = $2`,
          [body.albumId, actor.schoolId, resolvedUrl]
        );
      }

      await writeAuditLog(client, {
        schoolId: actor.schoolId,
        actorId: actor.userId,
        actorRole: actor.activeRole,
        operation: 'gallery.image_add',
        resourceType: 'gallery_image',
        resourceId: ins.rows[0].id,
        requestId,
      });

      return ins.rows[0];
    });

    return jsonOk(camelizeRow(created as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'gallery.images.create' });
  }
}
