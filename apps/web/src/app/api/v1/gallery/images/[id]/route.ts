import { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { withTransaction, writeAuditLog } from '@/server/db/pool';
import { deleteMediaAsset } from '@/server/modules/media/media.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    requirePermission(actor, 'content.manage');
    const { id } = await context.params;

    const deleted = await withTransaction(async (client) => {
      const res = await client.query<{ id: string; media_asset_id: string | null }>(
        `DELETE FROM public.gallery_images WHERE id = $1 AND school_id = $2 RETURNING id, media_asset_id`,
        [id, actor.schoolId]
      );
      if (res.rowCount === 0) {
        throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Gallery image not found.', httpStatus: 404 });
      }
      await writeAuditLog(client, {
        schoolId: actor.schoolId,
        actorId: actor.userId,
        actorRole: actor.activeRole,
        operation: 'gallery.image_delete',
        resourceType: 'gallery_image',
        resourceId: id,
        requestId,
      });
      return { deleted: true, id, mediaAssetId: res.rows[0]!.media_asset_id };
    });

    if (deleted.mediaAssetId) {
      await deleteMediaAsset({ actor, assetId: deleted.mediaAssetId, requestId }).catch(() => undefined);
    }

    return jsonOk({ deleted: true, id: deleted.id }, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'gallery.images.delete' });
  }
}
