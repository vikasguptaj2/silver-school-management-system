import crypto from 'node:crypto';
import { ERROR_CODES, parseAcademicSession } from '@sdicusasa/shared';
import { type AuthenticatedActor, resolveDefaultSchool } from '../../auth/auth.service';
import { requirePermission } from '../../auth/guards';
import { isCloudinaryConfigured, isOnlinePaymentActivated } from '../../config/env';
import { dbQuery, enforceRateLimit, withTransaction, writeAuditLog } from '../../db/pool';
import { DomainError } from '../../observability/http';

export async function getPublicSchoolSettings(schoolCode?: string) {
  const school = await resolveDefaultSchool(schoolCode);
  const [res, sessionsRes] = await Promise.all([
    dbQuery<{
      school_id: string;
      settings_json: Record<string, unknown>;
      curriculum_json: unknown[];
      website_content_json: Record<string, unknown>;
      academic_policy_json: Record<string, unknown>;
      admission_open: boolean;
      updated_at: Date;
    }>(
      `SELECT school_id, settings_json, curriculum_json, website_content_json, academic_policy_json, admission_open, updated_at
       FROM public.school_settings
       WHERE school_id = $1
       LIMIT 1`,
      [school.id]
    ),
    dbQuery<{
      id: string;
      name: string;
      start_date: string;
      end_date: string;
      status: string;
      is_default: boolean;
    }>(
      `SELECT id, name, start_date::text, end_date::text, status, is_default
       FROM public.academic_sessions
       WHERE school_id = $1 AND status IN ('active', 'draft', 'closing')
       ORDER BY is_default DESC, (status = 'active') DESC, start_date DESC`,
      [school.id]
    ),
  ]);

  const row = res.rows[0];
  const openSessions = sessionsRes.rows.filter((s) => s.status === 'active' || s.status === 'draft');
  const activeSession =
    sessionsRes.rows.find((s) => s.is_default) ||
    sessionsRes.rows.find((s) => s.status === 'active') ||
    openSessions[0] ||
    null;
  const resolvedSessionName =
    activeSession?.name ||
    (typeof row?.settings_json?.academicSession === 'string' && row.settings_json.academicSession.trim()) ||
    parseAcademicSession().sessionName;

  const settingsPayload = {
    ...(row?.settings_json ?? {}),
    academicSession: resolvedSessionName,
  };

  return {
    schoolId: school.id,
    schoolCode: school.code,
    schoolName: school.name,
    settings: settingsPayload,
    activeAcademicSession: activeSession
      ? {
          id: activeSession.id,
          name: activeSession.name,
          startDate: activeSession.start_date,
          endDate: activeSession.end_date,
          status: activeSession.status,
        }
      : null,
    availableAdmissionSessions: openSessions.map((s) => ({
      id: s.id,
      name: s.name,
      startDate: s.start_date,
      endDate: s.end_date,
      status: s.status,
      isDefault: s.is_default,
    })),
    curriculum: Array.isArray(row?.curriculum_json) ? row.curriculum_json : [],
    websiteContent: row?.website_content_json ?? {},
    academicPolicy: row?.academic_policy_json ?? {},
    admissionOpen: row?.admission_open ?? true,
    onlinePaymentEnabled: isOnlinePaymentActivated(),
    mediaUploadsEnabled: isCloudinaryConfigured(),
    updatedAt: row?.updated_at ?? null,
  };
}

export async function updateSchoolSettings(params: {
  actor: AuthenticatedActor;
  input: {
    settings?: Record<string, unknown>;
    curriculum?: Record<string, unknown>[];
    websiteContent?: Record<string, unknown>;
    academicPolicy?: Record<string, unknown>;
    admissionOpen?: boolean;
  };
  requestId: string;
}) {
  requirePermission(params.actor, 'settings.manage');

  return withTransaction(async (client) => {
    const existing = await client.query<{
      settings_json: Record<string, unknown>;
      curriculum_json: unknown[];
      website_content_json: Record<string, unknown>;
      academic_policy_json: Record<string, unknown>;
      admission_open: boolean;
    }>(
      `SELECT settings_json, curriculum_json, website_content_json, academic_policy_json, admission_open
       FROM public.school_settings
       WHERE school_id = $1 FOR UPDATE`,
      [params.actor.schoolId]
    );

    const cur = existing.rows[0];
    const nextSettings = params.input.settings
      ? { ...(cur?.settings_json ?? {}), ...params.input.settings }
      : (cur?.settings_json ?? {});
    const nextCurriculum = params.input.curriculum ?? cur?.curriculum_json ?? [];
    const nextWebsite = params.input.websiteContent
      ? { ...(cur?.website_content_json ?? {}), ...params.input.websiteContent }
      : (cur?.website_content_json ?? {});
    const nextPolicy = params.input.academicPolicy
      ? { ...(cur?.academic_policy_json ?? {}), ...params.input.academicPolicy }
      : (cur?.academic_policy_json ?? {});
    const nextAdmOpen = params.input.admissionOpen ?? cur?.admission_open ?? true;

    await client.query(
      `INSERT INTO public.school_settings
         (school_id, settings_json, curriculum_json, website_content_json, academic_policy_json, admission_open, updated_by, updated_at)
       VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6, $7, now())
       ON CONFLICT (school_id) DO UPDATE SET
         settings_json = EXCLUDED.settings_json,
         curriculum_json = EXCLUDED.curriculum_json,
         website_content_json = EXCLUDED.website_content_json,
         academic_policy_json = EXCLUDED.academic_policy_json,
         admission_open = EXCLUDED.admission_open,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()`,
      [
        params.actor.schoolId,
        JSON.stringify(nextSettings),
        JSON.stringify(nextCurriculum),
        JSON.stringify(nextWebsite),
        JSON.stringify(nextPolicy),
        nextAdmOpen,
        params.actor.userId,
      ]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'school_settings.update',
      resourceType: 'school_settings',
      resourceId: params.actor.schoolId,
      requestId: params.requestId,
      changes: { updatedSections: Object.keys(params.input) },
    });

    return {
      schoolId: params.actor.schoolId,
      settings: nextSettings,
      curriculum: nextCurriculum,
      websiteContent: nextWebsite,
      academicPolicy: nextPolicy,
      admissionOpen: nextAdmOpen,
    };
  });
}

export async function submitContactInquiry(params: {
  name: string;
  email: string;
  phone?: string;
  subject: string;
  message: string;
  schoolCode?: string;
  ip: string;
  requestId: string;
}) {
  const school = await resolveDefaultSchool(params.schoolCode);
  await enforceRateLimit(`contact:${school.id}:${params.ip}`, 5, 900);

  const ipHash = crypto.createHash('sha256').update(params.ip).digest('hex');

  const inserted = await withTransaction(async (client) => {
    const res = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO public.contact_inquiries (school_id, name, email, phone, subject, message, ip_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, created_at`,
      [school.id, params.name, params.email, params.phone || null, params.subject, params.message, ipHash]
    );
    await writeAuditLog(client, {
      schoolId: school.id,
      operation: 'contact_inquiry.submit',
      resourceType: 'contact_inquiry',
      resourceId: res.rows[0]!.id,
      requestId: params.requestId,
    });
    return res.rows[0]!;
  });

  return {
    id: inserted.id,
    createdAt: inserted.created_at,
    message: 'Thank you for contacting us. Our school office will respond shortly.',
  };
}

export async function listContactInquiries(actor: AuthenticatedActor) {
  requirePermission(actor, 'content.manage');
  const res = await dbQuery(
    `SELECT id, name, email, phone, subject, message, status, created_at, updated_at
     FROM public.contact_inquiries
     WHERE school_id = $1
     ORDER BY created_at DESC
     LIMIT 100`,
    [actor.schoolId]
  );
  return res.rows;
}

export async function updateContactInquiryStatus(
  actor: AuthenticatedActor,
  id: string,
  status: 'new' | 'in_progress' | 'resolved' | 'archived'
) {
  requirePermission(actor, 'content.manage');
  const res = await dbQuery(
    `UPDATE public.contact_inquiries SET status = $3, updated_at = now()
     WHERE id = $1 AND school_id = $2
     RETURNING id, status, updated_at`,
    [id, actor.schoolId, status]
  );
  if (res.rowCount === 0) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Inquiry not found.', httpStatus: 404 });
  }
  return res.rows[0];
}
