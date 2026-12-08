import crypto from 'node:crypto';
import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor, hashToken, resolveDefaultSchool } from '../../auth/auth.service';
import { requirePermission } from '../../auth/guards';
import { assertAuthRuntimeConfigured, isSupabaseAuthConfigured } from '../../config/env';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  dbQuery,
  enqueueOutboxEvent,
  enforceRateLimit,
  withTransaction,
  writeAuditLog,
} from '../../db/pool';
import { createSupabaseAdminClient } from '../../integrations/supabase';
import { DomainError } from '../../observability/http';
import { verifyAdmissionUploadToken } from '../media/media.service';

export interface SubmitAdmissionParams {
  schoolCode?: string;
  academicSession?: string;
  applyingForClass: string;
  stream?: string;
  studentFirstName: string;
  studentMiddleName?: string;
  studentLastName: string;
  dateOfBirth: string;
  gender: 'male' | 'female' | 'other';
  nationality?: string;
  bloodGroup?: string;
  parentName: string;
  parentRelationship: string;
  email: string;
  phone: string;
  alternatePhone?: string;
  occupation?: string;
  emergencyContact?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  pincode: string;
  previousSchool?: string;
  previousClass?: string;
  previousClassMarks?: string;
  previousBoard?: string;
  transferCertificateNumber?: string;
  notes?: string;
  documentAssetIds?: string[];
  documentUploadTokens?: Record<string, string>;
  clientIp: string;
  requestId: string;
}

export async function submitPublicAdmission(params: SubmitAdmissionParams) {
  const school = await resolveDefaultSchool(params.schoolCode);
  await enforceRateLimit(`admission:submit:${school.id}:${params.clientIp}`, 10, 900);

  const trackingToken = crypto.randomBytes(24).toString('base64url');
  const tokenHash = hashToken(trackingToken);

  const result = await withTransaction(async (client) => {
    const sessRes = await client.query<{ id: string; name: string }>(
      params.academicSession
        ? `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND name = $2 AND status IN ('active', 'draft') LIMIT 1`
        : `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
      params.academicSession ? [school.id, params.academicSession] : [school.id]
    );
    const session = sessRes.rows[0];
    if (!session) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Target academic session is not accepting applications.',
        httpStatus: 400,
      });
    }

    const offRes = await client.query<{ id: string }>(
      `SELECT co.id
       FROM public.class_offerings co
       JOIN public.classes c ON c.id = co.class_id
       WHERE co.school_id = $1
         AND co.academic_session_id = $2
         AND co.status = 'active'
         AND (lower(c.name) = lower($3) OR lower(c.code) = lower($3))
       LIMIT 1`,
      [school.id, session.id, params.applyingForClass]
    );

    const appNoRes = await client.query<{ app_no: string }>(
      `SELECT public.app_next_sequence_number($1, 'admission', $2) AS app_no`,
      [school.id, `APP-${session.name.slice(0, 4)}-`]
    );
    const applicationNumber = appNoRes.rows[0]!.app_no;

    const admRes = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO public.admissions (
         school_id, application_number, status_lookup_token_hash, academic_session_id, class_offering_id,
         applying_for_class, stream, student_first_name, student_middle_name, student_last_name,
         date_of_birth, gender, nationality, blood_group, parent_name, parent_relationship,
         email, phone, alternate_phone, occupation, emergency_contact,
         address_line1, address_line2, city, state, pincode,
         previous_school, previous_class, previous_class_marks, previous_board,
         transfer_certificate_number, notes, status
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
         $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21,
         $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, 'received'
       ) RETURNING id, created_at`,
      [
        school.id,
        applicationNumber,
        tokenHash,
        session.id,
        offRes.rows[0]?.id ?? null,
        params.applyingForClass,
        params.stream ?? null,
        params.studentFirstName,
        params.studentMiddleName ?? null,
        params.studentLastName,
        params.dateOfBirth,
        params.gender,
        params.nationality ?? 'Indian',
        params.bloodGroup ?? null,
        params.parentName,
        params.parentRelationship,
        params.email.toLowerCase(),
        params.phone,
        params.alternatePhone ?? null,
        params.occupation ?? null,
        params.emergencyContact ?? null,
        params.addressLine1,
        params.addressLine2 ?? null,
        params.city,
        params.state,
        params.pincode,
        params.previousSchool ?? null,
        params.previousClass ?? null,
        params.previousClassMarks ?? null,
        params.previousBoard ?? null,
        params.transferCertificateNumber ?? null,
        params.notes ?? null,
      ]
    );
    const admissionId = admRes.rows[0]!.id;

    // Attach only verified, unlinked uploaded admission documents (MEDIA-04)
    if (params.documentAssetIds && params.documentAssetIds.length > 0) {
      const seenAssetIds = new Set<string>();
      for (const assetId of params.documentAssetIds) {
        if (seenAssetIds.has(assetId)) continue;
        seenAssetIds.add(assetId);

        const assetCheck = await client.query<{ id: string; school_id: string; public_id: string }>(
          `SELECT m.id, m.school_id, m.public_id
           FROM public.media_assets m
           WHERE m.id = $1
             AND m.school_id = $2
             AND m.purpose = 'admission_document'
             AND m.status = 'verified'
             AND NOT EXISTS (
               SELECT 1 FROM public.admission_documents ad WHERE ad.media_asset_id = m.id
             )
           FOR UPDATE OF m
           LIMIT 1`,
          [assetId, school.id]
        );
        const verifiedAsset = assetCheck.rows[0];
        if (!verifiedAsset) {
          throw new DomainError({
            code: ERROR_CODES.UPLOAD_REJECTED,
            message: 'One or more admission documents could not be verified or were already attached.',
            httpStatus: 422,
          });
        }
        const docToken = params.documentUploadTokens?.[assetId];
        if (docToken) {
          verifyAdmissionUploadToken(docToken, {
            assetId: verifiedAsset.id,
            schoolId: verifiedAsset.school_id,
            publicId: verifiedAsset.public_id,
          });
        }
        await client.query(
          `INSERT INTO public.admission_documents (school_id, admission_id, media_asset_id, document_type)
           VALUES ($1, $2, $3, 'supporting_document')`,
          [school.id, admissionId, assetId]
        );
      }
    }

    await client.query(
      `INSERT INTO public.admission_status_history (school_id, admission_id, from_status, to_status, reason)
       VALUES ($1, $2, NULL, 'received', 'Submitted online application')`,
      [school.id, admissionId]
    );

    await writeAuditLog(client, {
      schoolId: school.id,
      operation: 'admission.submit',
      resourceType: 'admission',
      resourceId: admissionId,
      requestId: params.requestId,
      changes: { applicationNumber },
    });

    await enqueueOutboxEvent(client, {
      schoolId: school.id,
      eventType: 'admission.received',
      eventKey: `admission.received:${admissionId}`,
      payload: { admissionId, applicationNumber },
    });

    return {
      id: admissionId,
      applicationNumber,
      trackingToken,
      status: 'received',
      createdAt: admRes.rows[0]!.created_at,
    };
  });

  return result;
}

export async function lookupAdmissionStatus(params: {
  applicationNumber: string;
  trackingToken: string;
  clientIp: string;
  schoolCode?: string;
}) {
  const school = await resolveDefaultSchool(params.schoolCode);
  await enforceRateLimit(`admission:status:${school.id}:${params.clientIp}`, 15, 300);

  const tokenHash = hashToken(params.trackingToken.trim());
  const res = await dbQuery<{
    application_number: string;
    applying_for_class: string;
    status: string;
    admin_remarks: string | null;
    updated_at: Date;
  }>(
    `SELECT application_number, applying_for_class, status, admin_remarks, updated_at
     FROM public.admissions
     WHERE school_id = $1 AND application_number = $2 AND status_lookup_token_hash = $3
     LIMIT 1`,
    [school.id, params.applicationNumber.trim(), tokenHash]
  );

  const row = res.rows[0];
  if (!row) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Application record or tracking token could not be verified.',
      httpStatus: 404,
    });
  }

  return row;
}

export async function listAdmissions(
  actor: AuthenticatedActor,
  filters: { status?: string; search?: string; page?: number; limit?: number }
) {
  requirePermission(actor, 'admissions.manage');
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
  const offset = (page - 1) * limit;

  const conditions = ['a.school_id = $1'];
  const values: unknown[] = [actor.schoolId];
  let idx = 2;

  if (filters.status) {
    conditions.push(`a.status = $${idx++}`);
    values.push(filters.status);
  }
  if (filters.search) {
    conditions.push(
      `(a.application_number ILIKE $${idx} OR a.student_first_name ILIKE $${idx} OR a.student_last_name ILIKE $${idx} OR a.phone ILIKE $${idx})`
    );
    values.push(`%${filters.search.trim()}%`);
    idx++;
  }

  const whereSql = conditions.join(' AND ');
  const countRes = await dbQuery<{ total: string }>(
    `SELECT count(*)::text AS total FROM public.admissions a WHERE ${whereSql}`,
    values
  );

  const rowsRes = await dbQuery(
    `SELECT a.*, s.name AS academic_session_name,
       (SELECT count(*)::int FROM public.admission_documents d WHERE d.admission_id = a.id) AS document_count
     FROM public.admissions a
     JOIN public.academic_sessions s ON s.id = a.academic_session_id
     WHERE ${whereSql}
     ORDER BY a.created_at DESC
     LIMIT $${idx++} OFFSET $${idx++}`,
    [...values, limit, offset]
  );

  const total = Number(countRes.rows[0]?.total ?? 0);
  return {
    items: rowsRes.rows,
    meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function updateAdmissionReviewStatus(params: {
  actor: AuthenticatedActor;
  admissionId: string;
  nextStatus: 'under_review' | 'correction_requested' | 'rejected' | 'cancelled';
  remarks?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'admissions.manage');

  return withTransaction(async (client) => {
    const existing = await client.query<{ status: string }>(
      `SELECT status FROM public.admissions WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.admissionId, params.actor.schoolId]
    );
    const cur = existing.rows[0];
    if (!cur) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Admission application not found.', httpStatus: 404 });
    }
    if (cur.status === 'enrolled') {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'Enrolled application cannot be downgraded via review status.',
        httpStatus: 409,
      });
    }

    const updated = await client.query(
      `UPDATE public.admissions
       SET status = $3, admin_remarks = COALESCE($4, admin_remarks), reviewed_by = $5, reviewed_at = now(), version = version + 1, updated_at = now()
       WHERE id = $1 AND school_id = $2
       RETURNING *`,
      [params.admissionId, params.actor.schoolId, params.nextStatus, params.remarks ?? null, params.actor.userId]
    );

    await client.query(
      `INSERT INTO public.admission_status_history (school_id, admission_id, from_status, to_status, reason, actor_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [params.actor.schoolId, params.admissionId, cur.status, params.nextStatus, params.remarks ?? null, params.actor.userId]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: `admission.${params.nextStatus}`,
      resourceType: 'admission',
      resourceId: params.admissionId,
      requestId: params.requestId,
      reason: params.remarks,
    });

    return updated.rows[0];
  });
}

export async function getAdmissionDetailForAdmin(actor: AuthenticatedActor, admissionId: string) {
  requirePermission(actor, 'admissions.manage');
  const admRes = await dbQuery(
    `SELECT a.*, s.name AS academic_session_name
     FROM public.admissions a
     JOIN public.academic_sessions s ON s.id = a.academic_session_id
     WHERE a.id = $1 AND a.school_id = $2
     LIMIT 1`,
    [admissionId, actor.schoolId]
  );
  if (admRes.rowCount === 0) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Admission application not found.', httpStatus: 404 });
  }

  const docsRes = await dbQuery(
    `SELECT ad.id, ad.media_asset_id, ad.document_type, ad.verification_status,
            ma.resource_type, ma.format, ma.bytes,
            COALESCE(ma.metadata->>'originalFileName', ad.document_type || '.' || ma.format) AS file_name
     FROM public.admission_documents ad
     JOIN public.media_assets ma ON ma.id = ad.media_asset_id AND ma.school_id = ad.school_id
     WHERE ad.admission_id = $1 AND ad.school_id = $2
     ORDER BY ad.created_at ASC`,
    [admissionId, actor.schoolId]
  );

  const histRes = await dbQuery(
    `SELECT id, from_status, to_status, reason, created_at
     FROM public.admission_status_history
     WHERE admission_id = $1 AND school_id = $2
     ORDER BY created_at ASC`,
    [admissionId, actor.schoolId]
  );

  return {
    ...admRes.rows[0],
    documents: docsRes.rows,
    status_history: histRes.rows,
  };
}

export async function provisionAuthProfileIfNeeded(params: {
  schoolId: string;
  email: string;
  fullName: string;
  phone: string;
  role: 'student' | 'teacher' | 'guardian';
  loginIdentifiers: { value: string; type: 'email' | 'employee_code' | 'admission_number' | 'phone' | 'staff_code' }[];
}) {
  const normalizedEmail = params.email.trim().toLowerCase();
  const tempPassword = crypto.randomBytes(12).toString('base64url');

  // Check if profile already exists
  const existingProfile = await dbQuery<{ id: string }>(
    `SELECT id FROM public.profiles WHERE email = $1 LIMIT 1`,
    [normalizedEmail]
  );

  let userId = existingProfile.rows[0]?.id;

  if (!userId) {
    const authMode = assertAuthRuntimeConfigured();
    if (authMode === 'supabase' && isSupabaseAuthConfigured()) {
      const admin = createSupabaseAdminClient();
      if (!admin) {
        throw new Error('Supabase admin client unavailable');
      }
      const { data, error } = await admin.auth.admin.createUser({
        email: normalizedEmail,
        password: tempPassword,
        email_confirm: true,
        app_metadata: { role: params.role },
      });
      if (error || !data.user) {
        throw new Error(error?.message || 'Auth user creation failed');
      }
      userId = data.user.id;
    } else {
      const authInsert = await dbQuery<{ id: string }>(
        `INSERT INTO auth.users (email, encrypted_password, raw_app_meta_data, raw_user_meta_data)
         VALUES ($1, crypt($2, gen_salt('bf', 10)), $3::jsonb, $4::jsonb)
         ON CONFLICT (email) DO UPDATE SET updated_at = now()
         RETURNING id`,
        [
          normalizedEmail,
          tempPassword,
          JSON.stringify({ role: params.role }),
          JSON.stringify({ full_name: params.fullName }),
        ]
      );
      userId = authInsert.rows[0]!.id;
    }
  }

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO public.profiles (id, email, full_name, phone, status, must_change_password)
       VALUES ($1, $2, $3, $4, 'active', true)
       ON CONFLICT (id) DO NOTHING`,
      [userId, normalizedEmail, params.fullName, params.phone]
    );

    await client.query(
      `INSERT INTO public.school_memberships (school_id, user_id, role, status)
       VALUES ($1, $2, $3, 'active')
       ON CONFLICT (school_id, user_id, role) DO NOTHING`,
      [params.schoolId, userId, params.role]
    );

    for (const ident of params.loginIdentifiers) {
      await client.query(
        `INSERT INTO public.login_identifiers (school_id, user_id, identifier_normalized, identifier_type)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (school_id, identifier_normalized) DO NOTHING`,
        [params.schoolId, userId, ident.value.trim().toLowerCase(), ident.type]
      );
    }
  });

  return { userId, temporaryPasswordIssued: true };
}

export async function approveAndEnrollAdmission(params: {
  actor: AuthenticatedActor;
  admissionId: string;
  sectionId?: string;
  rollNumber?: string;
  remarks?: string;
  idempotencyKey?: string | null;
  requestId: string;
}) {
  requirePermission(params.actor, 'admissions.manage');
  const idemKey = params.idempotencyKey || `adm-approve-${params.admissionId}`;

  const enrollmentResult = await withTransaction(async (client) => {
    const claim = await claimIdempotencyKey(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      scope: 'admission.approve',
      key: idemKey,
      payload: { admissionId: params.admissionId, sectionId: params.sectionId ?? null },
    });

    if (!claim.claimed && claim.replayResponse) {
      return claim.replayResponse.body as {
        admissionId: string;
        studentId: string;
        enrollmentId: string;
        admissionNumber: string;
        status: string;
      };
    }

    const admRes = await client.query<{
      id: string;
      status: string;
      academic_session_id: string;
      class_offering_id: string | null;
      applying_for_class: string;
      student_first_name: string;
      student_middle_name: string | null;
      student_last_name: string;
      date_of_birth: string;
      gender: string;
      blood_group: string | null;
      parent_name: string;
      parent_relationship: string;
      email: string;
      phone: string;
      occupation: string | null;
      emergency_contact: string | null;
      address_line1: string;
      address_line2: string | null;
      city: string;
      state: string;
      pincode: string;
      converted_student_id: string | null;
      converted_enrollment_id: string | null;
    }>(
      `SELECT * FROM public.admissions WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.admissionId, params.actor.schoolId]
    );

    const adm = admRes.rows[0];
    if (!adm) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Admission not found.', httpStatus: 404 });
    }

    if (adm.converted_student_id && adm.converted_enrollment_id) {
      const existingStu = await client.query<{ admission_number: string }>(
        `SELECT admission_number FROM public.students WHERE id = $1`,
        [adm.converted_student_id]
      );
      return {
        admissionId: adm.id,
        studentId: adm.converted_student_id,
        enrollmentId: adm.converted_enrollment_id,
        admissionNumber: existingStu.rows[0]?.admission_number || '',
        status: 'enrolled',
      };
    }

    if (adm.status === 'rejected' || adm.status === 'cancelled') {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: `Cannot approve application in status '${adm.status}'.`,
        httpStatus: 409,
      });
    }

    // Resolve class offering and section
    let offeringId = adm.class_offering_id;
    let targetSectionId = params.sectionId;

    if (!offeringId) {
      const offRes = await client.query<{ id: string }>(
        `SELECT co.id FROM public.class_offerings co
         JOIN public.classes c ON c.id = co.class_id
         WHERE co.school_id = $1 AND co.academic_session_id = $2
           AND (lower(c.name) = lower($3) OR lower(c.code) = lower($3))
         LIMIT 1`,
        [params.actor.schoolId, adm.academic_session_id, adm.applying_for_class]
      );
      offeringId = offRes.rows[0]?.id ?? null;
    }

    if (!offeringId) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `No active class offering found for '${adm.applying_for_class}' in target session.`,
        httpStatus: 400,
      });
    }

    if (!targetSectionId) {
      const secRes = await client.query<{ id: string }>(
        `SELECT id FROM public.sections
         WHERE school_id = $1 AND class_offering_id = $2 AND status = 'active'
         ORDER BY name ASC LIMIT 1`,
        [params.actor.schoolId, offeringId]
      );
      targetSectionId = secRes.rows[0]?.id;
    }

    if (!targetSectionId) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Target section must exist before enrolling student.',
        httpStatus: 400,
      });
    }

    const admNoRes = await client.query<{ adm_no: string }>(
      `SELECT public.app_next_sequence_number($1, 'student_adm_no', 'ADM-2026-') AS adm_no`,
      [params.actor.schoolId]
    );
    const admissionNumber = admNoRes.rows[0]!.adm_no;

    // 1. Insert Permanent Student Identity
    const stuInsert = await client.query<{ id: string }>(
      `INSERT INTO public.students (
         school_id, admission_number, first_name, middle_name, last_name,
         date_of_birth, gender, blood_group, initial_admitted_at, contact_phone,
         address_line1, address_line2, city, state, pincode, emergency_contact, identity_status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_DATE, $9, $10, $11, $12, $13, $14, $15, 'active')
       RETURNING id`,
      [
        params.actor.schoolId,
        admissionNumber,
        adm.student_first_name,
        adm.student_middle_name,
        adm.student_last_name,
        adm.date_of_birth,
        adm.gender,
        adm.blood_group,
        adm.phone,
        adm.address_line1,
        adm.address_line2,
        adm.city,
        adm.state,
        adm.pincode,
        adm.emergency_contact ?? adm.phone,
      ]
    );
    const studentId = stuInsert.rows[0]!.id;

    // 2. Insert Annual Enrollment
    const enrInsert = await client.query<{ id: string }>(
      `INSERT INTO public.student_enrollments (
         school_id, student_id, academic_session_id, class_offering_id, section_id,
         roll_number, enrolled_at, status, entry_type, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_DATE, 'active', 'new_admission', $7)
       RETURNING id`,
      [
        params.actor.schoolId,
        studentId,
        adm.academic_session_id,
        offeringId,
        targetSectionId,
        params.rollNumber ?? null,
        params.actor.userId,
      ]
    );
    const enrollmentId = enrInsert.rows[0]!.id;

    await client.query(
      `INSERT INTO public.enrollment_events (
         school_id, enrollment_id, event_type, to_offering_id, to_section_id, to_status, reason, actor_id
       ) VALUES ($1, $2, 'admitted', $3, $4, 'active', 'Enrolled via approved admission application', $5)`,
      [params.actor.schoolId, enrollmentId, offeringId, targetSectionId, params.actor.userId]
    );

    // 3. Create Pending Guardian Record & Verified Relationship
    const guardInsert = await client.query<{ id: string }>(
      `INSERT INTO public.guardians (school_id, full_name, email, phone, occupation, address_line1, city, state)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        params.actor.schoolId,
        adm.parent_name,
        adm.email,
        adm.phone,
        adm.occupation,
        adm.address_line1,
        adm.city,
        adm.state,
      ]
    );

    const normalizedRel = ['father', 'mother', 'legal_guardian', 'sibling', 'grandparent'].includes(
      adm.parent_relationship.toLowerCase()
    )
      ? adm.parent_relationship.toLowerCase()
      : 'legal_guardian';

    await client.query(
      `INSERT INTO public.student_guardians (
         school_id, student_id, guardian_id, relationship, verification_status, access_scope, is_primary, verified_by, verified_at
       ) VALUES ($1, $2, $3, $4, 'verified', 'full', true, $5, now())`,
      [params.actor.schoolId, studentId, guardInsert.rows[0]!.id, normalizedRel, params.actor.userId]
    );

    // 4. Generate Idempotent Applicable Fee Charges (One-time / initial structures)
    const structures = await client.query<{
      id: string;
      fee_category_id: string;
      amount_paise: string;
      due_date: string;
      frequency: string;
      cat_name: string;
    }>(
      `SELECT fs.id, fs.fee_category_id, fs.amount_paise::text, fs.due_date::text, fs.frequency, fc.name AS cat_name
       FROM public.fee_structures fs
       JOIN public.fee_categories fc ON fc.id = fs.fee_category_id
       WHERE fs.school_id = $1 AND fs.academic_session_id = $2 AND fs.class_offering_id = $3 AND fs.is_active = true`,
      [params.actor.schoolId, adm.academic_session_id, offeringId]
    );

    for (const fs of structures.rows) {
      const amount = Number(fs.amount_paise);
      if (amount <= 0) continue;
      const periodKey = fs.frequency === 'one_time' ? 'ADMISSION' : 'INITIAL-DUE';
      await client.query(
        `INSERT INTO public.student_fees (
           school_id, student_id, enrollment_id, academic_session_id, fee_structure_id, fee_category_id,
           period_key, month_label, description_snapshot, amount_paise, status, due_date
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'due', $11)
         ON CONFLICT (school_id, enrollment_id, fee_category_id, period_key) DO NOTHING`,
        [
          params.actor.schoolId,
          studentId,
          enrollmentId,
          adm.academic_session_id,
          fs.id,
          fs.fee_category_id,
          periodKey,
          periodKey,
          fs.cat_name,
          amount,
          fs.due_date,
        ]
      );
    }

    // 5. Bind uploaded admission documents to the newly enrolled student owner
    await client.query(
      `UPDATE public.media_assets ma
       SET owner_type = 'student', owner_id = $3, updated_at = now()
       FROM public.admission_documents ad
       WHERE ad.admission_id = $1 AND ad.school_id = $2 AND ad.media_asset_id = ma.id`,
      [adm.id, params.actor.schoolId, studentId]
    );

    // 6. Update Admission Row & History
    await client.query(
      `UPDATE public.admissions
       SET status = 'enrolled',
           provisioning_status = 'pending',
           converted_student_id = $3,
           converted_enrollment_id = $4,
           admin_remarks = COALESCE($5, admin_remarks),
           reviewed_by = $6,
           reviewed_at = now(),
           version = version + 1,
           updated_at = now()
       WHERE id = $1 AND school_id = $2`,
      [adm.id, params.actor.schoolId, studentId, enrollmentId, params.remarks ?? null, params.actor.userId]
    );

    await client.query(
      `INSERT INTO public.admission_status_history (school_id, admission_id, from_status, to_status, reason, actor_id)
       VALUES ($1, $2, $3, 'enrolled', 'Approved and converted to permanent student & enrollment', $4)`,
      [params.actor.schoolId, adm.id, adm.status, params.actor.userId]
    );

    const payload = {
      admissionId: adm.id,
      studentId,
      enrollmentId,
      admissionNumber,
      status: 'enrolled',
    };

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'admission.approve_and_enroll',
      resourceType: 'admission',
      resourceId: adm.id,
      requestId: params.requestId,
      changes: payload,
    });

    await enqueueOutboxEvent(client, {
      schoolId: params.actor.schoolId,
      eventType: 'student.enrolled',
      eventKey: `student.enrolled:${enrollmentId}`,
      payload,
    });

    await completeIdempotencyKey(client, {
      schoolId: params.actor.schoolId,
      scope: 'admission.approve',
      key: idemKey,
      status: 'completed',
      responseStatus: 200,
      responseBody: payload,
    });

    return payload;
  });

  await provisionEnrolledStudentAccount({
    schoolId: params.actor.schoolId,
    schoolCode: params.actor.schoolCode,
    admissionId: enrollmentResult.admissionId,
    studentId: enrollmentResult.studentId,
  });

  return enrollmentResult;
}

export async function provisionEnrolledStudentAccount(params: {
  schoolId: string;
  schoolCode: string;
  admissionId: string;
  studentId: string;
}): Promise<{ provisioningStatus: 'ready' | 'failed'; error?: string }> {
  try {
    const stuDetails = await dbQuery<{
      first_name: string;
      last_name: string;
      admission_number: string;
      contact_phone: string;
    }>(
      `SELECT s.first_name, s.last_name, s.admission_number, COALESCE(s.contact_phone, '') AS contact_phone
       FROM public.students s
       WHERE s.id = $1 AND s.school_id = $2 LIMIT 1`,
      [params.studentId, params.schoolId]
    );
    const info = stuDetails.rows[0];
    if (!info) {
      return { provisioningStatus: 'failed', error: 'Student record missing.' };
    }
    const studentAuth = await provisionAuthProfileIfNeeded({
      schoolId: params.schoolId,
      email: `${info.admission_number.toLowerCase()}@student.${params.schoolCode.toLowerCase()}.local`,
      fullName: `${info.first_name} ${info.last_name}`,
      phone: info.contact_phone,
      role: 'student',
      loginIdentifiers: [{ value: info.admission_number, type: 'admission_number' }],
    });
    await dbQuery(`UPDATE public.students SET profile_id = $2 WHERE id = $1 AND profile_id IS NULL`, [
      params.studentId,
      studentAuth.userId,
    ]);
    await dbQuery(`UPDATE public.admissions SET provisioning_status = 'ready', provisioning_error = NULL WHERE id = $1`, [
      params.admissionId,
    ]);
    return { provisioningStatus: 'ready' };
  } catch (provErr) {
    const msg = provErr instanceof Error ? provErr.message : 'Provisioning retry required';
    await dbQuery(`UPDATE public.admissions SET provisioning_status = 'failed', provisioning_error = $2 WHERE id = $1`, [
      params.admissionId,
      msg.slice(0, 400),
    ]);
    return { provisioningStatus: 'failed', error: msg.slice(0, 400) };
  }
}

export async function retryAdmissionProvisioning(params: {
  actor: AuthenticatedActor;
  admissionId: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'admissions.manage');
  const admRes = await dbQuery<{
    id: string;
    status: string;
    provisioning_status: string;
    converted_student_id: string | null;
  }>(
    `SELECT id, status, provisioning_status, converted_student_id
     FROM public.admissions WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [params.admissionId, params.actor.schoolId]
  );
  const adm = admRes.rows[0];
  if (!adm) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Admission application not found.', httpStatus: 404 });
  }
  if (!adm.converted_student_id || adm.status !== 'enrolled') {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Only enrolled admissions can retry account provisioning.',
      httpStatus: 400,
    });
  }

  const res = await provisionEnrolledStudentAccount({
    schoolId: params.actor.schoolId,
    schoolCode: params.actor.schoolCode,
    admissionId: adm.id,
    studentId: adm.converted_student_id,
  });

  await dbQuery(
    `INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, request_id, changes_json)
     VALUES ($1, $2, $3, 'admission.retry_provisioning', 'admission', $4, $5, $6::jsonb)`,
    [params.actor.schoolId, params.actor.userId, params.actor.activeRole, adm.id, params.requestId, JSON.stringify(res)]
  );

  return res;
}
