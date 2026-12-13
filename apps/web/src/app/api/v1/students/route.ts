import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ERROR_CODES } from '@sdicusasa/shared';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRows, dbQuery, withTransaction, writeAuditLog } from '@/server/db/pool';
import { resolveSessionYearCode } from '@/server/modules/academics/session-year';
import { provisionEnrolledStudentAccount } from '@/server/modules/admissions/admissions.service';
import { generateInitialEnrollmentFeesTx } from '@/server/modules/finance/finance.service';
import { assertSectionCapacityAvailable } from '@/server/modules/promotion/promotion.service';
import { listScopedStudents } from '@/server/modules/students/students.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const directAdmitSchema = z.object({
  admissionNumber: z.string().trim().max(50).optional(),
  initialPassword: z.string().trim().min(8).max(200).optional(),
  firstName: z.string().trim().min(1).max(100),
  middleName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().min(1).max(100),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gender: z.enum(['male', 'female', 'other']),
  academicSessionId: z.string().uuid(),
  sectionId: z.string().uuid(),
  rollNumber: z.string().trim().max(32).optional(),
  contactPhone: z.string().trim().min(8).max(24),
  addressLine1: z.string().trim().max(255).optional().default(''),
  city: z.string().trim().max(100).optional().default(''),
  state: z.string().trim().max(100).optional().default(''),
  pincode: z.string().trim().max(20).optional().default(''),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const data = await listScopedStudents(actor, {
      academicSessionId: sp.get('academicSessionId') || undefined,
      classOfferingId: sp.get('classOfferingId') || undefined,
      classId: sp.get('classId') || undefined,
      sectionId: sp.get('sectionId') || undefined,
      search: sp.get('search') || undefined,
      page: Number(sp.get('page') || 1),
      limit: Number(sp.get('limit') || 25),
    });
    const formatted = camelizeRows(data.items as Record<string, unknown>[]).map((s) => ({
      ...s,
      status: s.enrollmentStatus || s.identityStatus || 'active',
      class: { id: s.classOfferingId, name: `${s.className} - ${s.sectionName}` },
    }));
    return jsonOk(formatted, requestId, { extra: { pagination: data.meta, meta: data.meta } });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    requirePermission(actor, 'students.manage');
    const body = directAdmitSchema.parse(await req.json().catch(() => null));

    const secCheck = await dbQuery<{ class_offering_id: string }>(
      `SELECT co.id AS class_offering_id
       FROM public.sections sec
       JOIN public.class_offerings co ON co.id = sec.class_offering_id
       WHERE sec.school_id = $1 AND sec.id = $2 AND co.academic_session_id = $3
       LIMIT 1`,
      [actor.schoolId, body.sectionId, body.academicSessionId]
    );
    const offeringId = secCheck.rows[0]?.class_offering_id;
    if (!offeringId) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Section does not belong to the chosen academic session.',
        httpStatus: 400,
      });
    }

    const created = await withTransaction(async (client) => {
      const validatedSection = await assertSectionCapacityAvailable(client, {
        schoolId: actor.schoolId,
        sectionId: body.sectionId,
        rollNumber: body.rollNumber ?? null,
      });
      if (validatedSection.academic_session_id !== body.academicSessionId) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: 'Section does not belong to the chosen academic session.',
          httpStatus: 400,
        });
      }

      const requestedAdm = (body.admissionNumber || '').trim().toUpperCase();
      let admNo = requestedAdm;
      if (admNo) {
        const dup = await client.query<{ id: string }>(
          `SELECT id FROM public.students WHERE school_id = $1 AND upper(admission_number) = $2 LIMIT 1`,
          [actor.schoolId, admNo]
        );
        if ((dup.rowCount ?? 0) > 0) {
          throw new DomainError({
            code: ERROR_CODES.VERSION_CONFLICT,
            message: `Admission number '${admNo}' is already assigned to another student.`,
            httpStatus: 409,
          });
        }
      } else {
        const yearCode = await resolveSessionYearCode(actor.schoolId, {
          academicSessionId: body.academicSessionId,
          client,
        });
        const seq = await client.query<{ val: string }>(
          `SELECT public.app_next_sequence_number($1, 'student_adm_no', $2) AS val`,
          [actor.schoolId, `ADM-${yearCode}-`]
        );
        admNo = seq.rows[0]!.val;
      }

      const stuRes = await client.query<{ id: string }>(
        `INSERT INTO public.students (
           school_id, admission_number, first_name, middle_name, last_name, date_of_birth, gender,
           initial_admitted_at, contact_phone, address_line1, city, state, pincode, provisioning_status
         ) VALUES ($1, $2, $3, $4, $5, $6::date, $7, CURRENT_DATE, $8, $9, $10, $11, $12, 'pending')
         RETURNING id`,
        [
          actor.schoolId,
          admNo,
          body.firstName,
          body.middleName ?? null,
          body.lastName,
          body.dateOfBirth,
          body.gender,
          body.contactPhone,
          body.addressLine1,
          body.city,
          body.state,
          body.pincode,
        ]
      );

      const enrRes = await client.query<{ id: string }>(
        `INSERT INTO public.student_enrollments (
           school_id, student_id, academic_session_id, class_offering_id, section_id, roll_number, status, entry_type, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, 'active', 'new_admission', $7)
         RETURNING id`,
        [actor.schoolId, stuRes.rows[0]!.id, body.academicSessionId, offeringId, body.sectionId, body.rollNumber ?? null, actor.userId]
      );

      await client.query(
        `INSERT INTO public.enrollment_events (school_id, enrollment_id, event_type, to_offering_id, to_section_id, to_status, reason, actor_id)
         VALUES ($1, $2, 'admitted', $3, $4, 'active', 'Direct school admission', $5)`,
        [actor.schoolId, enrRes.rows[0]!.id, offeringId, body.sectionId, actor.userId]
      );

      await generateInitialEnrollmentFeesTx(client, {
        schoolId: actor.schoolId,
        academicSessionId: body.academicSessionId,
        classOfferingId: offeringId,
        enrollmentId: enrRes.rows[0]!.id,
        studentId: stuRes.rows[0]!.id,
      });

      await writeAuditLog(client, {
        schoolId: actor.schoolId,
        actorId: actor.userId,
        actorRole: actor.activeRole,
        operation: 'student.direct_create',
        resourceType: 'student',
        resourceId: stuRes.rows[0]!.id,
        requestId,
        changes: { admissionNumber: admNo, enrollmentId: enrRes.rows[0]!.id },
      });

      return { id: stuRes.rows[0]!.id, enrollmentId: enrRes.rows[0]!.id, admissionNumber: admNo };
    });

    // Recoverable Auth provisioning after DB transaction
    const prov = await provisionEnrolledStudentAccount({
      schoolId: actor.schoolId,
      schoolCode: actor.schoolCode,
      studentId: created.id,
      initialPassword: body.initialPassword,
    });

    return jsonOk(
      {
        ...created,
        provisioningStatus: prov.provisioningStatus,
        provisioningError: prov.error ?? null,
        provisioningMode: prov.provisioningMode ?? null,
        activationLink: prov.activationLink ?? null,
        temporaryPassword: prov.temporaryPassword ?? null,
      },
      requestId,
      { status: 201 }
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.create' });
  }
}
