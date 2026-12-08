import crypto from 'node:crypto';
import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import { requirePermission } from '../../auth/guards';
import { claimIdempotencyKey, completeIdempotencyKey, dbQuery, enqueueOutboxEvent, withTransaction, writeAuditLog } from '../../db/pool';
import { DomainError } from '../../observability/http';

export interface PromotionDecisionItem {
  sourceEnrollmentId: string;
  decision: 'promote' | 'retain' | 'graduate' | 'transfer' | 'review_later';
  targetOfferingId?: string | null;
  targetSectionId?: string | null;
  reason?: string;
}

export async function previewPromotionBatch(params: {
  actor: AuthenticatedActor;
  sourceSessionId: string;
  targetSessionId: string;
  items: PromotionDecisionItem[];
}) {
  requirePermission(params.actor, 'promotions.manage');

  if (params.sourceSessionId === params.targetSessionId) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Source and destination academic sessions must be different.',
      httpStatus: 422,
    });
  }

  const sessRes = await dbQuery<{ id: string; status: string }>(
    `SELECT id, status FROM public.academic_sessions WHERE school_id = $1 AND id = ANY($2::uuid[])`,
    [params.actor.schoolId, [params.sourceSessionId, params.targetSessionId]]
  );
  const sessMap = new Map(sessRes.rows.map((s) => [s.id, s]));
  const targetSession = sessMap.get(params.targetSessionId);
  if (!sessMap.get(params.sourceSessionId) || !targetSession) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Source or destination academic session not found.',
      httpStatus: 404,
    });
  }
  if (targetSession.status === 'archived') {
    throw new DomainError({
      code: ERROR_CODES.SESSION_LOCKED,
      message: 'Destination academic session is archived and read-only.',
      httpStatus: 409,
    });
  }

  const enrollmentIds = params.items.map((i) => i.sourceEnrollmentId);
  const srcRes = await dbQuery<{
    id: string;
    student_id: string;
    admission_number: string;
    first_name: string;
    last_name: string;
    status: string;
    version: number;
    class_name: string;
    is_terminal: boolean;
    next_class_id: string | null;
  }>(
    `SELECT se.id, se.student_id, st.admission_number, st.first_name, st.last_name,
            se.status, se.version, c.name AS class_name, c.is_terminal, c.next_class_id
     FROM public.student_enrollments se
     JOIN public.students st ON st.id = se.student_id
     JOIN public.class_offerings co ON co.id = se.class_offering_id
     JOIN public.classes c ON c.id = co.class_id
     WHERE se.school_id = $1 AND se.academic_session_id = $2 AND se.id = ANY($3::uuid[])`,
    [params.actor.schoolId, params.sourceSessionId, enrollmentIds]
  );

  const srcMap = new Map(srcRes.rows.map((r) => [r.id, r]));

  const evaluated = [];
  let validCount = 0;
  let invalidCount = 0;

  for (const item of params.items) {
    const src = srcMap.get(item.sourceEnrollmentId);
    const errors: string[] = [];

    if (!src) {
      errors.push('Source enrollment not found in source academic session.');
    } else {
      if (src.status !== 'active' && src.status !== 'prepared') {
        errors.push(`Enrollment is already '${src.status}'.`);
      }
      if (item.decision === 'promote' && src.is_terminal) {
        errors.push(`Class ${src.class_name} is terminal; cannot promote — use Graduate.`);
      }
      if (item.decision === 'graduate' && !src.is_terminal) {
        errors.push(`Class ${src.class_name} is not configured as a terminal grade.`);
      }
      if (item.decision === 'promote' || item.decision === 'retain') {
        if (!item.targetOfferingId || !item.targetSectionId) {
          errors.push('Destination offering and section are required for promote/retain.');
        } else {
          const dupCheck = await dbQuery<{ id: string }>(
            `SELECT id FROM public.student_enrollments
             WHERE school_id = $1 AND student_id = $2 AND academic_session_id = $3 LIMIT 1`,
            [params.actor.schoolId, src.student_id, params.targetSessionId]
          );
          if ((dupCheck.rowCount ?? 0) > 0) {
            errors.push('Student already has an enrollment in destination session.');
          }
          const secCheck = await dbQuery<{ id: string }>(
            `SELECT s.id FROM public.sections s
             JOIN public.class_offerings co ON co.id = s.class_offering_id
             WHERE s.school_id = $1 AND s.id = $2 AND co.id = $3 AND co.academic_session_id = $4`,
            [params.actor.schoolId, item.targetSectionId, item.targetOfferingId, params.targetSessionId]
          );
          if (secCheck.rowCount === 0) {
            errors.push('Target section does not belong to target offering & destination session.');
          }
        }
      }
    }

    if (errors.length === 0) validCount++;
    else invalidCount++;

    evaluated.push({
      sourceEnrollmentId: item.sourceEnrollmentId,
      admissionNumber: src?.admission_number ?? null,
      studentName: src ? `${src.first_name} ${src.last_name}` : null,
      currentClass: src?.class_name ?? null,
      sourceVersion: src?.version ?? null,
      decision: item.decision,
      targetOfferingId: item.targetOfferingId ?? null,
      targetSectionId: item.targetSectionId ?? null,
      valid: errors.length === 0,
      errors,
    });
  }

  const previewHash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        sourceSessionId: params.sourceSessionId,
        targetSessionId: params.targetSessionId,
        evaluated: evaluated.map((e) => ({
          id: e.sourceEnrollmentId,
          ver: e.sourceVersion,
          dec: e.decision,
          off: e.targetOfferingId,
          sec: e.targetSectionId,
        })),
      })
    )
    .digest('hex');

  return {
    sourceSessionId: params.sourceSessionId,
    targetSessionId: params.targetSessionId,
    previewHash,
    ready: invalidCount === 0,
    summary: { total: evaluated.length, valid: validCount, invalid: invalidCount },
    items: evaluated,
  };
}

export async function executePromotionBatch(params: {
  actor: AuthenticatedActor;
  sourceSessionId: string;
  targetSessionId: string;
  expectedPreviewHash?: string;
  items: PromotionDecisionItem[];
  idempotencyKey: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'promotions.manage');

  // Step 1: Non-mutating pre-validation
  const preview = await previewPromotionBatch({
    actor: params.actor,
    sourceSessionId: params.sourceSessionId,
    targetSessionId: params.targetSessionId,
    items: params.items,
  });

  if (params.expectedPreviewHash && preview.previewHash !== params.expectedPreviewHash) {
    throw new DomainError({
      code: ERROR_CODES.PROMOTION_STALE,
      message: 'Student or session records changed since preview was generated. Rebuild preview first.',
      httpStatus: 409,
    });
  }

  if (!preview.ready) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Promotion batch contains invalid decisions and cannot commit.',
      httpStatus: 422,
    });
  }

  // Step 2: Atomic transaction with row locks & idempotency guard (ACAD-06, ACAD-07)
  return withTransaction(
    async (client) => {
      const claim = await claimIdempotencyKey(client, {
        schoolId: params.actor.schoolId,
        actorId: params.actor.userId,
        scope: 'promotions.execute',
        key: params.idempotencyKey,
        payload: {
          sourceSessionId: params.sourceSessionId,
          targetSessionId: params.targetSessionId,
          previewHash: preview.previewHash,
        },
      });

      if (!claim.claimed && claim.replayResponse) {
        return claim.replayResponse.body;
      }

      const batchInsert = await client.query<{ id: string }>(
        `INSERT INTO public.promotion_batches (
           school_id, source_session_id, target_session_id, status, preview_hash, idempotency_key, created_by, approved_by, executed_at
         ) VALUES ($1, $2, $3, 'executing', $4, $5, $6, $6, now())
         RETURNING id`,
        [
          params.actor.schoolId,
          params.sourceSessionId,
          params.targetSessionId,
          preview.previewHash,
          params.idempotencyKey,
          params.actor.userId,
        ]
      );
      const batchId = batchInsert.rows[0]!.id;

      let committedCount = 0;

      for (const item of params.items) {
        const lockRes = await client.query<{
          id: string;
          student_id: string;
          class_offering_id: string;
          section_id: string;
          status: string;
        }>(
          `SELECT id, student_id, class_offering_id, section_id, status
           FROM public.student_enrollments
           WHERE id = $1 AND school_id = $2 AND academic_session_id = $3
           FOR UPDATE`,
          [item.sourceEnrollmentId, params.actor.schoolId, params.sourceSessionId]
        );
        const src = lockRes.rows[0];
        if (!src || (src.status !== 'active' && src.status !== 'prepared')) {
          throw new DomainError({
            code: ERROR_CODES.PROMOTION_STALE,
            message: 'Source enrollment state changed concurrently.',
            httpStatus: 409,
          });
        }

        let targetEnrollmentId: string | null = null;
        let sourceNewStatus: string = 'completed';

        if (item.decision === 'promote' || item.decision === 'retain') {
          const newStatus = item.decision === 'retain' ? 'retained' : 'completed';
          sourceNewStatus = newStatus;

          const enrIns = await client.query<{ id: string }>(
            `INSERT INTO public.student_enrollments (
               school_id, student_id, academic_session_id, class_offering_id, section_id,
               status, entry_type, previous_enrollment_id, created_by
             ) VALUES ($1, $2, $3, $4, $5, 'prepared', $6, $7, $8)
             RETURNING id`,
            [
              params.actor.schoolId,
              src.student_id,
              params.targetSessionId,
              item.targetOfferingId,
              item.targetSectionId,
              item.decision === 'retain' ? 'retention' : 'promotion',
              src.id,
              params.actor.userId,
            ]
          );
          targetEnrollmentId = enrIns.rows[0]!.id;

          await client.query(
            `UPDATE public.student_enrollments
             SET status = $2, completed_at = now(), version = version + 1, updated_at = now()
             WHERE id = $1`,
            [src.id, sourceNewStatus]
          );

          await client.query(
            `INSERT INTO public.enrollment_events (
               school_id, enrollment_id, event_type, from_offering_id, to_offering_id, from_section_id, to_section_id, from_status, to_status, reason, actor_id
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'prepared', $9, $10)`,
            [
              params.actor.schoolId,
              targetEnrollmentId,
              item.decision === 'retain' ? 'retained' : 'promoted',
              src.class_offering_id,
              item.targetOfferingId,
              src.section_id,
              item.targetSectionId,
              src.status,
              item.reason ?? `Annual ${item.decision}`,
              params.actor.userId,
            ]
          );
          committedCount++;
        } else if (item.decision === 'graduate' || item.decision === 'transfer') {
          sourceNewStatus = item.decision === 'graduate' ? 'graduated' : 'transferred';
          await client.query(
            `UPDATE public.student_enrollments
             SET status = $2, completed_at = now(), version = version + 1, updated_at = now()
             WHERE id = $1`,
            [src.id, sourceNewStatus]
          );
          await client.query(
            `UPDATE public.students SET identity_status = $2, updated_at = now() WHERE id = $1`,
            [src.student_id, sourceNewStatus]
          );
          await client.query(
            `INSERT INTO public.enrollment_events (school_id, enrollment_id, event_type, from_status, to_status, reason, actor_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [params.actor.schoolId, src.id, sourceNewStatus, src.status, sourceNewStatus, item.reason ?? sourceNewStatus, params.actor.userId]
          );
          committedCount++;
        }

        await client.query(
          `INSERT INTO public.promotion_items (
             school_id, batch_id, source_enrollment_id, decision, target_offering_id, target_section_id, target_enrollment_id, reason, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            params.actor.schoolId,
            batchId,
            src.id,
            item.decision,
            item.targetOfferingId ?? null,
            item.targetSectionId ?? null,
            targetEnrollmentId,
            item.reason ?? null,
            item.decision === 'review_later' ? 'skipped' : 'committed',
          ]
        );
      }

      const summary = { total: params.items.length, committed: committedCount };
      await client.query(
        `UPDATE public.promotion_batches SET status = 'completed', summary_json = $2::jsonb, updated_at = now() WHERE id = $1`,
        [batchId, JSON.stringify(summary)]
      );

      await writeAuditLog(client, {
        schoolId: params.actor.schoolId,
        actorId: params.actor.userId,
        actorRole: params.actor.activeRole,
        operation: 'promotions.execute',
        resourceType: 'promotion_batch',
        resourceId: batchId,
        requestId: params.requestId,
        changes: summary,
      });

      await enqueueOutboxEvent(client, {
        schoolId: params.actor.schoolId,
        eventType: 'promotions.completed',
        eventKey: `promotions.completed:${batchId}`,
        payload: { batchId, ...summary },
      });

      const responseBody = { batchId, status: 'completed', summary };
      await completeIdempotencyKey(client, {
        schoolId: params.actor.schoolId,
        scope: 'promotions.execute',
        key: params.idempotencyKey,
        status: 'completed',
        responseStatus: 200,
        responseBody,
      });

      return responseBody;
    },
    { retrySerialization: true }
  );
}
