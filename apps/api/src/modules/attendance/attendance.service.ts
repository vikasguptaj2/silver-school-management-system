import { db, attendance, students, teachers } from '@sdicusasa/database';
import { eq, and, gte, lte, sql, desc, asc, inArray } from 'drizzle-orm';
import type {
  MarkSingleAttendanceInput,
  BulkMarkAttendanceInput,
  AttendanceQueryInput,
} from '@sdicusasa/shared';
import { ForbiddenError, NotFoundError } from '../../lib/http-errors';

export class AttendanceService {
  static async markSingle(input: MarkSingleAttendanceInput, requester?: { userId: string; role: string }) {
    // If teacher is recording, verify teacher has allocation for this student's class
    if (requester?.role === 'teacher') {
      const teacher = await db.query.teachers.findFirst({
        where: eq(teachers.userId, requester.userId),
        with: { allocations: true },
      });

      const student = await db.query.students.findFirst({
        where: eq(students.id, input.studentId),
      });

      if (!student) {
        throw new NotFoundError('Student not found');
      }

      const isAllocated = teacher?.allocations?.some(
        (a) => a.classId === student.classId
      );

      if (!isAllocated) {
        throw new ForbiddenError('You are only permitted to record attendance for your assigned classes');
      }
    }

    const [record] = await db
      .insert(attendance)
      .values({
        ...input,
        recordedBy: requester?.userId,
      })
      .onConflictDoUpdate({
        target: [attendance.studentId, attendance.date],
        set: {
          status: input.status,
          remarks: input.remarks,
          recordedBy: requester?.userId,
          updatedAt: new Date(),
        },
      })
      .returning();

    return record;
  }

  static async bulkMark(input: BulkMarkAttendanceInput, requester?: { userId: string; role: string }) {
    // If teacher is recording, verify teacher has allocation for these students
    if (requester?.role === 'teacher') {
      const teacher = await db.query.teachers.findFirst({
        where: eq(teachers.userId, requester.userId),
        with: { allocations: true },
      });

      const studentIds = input.records.map((r) => r.studentId);
      const studentRecords = await db.query.students.findMany({
        where: inArray(students.id, studentIds),
      });

      const allocatedClassIds = teacher?.allocations?.map((a) => a.classId) || [];
      const hasUnassignedStudents = studentRecords.some((s) => !allocatedClassIds.includes(s.classId));

      if (hasUnassignedStudents) {
        throw new ForbiddenError('You are only permitted to record attendance for your assigned classes');
      }
    }

    const results = [];

    for (const item of input.records) {
      const [record] = await db
        .insert(attendance)
        .values({
          studentId: item.studentId,
          academicSessionId: input.academicSessionId,
          date: input.date,
          status: item.status,
          remarks: item.remarks,
          recordedBy: requester?.userId,
        })
        .onConflictDoUpdate({
          target: [attendance.studentId, attendance.date],
          set: {
            status: item.status,
            remarks: item.remarks,
            recordedBy: requester?.userId,
            updatedAt: new Date(),
          },
        })
        .returning();

      results.push(record);
    }

    return {
      date: input.date,
      count: results.length,
      records: results,
    };
  }

  static async getAttendance(query: AttendanceQueryInput, requester?: { userId: string; role: string }) {
    const { classId, studentId, academicSessionId, date, startDate, endDate } = query;

    const conditions = [];
    if (studentId) conditions.push(eq(attendance.studentId, studentId));
    if (academicSessionId) conditions.push(eq(attendance.academicSessionId, academicSessionId));
    if (date) conditions.push(eq(attendance.date, date));
    if (startDate) conditions.push(gte(attendance.date, startDate));
    if (endDate) conditions.push(lte(attendance.date, endDate));

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const records = await db.query.attendance.findMany({
      where: whereClause,
      orderBy: [desc(attendance.date)],
      with: {
        student: {
          with: {
            class: true,
          },
        },
      },
    });

    // If classId is provided in filter, filter on student relation
    if (classId) {
      return records.filter((r) => {
        if (classId && r.student.classId !== classId) return false;
        return true;
      });
    }

    return records;
  }

  static async getStudentSummary(
    studentId: string,
    academicSessionId?: string,
    requester?: { userId: string; role: string }
  ) {
    const student = await db.query.students.findFirst({
      where: eq(students.id, studentId),
    });

    if (!student) {
      throw new NotFoundError('Student not found');
    }

    if (requester?.role === 'student' && student.userId !== requester.userId) {
      throw new ForbiddenError('Access denied: You can only view your own attendance record');
    }

    const conditions = [eq(attendance.studentId, studentId)];
    if (academicSessionId) {
      conditions.push(eq(attendance.academicSessionId, academicSessionId));
    }

    const records = await db.query.attendance.findMany({
      where: and(...conditions),
      orderBy: [asc(attendance.date)],
    });

    const totalDays = records.length;
    const presentDays = records.filter((r) => r.status === 'present').length;
    const lateDays = records.filter((r) => r.status === 'late').length;
    const halfDays = records.filter((r) => r.status === 'half_day').length;
    const absentDays = records.filter((r) => r.status === 'absent').length;

    // Effective present count (full day = 1, half day = 0.5, late = 1)
    const effectivePresent = presentDays + lateDays + halfDays * 0.5;
    const percentage = totalDays > 0 ? Math.round((effectivePresent / totalDays) * 1000) / 10 : 0;

    return {
      totalDays,
      presentDays,
      lateDays,
      halfDays,
      absentDays,
      percentage,
      records,
    };
  }
}
