import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import { camelizeRows, dbQuery } from '../../db/pool';
import { DomainError } from '../../observability/http';
import { listScopedNotices } from '../communication/communication.service';

export interface TeacherSectionAttendanceStatus {
  sectionId: string;
  classOfferingId: string;
  className: string;
  streamName: string | null;
  sectionName: string;
  enrolledCount: number;
  markedTodayCount: number;
  isCompleted: boolean;
  isPending: boolean;
}

export async function getTeacherDashboardSummary(
  actor: AuthenticatedActor,
  academicSessionId?: string
) {
  if (actor.activeRole === 'student' || actor.activeRole === 'guardian') {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Teacher dashboard is restricted to faculty and administrators.',
      httpStatus: 403,
    });
  }

  const sessRes = await dbQuery<{
    id: string;
    name: string;
    status: string;
    is_default: boolean;
  }>(
    academicSessionId
      ? `SELECT id, name, status, is_default
         FROM public.academic_sessions
         WHERE school_id = $1 AND id = $2
         LIMIT 1`
      : `SELECT id, name, status, is_default
         FROM public.academic_sessions
         WHERE school_id = $1 AND is_default = true
         LIMIT 1`,
    academicSessionId ? [actor.schoolId, academicSessionId] : [actor.schoolId]
  );

  const session = sessRes.rows[0] || null;
  const schoolDateRes = await dbQuery<{ today: string; iso_dow: number }>(
    `SELECT timezone('Asia/Kolkata', now())::date::text AS today,
            EXTRACT(ISODOW FROM timezone('Asia/Kolkata', now()))::int AS iso_dow`
  );
  const schoolDate = schoolDateRes.rows[0]?.today || new Date().toISOString().slice(0, 10);
  const isoDow = schoolDateRes.rows[0]?.iso_dow ?? 1;

  if (!session || !actor.teacherId) {
    return {
      session,
      schoolDate,
      assignedClassesCount: 0,
      assignedStudentsCount: 0,
      attendancePendingSectionsCount: 0,
      allocations: [],
      sectionAttendanceToday: [] as TeacherSectionAttendanceStatus[],
      todayTimetableSlots: [],
      pendingExamSubjects: [],
      homeworkSummary: { totalCount: 0, recent: [] },
      recentNotices: (await listScopedNotices(actor)).slice(0, 5),
    };
  }

  const isHistoricalSession = session.status === 'archived' || session.status === 'closing';
  const cohortStatuses = isHistoricalSession
    ? ['active', 'completed', 'retained', 'graduated']
    : ['active', 'prepared'];

  const [
    allocRes,
    studentCountRes,
    sectionAttRes,
    timetableRes,
    pendingExamsRes,
    homeworkRes,
    notices,
  ] = await Promise.all([
    dbQuery(
      `SELECT ta.id,
              ta.assignment_type,
              ta.academic_session_id,
              ta.class_offering_id,
              ta.section_id,
              ta.subject_id,
              c.name AS class_name,
              c.display_order,
              st.name AS stream_name,
              sec.name AS section_name,
              sub.name AS subject_name,
              sub.code AS subject_code
       FROM public.teacher_allocations ta
       JOIN public.class_offerings co ON co.id = ta.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       LEFT JOIN public.streams st ON st.id = co.stream_id
       JOIN public.sections sec ON sec.id = ta.section_id
       LEFT JOIN public.subjects sub ON sub.id = ta.subject_id
       WHERE ta.school_id = $1
         AND ta.teacher_id = $2
         AND ta.academic_session_id = $3
         AND ta.status = 'active'
       ORDER BY c.display_order ASC, sec.name ASC, sub.name ASC NULLS FIRST`,
      [actor.schoolId, actor.teacherId, session.id]
    ),
    dbQuery<{ total_students: string | number }>(
      `SELECT count(DISTINCT se.student_id)::int AS total_students
       FROM public.student_enrollments se
       JOIN public.teacher_allocations ta
         ON ta.school_id = se.school_id
        AND ta.academic_session_id = se.academic_session_id
        AND ta.section_id = se.section_id
       WHERE ta.school_id = $1
         AND ta.teacher_id = $2
         AND ta.academic_session_id = $3
         AND ta.status = 'active'
         AND se.status = ANY($4::text[])`,
      [actor.schoolId, actor.teacherId, session.id, cohortStatuses]
    ),
    dbQuery<{
      section_id: string;
      class_offering_id: string;
      class_name: string;
      stream_name: string | null;
      section_name: string;
      enrolled_count: string | number;
      marked_today_count: string | number;
    }>(
      `WITH distinct_sections AS (
         SELECT DISTINCT ta.section_id, ta.class_offering_id
         FROM public.teacher_allocations ta
         WHERE ta.school_id = $1
           AND ta.teacher_id = $2
           AND ta.academic_session_id = $3
           AND ta.status = 'active'
       )
       SELECT ds.section_id,
              ds.class_offering_id,
              c.name AS class_name,
              st.name AS stream_name,
              sec.name AS section_name,
              count(DISTINCT se.id)::int AS enrolled_count,
              count(DISTINCT att.id)::int AS marked_today_count
       FROM distinct_sections ds
       JOIN public.sections sec ON sec.id = ds.section_id
       JOIN public.class_offerings co ON co.id = ds.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       LEFT JOIN public.streams st ON st.id = co.stream_id
       LEFT JOIN public.student_enrollments se
         ON se.school_id = $1
        AND se.academic_session_id = $3
        AND se.section_id = ds.section_id
        AND se.status = ANY($5::text[])
       LEFT JOIN public.attendance att
         ON att.school_id = se.school_id
        AND att.enrollment_id = se.id
        AND att.attendance_date = $4::date
       GROUP BY ds.section_id, ds.class_offering_id, c.name, c.display_order, st.name, sec.name
       ORDER BY c.display_order ASC, sec.name ASC`,
      [actor.schoolId, actor.teacherId, session.id, schoolDate, cohortStatuses]
    ),
    dbQuery(
      `SELECT ts.id,
              ts.day_of_week,
              sp.name AS period_name,
              sp.start_time::text,
              sp.end_time::text,
              c.name AS class_name,
              sec.name AS section_name,
              sub.name AS subject_name,
              ts.room_label
       FROM public.timetable_slots ts
       JOIN public.school_periods sp ON sp.id = ts.period_id
       JOIN public.sections sec ON sec.id = ts.section_id
       JOIN public.class_offerings co ON co.id = sec.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       LEFT JOIN public.subjects sub ON sub.id = ts.subject_id
       WHERE ts.school_id = $1
         AND ts.teacher_id = $2
         AND ts.academic_session_id = $3
         AND ts.day_of_week = $4
         AND ts.status = 'active'
       ORDER BY sp.period_order ASC`,
      [actor.schoolId, actor.teacherId, session.id, isoDow]
    ),
    dbQuery(
      `SELECT DISTINCT ON (es.id)
              es.id AS exam_subject_id,
              e.id AS exam_id,
              e.name AS exam_name,
              e.status AS exam_status,
              c.name AS class_name,
              sub.name AS subject_name,
              count(DISTINCT se.id)::int AS target_students_count,
              count(DISTINCT se.id) FILTER (
                WHERE sm.id IS NULL
                   OR sm.assessment_status = 'not_entered'
                   OR sm.submission_state IN ('draft', 'correction_requested')
              )::int AS pending_marks_count
       FROM public.exams e
       JOIN public.exam_subjects es ON es.exam_id = e.id AND es.school_id = e.school_id
       JOIN public.class_offerings co ON co.id = es.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.subjects sub ON sub.id = es.subject_id
       LEFT JOIN public.class_subjects cs
         ON cs.school_id = es.school_id
        AND cs.class_offering_id = es.class_offering_id
        AND cs.subject_id = es.subject_id
       JOIN public.teacher_allocations ta
         ON ta.school_id = e.school_id
        AND ta.teacher_id = $2
        AND ta.academic_session_id = e.academic_session_id
        AND ta.class_offering_id = es.class_offering_id
        AND ta.status = 'active'
        AND (ta.assignment_type = 'class_teacher' OR ta.subject_id = es.subject_id)
       LEFT JOIN public.student_enrollments se
         ON se.school_id = e.school_id
        AND se.academic_session_id = e.academic_session_id
        AND se.class_offering_id = es.class_offering_id
        AND se.section_id = ta.section_id
        AND se.status = ANY($4::text[])
        AND (
          COALESCE(cs.is_mandatory, NOT sub.is_optional) = true
          OR EXISTS (
            SELECT 1 FROM public.student_subjects ss
            WHERE ss.school_id = se.school_id
              AND ss.enrollment_id = se.id
              AND ss.subject_id = es.subject_id
          )
        )
       LEFT JOIN public.student_marks sm
         ON sm.school_id = e.school_id
        AND sm.exam_subject_id = es.id
        AND sm.enrollment_id = se.id
       WHERE e.school_id = $1
         AND e.academic_session_id = $3
         AND e.is_published = false
         AND e.status NOT IN ('reviewed', 'archived')
       GROUP BY es.id, e.id, e.name, e.status, c.name, c.display_order, sub.name
       HAVING count(DISTINCT se.id) FILTER (
         WHERE sm.id IS NULL
            OR sm.assessment_status = 'not_entered'
            OR sm.submission_state IN ('draft', 'correction_requested')
       ) > 0
       ORDER BY es.id, c.display_order ASC, sub.name ASC`,
      [actor.schoolId, actor.teacherId, session.id, cohortStatuses]
    ),
    dbQuery(
      `SELECT h.id,
              h.title,
              h.due_date::text,
              sub.name AS subject_name,
              c.name AS class_name,
              sec.name AS section_name,
              count(hs.id)::int AS submission_count
       FROM public.homework h
       JOIN public.subjects sub ON sub.id = h.subject_id
       JOIN public.sections sec ON sec.id = h.section_id
       JOIN public.class_offerings co ON co.id = sec.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       LEFT JOIN public.homework_submissions hs
         ON hs.homework_id = h.id AND hs.school_id = h.school_id
       WHERE h.school_id = $1
         AND h.teacher_id = $2
         AND h.academic_session_id = $3
         AND h.status = 'published'
       GROUP BY h.id, h.title, h.due_date, h.created_at, sub.name, c.name, sec.name
       ORDER BY h.due_date DESC, h.created_at DESC
       LIMIT 10`,
      [actor.schoolId, actor.teacherId, session.id]
    ),
    listScopedNotices(actor),
  ]);

  const sectionAttendanceToday: TeacherSectionAttendanceStatus[] = sectionAttRes.rows.map((r) => {
    const enrolledCount = Number(r.enrolled_count || 0);
    const markedTodayCount = Number(r.marked_today_count || 0);
    return {
      sectionId: r.section_id,
      classOfferingId: r.class_offering_id,
      className: r.class_name,
      streamName: r.stream_name,
      sectionName: r.section_name,
      enrolledCount,
      markedTodayCount,
      isCompleted: enrolledCount > 0 && markedTodayCount >= enrolledCount,
      isPending: enrolledCount > 0 && markedTodayCount === 0,
    };
  });

  const homeworkRows = camelizeRows(homeworkRes.rows as Record<string, unknown>[]);

  return {
    session: session
      ? {
          id: session.id,
          name: session.name,
          status: session.status,
          isDefault: session.is_default,
        }
      : null,
    schoolDate,
    assignedClassesCount: sectionAttendanceToday.length,
    assignedStudentsCount: Number(studentCountRes.rows[0]?.total_students || 0),
    attendancePendingSectionsCount: sectionAttendanceToday.filter((s) => s.isPending).length,
    allocations: camelizeRows(allocRes.rows as Record<string, unknown>[]),
    sectionAttendanceToday,
    todayTimetableSlots: camelizeRows(timetableRes.rows as Record<string, unknown>[]),
    pendingExamSubjects: camelizeRows(pendingExamsRes.rows as Record<string, unknown>[]),
    homeworkSummary: {
      totalCount: homeworkRows.length,
      recent: homeworkRows.slice(0, 5),
    },
    recentNotices: camelizeRows(notices as Record<string, unknown>[]).slice(0, 5),
  };
}
