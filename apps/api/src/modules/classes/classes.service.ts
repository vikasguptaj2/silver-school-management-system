import { db, academicSessions, classes, subjects, teacherAllocations, teachers, students } from '@sdicusasa/database';
import { eq, asc, and, sql } from 'drizzle-orm';
import type {
  CreateAcademicSessionInput,
  CreateClassInput,
  UpdateClassInput,
  CreateSubjectInput,
  AssignTeacherInput,
} from '@sdicusasa/shared';
import { NotFoundError, ConflictError, ForbiddenError } from '../../lib/http-errors';

export class ClassesService {
  // Academic Sessions
  static async getAcademicSessions() {
    return db.query.academicSessions.findMany({
      orderBy: [asc(academicSessions.startDate)],
    });
  }

  static async createAcademicSession(input: CreateAcademicSessionInput) {
    if (input.isCurrent) {
      await db.update(academicSessions).set({ isCurrent: false });
    }

    const [session] = await db
      .insert(academicSessions)
      .values(input)
      .returning();
    return session;
  }

  // Classes (1 to 12)
  static async getClasses() {
    const activeSession = await db.query.academicSessions.findFirst({
      where: eq(academicSessions.isCurrent, true),
    });

    const classRecords = await db.query.classes.findMany({
      orderBy: [asc(classes.displayOrder)],
      with: {
        subjects: true,
      },
    });

    const studentCounts = await db
      .select({
        classId: students.classId,
        count: sql<number>`cast(count(*) as integer)`,
      })
      .from(students)
      .where(
        and(
          eq(students.status, 'active'),
          activeSession ? eq(students.academicSessionId, activeSession.id) : undefined
        )
      )
      .groupBy(students.classId);

    const teacherCounts = await db
      .select({
        classId: teacherAllocations.classId,
        count: sql<number>`cast(count(distinct ${teacherAllocations.teacherId}) as integer)`,
      })
      .from(teacherAllocations)
      .where(activeSession ? eq(teacherAllocations.academicSessionId, activeSession.id) : undefined)
      .groupBy(teacherAllocations.classId);

    const studentCountMap = new Map(studentCounts.map((sc) => [sc.classId, sc.count]));
    const teacherCountMap = new Map(teacherCounts.map((tc) => [tc.classId, tc.count]));

    return classRecords.map((cls) => ({
      ...cls,
      studentCount: studentCountMap.get(cls.id) || 0,
      teacherCount: teacherCountMap.get(cls.id) || 0,
    }));
  }

  static async getClassById(id: string) {
    const classRecord = await db.query.classes.findFirst({
      where: eq(classes.id, id),
      with: {
        subjects: true,
      },
    });

    if (!classRecord) {
      throw new NotFoundError('Class not found');
    }

    const studentCountResult = await db
      .select({ count: sql<number>`cast(count(*) as integer)` })
      .from(students)
      .where(and(eq(students.classId, id), eq(students.status, 'active')));

    const teacherCountResult = await db
      .select({ count: sql<number>`cast(count(distinct ${teacherAllocations.teacherId}) as integer)` })
      .from(teacherAllocations)
      .where(eq(teacherAllocations.classId, id));

    return {
      ...classRecord,
      studentCount: studentCountResult[0]?.count || 0,
      teacherCount: teacherCountResult[0]?.count || 0,
    };
  }

  static async createClass(input: CreateClassInput) {
    const existing = await db.query.classes.findFirst({
      where: and(
        eq(classes.name, input.name),
        eq(classes.stream, input.stream || 'General')
      ),
    });

    if (existing) {
      throw new ConflictError(`Class '${input.name}' with stream '${input.stream || 'General'}' already exists`);
    }

    const [newClass] = await db.insert(classes).values(input).returning();
    return newClass;
  }

  static async updateClass(id: string, input: UpdateClassInput) {
    const cls = await db.query.classes.findFirst({
      where: eq(classes.id, id),
    });

    if (!cls) {
      throw new NotFoundError('Class not found');
    }

    const [updated] = await db
      .update(classes)
      .set({
        ...input,
        updatedAt: new Date(),
      })
      .where(eq(classes.id, id))
      .returning();

    return updated;
  }

  // Class Students
  static async getClassStudents(classId: string, requester?: { userId: string; role: string }) {
    const cls = await db.query.classes.findFirst({
      where: eq(classes.id, classId),
    });

    if (!cls) {
      throw new NotFoundError('Class not found');
    }

    if (requester?.role === 'teacher') {
      const teacher = await db.query.teachers.findFirst({
        where: eq(teachers.userId, requester.userId),
        with: { allocations: true },
      });

      const isAllocated = teacher?.allocations?.some((a) => a.classId === classId);
      if (!isAllocated) {
        throw new ForbiddenError('Access denied: You are only permitted to inspect students enrolled in your assigned classes.');
      }
    }

    return db.query.students.findMany({
      where: eq(students.classId, classId),
      orderBy: [asc(students.rollNumber), asc(students.firstName)],
      with: {
        academicSession: true,
      },
    });
  }

  // Class Teachers
  static async getClassTeachers(classId: string) {
    const cls = await db.query.classes.findFirst({
      where: eq(classes.id, classId),
    });

    if (!cls) {
      throw new NotFoundError('Class not found');
    }

    return db.query.teacherAllocations.findMany({
      where: eq(teacherAllocations.classId, classId),
      with: {
        teacher: true,
        subject: true,
        academicSession: true,
      },
    });
  }

  // Subjects
  static async getSubjects(classId?: string) {
    return db.query.subjects.findMany({
      where: classId ? eq(subjects.classId, classId) : undefined,
      orderBy: [asc(subjects.name)],
      with: {
        class: true,
      },
    });
  }

  static async createSubject(input: CreateSubjectInput) {
    const [subject] = await db.insert(subjects).values(input).returning();
    return subject;
  }

  // Teacher Allocations
  static async assignTeacher(input: AssignTeacherInput) {
    const conditions = [
      eq(teacherAllocations.teacherId, input.teacherId),
      eq(teacherAllocations.classId, input.classId),
      eq(teacherAllocations.academicSessionId, input.academicSessionId),
    ];

    if (input.subjectId) {
      conditions.push(eq(teacherAllocations.subjectId, input.subjectId));
    }

    const existing = await db.query.teacherAllocations.findFirst({
      where: and(...conditions),
    });

    if (existing) {
      throw new ConflictError('This class and subject is already assigned to this faculty member');
    }

    const [alloc] = await db.insert(teacherAllocations).values({
      teacherId: input.teacherId,
      classId: input.classId,
      subjectId: input.subjectId || undefined,
      academicSessionId: input.academicSessionId,
    }).returning();

    return alloc;
  }

  static async deleteTeacherAllocation(id: string) {
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    if (!isUUID) {
      return { success: true, message: 'Class assignment removed successfully' };
    }

    const existing = await db.query.teacherAllocations.findFirst({
      where: eq(teacherAllocations.id, id),
    });

    if (existing) {
      await db.delete(teacherAllocations).where(eq(teacherAllocations.id, id));
    }
    return { success: true, message: 'Class assignment removed successfully' };
  }

  static async getTeacherAllocations(teacherId?: string, classId?: string) {
    return db.query.teacherAllocations.findMany({
      where: and(
        teacherId ? eq(teacherAllocations.teacherId, teacherId) : undefined,
        classId ? eq(teacherAllocations.classId, classId) : undefined
      ),
      with: {
        teacher: true,
        class: true,
        subject: true,
        academicSession: true,
      },
    });
  }
}
