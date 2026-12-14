import type { PoolClient } from 'pg';
import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import {
  assertStudentAcademicAccess,
  assertTeacherExamSubjectScope,
  hasPermission,
  requirePermission,
} from '../../auth/guards';
import { dbQuery, enqueueOutboxEvent, withRlsTransaction, withTransaction, writeAuditLog } from '../../db/pool';
import { DomainError } from '../../observability/http';

function computeLetterGrade(marks: number | null, maxMarks: number, assessmentStatus: string): string {
  if (assessmentStatus === 'absent') return 'AB';
  if (assessmentStatus === 'exempt') return 'EX';
  if (assessmentStatus === 'not_entered' || marks === null) return 'NE';
  const pct = (marks / maxMarks) * 100;
  if (pct >= 91) return 'A1';
  if (pct >= 81) return 'A2';
  if (pct >= 71) return 'B1';
  if (pct >= 61) return 'B2';
  if (pct >= 51) return 'C1';
  if (pct >= 41) return 'C2';
  if (pct >= 33) return 'D';
  return 'E';
}

export async function listExams(actor: AuthenticatedActor, academicSessionId?: string) {
  const isStaff = hasPermission(actor, 'exams.manage') || actor.activeRole === 'teacher';
  const res = await dbQuery(
    `SELECT e.id, e.academic_session_id, s.name AS session_name, e.name, e.exam_type,
            e.start_date::text, e.end_date::text, e.status, e.is_published, e.published_at, e.publish_version,
            (SELECT count(*)::int FROM public.exam_subjects es WHERE es.exam_id = e.id) AS subject_count
     FROM public.exams e
     JOIN public.academic_sessions s ON s.id = e.academic_session_id
     WHERE e.school_id = $1
       ${academicSessionId ? 'AND e.academic_session_id = $2' : 'AND s.is_default = true'}
       ${isStaff ? '' : 'AND e.is_published = true'}
     ORDER BY e.start_date DESC`,
    academicSessionId ? [actor.schoolId, academicSessionId] : [actor.schoolId]
  );
  return res.rows;
}

export async function createExamWithSubjects(params: {
  actor: AuthenticatedActor;
  academicSessionId: string;
  name: string;
  examType: string;
  startDate: string;
  endDate: string;
  subjects: { classOfferingId: string; subjectId: string; maxMarks: number; passMarks: number; examDate?: string }[];
  requestId: string;
}) {
  requirePermission(params.actor, 'exams.manage');

  return withTransaction(async (client) => {
    const exRes = await client.query<{ id: string }>(
      `INSERT INTO public.exams (school_id, academic_session_id, name, exam_type, start_date, end_date, status, is_published)
       VALUES ($1, $2, $3, $4, $5::date, $6::date, 'draft', false)
       RETURNING id`,
      [params.actor.schoolId, params.academicSessionId, params.name.trim(), params.examType, params.startDate, params.endDate]
    );
    const examId = exRes.rows[0]!.id;

    let mappedCount = 0;
    if (params.subjects.length > 0) {
      for (const s of params.subjects) {
        await client.query(
          `INSERT INTO public.exam_subjects (school_id, exam_id, class_offering_id, subject_id, max_marks, pass_marks, exam_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7::date)
           ON CONFLICT (school_id, exam_id, class_offering_id, subject_id) DO NOTHING`,
          [params.actor.schoolId, examId, s.classOfferingId, s.subjectId, s.maxMarks, s.passMarks, s.examDate ?? null]
        );
        mappedCount++;
      }
    } else {
      const autoMap = await client.query(
        `INSERT INTO public.exam_subjects (school_id, exam_id, class_offering_id, subject_id, max_marks, pass_marks)
         SELECT cs.school_id, $2, cs.class_offering_id, cs.subject_id, cs.max_marks, cs.pass_marks
         FROM public.class_subjects cs
         JOIN public.class_offerings co ON co.id = cs.class_offering_id
         WHERE cs.school_id = $1 AND co.academic_session_id = $3 AND co.status = 'active'
         ON CONFLICT (school_id, exam_id, class_offering_id, subject_id) DO NOTHING`,
        [params.actor.schoolId, examId, params.academicSessionId]
      );
      mappedCount = autoMap.rowCount ?? 0;
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'exam.create',
      resourceType: 'exam',
      resourceId: examId,
      requestId: params.requestId,
      changes: { subjectCount: mappedCount },
    });

    const out = await client.query(`SELECT * FROM public.exams WHERE id = $1`, [examId]);
    return out.rows[0];
  });
}

export async function submitSubjectMarks(params: {
  actor: AuthenticatedActor;
  examSubjectId: string;
  submitForReview?: boolean;
  entries: {
    enrollmentId: string;
    assessmentStatus: 'present' | 'absent' | 'exempt' | 'not_entered';
    marksObtained: number | null;
    remarks?: string;
  }[];
  requestId: string;
}) {
  const teacherScope = await assertTeacherExamSubjectScope(params.actor, params.examSubjectId);

  if (params.submitForReview && params.entries.some((e) => e.assessmentStatus === 'not_entered')) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message:
        'All submitted entries must include marks or be marked Absent/Exempt. Save as draft if entries remain incomplete.',
      httpStatus: 422,
    });
  }

  return withTransaction(async (client) => {
    const subRes = await client.query<{
      id: string;
      exam_id: string;
      class_offering_id: string;
      subject_id: string;
      max_marks: number;
      is_published: boolean;
      exam_status: string;
      session_status: string;
    }>(
      `SELECT es.id, es.exam_id, es.class_offering_id, es.subject_id, es.max_marks,
              e.is_published, e.status AS exam_status, sess.status AS session_status
       FROM public.exam_subjects es
       JOIN public.exams e ON e.id = es.exam_id
       JOIN public.academic_sessions sess ON sess.id = e.academic_session_id
       WHERE es.id = $1 AND es.school_id = $2
       FOR UPDATE OF es, e`,
      [params.examSubjectId, params.actor.schoolId]
    );

    const es = subRes.rows[0];
    if (!es) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Exam subject not found.', httpStatus: 404 });
    }

    // Fixes BUG-006 / SEC-F06: Lock mutations once reviewed, published, or session archived
    if (
      es.is_published ||
      es.exam_status === 'reviewed' ||
      es.exam_status === 'published' ||
      es.exam_status === 'archived' ||
      es.session_status === 'archived'
    ) {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Marks cannot be altered once exam submissions are reviewed, published, or archived.',
        httpStatus: 409,
      });
    }

    const nextSubmissionState = params.submitForReview ? 'submitted' : 'draft';
    const saved = [];

    for (const entry of params.entries) {
      const enrCheck = await client.query<{ id: string; section_id: string; status: string }>(
        `SELECT id, section_id, status
         FROM public.student_enrollments
         WHERE id = $1 AND school_id = $2 AND class_offering_id = $3
         LIMIT 1`,
        [entry.enrollmentId, params.actor.schoolId, es.class_offering_id]
      );
      const enr = enrCheck.rows[0];
      if (!enr) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: 'Student enrollment does not match exam class offering.',
          httpStatus: 400,
        });
      }
      if (!teacherScope.unrestricted && !teacherScope.authorizedSectionIds!.has(enr.section_id)) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Section authorization denied: you can only enter marks for students in your assigned class section.',
          httpStatus: 403,
        });
      }

      // Fixes BUG-016 & EXAM-01: Keep absent/exempt/not_entered distinct from numerical 0, and enforce 0..maxMarks
      let cleanMarks: number | null = null;
      if (entry.assessmentStatus === 'present') {
        if (entry.marksObtained === null || Number.isNaN(entry.marksObtained) || entry.marksObtained < 0 || entry.marksObtained > es.max_marks) {
          throw new DomainError({
            code: ERROR_CODES.VALIDATION_FAILED,
            message: `Marks for present student must be between 0 and ${es.max_marks}.`,
            httpStatus: 422,
          });
        }
        cleanMarks = entry.marksObtained;
      }

      const grade = computeLetterGrade(cleanMarks, es.max_marks, entry.assessmentStatus);

      const upsert = await client.query(
        `INSERT INTO public.student_marks (
           school_id, exam_subject_id, enrollment_id, marks_obtained, assessment_status, submission_state, grade, remarks, entered_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (school_id, exam_subject_id, enrollment_id) DO UPDATE SET
           marks_obtained = EXCLUDED.marks_obtained,
           assessment_status = EXCLUDED.assessment_status,
           submission_state = EXCLUDED.submission_state,
           grade = EXCLUDED.grade,
           remarks = EXCLUDED.remarks,
           entered_by = EXCLUDED.entered_by,
           version = public.student_marks.version + 1,
           updated_at = now()
         RETURNING *`,
        [
          params.actor.schoolId,
          es.id,
          entry.enrollmentId,
          cleanMarks,
          entry.assessmentStatus,
          nextSubmissionState,
          grade,
          entry.remarks ?? null,
          params.actor.userId,
        ]
      );
      saved.push(upsert.rows[0]);
    }

    if (
      params.submitForReview &&
      (es.exam_status === 'draft' || es.exam_status === 'correction_requested')
    ) {
      await client.query(
        `UPDATE public.exams SET status = 'submitted', updated_at = now() WHERE id = $1 AND school_id = $2`,
        [es.exam_id, params.actor.schoolId]
      );
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: params.submitForReview ? 'marks.submit' : 'marks.save_draft',
      resourceType: 'exam_subject',
      resourceId: es.id,
      requestId: params.requestId,
      changes: { count: saved.length },
    });

    return { count: saved.length, submissionState: nextSubmissionState, marks: saved };
  });
}

export interface ExamMatrixReadiness {
  expectedCount: number;
  recordedCount: number;
  missingCount: number;
  notEnteredCount: number;
  draftCount: number;
  correctionCount: number;
  unreviewedCount: number;
  sampleGaps: string[];
}

export function evaluateExamReadinessIssues(
  readiness: ExamMatrixReadiness,
  options: { requireReviewedState: boolean }
): string | null {
  if (readiness.expectedCount === 0) {
    return 'Exam has no eligible enrolled students mapped to its exam subjects.';
  }
  const sampleSuffix =
    readiness.sampleGaps.length > 0 ? ` Sample gaps: ${readiness.sampleGaps.join('; ')}.` : '';
  if (readiness.missingCount > 0) {
    return `${readiness.missingCount} of ${readiness.expectedCount} expected student-subject mark records are missing.${sampleSuffix}`;
  }
  if (readiness.notEnteredCount > 0) {
    return `${readiness.notEnteredCount} student-subject mark entries are still marked not_entered. Record marks or mark Absent/Exempt before proceeding.${sampleSuffix}`;
  }
  if (readiness.correctionCount > 0) {
    return `${readiness.correctionCount} mark entries still have open correction requests requiring teacher revision.${sampleSuffix}`;
  }
  if (readiness.draftCount > 0) {
    return `${readiness.draftCount} mark entries are still saved as draft. Teachers must submit all marks before review/publication.${sampleSuffix}`;
  }
  if (options.requireReviewedState && readiness.unreviewedCount > 0) {
    return `${readiness.unreviewedCount} mark entries have not yet been verified via examination review.${sampleSuffix}`;
  }
  return null;
}

async function computeExamMatrixReadiness(
  client: PoolClient,
  params: { schoolId: string; examId: string; academicSessionId: string }
): Promise<ExamMatrixReadiness> {
  const summaryRes = await client.query<{
    expected_count: string;
    recorded_count: string;
    missing_count: string;
    not_entered_count: string;
    draft_count: string;
    correction_count: string;
    unreviewed_count: string;
    sample_gaps: string[] | null;
  }>(
    `WITH expected_matrix AS (
       SELECT
         es.id AS exam_subject_id,
         se.id AS enrollment_id,
         st.admission_number,
         c.name AS class_name,
         sec.name AS section_name,
         sub.name AS subject_name,
         sm.id AS mark_id,
         sm.assessment_status,
         sm.marks_obtained,
         sm.submission_state
       FROM public.exam_subjects es
       JOIN public.subjects sub ON sub.id = es.subject_id
       LEFT JOIN public.class_subjects cs
         ON cs.school_id = es.school_id
        AND cs.class_offering_id = es.class_offering_id
        AND cs.subject_id = es.subject_id
       JOIN public.student_enrollments se
         ON se.school_id = es.school_id
        AND se.academic_session_id = $3
        AND se.class_offering_id = es.class_offering_id
        AND se.status IN ('active', 'completed', 'retained', 'graduated')
       JOIN public.students st ON st.id = se.student_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.sections sec ON sec.id = se.section_id
       LEFT JOIN public.student_marks sm
         ON sm.school_id = es.school_id
        AND sm.exam_subject_id = es.id
        AND sm.enrollment_id = se.id
       WHERE es.school_id = $1
         AND es.exam_id = $2
         AND (
           COALESCE(cs.is_mandatory, NOT sub.is_optional) = true
           OR EXISTS (
             SELECT 1 FROM public.student_subjects ss
             WHERE ss.school_id = se.school_id
               AND ss.enrollment_id = se.id
               AND ss.subject_id = es.subject_id
           )
           OR sm.id IS NOT NULL
         )
     )
     SELECT
       COUNT(*)::text AS expected_count,
       COUNT(mark_id)::text AS recorded_count,
       COUNT(*) FILTER (WHERE mark_id IS NULL)::text AS missing_count,
       COUNT(*) FILTER (
         WHERE mark_id IS NOT NULL AND (
           assessment_status = 'not_entered'
           OR (assessment_status = 'present' AND marks_obtained IS NULL)
         )
       )::text AS not_entered_count,
       COUNT(*) FILTER (WHERE mark_id IS NOT NULL AND submission_state = 'draft')::text AS draft_count,
       COUNT(*) FILTER (WHERE mark_id IS NOT NULL AND submission_state = 'correction_requested')::text AS correction_count,
       COUNT(*) FILTER (WHERE mark_id IS NOT NULL AND submission_state NOT IN ('reviewed', 'published'))::text AS unreviewed_count,
       (
         SELECT array_agg(gap_label)
         FROM (
           SELECT admission_number || ' (' || class_name || '-' || section_name || '): ' || subject_name AS gap_label
           FROM expected_matrix
           WHERE mark_id IS NULL
              OR assessment_status = 'not_entered'
              OR (assessment_status = 'present' AND marks_obtained IS NULL)
              OR submission_state IN ('draft', 'correction_requested')
           ORDER BY admission_number ASC, subject_name ASC
           LIMIT 5
         ) gaps
       ) AS sample_gaps
     FROM expected_matrix`,
    [params.schoolId, params.examId, params.academicSessionId]
  );

  const row = summaryRes.rows[0]!;
  return {
    expectedCount: Number(row.expected_count ?? 0),
    recordedCount: Number(row.recorded_count ?? 0),
    missingCount: Number(row.missing_count ?? 0),
    notEnteredCount: Number(row.not_entered_count ?? 0),
    draftCount: Number(row.draft_count ?? 0),
    correctionCount: Number(row.correction_count ?? 0),
    unreviewedCount: Number(row.unreviewed_count ?? 0),
    sampleGaps: Array.isArray(row.sample_gaps) ? row.sample_gaps : [],
  };
}

function buildReportCardSnapshot(params: {
  examName: string;
  publishVersion: number;
  studentName: string;
  admissionNumber: string;
  className: string;
  sectionName: string;
  subjects: {
    subject_name: string;
    subject_code?: string | null;
    max_marks: number;
    pass_marks: number;
    marks_obtained: string | null;
    assessment_status: string;
    grade: string | null;
  }[];
}) {
  let totalObtained = 0;
  let totalMax = 0;
  let failedAnySubject = false;

  for (const s of params.subjects) {
    if (s.assessment_status === 'exempt') continue;
    totalMax += s.max_marks;
    if (s.assessment_status === 'absent') {
      failedAnySubject = true;
      continue;
    }
    if (s.assessment_status === 'present' && s.marks_obtained !== null) {
      const val = Number(s.marks_obtained);
      totalObtained += val;
      if (val < s.pass_marks) failedAnySubject = true;
    }
  }

  const percentage = totalMax > 0 ? Math.round((totalObtained / totalMax) * 10000) / 100 : 0;
  const overallGrade = computeLetterGrade(totalObtained, totalMax || 100, totalMax > 0 ? 'present' : 'exempt');
  const resultStatus = totalMax === 0 ? 'EXEMPT' : failedAnySubject ? 'FAIL' : 'PASS';

  return {
    examName: params.examName,
    publishVersion: params.publishVersion,
    studentName: params.studentName,
    admissionNumber: params.admissionNumber,
    className: firstNonEmpty(params.className),
    sectionName: firstNonEmpty(params.sectionName),
    totalObtained,
    totalMax,
    percentage,
    overallGrade,
    resultStatus,
    subjects: params.subjects.map((s) => ({
      subject: s.subject_name,
      code: s.subject_code || '--',
      maxMarks: s.max_marks,
      passMarks: s.pass_marks,
      obtained: s.marks_obtained !== null ? Number(s.marks_obtained) : null,
      status: s.assessment_status,
      grade: s.grade,
    })),
  };
}

function firstNonEmpty(val: string): string {
  return val || '-';
}

export async function publishExamResults(params: {
  actor: AuthenticatedActor;
  examId: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'exams.manage');

  return withTransaction(async (client) => {
    const exRes = await client.query<{
      id: string;
      name: string;
      academic_session_id: string;
      publish_version: number;
      status: string;
      is_published: boolean;
      session_status: string;
    }>(
      `SELECT e.id, e.name, e.academic_session_id, e.publish_version, e.status, e.is_published,
              sess.status AS session_status
       FROM public.exams e
       JOIN public.academic_sessions sess ON sess.id = e.academic_session_id
       WHERE e.id = $1 AND e.school_id = $2
       FOR UPDATE OF e`,
      [params.examId, params.actor.schoolId]
    );
    const ex = exRes.rows[0];
    if (!ex) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Exam not found.', httpStatus: 404 });
    }
    if (ex.session_status === 'archived' || ex.status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Archived examinations or archived academic sessions cannot be republished.',
        httpStatus: 409,
      });
    }
    if (ex.is_published && ex.status === 'published') {
      const existingCardsRes = await client.query<{ cnt: string }>(
        `SELECT count(DISTINCT enrollment_id)::text AS cnt
         FROM public.report_cards
         WHERE school_id = $1 AND exam_id = $2`,
        [params.actor.schoolId, ex.id]
      );
      return {
        examId: ex.id,
        isPublished: true,
        publishVersion: ex.publish_version,
        reportCards: Number(existingCardsRes.rows[0]?.cnt ?? 0),
        alreadyPublished: true,
      };
    }
    if (ex.status === 'correction_requested') {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'Resolve open exam correction requests before publishing results.',
        httpStatus: 409,
      });
    }
    if (ex.status !== 'reviewed') {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Examination submissions must complete administrative review before publication.',
        httpStatus: 409,
      });
    }

    // Lock exam_subjects and existing student_marks rows to prevent concurrent edits mid-publication
    const subjLockRes = await client.query<{ id: string }>(
      `SELECT id FROM public.exam_subjects
       WHERE exam_id = $1 AND school_id = $2
       ORDER BY id FOR UPDATE`,
      [ex.id, params.actor.schoolId]
    );
    if ((subjLockRes.rowCount ?? 0) === 0) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Exam cannot be published without any configured exam subjects.',
        httpStatus: 422,
      });
    }

    await client.query(
      `SELECT sm.id
       FROM public.student_marks sm
       JOIN public.exam_subjects es ON es.id = sm.exam_subject_id
       WHERE es.exam_id = $1 AND sm.school_id = $2
       ORDER BY sm.id FOR UPDATE OF sm`,
      [ex.id, params.actor.schoolId]
    );

    const readiness = await computeExamMatrixReadiness(client, {
      schoolId: params.actor.schoolId,
      examId: ex.id,
      academicSessionId: ex.academic_session_id,
    });
    const gapError = evaluateExamReadinessIssues(readiness, { requireReviewedState: true });
    if (gapError) {
      throw new DomainError({
        code: readiness.correctionCount > 0 ? ERROR_CODES.VERSION_CONFLICT : ERROR_CODES.VALIDATION_FAILED,
        message: gapError,
        httpStatus: readiness.correctionCount > 0 ? 409 : 422,
      });
    }

    const nextVersion = ex.publish_version + 1;

    await client.query(
      `UPDATE public.student_marks sm
       SET submission_state = 'published', updated_at = now()
       FROM public.exam_subjects es
       WHERE sm.exam_subject_id = es.id AND es.exam_id = $1 AND sm.school_id = $2`,
      [ex.id, params.actor.schoolId]
    );

    const marksRows = await client.query<{
      enrollment_id: string;
      student_name: string;
      admission_number: string;
      class_name: string;
      section_name: string;
      subject_name: string;
      subject_code: string | null;
      max_marks: number;
      pass_marks: number;
      marks_obtained: string | null;
      assessment_status: string;
      grade: string | null;
    }>(
      `SELECT sm.enrollment_id,
              (st.first_name || ' ' || st.last_name) AS student_name,
              st.admission_number,
              c.name AS class_name,
              sec.name AS section_name,
              sub.name AS subject_name,
              sub.code AS subject_code,
              es.max_marks, es.pass_marks,
              sm.marks_obtained::text, sm.assessment_status, sm.grade
       FROM public.student_marks sm
       JOIN public.exam_subjects es ON es.id = sm.exam_subject_id
       JOIN public.subjects sub ON sub.id = es.subject_id
       JOIN public.student_enrollments se ON se.id = sm.enrollment_id
       JOIN public.students st ON st.id = se.student_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.sections sec ON sec.id = se.section_id
       WHERE es.exam_id = $1
         AND sm.school_id = $2
         AND se.status IN ('active', 'completed', 'retained', 'graduated')
       ORDER BY se.id ASC, sub.name ASC`,
      [ex.id, params.actor.schoolId]
    );

    const byEnrollment = new Map<string, typeof marksRows.rows>();
    for (const row of marksRows.rows) {
      const list = byEnrollment.get(row.enrollment_id) ?? [];
      list.push(row);
      byEnrollment.set(row.enrollment_id, list);
    }

    let generatedCards = 0;
    for (const [enrollmentId, subjects] of byEnrollment.entries()) {
      const first = subjects[0]!;
      const snapshot = buildReportCardSnapshot({
        examName: ex.name,
        publishVersion: nextVersion,
        studentName: first.student_name,
        admissionNumber: first.admission_number,
        className: first.class_name,
        sectionName: first.section_name,
        subjects,
      });

      await client.query(
        `INSERT INTO public.report_cards (school_id, exam_id, enrollment_id, publish_version, snapshot_json, published_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)
         ON CONFLICT (school_id, exam_id, enrollment_id, publish_version) DO NOTHING`,
        [params.actor.schoolId, ex.id, enrollmentId, nextVersion, JSON.stringify(snapshot), params.actor.userId]
      );
      generatedCards++;
    }

    await client.query(
      `UPDATE public.exams
       SET status = 'published', is_published = true, published_at = now(), published_by = $3, publish_version = $4, updated_at = now()
       WHERE id = $1 AND school_id = $2`,
      [ex.id, params.actor.schoolId, params.actor.userId, nextVersion]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'exam.publish',
      resourceType: 'exam',
      resourceId: ex.id,
      requestId: params.requestId,
      changes: { publishVersion: nextVersion, reportCards: generatedCards },
    });

    await enqueueOutboxEvent(client, {
      schoolId: params.actor.schoolId,
      eventType: 'exam.published',
      eventKey: `exam.published:${ex.id}:v${nextVersion}`,
      payload: { examId: ex.id, examName: ex.name, publishVersion: nextVersion },
    });

    return { examId: ex.id, isPublished: true, publishVersion: nextVersion, reportCards: generatedCards };
  });
}

export async function getStudentReportCards(params: {
  actor: AuthenticatedActor;
  studentId: string;
  academicSessionId?: string;
}) {
  await assertStudentAcademicAccess(params.actor, params.studentId);

  const isPrivilegedAdmin = hasPermission(params.actor, 'exams.manage');

  // Fixes BUG-005 / EXAM-02: Enforced by BOTH application guard and Postgres RLS (`report_cards_read`)
  const res = await withRlsTransaction(
    { userId: params.actor.userId, role: 'authenticated' },
    (client) =>
      client.query(
        `SELECT rc.id, rc.exam_id, e.name AS exam_name, e.exam_type, rc.publish_version,
                rc.snapshot_json, rc.published_at, se.academic_session_id, sess.name AS session_name
         FROM public.report_cards rc
         JOIN public.exams e ON e.id = rc.exam_id
         JOIN public.student_enrollments se ON se.id = rc.enrollment_id
         JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
         WHERE rc.school_id = $1
           AND se.student_id = $2
           ${params.academicSessionId ? 'AND se.academic_session_id = $3' : ''}
           ${isPrivilegedAdmin ? '' : 'AND e.is_published = true'}
         ORDER BY sess.start_date DESC, e.start_date DESC, rc.publish_version DESC`,
        params.academicSessionId
          ? [params.actor.schoolId, params.studentId, params.academicSessionId]
          : [params.actor.schoolId, params.studentId]
      )
  );

  return res.rows;
}

export async function updateDraftExam(params: {
  actor: AuthenticatedActor;
  examId: string;
  name?: string;
  examType?: string;
  startDate?: string;
  endDate?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'exams.manage');

  return withTransaction(async (client) => {
    const exRes = await client.query<{ id: string; is_published: boolean; status: string }>(
      `SELECT id, is_published, status FROM public.exams WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.examId, params.actor.schoolId]
    );
    const ex = exRes.rows[0];
    if (!ex) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Exam not found.', httpStatus: 404 });
    }
    if (ex.is_published || ex.status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Published or archived examinations cannot be edited.',
        httpStatus: 409,
      });
    }

    const sets: string[] = [];
    const values: unknown[] = [ex.id, params.actor.schoolId];
    let idx = 3;
    if (params.name !== undefined) {
      sets.push(`name = $${idx++}`);
      values.push(params.name.trim());
    }
    if (params.examType !== undefined) {
      sets.push(`exam_type = $${idx++}`);
      values.push(params.examType.trim());
    }
    if (params.startDate !== undefined) {
      sets.push(`start_date = $${idx++}::date`);
      values.push(params.startDate);
    }
    if (params.endDate !== undefined) {
      sets.push(`end_date = $${idx++}::date`);
      values.push(params.endDate);
    }

    if (sets.length > 0) {
      await client.query(
        `UPDATE public.exams SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND school_id = $2`,
        values
      );
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'exam.update',
      resourceType: 'exam',
      resourceId: ex.id,
      requestId: params.requestId,
      changes: { name: params.name, startDate: params.startDate, endDate: params.endDate },
    });

    const out = await client.query(`SELECT * FROM public.exams WHERE id = $1`, [ex.id]);
    return out.rows[0];
  });
}

export async function deleteDraftExam(params: {
  actor: AuthenticatedActor;
  examId: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'exams.manage');

  return withTransaction(async (client) => {
    const exRes = await client.query<{ id: string; is_published: boolean; status: string; name: string }>(
      `SELECT id, is_published, status, name FROM public.exams WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.examId, params.actor.schoolId]
    );
    const ex = exRes.rows[0];
    if (!ex) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Exam not found.', httpStatus: 404 });
    }
    if (ex.is_published || ex.status === 'published' || ex.status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Published or archived examinations cannot be deleted.',
        httpStatus: 409,
      });
    }

    await client.query(
      `DELETE FROM public.student_marks sm
       USING public.exam_subjects es
       WHERE sm.exam_subject_id = es.id AND es.exam_id = $1 AND sm.school_id = $2`,
      [ex.id, params.actor.schoolId]
    );
    await client.query(`DELETE FROM public.exam_subjects WHERE exam_id = $1 AND school_id = $2`, [ex.id, params.actor.schoolId]);
    await client.query(`DELETE FROM public.exams WHERE id = $1 AND school_id = $2`, [ex.id, params.actor.schoolId]);

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'exam.delete_draft',
      resourceType: 'exam',
      resourceId: ex.id,
      requestId: params.requestId,
      changes: { name: ex.name },
    });

    return { deleted: true, id: ex.id };
  });
}

export async function getExamSubjectMarksRoster(params: {
  actor: AuthenticatedActor;
  examSubjectId: string;
  sectionId?: string;
}) {
  await assertTeacherExamSubjectScope(
    params.actor,
    params.examSubjectId,
    params.sectionId ? [params.sectionId] : undefined
  );

  const esRes = await dbQuery<{
    id: string;
    exam_id: string;
    exam_name: string;
    exam_status: string;
    is_published: boolean;
    academic_session_id: string;
    class_offering_id: string;
    class_name: string;
    subject_id: string;
    subject_name: string;
    max_marks: number;
    pass_marks: number;
  }>(
    `SELECT es.id, es.exam_id, e.name AS exam_name, e.status AS exam_status, e.is_published, e.academic_session_id,
            es.class_offering_id, c.name AS class_name, es.subject_id, sub.name AS subject_name,
            es.max_marks, es.pass_marks
     FROM public.exam_subjects es
     JOIN public.exams e ON e.id = es.exam_id
     JOIN public.class_offerings co ON co.id = es.class_offering_id
     JOIN public.classes c ON c.id = co.class_id
     JOIN public.subjects sub ON sub.id = es.subject_id
     WHERE es.id = $1 AND es.school_id = $2
     LIMIT 1`,
    [params.examSubjectId, params.actor.schoolId]
  );

  const es = esRes.rows[0];
  if (!es) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Exam subject not found.', httpStatus: 404 });
  }

  const values: unknown[] = [params.actor.schoolId, es.academic_session_id, es.class_offering_id, es.id, es.subject_id];
  let teacherSectionFilter = '';
  let idx = 6;

  if (params.sectionId) {
    teacherSectionFilter += ` AND se.section_id = $${idx++}`;
    values.push(params.sectionId);
  }
  if (params.actor.activeRole === 'teacher' && params.actor.teacherId && !hasPermission(params.actor, 'exams.manage')) {
    const subParam = idx++;
    const teachParam = idx++;
    teacherSectionFilter += ` AND EXISTS (
      SELECT 1 FROM public.teacher_allocations ta
      WHERE ta.school_id = se.school_id
        AND ta.academic_session_id = se.academic_session_id
        AND ta.class_offering_id = se.class_offering_id
        AND ta.section_id = se.section_id
        AND (ta.subject_id = $${subParam} OR ta.assignment_type = 'class_teacher')
        AND ta.teacher_id = $${teachParam}
        AND ta.status = 'active'
    )`;
    values.push(es.subject_id, params.actor.teacherId);
  }

  const rosterRes = await dbQuery(
    `SELECT se.id AS enrollment_id, st.id AS student_id, st.admission_number,
            st.first_name, st.last_name, se.roll_number, sec.id AS section_id, sec.name AS section_name,
            sm.marks_obtained, COALESCE(sm.assessment_status, 'not_entered') AS assessment_status,
            COALESCE(sm.submission_state, 'draft') AS submission_state, sm.grade, sm.remarks
     FROM public.student_enrollments se
     JOIN public.students st ON st.id = se.student_id
     JOIN public.sections sec ON sec.id = se.section_id
     JOIN public.subjects sub ON sub.id = $5 AND sub.school_id = se.school_id
     LEFT JOIN public.class_subjects cs
       ON cs.school_id = se.school_id
      AND cs.class_offering_id = se.class_offering_id
      AND cs.subject_id = $5
     LEFT JOIN public.student_marks sm ON sm.exam_subject_id = $4 AND sm.enrollment_id = se.id AND sm.school_id = se.school_id
     WHERE se.school_id = $1
       AND se.academic_session_id = $2
       AND se.class_offering_id = $3
       AND se.status IN ('active', 'prepared', 'completed', 'retained', 'graduated')
       AND (
         COALESCE(cs.is_mandatory, NOT sub.is_optional) = true
         OR EXISTS (
           SELECT 1 FROM public.student_subjects ss
           WHERE ss.school_id = se.school_id
             AND ss.enrollment_id = se.id
             AND ss.subject_id = $5
         )
         OR sm.id IS NOT NULL
       )
       ${teacherSectionFilter}
     ORDER BY sec.name ASC, se.roll_number ASC NULLS LAST, st.first_name ASC`,
    values
  );

  return { examSubject: es, roster: rosterRes.rows };
}

export async function reviewExamSubmissions(params: {
  actor: AuthenticatedActor;
  examId: string;
  decision: 'reviewed' | 'correction_requested';
  reason?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'exams.manage');

  return withTransaction(async (client) => {
    const exRes = await client.query<{
      id: string;
      name: string;
      academic_session_id: string;
      status: string;
      is_published: boolean;
      session_status: string;
    }>(
      `SELECT e.id, e.name, e.academic_session_id, e.status, e.is_published,
              sess.status AS session_status
       FROM public.exams e
       JOIN public.academic_sessions sess ON sess.id = e.academic_session_id
       WHERE e.id = $1 AND e.school_id = $2
       FOR UPDATE OF e`,
      [params.examId, params.actor.schoolId]
    );
    const ex = exRes.rows[0];
    if (!ex) {
      throw new DomainError({
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: 'Exam not found.',
        httpStatus: 404,
      });
    }
    if (ex.is_published || ex.status === 'archived' || ex.session_status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Published or archived examinations cannot be sent back for review.',
        httpStatus: 409,
      });
    }

    if (params.decision === 'reviewed') {
      await client.query(
        `SELECT sm.id
         FROM public.student_marks sm
         JOIN public.exam_subjects es ON es.id = sm.exam_subject_id
         WHERE es.exam_id = $1 AND sm.school_id = $2
         ORDER BY sm.id FOR UPDATE OF sm`,
        [ex.id, params.actor.schoolId]
      );
      const readiness = await computeExamMatrixReadiness(client, {
        schoolId: params.actor.schoolId,
        examId: ex.id,
        academicSessionId: ex.academic_session_id,
      });
      const gapError = evaluateExamReadinessIssues(readiness, { requireReviewedState: false });
      if (gapError) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: `Cannot approve examination review until marks matrix is complete: ${gapError}`,
          httpStatus: 422,
        });
      }
    }

    const updExam = await client.query(
      `UPDATE public.exams
       SET status = $3, updated_at = now()
       WHERE id = $1 AND school_id = $2
       RETURNING *`,
      [ex.id, params.actor.schoolId, params.decision]
    );

    await client.query(
      `UPDATE public.student_marks sm
       SET submission_state = $3, updated_at = now()
       FROM public.exam_subjects es
       WHERE es.id = sm.exam_subject_id
         AND es.exam_id = $1
         AND sm.school_id = $2
         AND sm.submission_state IN ('draft', 'submitted', 'reviewed', 'correction_requested')`,
      [ex.id, params.actor.schoolId, params.decision]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: `exam.${params.decision}`,
      resourceType: 'exam',
      resourceId: ex.id,
      requestId: params.requestId,
      changes: {
        fromStatus: ex.status,
        toStatus: params.decision,
        reason: params.reason?.trim() || null,
      },
    });

    return updExam.rows[0];
  });
}

/**
 * Audited post-publication marks correction preserving prior immutable report_cards
 * versions while issuing a new versioned snapshot (`publish_version + 1`).
 */
export async function correctPublishedSubjectMarks(params: {
  actor: AuthenticatedActor;
  examSubjectId: string;
  enrollmentId: string;
  assessmentStatus: 'present' | 'absent' | 'exempt';
  marksObtained: number | null;
  reason: string;
  remarks?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'exams.manage');
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 5) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'A correction audit reason of at least 5 characters is required.',
      httpStatus: 422,
    });
  }

  return withTransaction(async (client) => {
    const esRes = await client.query<{
      id: string;
      exam_id: string;
      exam_name: string;
      class_offering_id: string;
      max_marks: number;
      pass_marks: number;
      publish_version: number;
      is_published: boolean;
      exam_status: string;
      session_status: string;
    }>(
      `SELECT es.id, es.exam_id, e.name AS exam_name, es.class_offering_id, es.max_marks, es.pass_marks,
              e.publish_version, e.is_published, e.status AS exam_status, sess.status AS session_status
       FROM public.exam_subjects es
       JOIN public.exams e ON e.id = es.exam_id
       JOIN public.academic_sessions sess ON sess.id = e.academic_session_id
       WHERE es.id = $1 AND es.school_id = $2
       FOR UPDATE OF e, es`,
      [params.examSubjectId, params.actor.schoolId]
    );
    const es = esRes.rows[0];
    if (!es) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Exam subject not found.', httpStatus: 404 });
    }
    if (!es.is_published || es.exam_status !== 'published') {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Post-publication correction applies only to already published examinations.',
        httpStatus: 409,
      });
    }
    if (es.session_status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Cannot correct marks inside an archived academic session.',
        httpStatus: 409,
      });
    }

    let cleanMarks: number | null = null;
    if (params.assessmentStatus === 'present') {
      if (
        params.marksObtained === null ||
        Number.isNaN(params.marksObtained) ||
        params.marksObtained < 0 ||
        params.marksObtained > es.max_marks
      ) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: `Corrected marks must be between 0 and ${es.max_marks}.`,
          httpStatus: 422,
        });
      }
      cleanMarks = params.marksObtained;
    }

    const oldMarkRes = await client.query<{
      id: string;
      marks_obtained: string | null;
      assessment_status: string;
      grade: string | null;
    }>(
      `SELECT id, marks_obtained::text, assessment_status, grade
       FROM public.student_marks
       WHERE school_id = $1 AND exam_subject_id = $2 AND enrollment_id = $3
       FOR UPDATE`,
      [params.actor.schoolId, es.id, params.enrollmentId]
    );
    const oldMark = oldMarkRes.rows[0];
    const newGrade = computeLetterGrade(cleanMarks, es.max_marks, params.assessmentStatus);

    await client.query(
      `INSERT INTO public.student_marks (
         school_id, exam_subject_id, enrollment_id, marks_obtained, assessment_status, submission_state, grade, remarks, entered_by
       ) VALUES ($1, $2, $3, $4, $5, 'published', $6, $7, $8)
       ON CONFLICT (school_id, exam_subject_id, enrollment_id) DO UPDATE SET
         marks_obtained = EXCLUDED.marks_obtained,
         assessment_status = EXCLUDED.assessment_status,
         submission_state = 'published',
         grade = EXCLUDED.grade,
         remarks = COALESCE(EXCLUDED.remarks, public.student_marks.remarks),
         entered_by = EXCLUDED.entered_by,
         version = public.student_marks.version + 1,
         updated_at = now()`,
      [
        params.actor.schoolId,
        es.id,
        params.enrollmentId,
        cleanMarks,
        params.assessmentStatus,
        newGrade,
        params.remarks ?? null,
        params.actor.userId,
      ]
    );

    const nextVersion = es.publish_version + 1;

    const studentMarksRes = await client.query<{
      enrollment_id: string;
      student_name: string;
      admission_number: string;
      class_name: string;
      section_name: string;
      subject_name: string;
      max_marks: number;
      pass_marks: number;
      marks_obtained: string | null;
      assessment_status: string;
      grade: string | null;
    }>(
      `SELECT sm.enrollment_id,
              (st.first_name || ' ' || st.last_name) AS student_name,
              st.admission_number,
              c.name AS class_name,
              sec.name AS section_name,
              sub.name AS subject_name,
              es.max_marks, es.pass_marks,
              sm.marks_obtained::text, sm.assessment_status, sm.grade
       FROM public.student_marks sm
       JOIN public.exam_subjects es ON es.id = sm.exam_subject_id
       JOIN public.subjects sub ON sub.id = es.subject_id
       JOIN public.student_enrollments se ON se.id = sm.enrollment_id
       JOIN public.students st ON st.id = se.student_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.sections sec ON sec.id = se.section_id
       WHERE es.exam_id = $1 AND sm.school_id = $2 AND sm.enrollment_id = $3
       ORDER BY sub.name ASC`,
      [es.exam_id, params.actor.schoolId, params.enrollmentId]
    );

    const first = studentMarksRes.rows[0];
    if (!first) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Student enrollment marks not found.', httpStatus: 404 });
    }

    const updatedSnapshot = buildReportCardSnapshot({
      examName: es.exam_name,
      publishVersion: nextVersion,
      studentName: first.student_name,
      admissionNumber: first.admission_number,
      className: first.class_name,
      sectionName: first.section_name,
      subjects: studentMarksRes.rows,
    });

    await client.query(
      `INSERT INTO public.report_cards (school_id, exam_id, enrollment_id, publish_version, snapshot_json, published_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [params.actor.schoolId, es.exam_id, params.enrollmentId, nextVersion, JSON.stringify(updatedSnapshot), params.actor.userId]
    );

    await client.query(
      `UPDATE public.exams SET publish_version = $3, updated_at = now() WHERE id = $1 AND school_id = $2`,
      [es.exam_id, params.actor.schoolId, nextVersion]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'marks.post_publication_correction',
      resourceType: 'student_marks',
      resourceId: oldMark?.id ?? `${es.id}:${params.enrollmentId}`,
      requestId: params.requestId,
      reason: trimmedReason,
      changes: {
        examId: es.exam_id,
        examSubjectId: es.id,
        enrollmentId: params.enrollmentId,
        previousStatus: oldMark?.assessment_status ?? null,
        previousMarks: oldMark?.marks_obtained ?? null,
        newStatus: params.assessmentStatus,
        newMarks: cleanMarks,
        publishVersion: nextVersion,
      },
    });

    await enqueueOutboxEvent(client, {
      schoolId: params.actor.schoolId,
      eventType: 'exam.published',
      eventKey: `exam.correction:${es.exam_id}:${params.enrollmentId}:v${nextVersion}`,
      payload: {
        examId: es.exam_id,
        enrollmentId: params.enrollmentId,
        publishVersion: nextVersion,
        correction: true,
      },
    });

    return {
      examId: es.exam_id,
      enrollmentId: params.enrollmentId,
      publishVersion: nextVersion,
      snapshot: updatedSnapshot,
    };
  });
}
