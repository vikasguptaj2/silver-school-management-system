import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ERROR_CODES } from '@sdicusasa/shared';
import { getSessionActor } from '@/server/auth/auth.service';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRow, camelizeRows, withTransaction, writeAuditLog } from '@/server/db/pool';
import { getGalleryAlbumById } from '@/server/modules/communication/communication.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const patchAlbumSchema = z.object({
  title: z.string().trim().min(2).max(255).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  category: z.string().trim().max(100).optional(),
  coverImageUrl: z.string().trim().max(700).nullable().optional(),
  isPublished: z.boolean().optional(),
});

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const { id } = await context.params;
    const actor = await getSessionActor();
    const schoolCode = req.nextUrl.searchParams.get('schoolCode') || undefined;
    const data = await getGalleryAlbumById(actor, id, schoolCode);
    return jsonOk(
      {
        album: camelizeRow(data.album as Record<string, unknown>),
        images: camelizeRows(data.images as Record<string, unknown>[]),
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'gallery.albums.detail' });
  }
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    requirePermission(actor, 'content.manage');
    const { id } = await context.params;
    const body = patchAlbumSchema.parse(await req.json().catch(() => null));

    const updated = await withTransaction(async (client) => {
      const sets: string[] = [];
      const values: unknown[] = [id, actor.schoolId];
      let idx = 3;
      if (body.title !== undefined) {
        sets.push(`title = $${idx++}`);
        values.push(body.title);
      }
      if (body.description !== undefined) {
        sets.push(`description = $${idx++}`);
        values.push(body.description);
      }
      if (body.category !== undefined) {
        sets.push(`category = $${idx++}`);
        values.push(body.category);
      }
      if (body.coverImageUrl !== undefined) {
        sets.push(`cover_image_url = $${idx++}`);
        values.push(body.coverImageUrl);
      }
      if (body.isPublished !== undefined) {
        sets.push(`is_published = $${idx++}`);
        values.push(body.isPublished);
      }
      if (sets.length === 0) {
        const res = await client.query(`SELECT * FROM public.gallery_albums WHERE id = $1 AND school_id = $2`, [id, actor.schoolId]);
        if (res.rowCount === 0) throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Album not found.', httpStatus: 404 });
        return res.rows[0];
      }

      const res = await client.query(
        `UPDATE public.gallery_albums SET ${sets.join(', ')}, updated_at = now()
         WHERE id = $1 AND school_id = $2 RETURNING *`,
        values
      );
      if (res.rowCount === 0) {
        throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Album not found.', httpStatus: 404 });
      }
      await writeAuditLog(client, {
        schoolId: actor.schoolId,
        actorId: actor.userId,
        actorRole: actor.activeRole,
        operation: 'gallery.album_update',
        resourceType: 'gallery_album',
        resourceId: id,
        requestId,
      });
      return res.rows[0];
    });

    return jsonOk(camelizeRow(updated as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'gallery.albums.update' });
  }
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    requirePermission(actor, 'content.manage');
    const { id } = await context.params;

    const deleted = await withTransaction(async (client) => {
      await client.query(`DELETE FROM public.gallery_images WHERE album_id = $1 AND school_id = $2`, [id, actor.schoolId]);
      const res = await client.query<{ id: string }>(
        `DELETE FROM public.gallery_albums WHERE id = $1 AND school_id = $2 RETURNING id`,
        [id, actor.schoolId]
      );
      if (res.rowCount === 0) {
        throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Gallery album not found.', httpStatus: 404 });
      }
      await writeAuditLog(client, {
        schoolId: actor.schoolId,
        actorId: actor.userId,
        actorRole: actor.activeRole,
        operation: 'gallery.album_delete',
        resourceType: 'gallery_album',
        resourceId: id,
        requestId,
      });
      return { deleted: true, id };
    });

    return jsonOk(deleted, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'gallery.albums.delete' });
  }
}
