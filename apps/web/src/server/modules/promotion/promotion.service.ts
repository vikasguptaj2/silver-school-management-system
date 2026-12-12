import crypto from 'node:crypto';
import type { PoolClient, QueryResultRow } from 'pg';
import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import { requirePermission } from '../../auth/guards';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  dbQuery,
  enqueueOutboxEvent,
  withTransaction,
  writeAuditLog,
} from '../../db/pool';
import { DomainError } from '../../observability/http';

export type PromotionDecisionType =
  | 'promote'
  | 'retain'
  | 'change_section'
  | 'change_stream'
  | 'graduate'
  | 'transfer'
  | 'withdraw'
  | 'review_later'
  | 'readmission';

export interface PromotionDecisionItem {
  sourceEnrollmentId: string;
  decision: PromotionDecisionType;
  targetOfferingId?: string | null;
  targetSectionId?: string | null;
  reason?: string;
}

type SessionMetaRow = {
  id: string;
  name: string;
  status: string;
  start_date: string;
};

type SourceCohortRow = {
  id: string;
  student_id: string;
  admission_number: string;
  first_name: string;
  last_name: string;
  status: string;
  version: number;
  class_offering_id: string;
  section_id: string;
  class_id: string;
  class_name: string;
  stream_id: string | null;
  display_order: number;
  is_terminal: boolean;
  next_class_id: string | null;
};

type TargetOfferingMetaRow = {
  offering_id: string;
  class_id: string;
  class_name: string;
  stream_id: string | null;
  display_order: number;
  section_id: string;
  section_name: string;
  section_capacity: number | null;
  section_status: string;
  occupied_count: number;
};

function buildPreviewHash(
  sourceSessionId: string,
  targetSessionId: string,
  items: {
    sourceEnrollmentId: string;
    sourceVersion: number | null;
    decision: string;
    targetOfferingId: string | null;
    targetSectionId: string | null;
  }[]
) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        sourceSessionId,
        targetSessionId,
        evaluated: items.map((e) => ({
          id: e.sourceEnrollmentId,
          ver: e.sourceVersion,
          dec: e.decision,
          off: e.targetOfferingId,
          sec: e.targetSectionId,
        })),
      })
    )
    .digest('hex');
}

function needsDestination(decision: PromotionDecisionType): boolean {
  return decision === 'promote' || decision === 'retain' || decision === 'change_stream';
}

export async function getPromotionCohort(
  actor: AuthenticatedActor,
  params: {
    sourceSessionId: string;
    targetSessionId?: string;
    classOfferingId?: string;
    sectionId?: string;
    search?: string;
    statusFilter?: string;
    page?: number;
    limit?: number;
  }
) {
  requirePermission(actor, 'promotions.manage');

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(200, Math.max(1, params.limit ?? 50));
  const offset = (page - 1) * limit;

  const conditions = ['se.school_id = $1', 'se.academic_session_id = $2'];
  const values: unknown[] = [actor.schoolId, params.sourceSessionId];
  let idx = 3;

  if (params.classOfferingId) {
    conditions.push(`se.class_offering_id = $${idx++}`);
    values.push(params.classOfferingId);
  }
  if (params.sectionId) {
    conditions.push(`se.section_id = $${idx++}`);
    values.push(params.sectionId);
  }
  if (params.statusFilter && params.statusFilter !== 'all') {
    conditions.push(`se.status = $${idx++}`);
    values.push(params.statusFilter);
  } else {
    conditions.push(`se.status IN ('active', 'prepared', 'completed', 'retained')`);
  }
  if (params.search && params.search.trim()) {
    conditions.push(
      `(st.admission_number ILIKE $${idx} OR st.first_name ILIKE $${idx} OR st.last_name ILIKE $${idx})`
    );
    values.push(`%${params.search.trim()}%`);
    idx++;
  }

  const whereSql = conditions.join(' AND ');

  const targetJoinSql = params.targetSessionId
    ? `LEFT JOIN public.student_enrollments te
         ON te.school_id = se.school_id
        AND te.student_id = se.student_id
        AND te.academic_session_id = $${idx}
       LEFT JOIN public.class_offerings toff ON toff.id = te.class_offering_id
       LEFT JOIN public.classes tc ON tc.id = toff.class_id
       LEFT JOIN public.sections tsec ON tsec.id = te.section_id`
    : '';

  const cohortValues = params.targetSessionId ? [...values, params.targetSessionId] : values;
  const targetIdx = cohortValues.length;

  const [countRes, rowsRes, readinessRes, targetOfferingsRes] = await Promise.all([
    dbQuery<{ total: string }>(
      `SELECT count(*)::text AS total
       FROM public.student_enrollments se
       JOIN public.students st ON st.id = se.student_id
       WHERE ${whereSql}`,
      values
    ),
    dbQuery(
      `SELECT se.id AS enrollment_id, se.student_id, st.admission_number, st.first_name, st.last_name,
              se.class_offering_id, co.class_id, co.stream_id, c.name AS class_name,
              COALESCE(str.name, 'General') AS stream_name,
              c.display_order, c.is_terminal, c.next_class_id,
              se.section_id, sec.name AS section_name, se.roll_number, se.status
              ${
                params.targetSessionId
                  ? `, te.id AS target_enrollment_id, te.status AS target_enrollment_status,
                       te.class_offering_id AS target_offering_id, tc.name AS target_class_name,
                       tsec.name AS target_section_name`
                  : `, NULL::uuid AS target_enrollment_id, NULL::text AS target_enrollment_status,
                       NULL::uuid AS target_offering_id, NULL::text AS target_class_name,
                       NULL::text AS target_section_name`
              }
       FROM public.student_enrollments se
       JOIN public.students st ON st.id = se.student_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       LEFT JOIN public.streams str ON str.id = co.stream_id
       JOIN public.sections sec ON sec.id = se.section_id
       ${targetJoinSql}
       WHERE ${whereSql}
       ORDER BY c.display_order ASC, sec.name ASC, se.roll_number ASC NULLS LAST, st.first_name ASC
       LIMIT $${targetIdx + 1} OFFSET $${targetIdx + 2}`,
      [...cohortValues, limit, offset]
    ),
    dbQuery<{
      active_count: string;
      completed_count: string;
      retained_count: string;
      graduated_count: string;
      exited_count: string;
      prepared_in_target_count: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE se.status = 'active')::text AS active_count,
         COUNT(*) FILTER (WHERE se.status = 'completed')::text AS completed_count,
         COUNT(*) FILTER (WHERE se.status = 'retained')::text AS retained_count,
         COUNT(*) FILTER (WHERE se.status = 'graduated')::text AS graduated_count,
         COUNT(*) FILTER (WHERE se.status IN ('transferred', 'withdrawn'))::text AS exited_count,
         COUNT(*) FILTER (
           WHERE ${
             params.targetSessionId
               ? `EXISTS (
                    SELECT 1 FROM public.student_enrollments te2
                    WHERE te2.school_id = se.school_id
                      AND te2.student_id = se.student_id
                      AND te2.academic_session_id = $3
                      AND te2.status IN ('prepared', 'active')
                  )`
               : 'false'
           }
         )::text AS prepared_in_target_count
       FROM public.student_enrollments se
       WHERE se.school_id = $1 AND se.academic_session_id = $2`,
      params.targetSessionId ? [actor.schoolId, params.sourceSessionId, params.targetSessionId] : [actor.schoolId, params.sourceSessionId]
    ),
    params.targetSessionId
      ? dbQuery<{
          id: string;
          class_id: string;
          class_name: string;
          stream_id: string | null;
          stream_name: string;
          sections: { id: string; name: string; capacity: number | null; occupiedCount: number }[];
        }>(
          `SELECT co.id, co.class_id, c.name AS class_name, co.stream_id,
                  COALESCE(str.name, 'General') AS stream_name,
                  COALESCE(
                    (SELECT json_agg(
                              json_build_object(
                                'id', sec.id,
                                'name', sec.name,
                                'capacity', sec.capacity,
                                'occupiedCount', (
                                  SELECT COUNT(*)::int FROM public.student_enrollments se2
                                  WHERE se2.school_id = sec.school_id
                                    AND se2.section_id = sec.id
                                    AND se2.status IN ('prepared', 'active')
                                )
                              ) ORDER BY sec.name
                            )
                     FROM public.sections sec
                     WHERE sec.class_offering_id = co.id AND sec.status = 'active'),
                    '[]'::json
                  ) AS sections
           FROM public.class_offerings co
           JOIN public.classes c ON c.id = co.class_id
           LEFT JOIN public.streams str ON str.id = co.stream_id
           WHERE co.school_id = $1 AND co.academic_session_id = $2 AND co.status = 'active'
           ORDER BY c.display_order ASC, stream_name ASC`,
          [actor.schoolId, params.targetSessionId]
        )
      : Promise.resolve({ rows: [] }),
  ]);

  const targetOfferings = targetOfferingsRes.rows;
  const enrichedItems = rowsRes.rows.map((r: Record<string, unknown>) => {
    const isTerminal = Boolean(r.is_terminal);
    const nextClassId = r.next_class_id ? String(r.next_class_id) : null;
    const srcStreamId = r.stream_id ? String(r.stream_id) : null;
    const suggestedOffering =
      !isTerminal && nextClassId
        ? targetOfferings.find((o) => o.class_id === nextClassId && (o.stream_id ?? null) === srcStreamId) ||
          targetOfferings.find((o) => o.class_id === nextClassId) ||
          null
        : null;
    const sameSectionName = String(r.section_name || '');
    const suggestedSection =
      suggestedOffering?.sections?.find((s) => s.name === sameSectionName) ||
      suggestedOffering?.sections?.[0] ||
      null;

    return {
      ...r,
      suggested_decision: isTerminal ? 'graduate' : 'promote',
      suggested_target_offering_id: suggestedOffering?.id ?? null,
      suggested_target_section_id: suggestedSection?.id ?? null,
    };
  });

  const total = Number(countRes.rows[0]?.total ?? 0);
  const rd = readinessRes.rows[0];

  return {
    items: enrichedItems,
    meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    readiness: {
      activeCount: Number(rd?.active_count ?? 0),
      completedCount: Number(rd?.completed_count ?? 0),
      retainedCount: Number(rd?.retained_count ?? 0),
      graduatedCount: Number(rd?.graduated_count ?? 0),
      exitedCount: Number(rd?.exited_count ?? 0),
      preparedInTargetCount: Number(rd?.prepared_in_target_count ?? 0),
    },
  };
}

type PromotionQueryRunner = <R extends QueryResultRow = QueryResultRow>(
  sql: string,
  values: unknown[]
) => Promise<{ rows: R[] }>;

async function evaluatePromotionItems(
  queryFn: PromotionQueryRunner,
  params: {
    schoolId: string;
    sourceSessionId: string;
    targetSessionId: string;
    items: PromotionDecisionItem[];
    lockRows: boolean;
  }
) {
  const sessRes = await queryFn<SessionMetaRow>(
    `SELECT id, name, status, start_date::text
     FROM public.academic_sessions
     WHERE school_id = $1 AND id = ANY($2::uuid[])
     ${params.lockRows ? 'ORDER BY id FOR SHARE' : ''}`,
    [params.schoolId, [params.sourceSessionId, params.targetSessionId]]
  );
  const sessMap = new Map(sessRes.rows.map((s) => [s.id, s]));
  const sourceSession = sessMap.get(params.sourceSessionId);
  const targetSession = sessMap.get(params.targetSessionId);

  if (!sourceSession || !targetSession) {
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
  if (sourceSession.status === 'archived') {
    throw new DomainError({
      code: ERROR_CODES.SESSION_LOCKED,
      message: 'Source academic session is archived and read-only.',
      httpStatus: 409,
    });
  }
  if (targetSession.start_date <= sourceSession.start_date) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: `Destination session (${targetSession.name}) must chronologically follow source session (${sourceSession.name}).`,
      httpStatus: 422,
    });
  }

  const enrollmentIds = Array.from(new Set(params.items.map((i) => i.sourceEnrollmentId))).sort();
  if (enrollmentIds.length !== params.items.length) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Duplicate student enrollments detected in promotion batch.',
      httpStatus: 422,
    });
  }

  const srcRes = await queryFn<SourceCohortRow>(
    `SELECT se.id, se.student_id, st.admission_number, st.first_name, st.last_name,
            se.status, se.version, se.class_offering_id, se.section_id, co.class_id, c.name AS class_name,
            co.stream_id, c.display_order, c.is_terminal, c.next_class_id
     FROM public.student_enrollments se
     JOIN public.students st ON st.id = se.student_id
     JOIN public.class_offerings co ON co.id = se.class_offering_id
     JOIN public.classes c ON c.id = co.class_id
     WHERE se.school_id = $1 AND se.academic_session_id = $2 AND se.id = ANY($3::uuid[])
     ${params.lockRows ? 'ORDER BY se.id FOR UPDATE OF se' : ''}`,
    [params.schoolId, params.sourceSessionId, enrollmentIds]
  );
  const srcMap = new Map(srcRes.rows.map((r) => [r.id, r]));

  const studentIds = Array.from(new Set(srcRes.rows.map((r) => r.student_id)));
  const existingTargetRes =
    studentIds.length > 0
      ? await queryFn<{ student_id: string; id: string }>(
          `SELECT student_id, id
           FROM public.student_enrollments
           WHERE school_id = $1 AND academic_session_id = $2 AND student_id = ANY($3::uuid[])`,
          [params.schoolId, params.targetSessionId, studentIds]
        )
      : { rows: [] };
  const existingTargetStudents = new Set(existingTargetRes.rows.map((r) => r.student_id));

  const preparedGradRes =
    enrollmentIds.length > 0
      ? await queryFn<{ source_enrollment_id: string }>(
          `SELECT pi.source_enrollment_id
           FROM public.promotion_items pi
           JOIN public.promotion_batches pb ON pb.id = pi.batch_id
           WHERE pb.school_id = $1
             AND pb.target_session_id = $2
             AND pb.status = 'completed'
             AND pi.status = 'committed'
             AND pi.decision = 'graduate'
             AND pi.source_enrollment_id = ANY($3::uuid[])`,
          [params.schoolId, params.targetSessionId, enrollmentIds]
        )
      : { rows: [] };
  const preparedGradSources = new Set(preparedGradRes.rows.map((r) => r.source_enrollment_id));

  const targetSectionIds = Array.from(
    new Set(
      params.items
        .map((i) => i.targetSectionId)
        .filter((id): id is string => Boolean(id))
    )
  ).sort();

  if (params.lockRows && targetSectionIds.length > 0) {
    await queryFn(
      `SELECT id FROM public.sections
       WHERE school_id = $1 AND id = ANY($2::uuid[])
       ORDER BY id FOR UPDATE`,
      [params.schoolId, targetSectionIds]
    );
  }

  const targetMetaRes =
    targetSectionIds.length > 0
      ? await queryFn<TargetOfferingMetaRow>(
          `SELECT co.id AS offering_id, co.class_id, c.name AS class_name, co.stream_id,
                  c.display_order, sec.id AS section_id, sec.name AS section_name,
                  sec.capacity AS section_capacity, sec.status AS section_status,
                  (
                    SELECT COUNT(*)::int FROM public.student_enrollments se2
                    WHERE se2.school_id = sec.school_id
                      AND se2.section_id = sec.id
                      AND se2.status IN ('prepared', 'active')
                  ) AS occupied_count
           FROM public.sections sec
           JOIN public.class_offerings co ON co.id = sec.class_offering_id
           JOIN public.classes c ON c.id = co.class_id
           WHERE sec.school_id = $1 AND co.academic_session_id = $2 AND sec.id = ANY($3::uuid[])`,
          [params.schoolId, params.targetSessionId, targetSectionIds]
        )
      : { rows: [] };
  const targetMetaBySection = new Map(targetMetaRes.rows.map((m) => [m.section_id, m]));

  // Count incoming assignments per destination section to catch batch capacity overflow deterministically
  const batchIncomingBySection = new Map<string, number>();
  for (const item of params.items) {
    if (needsDestination(item.decision) && item.targetSectionId) {
      batchIncomingBySection.set(
        item.targetSectionId,
        (batchIncomingBySection.get(item.targetSectionId) ?? 0) + 1
      );
    }
  }

  const evaluated = [];
  const seenSourceEnrollmentIds = new Set<string>();
  let validCount = 0;
  let invalidCount = 0;

  for (const item of params.items) {
    const src = srcMap.get(item.sourceEnrollmentId);
    const errors: string[] = [];

    if (seenSourceEnrollmentIds.has(item.sourceEnrollmentId)) {
      errors.push('Duplicate enrollment decision inside the same promotion batch.');
    } else {
      seenSourceEnrollmentIds.add(item.sourceEnrollmentId);
    }

    if (!src) {
      errors.push('Source enrollment not found in source academic session.');
    } else {
      if (src.status !== 'active' && src.status !== 'prepared') {
        errors.push(`Enrollment is already '${src.status}'.`);
      }

      if (item.decision === 'promote') {
        if (src.is_terminal) {
          errors.push(`Class ${src.class_name} is terminal; cannot promote — use Graduate.`);
        }
      } else if (item.decision === 'graduate') {
        if (!src.is_terminal) {
          errors.push(`Class ${src.class_name} is not configured as a terminal grade.`);
        } else if (existingTargetStudents.has(src.student_id)) {
          errors.push('Student already has an enrollment in destination session.');
        } else if (preparedGradSources.has(src.id)) {
          errors.push('Graduation decision has already been scheduled for destination session.');
        }
      } else if (item.decision === 'transfer' || item.decision === 'withdraw') {
        if (targetSession.status === 'draft') {
          errors.push(
            `Immediate '${item.decision}' exits must use the Student Lifecycle (${item.decision}) action with an effective date rather than draft next-year rollover.`
          );
        }
      } else if (item.decision === 'change_section') {
        errors.push('Section transfers inside the active year should use the in-session transfer action.');
      } else if (item.decision === 'readmission') {
        errors.push('Readmission applies to exited students via the student lifecycle action.');
      }

      if (needsDestination(item.decision)) {
        if (!item.targetOfferingId || !item.targetSectionId) {
          errors.push(`Destination offering and section are required for '${item.decision}'.`);
        } else {
          if (existingTargetStudents.has(src.student_id)) {
            errors.push('Student already has an enrollment in destination session.');
          }
          const secMeta = targetMetaBySection.get(item.targetSectionId);
          if (!secMeta || secMeta.offering_id !== item.targetOfferingId) {
            errors.push('Target section does not belong to target offering & destination session.');
          } else {
            if (secMeta.section_status !== 'active') {
              errors.push(`Target section ${secMeta.section_name} is inactive.`);
            }
            if (item.decision === 'promote') {
              if (src.next_class_id && secMeta.class_id !== src.next_class_id) {
                errors.push(
                  `Invalid promotion pathway: ${src.class_name} must promote to its configured next class, not ${secMeta.class_name}.`
                );
              } else if (secMeta.display_order <= src.display_order) {
                errors.push(
                  `Promotion destination ${secMeta.class_name} must be higher than ${src.class_name}.`
                );
              }
            } else if (item.decision === 'retain') {
              if (secMeta.class_id !== src.class_id) {
                errors.push(
                  `Retention must remain in ${src.class_name}; selected ${secMeta.class_name}.`
                );
              }
            } else if (item.decision === 'change_stream') {
              if (secMeta.stream_id === src.stream_id) {
                errors.push('Stream change requires selecting a different stream offering.');
              }
            }

            if (secMeta.section_capacity !== null) {
              const incoming = batchIncomingBySection.get(item.targetSectionId) ?? 0;
              if (secMeta.occupied_count + incoming > secMeta.section_capacity) {
                errors.push(
                  `Section ${secMeta.class_name} - ${secMeta.section_name} capacity (${secMeta.section_capacity}) would be exceeded (${secMeta.occupied_count} + ${incoming}).`
                );
              }
            }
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

  const previewHash = buildPreviewHash(
    params.sourceSessionId,
    params.targetSessionId,
    evaluated.map((e) => ({
      sourceEnrollmentId: e.sourceEnrollmentId,
      sourceVersion: e.sourceVersion,
      decision: e.decision,
      targetOfferingId: e.targetOfferingId,
      targetSectionId: e.targetSectionId,
    }))
  );

  return {
    sourceSession,
    targetSession,
    srcMap,
    previewHash,
    ready: invalidCount === 0,
    summary: { total: evaluated.length, valid: validCount, invalid: invalidCount },
    items: evaluated,
  };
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

  const evalResult = await evaluatePromotionItems(
    <R extends QueryResultRow>(sql: string, values: unknown[]) => dbQuery<R>(sql, values),
    {
      schoolId: params.actor.schoolId,
      sourceSessionId: params.sourceSessionId,
      targetSessionId: params.targetSessionId,
      items: params.items,
      lockRows: false,
    }
  );

  return {
    sourceSessionId: params.sourceSessionId,
    targetSessionId: params.targetSessionId,
    previewHash: evalResult.previewHash,
    ready: evalResult.ready,
    summary: evalResult.summary,
    items: evalResult.items,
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

  if (params.sourceSessionId === params.targetSessionId) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Source and destination academic sessions must be different.',
      httpStatus: 422,
    });
  }

  return withTransaction(
    async (client) => {
      // Idempotency claim MUST execute before checking mutable enrollment states so retries always replay cleanly
      const claimPayloadHash = {
        sourceSessionId: params.sourceSessionId,
        targetSessionId: params.targetSessionId,
        expectedPreviewHash: params.expectedPreviewHash ?? null,
        itemCount: params.items.length,
      };
      const claim = await claimIdempotencyKey(client, {
        schoolId: params.actor.schoolId,
        actorId: params.actor.userId,
        scope: 'promotions.execute',
        key: params.idempotencyKey,
        payload: claimPayloadHash,
      });

      if (!claim.claimed && claim.replayResponse) {
        return claim.replayResponse.body;
      }

      const evalLocked = await evaluatePromotionItems(
        <R extends QueryResultRow>(sql: string, values: unknown[]) => client.query<R>(sql, values),
        {
          schoolId: params.actor.schoolId,
          sourceSessionId: params.sourceSessionId,
          targetSessionId: params.targetSessionId,
          items: params.items,
          lockRows: true,
        }
      );

      if (params.expectedPreviewHash && evalLocked.previewHash !== params.expectedPreviewHash) {
        throw new DomainError({
          code: ERROR_CODES.PROMOTION_STALE,
          message: 'Student or session records changed concurrently after preview. Rebuild preview first.',
          httpStatus: 409,
        });
      }

      if (!evalLocked.ready) {
        const firstErr = evalLocked.items.find((i) => !i.valid)?.errors[0];
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: firstErr
            ? `Promotion batch cannot commit: ${firstErr}`
            : 'Promotion batch contains invalid decisions and cannot commit.',
          httpStatus: 422,
        });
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
          evalLocked.previewHash,
          params.idempotencyKey,
          params.actor.userId,
        ]
      );
      const batchId = batchInsert.rows[0]!.id;

      // Advance preparation into a 'draft' destination session keeps current enrollments active until session rollover
      const targetIsDraft = evalLocked.targetSession.status === 'draft';
      let committedCount = 0;

      for (const item of params.items) {
        const src = evalLocked.srcMap.get(item.sourceEnrollmentId)!;
        let targetEnrollmentId: string | null = null;

        if (needsDestination(item.decision)) {
          const entryType = item.decision === 'retain' ? 'retention' : 'promotion';

          if (!targetIsDraft) {
            const sourceNewStatus = item.decision === 'retain' ? 'retained' : 'completed';
            await client.query(
              `UPDATE public.student_enrollments
               SET status = $2, completed_at = now(), version = version + 1, updated_at = now()
               WHERE id = $1`,
              [src.id, sourceNewStatus]
            );
          }

          const enrIns = await client.query<{ id: string }>(
            `INSERT INTO public.student_enrollments (
               school_id, student_id, academic_session_id, class_offering_id, section_id,
               status, entry_type, previous_enrollment_id, created_by
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING id`,
            [
              params.actor.schoolId,
              src.student_id,
              params.targetSessionId,
              item.targetOfferingId,
              item.targetSectionId,
              targetIsDraft ? 'prepared' : 'active',
              entryType,
              src.id,
              params.actor.userId,
            ]
          );
          targetEnrollmentId = enrIns.rows[0]!.id;

          const eventType =
            targetIsDraft
              ? 'prepared'
              : item.decision === 'retain'
              ? 'retained'
              : item.decision === 'change_stream'
              ? 'stream_change'
              : 'promoted';

          await client.query(
            `INSERT INTO public.enrollment_events (
               school_id, enrollment_id, event_type, from_offering_id, to_offering_id, from_section_id, to_section_id, from_status, to_status, reason, actor_id
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              params.actor.schoolId,
              targetEnrollmentId,
              eventType,
              src.class_offering_id,
              item.targetOfferingId,
              src.section_id,
              item.targetSectionId,
              src.status,
              targetIsDraft ? 'prepared' : 'active',
              item.reason ?? `Annual ${item.decision}`,
              params.actor.userId,
            ]
          );
          committedCount++;
        } else if (item.decision === 'graduate' && targetIsDraft) {
          // Preparing future year-end graduation into a draft session keeps current Class 12 enrollment active
          // until session rollover executes via app_activate_academic_session.
          await client.query(
            `INSERT INTO public.enrollment_events (
               school_id, enrollment_id, event_type, effective_date,
               from_offering_id, from_section_id, from_status, to_status, reason, actor_id
             ) VALUES ($1, $2, 'prepared', $3::date, $4, $5, $6, 'graduated_prepared', $7, $8)`,
            [
              params.actor.schoolId,
              src.id,
              evalLocked.targetSession.start_date,
              src.class_offering_id,
              src.section_id,
              src.status,
              item.reason ?? 'Scheduled graduation at academic session rollover',
              params.actor.userId,
            ]
          );
          committedCount++;
        } else if (item.decision === 'graduate' || item.decision === 'transfer' || item.decision === 'withdraw') {
          const sourceNewStatus =
            item.decision === 'graduate' ? 'graduated' : item.decision === 'withdraw' ? 'withdrawn' : 'transferred';
          const eventType = sourceNewStatus;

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
            `INSERT INTO public.enrollment_events (school_id, enrollment_id, event_type, effective_date, from_status, to_status, reason, actor_id)
             VALUES ($1, $2, $3, CURRENT_DATE, $4, $5, $6, $7)`,
            [params.actor.schoolId, src.id, eventType, src.status, sourceNewStatus, item.reason ?? sourceNewStatus, params.actor.userId]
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

      const summary = {
        total: params.items.length,
        committed: committedCount,
        targetMode: targetIsDraft ? 'prepared' : 'active',
      };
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
        payload: { batchId, targetSessionId: params.targetSessionId, ...summary },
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

export async function assertSectionCapacityAvailable(
  client: PoolClient,
  params: {
    schoolId: string;
    sectionId: string;
    excludeEnrollmentId?: string;
    rollNumber?: string | null;
  }
) {
  const secRes = await client.query<{
    id: string;
    name: string;
    class_offering_id: string;
    academic_session_id: string;
    session_status: string;
    capacity: number | null;
    status: string;
  }>(
    `SELECT sec.id, sec.name, sec.class_offering_id, co.academic_session_id,
            sess.status AS session_status, sec.capacity, sec.status
     FROM public.sections sec
     JOIN public.class_offerings co ON co.id = sec.class_offering_id
     JOIN public.academic_sessions sess ON sess.id = co.academic_session_id
     WHERE sec.id = $1 AND sec.school_id = $2
     FOR UPDATE OF sec`,
    [params.sectionId, params.schoolId]
  );

  const sec = secRes.rows[0];
  if (!sec) {
    throw new DomainError({ code: ERROR_CODES.VALIDATION_FAILED, message: 'Target section not found.', httpStatus: 400 });
  }
  if (sec.status !== 'active') {
    throw new DomainError({ code: ERROR_CODES.VALIDATION_FAILED, message: `Section ${sec.name} is inactive.`, httpStatus: 409 });
  }
  if (sec.session_status === 'archived') {
    throw new DomainError({ code: ERROR_CODES.SESSION_LOCKED, message: 'Target academic session is archived and read-only.', httpStatus: 409 });
  }

  if (sec.capacity !== null) {
    const occRes = await client.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM public.student_enrollments
       WHERE school_id = $1 AND section_id = $2 AND status IN ('prepared', 'active')
         ${params.excludeEnrollmentId ? 'AND id <> $3' : ''}`,
      params.excludeEnrollmentId ? [params.schoolId, sec.id, params.excludeEnrollmentId] : [params.schoolId, sec.id]
    );
    const occupied = Number(occRes.rows[0]?.cnt ?? 0);
    if (occupied >= sec.capacity) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Section ${sec.name} has reached maximum seat capacity (${sec.capacity}).`,
        httpStatus: 409,
      });
    }
  }

  if (params.rollNumber) {
    const rollRes = await client.query<{ id: string }>(
      `SELECT id FROM public.student_enrollments
       WHERE school_id = $1 AND academic_session_id = $2 AND section_id = $3
         AND roll_number = $4 AND status IN ('prepared', 'active')
         ${params.excludeEnrollmentId ? 'AND id <> $5' : ''}
       LIMIT 1`,
      params.excludeEnrollmentId
        ? [params.schoolId, sec.academic_session_id, sec.id, params.rollNumber, params.excludeEnrollmentId]
        : [params.schoolId, sec.academic_session_id, sec.id, params.rollNumber]
    );
    if ((rollRes.rowCount ?? 0) > 0) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Roll number ${params.rollNumber} is already assigned in section ${sec.name}.`,
        httpStatus: 409,
      });
    }
  }

  return sec;
}

export async function applyEnrollmentLifecycleAction(params: {
  actor: AuthenticatedActor;
  action: 'section_transfer' | 'stream_change' | 'graduate' | 'withdraw' | 'transfer' | 'readmission';
  studentId: string;
  enrollmentId?: string;
  academicSessionId?: string;
  targetOfferingId?: string;
  targetSectionId?: string;
  rollNumber?: string | null;
  effectiveDate?: string;
  reason: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');

  return withTransaction(async (client) => {
    const stuRes = await client.query<{ id: string; profile_id: string | null; identity_status: string }>(
      `SELECT id, profile_id, identity_status FROM public.students WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.studentId, params.actor.schoolId]
    );
    const student = stuRes.rows[0];
    if (!student) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Student not found.', httpStatus: 404 });
    }

    if (params.action === 'readmission') {
      if (!params.targetSectionId) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: 'Target section is required for student readmission.',
          httpStatus: 400,
        });
      }
      const existingActive = await client.query<{ id: string }>(
        `SELECT id FROM public.student_enrollments WHERE school_id = $1 AND student_id = $2 AND status = 'active' LIMIT 1`,
        [params.actor.schoolId, params.studentId]
      );
      if ((existingActive.rowCount ?? 0) > 0) {
        throw new DomainError({
          code: ERROR_CODES.VERSION_CONFLICT,
          message: 'Student already has an active enrollment.',
          httpStatus: 409,
        });
      }

      const targetSec = await assertSectionCapacityAvailable(client, {
        schoolId: params.actor.schoolId,
        sectionId: params.targetSectionId,
        rollNumber: params.rollNumber ?? null,
      });

      const dupSameSess = await client.query<{ id: string }>(
        `SELECT id FROM public.student_enrollments WHERE school_id = $1 AND student_id = $2 AND academic_session_id = $3 LIMIT 1`,
        [params.actor.schoolId, params.studentId, targetSec.academic_session_id]
      );

      let enrollmentId: string;
      const nextStatus = targetSec.session_status === 'draft' ? 'prepared' : 'active';
      if (dupSameSess.rows[0]) {
        enrollmentId = dupSameSess.rows[0].id;
        await client.query(
          `UPDATE public.student_enrollments
           SET class_offering_id = $2, section_id = $3, roll_number = $4,
               status = $5, entry_type = 'readmission', completed_at = NULL,
               version = version + 1, updated_at = now()
           WHERE id = $1`,
          [enrollmentId, targetSec.class_offering_id, targetSec.id, params.rollNumber ?? null, nextStatus]
        );
      } else {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.student_enrollments (
             school_id, student_id, academic_session_id, class_offering_id, section_id,
             roll_number, status, entry_type, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'readmission', $8)
           RETURNING id`,
          [
            params.actor.schoolId,
            params.studentId,
            targetSec.academic_session_id,
            targetSec.class_offering_id,
            targetSec.id,
            params.rollNumber ?? null,
            nextStatus,
            params.actor.userId,
          ]
        );
        enrollmentId = ins.rows[0]!.id;
      }

      await client.query(
        `UPDATE public.students SET identity_status = 'active', updated_at = now() WHERE id = $1`,
        [params.studentId]
      );
      if (student.profile_id) {
        await client.query(
          `UPDATE public.school_memberships SET status = 'active', revoked_at = NULL, updated_at = now()
           WHERE school_id = $1 AND user_id = $2 AND role = 'student'`,
          [params.actor.schoolId, student.profile_id]
        );
      }

      await client.query(
        `INSERT INTO public.enrollment_events (
           school_id, enrollment_id, event_type, to_offering_id, to_section_id, from_status, to_status, reason, actor_id
         ) VALUES ($1, $2, 'readmitted', $3, $4, $5, $6, $7, $8)`,
        [
          params.actor.schoolId,
          enrollmentId,
          targetSec.class_offering_id,
          targetSec.id,
          student.identity_status,
          nextStatus,
          params.reason,
          params.actor.userId,
        ]
      );

      await writeAuditLog(client, {
        schoolId: params.actor.schoolId,
        actorId: params.actor.userId,
        actorRole: params.actor.activeRole,
        operation: 'enrollment.readmission',
        resourceType: 'student_enrollment',
        resourceId: enrollmentId,
        requestId: params.requestId,
        reason: params.reason,
      });

      return { enrollmentId, status: nextStatus, action: 'readmission' };
    }

    // In-session enrollment lookup
    const enrRes = await client.query<{
      id: string;
      academic_session_id: string;
      session_status: string;
      session_start_date: string;
      session_end_date: string;
      class_offering_id: string;
      class_id: string;
      is_terminal: boolean;
      section_id: string;
      status: string;
    }>(
      params.enrollmentId
        ? `SELECT se.id, se.academic_session_id, sess.status AS session_status,
                  sess.start_date::text AS session_start_date, sess.end_date::text AS session_end_date,
                  se.class_offering_id, co.class_id, c.is_terminal, se.section_id, se.status
           FROM public.student_enrollments se
           JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
           JOIN public.class_offerings co ON co.id = se.class_offering_id
           JOIN public.classes c ON c.id = co.class_id
           WHERE se.id = $1 AND se.student_id = $2 AND se.school_id = $3
           FOR UPDATE OF se`
        : `SELECT se.id, se.academic_session_id, sess.status AS session_status,
                  sess.start_date::text AS session_start_date, sess.end_date::text AS session_end_date,
                  se.class_offering_id, co.class_id, c.is_terminal, se.section_id, se.status
           FROM public.student_enrollments se
           JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
           JOIN public.class_offerings co ON co.id = se.class_offering_id
           JOIN public.classes c ON c.id = co.class_id
           WHERE se.student_id = $1 AND se.school_id = $2
             ${params.academicSessionId ? 'AND se.academic_session_id = $3' : "AND se.status IN ('active', 'prepared')"}
           ORDER BY se.status = 'active' DESC, sess.start_date DESC
           LIMIT 1
           FOR UPDATE OF se`,
      params.enrollmentId
        ? [params.enrollmentId, params.studentId, params.actor.schoolId]
        : params.academicSessionId
        ? [params.studentId, params.actor.schoolId, params.academicSessionId]
        : [params.studentId, params.actor.schoolId]
    );

    const enr = enrRes.rows[0];
    if (!enr) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Enrollment record not found.', httpStatus: 404 });
    }
    if (enr.session_status === 'archived') {
      throw new DomainError({ code: ERROR_CODES.SESSION_LOCKED, message: 'Cannot modify enrollment in an archived session.', httpStatus: 409 });
    }

    if (params.action === 'withdraw' || params.action === 'transfer' || params.action === 'graduate') {
      if (enr.status !== 'active' && enr.status !== 'prepared') {
        throw new DomainError({
          code: ERROR_CODES.VERSION_CONFLICT,
          message: `Cannot perform '${params.action}' on an enrollment with status '${enr.status}'.`,
          httpStatus: 409,
        });
      }
      if (params.action === 'graduate' && !enr.is_terminal) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: 'Immediate graduation is only allowed for a terminal class enrollment.',
          httpStatus: 422,
        });
      }

      const nextStatus =
        params.action === 'transfer'
          ? 'transferred'
          : params.action === 'graduate'
          ? 'graduated'
          : 'withdrawn';

      if (
        params.effectiveDate &&
        (params.effectiveDate < enr.session_start_date || params.effectiveDate > enr.session_end_date)
      ) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: `Effective date ${params.effectiveDate} must fall within academic session dates (${enr.session_start_date} to ${enr.session_end_date}).`,
          httpStatus: 422,
        });
      }

      await client.query(
        `UPDATE public.student_enrollments
         SET status = $2, completed_at = COALESCE($3::timestamptz, now()), version = version + 1, updated_at = now()
         WHERE id = $1`,
        [enr.id, nextStatus, params.effectiveDate ? `${params.effectiveDate}T00:00:00Z` : null]
      );
      await client.query(
        `UPDATE public.students SET identity_status = $2, updated_at = now() WHERE id = $1`,
        [params.studentId, nextStatus]
      );
      if ((params.action === 'withdraw' || params.action === 'transfer') && student.profile_id) {
        await client.query(
          `UPDATE public.school_memberships SET status = 'suspended', updated_at = now()
           WHERE school_id = $1 AND user_id = $2 AND role = 'student'`,
          [params.actor.schoolId, student.profile_id]
        );
        await client.query(
          `UPDATE public.user_sessions SET revoked_at = now()
           WHERE school_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
          [params.actor.schoolId, student.profile_id]
        );
      }

      await client.query(
        `INSERT INTO public.enrollment_events (
           school_id, enrollment_id, event_type, effective_date, from_offering_id, from_section_id, from_status, to_status, reason, actor_id
         ) VALUES ($1, $2, $3, COALESCE($4::date, CURRENT_DATE), $5, $6, $7, $8, $9, $10)`,
        [
          params.actor.schoolId,
          enr.id,
          nextStatus,
          params.effectiveDate ?? null,
          enr.class_offering_id,
          enr.section_id,
          enr.status,
          nextStatus,
          params.reason,
          params.actor.userId,
        ]
      );

      await writeAuditLog(client, {
        schoolId: params.actor.schoolId,
        actorId: params.actor.userId,
        actorRole: params.actor.activeRole,
        operation: `enrollment.${params.action}`,
        resourceType: 'student_enrollment',
        resourceId: enr.id,
        requestId: params.requestId,
        reason: params.reason,
        changes: { effectiveDate: params.effectiveDate ?? null, toStatus: nextStatus },
      });

      return { enrollmentId: enr.id, status: nextStatus, action: params.action, effectiveDate: params.effectiveDate ?? null };
    }

    // section_transfer or stream_change inside the same session
    if (!params.targetSectionId) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Target section is required.',
        httpStatus: 400,
      });
    }

    const targetSec = await assertSectionCapacityAvailable(client, {
      schoolId: params.actor.schoolId,
      sectionId: params.targetSectionId,
      excludeEnrollmentId: enr.id,
      rollNumber: params.rollNumber ?? null,
    });

    if (targetSec.academic_session_id !== enr.academic_session_id) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Section/stream transfer must stay within the same academic session.',
        httpStatus: 422,
      });
    }

    if (params.action === 'section_transfer' && targetSec.class_offering_id !== enr.class_offering_id) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Section transfer must target a section in the same class offering.',
        httpStatus: 422,
      });
    }

    if (params.action === 'stream_change') {
      const offClassRes = await client.query<{ class_id: string }>(
        `SELECT class_id FROM public.class_offerings WHERE id = $1`,
        [targetSec.class_offering_id]
      );
      if (offClassRes.rows[0]?.class_id !== enr.class_id) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: 'Stream change must remain within the same class grade level.',
          httpStatus: 422,
        });
      }
    }

    await client.query(
      `UPDATE public.student_enrollments
       SET class_offering_id = $2, section_id = $3,
           roll_number = COALESCE($4, roll_number),
           version = version + 1, updated_at = now()
       WHERE id = $1`,
      [enr.id, targetSec.class_offering_id, targetSec.id, params.rollNumber ?? null]
    );

    await client.query(
      `INSERT INTO public.enrollment_events (
         school_id, enrollment_id, event_type,
         from_offering_id, to_offering_id, from_section_id, to_section_id,
         from_status, to_status, reason, actor_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10)`,
      [
        params.actor.schoolId,
        enr.id,
        params.action,
        enr.class_offering_id,
        targetSec.class_offering_id,
        enr.section_id,
        targetSec.id,
        enr.status,
        params.reason,
        params.actor.userId,
      ]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: `enrollment.${params.action}`,
      resourceType: 'student_enrollment',
      resourceId: enr.id,
      requestId: params.requestId,
      reason: params.reason,
    });

    return {
      enrollmentId: enr.id,
      classOfferingId: targetSec.class_offering_id,
      sectionId: targetSec.id,
      status: enr.status,
      action: params.action,
    };
  });
}
