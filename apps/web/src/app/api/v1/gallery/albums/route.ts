import { NextRequest } from 'next/server';
import { getSessionActor, resolveDefaultSchool } from '@/server/auth/auth.service';
import { hasPermission } from '@/server/auth/guards';
import { camelizeRows, dbQuery } from '@/server/db/pool';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';
import { requireActor } from '@/server/auth/guards';
import { requirePermission } from '@/server/auth/guards';
import { z } from 'zod';
import { DomainError } from '@/server/observability/http';
import { ERROR_CODES } from '@sdicusasa/shared';

const createAlbumSchema = z.object({
  title: z.string().trim().min(2).max(255),
  description: z.string().trim().max(2000).optional(),
  category: z.string().trim().max(100).default('Campus'),
  coverImageUrl: z.string().url().optional().or(z.literal('')),
  isPublished: z.boolean().default(true),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await getSessionActor();
    const publicOnlyParam = req.nextUrl.searchParams.get('publicOnly');
    const includeDraftsParam = req.nextUrl.searchParams.get('includeDrafts');
    const wantDrafts = includeDraftsParam === 'true' || publicOnlyParam === 'false';

    if (wantDrafts && (!actor || !hasPermission(actor, 'content.manage'))) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Admin permission required to inspect unpublished gallery albums.',
        httpStatus: 403,
      });
    }

    const schoolId = actor?.schoolId ?? (await resolveDefaultSchool()).id;
    const albumsRes = await dbQuery(
      `SELECT id, title, description, category, cover_image_url, is_published, created_at
       FROM public.gallery_albums
       WHERE school_id = $1 ${wantDrafts ? '' : 'AND is_published = true'}
       ORDER BY created_at DESC`,
      [schoolId]
    );

    const albumIds = albumsRes.rows.map((a) => a.id as string);
    const imagesByAlbum = new Map<string, Record<string, unknown>[]>();
    if (albumIds.length > 0) {
      const imgsRes = await dbQuery(
        `SELECT id, album_id, title, caption, public_id, secure_url, format, width, height, is_featured, created_at
         FROM public.gallery_images
         WHERE school_id = $1 AND album_id = ANY($2::uuid[])
         ORDER BY is_featured DESC, created_at ASC`,
        [schoolId, albumIds]
      );
      for (const img of camelizeRows(imgsRes.rows)) {
        const aid = String(img.albumId);
        const list = imagesByAlbum.get(aid) ?? [];
        list.push(img);
        imagesByAlbum.set(aid, list);
      }
    }

    const enriched = camelizeRows(albumsRes.rows).map((a) => ({
      ...a,
      images: imagesByAlbum.get(String(a.id)) ?? [],
    }));

    return jsonOk(enriched, requestId, wantDrafts ? undefined : { publicCacheSeconds: 60 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'gallery.albums.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    requirePermission(actor, 'content.manage');
    const body = createAlbumSchema.parse(await req.json().catch(() => null));
    const res = await dbQuery(
      `INSERT INTO public.gallery_albums (school_id, title, description, category, cover_image_url, is_published, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [actor.schoolId, body.title, body.description ?? null, body.category, body.coverImageUrl || null, body.isPublished, actor.userId]
    );
    return jsonOk(camelizeRows(res.rows)[0], requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'gallery.albums.create' });
  }
}
