import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor, resolveDefaultSchool } from '../../auth/auth.service';
import { assertTeacherSectionScope, hasPermission, requirePermission } from '../../auth/guards';
import { dbQuery, withRlsTransaction, withTransaction, writeAuditLog } from '../../db/pool';
import { DomainError } from '../../observability/http';

export async function listPublicNotices(schoolCode?: string) {
  const school = await resolveDefaultSchool(schoolCode);
  const res = await dbQuery(
    `SELECT id, title, content, category, is_important, publish_date::text, expiry_date::text
     FROM public.notices
     WHERE school_id = $1
       AND status = 'published'
       AND target_audience = 'public'
       AND (expiry_date IS NULL OR expiry_date >= CURRENT_DATE)
     ORDER BY is_important DESC, publish_date DESC, created_at DESC`,
    [school.id]
  );
  return res.rows;
}

export async function listScopedNotices(actor: AuthenticatedActor, category?: string) {
  const isContentAdmin = hasPermission(actor, 'content.manage');
  const allowedAudiences = ['public', 'all'];
  if (actor.activeRole === 'teacher') allowedAudiences.push('teachers');
  if (actor.activeRole === 'student') allowedAudiences.push('students');
  if (actor.activeRole === 'guardian') {
    allowedAudiences.push('guardians');
    const hasAcademicChild = Array.from(actor.linkedStudentIds).some((sid) => {
      const sc = actor.linkedStudentScopes.get(sid);
      return sc === 'full' || sc === 'academics_only';
    });
    if (hasAcademicChild) {
      allowedAudiences.push('students');
    }
  }

  const values: unknown[] = [actor.schoolId];
  let idx = 2;
  const conditions = ['n.school_id = $1'];

  if (!isContentAdmin) {
    conditions.push(`n.status = 'published'`);
    conditions.push(`(n.expiry_date IS NULL OR n.expiry_date >= CURRENT_DATE)`);
    const audienceClauses = [`n.target_audience = ANY($${idx++}::text[])`];
    values.push(allowedAudiences);

    if (actor.activeRole === 'student' && actor.studentId) {
      audienceClauses.push(
        `(n.target_audience = 'class_section' AND EXISTS (
          SELECT 1 FROM public.student_enrollments se
          WHERE se.school_id = n.school_id
            AND se.student_id = $${idx++}
            AND se.section_id = n.section_id
            AND se.status IN ('active', 'prepared')
        ))`
      );
      values.push(actor.studentId);
    } else if (actor.activeRole === 'guardian' && actor.linkedStudentIds.size > 0) {
      const academicLinkedIds = Array.from(actor.linkedStudentIds).filter((sid) => {
        const sc = actor.linkedStudentScopes.get(sid);
        return sc === 'full' || sc === 'academics_only';
      });
      if (academicLinkedIds.length > 0) {
        audienceClauses.push(
          `(n.target_audience = 'class_section' AND EXISTS (
            SELECT 1 FROM public.student_enrollments se
            WHERE se.school_id = n.school_id
              AND se.student_id = ANY($${idx++}::uuid[])
              AND se.section_id = n.section_id
              AND se.status IN ('active', 'prepared')
          ))`
        );
        values.push(academicLinkedIds);
      }
    } else if (actor.activeRole === 'teacher') {
      audienceClauses.push(
        `(n.target_audience = 'class_section' AND (
          n.author_id = $${idx++}
          OR EXISTS (
            SELECT 1 FROM public.teacher_allocations ta
            WHERE ta.school_id = n.school_id
              AND ta.teacher_id = $${idx++}
              AND ta.section_id = n.section_id
              AND ta.status = 'active'
          )
        ))`
      );
      values.push(actor.userId, actor.teacherId ?? '00000000-0000-0000-0000-000000000000');
    }

    conditions.push(`(${audienceClauses.join(' OR ')})`);
  }

  if (category) {
    conditions.push(`n.category = $${idx++}`);
    values.push(category);
  }

  const res = await withRlsTransaction(
    { userId: actor.userId, role: 'authenticated' },
    (client) =>
      client.query(
        `SELECT n.id, n.title, n.content, n.category, n.target_audience, n.is_important,
                n.publish_date::text, n.expiry_date::text, n.status, n.academic_session_id, n.section_id,
                n.attachment_asset_id,
                COALESCE(ma.secure_url, CASE WHEN n.attachment_asset_id IS NOT NULL THEN '/api/v1/media/' || n.attachment_asset_id::text || '/access' END) AS attachment_url,
                n.created_at
         FROM public.notices n
         LEFT JOIN public.media_assets ma ON ma.id = n.attachment_asset_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY n.is_important DESC, n.publish_date DESC, n.created_at DESC
         LIMIT 100`,
        values
      )
  );

  return res.rows;
}

export async function getAuthorizedNoticeById(actor: AuthenticatedActor | null, noticeId: string) {
  const res = await dbQuery<{
    id: string;
    school_id: string;
    section_id: string | null;
    author_id: string | null;
    title: string;
    content: string;
    category: string;
    target_audience: string;
    status: string;
    is_important: boolean;
    publish_date: string;
  }>(
    `SELECT n.id, n.school_id, n.academic_session_id, n.section_id, n.author_id, n.title, n.content, n.category,
            n.target_audience, n.status, n.is_important, n.publish_date::text, n.attachment_asset_id,
            COALESCE(ma.secure_url, CASE WHEN n.attachment_asset_id IS NOT NULL THEN '/api/v1/media/' || n.attachment_asset_id::text || '/access' END) AS attachment_url
     FROM public.notices n
     LEFT JOIN public.media_assets ma ON ma.id = n.attachment_asset_id
     WHERE n.id = $1
     LIMIT 1`,
    [noticeId]
  );

  const notice = res.rows[0];
  if (!notice) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Notice not found.', httpStatus: 404 });
  }

  if (!actor) {
    // Fixes SEC-F08: Anonymous visitors only see published public notices
    if (notice.status !== 'published' || notice.target_audience !== 'public') {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Notice not found.', httpStatus: 404 });
    }
    return notice;
  }

  if (actor.schoolId !== notice.school_id) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Notice not found.', httpStatus: 404 });
  }

  if (hasPermission(actor, 'content.manage')) {
    return notice;
  }

  if (notice.status !== 'published') {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Notice not found.', httpStatus: 404 });
  }

  const hasAcademicChild =
    actor.activeRole === 'guardian' &&
    Array.from(actor.linkedStudentIds).some((sid) => {
      const sc = actor.linkedStudentScopes.get(sid);
      return sc === 'full' || sc === 'academics_only';
    });

  const aud = notice.target_audience;
  let permitted =
    aud === 'public' ||
    aud === 'all' ||
    (aud === 'teachers' && actor.activeRole === 'teacher') ||
    (aud === 'students' && (actor.activeRole === 'student' || hasAcademicChild)) ||
    (aud === 'guardians' && actor.activeRole === 'guardian');

  if (!permitted && aud === 'class_section' && notice.section_id) {
    if (actor.activeRole === 'student' && actor.studentId) {
      const enr = await dbQuery(
        `SELECT 1 FROM public.student_enrollments WHERE school_id = $1 AND student_id = $2 AND section_id = $3 AND status IN ('active', 'prepared') LIMIT 1`,
        [actor.schoolId, actor.studentId, notice.section_id]
      );
      permitted = (enr.rowCount ?? 0) > 0;
    } else if (actor.activeRole === 'guardian' && actor.linkedStudentIds.size > 0) {
      const academicLinkedIds = Array.from(actor.linkedStudentIds).filter((sid) => {
        const sc = actor.linkedStudentScopes.get(sid);
        return sc === 'full' || sc === 'academics_only';
      });
      if (academicLinkedIds.length > 0) {
        const enr = await dbQuery(
          `SELECT 1 FROM public.student_enrollments WHERE school_id = $1 AND student_id = ANY($2::uuid[]) AND section_id = $3 AND status IN ('active', 'prepared') LIMIT 1`,
          [actor.schoolId, academicLinkedIds, notice.section_id]
        );
        permitted = (enr.rowCount ?? 0) > 0;
      }
    } else if (actor.activeRole === 'teacher') {
      if (notice.author_id === actor.userId) {
        permitted = true;
      } else if (actor.teacherId) {
        const ta = await dbQuery(
          `SELECT 1 FROM public.teacher_allocations WHERE school_id = $1 AND teacher_id = $2 AND section_id = $3 AND status = 'active' LIMIT 1`,
          [actor.schoolId, actor.teacherId, notice.section_id]
        );
        permitted = (ta.rowCount ?? 0) > 0;
      }
    }
  }

  if (!permitted) {
    throw new DomainError({ code: ERROR_CODES.ACCESS_DENIED, message: 'Notice not authorized for your role.', httpStatus: 403 });
  }

  return notice;
}

export async function createNotice(params: {
  actor: AuthenticatedActor;
  title: string;
  content: string;
  category: string;
  targetAudience: 'public' | 'all' | 'teachers' | 'students' | 'guardians' | 'class_section';
  academicSessionId?: string;
  sectionId?: string;
  isImportant?: boolean;
  status?: 'draft' | 'published';
  requestId: string;
}) {
  if (params.actor.activeRole === 'teacher') {
    if (params.targetAudience !== 'class_section' || !params.academicSessionId || !params.sectionId) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Teachers may publish notices only to their assigned class sections.',
        httpStatus: 403,
      });
    }
    const sessCheck = await dbQuery<{ status: string }>(
      `SELECT sess.status
       FROM public.academic_sessions sess
       JOIN public.class_offerings co ON co.academic_session_id = sess.id AND co.school_id = sess.school_id
       JOIN public.sections sec ON sec.class_offering_id = co.id AND sec.school_id = co.school_id
       WHERE sess.school_id = $1 AND sess.id = $2 AND sec.id = $3
       LIMIT 1`,
      [params.actor.schoolId, params.academicSessionId, params.sectionId]
    );
    const sessStatus = sessCheck.rows[0]?.status;
    if (!sessStatus) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Section does not belong to the chosen academic session.',
        httpStatus: 400,
      });
    }
    if (sessStatus === 'archived' || sessStatus === 'draft') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Class-section circulars cannot be created in a draft or archived academic session.',
        httpStatus: 409,
      });
    }
    await assertTeacherSectionScope(params.actor, params.academicSessionId, params.sectionId, 'notices');
  } else {
    requirePermission(params.actor, 'content.manage');
  }

  return withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO public.notices (
         school_id, academic_session_id, section_id, title, content, category, target_audience, is_important, status, author_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        params.actor.schoolId,
        params.academicSessionId ?? null,
        params.sectionId ?? null,
        params.title.trim(),
        params.content.trim(),
        params.category,
        params.targetAudience,
        Boolean(params.isImportant),
        params.status ?? 'published',
        params.actor.userId,
      ]
    );
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'notice.create',
      resourceType: 'notice',
      resourceId: res.rows[0].id,
      requestId: params.requestId,
    });
    return res.rows[0];
  });
}

export async function listMyNotifications(actor: AuthenticatedActor) {
  const res = await withRlsTransaction(
    { userId: actor.userId, role: 'authenticated' },
    (client) =>
      client.query(
        `SELECT id, title, message, type, link, is_read, read_at, created_at
         FROM public.notifications
         WHERE school_id = $1 AND user_id = $2
         ORDER BY created_at DESC
         LIMIT 50`,
        [actor.schoolId, actor.userId]
      )
  );
  return res.rows;
}

export async function markMyNotificationRead(actor: AuthenticatedActor, notificationId: string) {
  // Fixes SEC-F01 / BUG-004: Scoped via BOTH parameter predicate AND RLS policy (`notifications_owner_update`)
  const res = await withRlsTransaction(
    { userId: actor.userId, role: 'authenticated' },
    (client) =>
      client.query(
        `UPDATE public.notifications
         SET is_read = true, read_at = now()
         WHERE id = $1 AND school_id = $2 AND user_id = $3
         RETURNING id, is_read, read_at`,
        [notificationId, actor.schoolId, actor.userId]
      )
  );
  if (res.rowCount === 0) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Notification not found.', httpStatus: 404 });
  }
  return res.rows[0];
}

export async function listPublishedEvents(actor: AuthenticatedActor | null, includeDrafts = false, schoolCode?: string) {
  if (includeDrafts) {
    if (!actor || !hasPermission(actor, 'content.manage')) {
      throw new DomainError({ code: ERROR_CODES.ACCESS_DENIED, message: 'Admin permission required to inspect unpublished events.', httpStatus: 403 });
    }
    const res = await dbQuery(
      `SELECT id, title, description, start_date::text, end_date::text, start_time, end_time, venue, target_audience, image_url, is_published
       FROM public.events WHERE school_id = $1 ORDER BY start_date DESC`,
      [actor.schoolId]
    );
    return res.rows;
  }

  const schoolId = actor?.schoolId ?? (await resolveDefaultSchool(schoolCode)).id;
  // Fixes SEC-F11 / BUG-023: Public default strictly returns is_published = true
  const res = await dbQuery(
    `SELECT id, title, description, start_date::text, end_date::text, start_time, end_time, venue, target_audience, image_url, is_published
     FROM public.events
     WHERE school_id = $1 AND is_published = true
     ORDER BY start_date ASC`,
    [schoolId]
  );
  return res.rows;
}

export async function listHolidays(actor: AuthenticatedActor | null, academicSessionId?: string, schoolCode?: string) {
  const schoolId = actor?.schoolId ?? (await resolveDefaultSchool(schoolCode)).id;
  const res = await dbQuery(
    `SELECT h.id, h.name, h.start_date::text, h.end_date::text, h.description, h.is_restricted, s.name AS session_name
     FROM public.holidays h
     JOIN public.academic_sessions s ON s.id = h.academic_session_id
     WHERE h.school_id = $1
       AND h.is_published = true
       ${academicSessionId ? 'AND h.academic_session_id = $2' : 'AND s.is_default = true'}
     ORDER BY h.start_date ASC`,
    academicSessionId ? [schoolId, academicSessionId] : [schoolId]
  );
  return res.rows;
}

export async function listPublishedGalleryAlbums(actor: AuthenticatedActor | null, includeDrafts = false, schoolCode?: string) {
  if (includeDrafts) {
    if (!actor || !hasPermission(actor, 'content.manage')) {
      throw new DomainError({ code: ERROR_CODES.ACCESS_DENIED, message: 'Permission denied.', httpStatus: 403 });
    }
    const res = await dbQuery(
      `SELECT a.*, (SELECT count(*)::int FROM public.gallery_images g WHERE g.album_id = a.id) AS image_count
       FROM public.gallery_albums a WHERE a.school_id = $1 ORDER BY a.created_at DESC`,
      [actor.schoolId]
    );
    return res.rows;
  }

  const schoolId = actor?.schoolId ?? (await resolveDefaultSchool(schoolCode)).id;
  const res = await dbQuery(
    `SELECT a.id, a.title, a.description, a.category, a.cover_image_url, a.created_at,
       (SELECT count(*)::int FROM public.gallery_images g WHERE g.album_id = a.id) AS image_count
     FROM public.gallery_albums a
     WHERE a.school_id = $1 AND a.is_published = true
     ORDER BY a.created_at DESC`,
    [schoolId]
  );
  return res.rows;
}

export async function getGalleryAlbumById(actor: AuthenticatedActor | null, albumId: string, schoolCode?: string) {
  const isContentAdmin = actor ? hasPermission(actor, 'content.manage') : false;
  const schoolId = actor?.schoolId ?? (await resolveDefaultSchool(schoolCode)).id;

  const albumRes = await dbQuery<{ id: string; is_published: boolean }>(
    `SELECT id, title, description, category, cover_image_url, is_published, created_at
     FROM public.gallery_albums
     WHERE id = $1 AND school_id = $2
       ${isContentAdmin ? '' : 'AND is_published = true'}
     LIMIT 1`,
    [albumId, schoolId]
  );

  if (albumRes.rowCount === 0) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Gallery album not found.', httpStatus: 404 });
  }

  const photosRes = await dbQuery(
    `SELECT id, title, caption, secure_url, width, height, is_featured
     FROM public.gallery_images
     WHERE album_id = $1 AND school_id = $2
     ORDER BY is_featured DESC, created_at ASC`,
    [albumId, schoolId]
  );

  return {
    album: albumRes.rows[0],
    images: photosRes.rows,
  };
}
