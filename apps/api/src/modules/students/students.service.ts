import { db, students, users, teachers, classes, academicSessions, studentFees, feeStructures } from '@sdicusasa/database';
import { eq, and, ilike, or, sql, count, desc, inArray } from 'drizzle-orm';
import bcrypt from 'bcrypt';
import type { CreateStudentInput, UpdateStudentInput, StudentQueryInput } from '@sdicusasa/shared';
import { getAcademicMonthsForSession } from '@sdicusasa/shared';
import { NotFoundError, ConflictError, ForbiddenError, BadRequestError } from '../../lib/http-errors';

export class StudentsService {
  static async getStudents(query: StudentQueryInput, requester?: { userId: string; role: string }) {
    const { page = 1, limit = 20, search, classId, academicSessionId, status } = query;
    const offset = (page - 1) * limit;

    const conditions = [];

    // Role-based scope enforcement for Teachers
    if (requester?.role === 'teacher') {
      const teacherRecord = await db.query.teachers.findFirst({
        where: eq(teachers.userId, requester.userId),
        with: { allocations: true },
      });

      if (!teacherRecord || !teacherRecord.allocations || teacherRecord.allocations.length === 0) {
        // Teacher has no assigned classes yet
        return { data: [], total: 0, page, limit };
      }

      const allocatedClassIds = Array.from(new Set(teacherRecord.allocations.map((a) => a.classId)));

      if (classId && !allocatedClassIds.includes(classId)) {
        return { data: [], total: 0, page, limit };
      }

      // Restrict query to allocated classes
      conditions.push(inArray(students.classId, allocatedClassIds));
    }

    if (classId) conditions.push(eq(students.classId, classId));
    if (academicSessionId) conditions.push(eq(students.academicSessionId, academicSessionId));
    if (status) conditions.push(eq(students.status, status));

    if (search) {
      conditions.push(
        or(
          ilike(students.firstName, `%${search}%`),
          ilike(students.lastName, `%${search}%`),
          ilike(students.admissionNumber, `%${search}%`),
          ilike(students.rollNumber, `%${search}%`)
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalRecord] = await db
      .select({ count: count() })
      .from(students)
      .where(whereClause);

    const total = Number(totalRecord?.count || 0);

    const data = await db.query.students.findMany({
      where: whereClause,
      limit,
      offset,
      orderBy: [desc(students.createdAt)],
      with: {
        class: true,
        academicSession: true,
        user: {
          columns: {
            id: true,
            email: true,
            status: true,
          },
        },
      },
    });

    return { data, total, page, limit };
  }

  static async getStudentById(id: string, requester?: { userId: string; role: string }) {
    const student = await db.query.students.findFirst({
      where: eq(students.id, id),
      with: {
        class: true,
        academicSession: true,
        user: {
          columns: {
            id: true,
            email: true,
            status: true,
          },
        },
        attendanceRecords: {
          limit: 30,
          orderBy: [desc(students.createdAt)],
        },
        studentFees: {
          with: {
            structure: {
              with: {
                category: true,
              },
            },
            payments: true,
          },
        },
        marks: {
          with: {
            examSubject: {
              with: {
                exam: true,
                subject: true,
              },
            },
          },
        },
      },
    });

    if (!student) {
      throw new NotFoundError('Student not found');
    }

    // Role-based security check:
    // 1. Student can only view their own record
    if (requester?.role === 'student' && student.userId !== requester.userId) {
      throw new ForbiddenError('Access denied: You are only permitted to view your own student record');
    }

    // 2. Teacher can only view students in their assigned classes
    if (requester?.role === 'teacher') {
      const teacher = await db.query.teachers.findFirst({
        where: eq(teachers.userId, requester.userId),
        with: { allocations: true },
      });

      const isAllocated = teacher?.allocations?.some((a) => a.classId === student.classId);
      if (!isAllocated) {
        throw new ForbiddenError('Access denied: You are only permitted to view students in your assigned classes.');
      }
    }

    return student;
  }

  static async createStudent(input: CreateStudentInput) {
    const admissionNo = input.admissionNumber.trim().toUpperCase();

    // 1. Validate that the class exists and is active
    const classRecord = await db.query.classes.findFirst({
      where: eq(classes.id, input.classId),
    });
    if (!classRecord) {
      throw new BadRequestError('Selected class does not exist.');
    }
    if (classRecord.status !== 'active') {
      throw new BadRequestError(`Selected class (${classRecord.name}) is currently inactive.`);
    }

    // 2. Resolve and validate active academic session
    let sessionId = input.academicSessionId;
    if (!sessionId) {
      const activeSession = await db.query.academicSessions.findFirst({
        where: eq(academicSessions.isCurrent, true),
      });
      sessionId = activeSession?.id;
    }
    if (!sessionId) {
      throw new BadRequestError('No active academic session found. Please configure an active academic session before registering students.');
    }

    const sessionRecord = await db.query.academicSessions.findFirst({
      where: eq(academicSessions.id, sessionId),
    });
    if (!sessionRecord) {
      throw new BadRequestError('Selected academic session does not exist.');
    }

    // 3. Atomic execution: user account, student record, and monthly fee generation
    const createdStudentId = await db.transaction(async (tx) => {
      // Check duplicate admission number
      const existing = await tx.query.students.findFirst({
        where: eq(students.admissionNumber, admissionNo),
      });
      if (existing) {
        throw new ConflictError(`Admission number ${admissionNo} is already registered to another student.`);
      }

      let linkedUserId: string | undefined = undefined;

      // Create user account if email and password provided
      if (input.email && input.password) {
        const existingUser = await tx.query.users.findFirst({
          where: eq(users.email, input.email),
        });
        if (existingUser) {
          throw new ConflictError(`User account with email ${input.email} already exists`);
        }

        const passwordHash = await bcrypt.hash(input.password, 10);
        const [newUser] = await tx
          .insert(users)
          .values({
            email: input.email,
            passwordHash,
            role: 'student',
            status: 'active',
          })
          .returning();

        linkedUserId = newUser.id;
      }

      const { email, password, academicSessionId, ...studentData } = input;

      const [newStudent] = await tx
        .insert(students)
        .values({
          ...studentData,
          admissionNumber: admissionNo,
          academicSessionId: sessionId,
          userId: linkedUserId,
        })
        .returning();

      // Generate monthly fee records for this student
      const struct = await tx.query.feeStructures.findFirst({
        where: and(
          eq(feeStructures.classId, input.classId),
          eq(feeStructures.academicSessionId, sessionId)
        ),
      });

      if (struct) {
        const sessionMonths = getAcademicMonthsForSession(sessionRecord.name || '2026-27');

        for (const mObj of sessionMonths) {
          const calculatedDueDate = `${mObj.year}-${String(mObj.monthIndex).padStart(2, '0')}-10`;
          await tx
            .insert(studentFees)
            .values({
              studentId: newStudent.id,
              classId: input.classId,
              academicSessionId: sessionId,
              feeStructureId: struct.id,
              month: mObj.month,
              amountDue: struct.amount,
              amountPaid: '0.00',
              status: 'unpaid',
              dueDate: calculatedDueDate,
            })
            .onConflictDoNothing();
        }
      }

      return newStudent.id;
    });

    return this.getStudentById(createdStudentId);
  }

  static async updateStudent(id: string, input: UpdateStudentInput) {
    const existing = await db.query.students.findFirst({
      where: eq(students.id, id),
    });

    if (!existing) {
      throw new NotFoundError('Student not found');
    }

    const { email, password, ...studentData } = input;

    await db
      .update(students)
      .set({
        ...studentData,
        updatedAt: new Date(),
      })
      .where(eq(students.id, id));

    if (studentData.status && existing.userId) {
      await db
        .update(users)
        .set({
          status: studentData.status === 'active' ? 'active' : 'suspended',
          updatedAt: new Date(),
        })
        .where(eq(users.id, existing.userId));
    }

    return this.getStudentById(id);
  }

  static async deleteStudent(id: string) {
    const existing = await db.query.students.findFirst({
      where: eq(students.id, id),
    });

    if (!existing) {
      throw new NotFoundError('Student not found');
    }

    const newStatus = existing.status === 'active' ? 'inactive' : 'active';

    // Soft deactivate/reactivate student
    await db
      .update(students)
      .set({ status: newStatus, updatedAt: new Date() })
      .where(eq(students.id, id));

    if (existing.userId) {
      await db
        .update(users)
        .set({ status: newStatus === 'active' ? 'active' : 'suspended', updatedAt: new Date() })
        .where(eq(users.id, existing.userId));
    }

    return {
      success: true,
      message: `Student account ${newStatus === 'inactive' ? 'deactivated' : 'reactivated'} successfully`,
    };
  }

  static async setPassword(id: string, newPassword: string) {
    const student = await db.query.students.findFirst({
      where: eq(students.id, id),
    });

    if (!student) {
      throw new NotFoundError('Student not found');
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);

    if (student.userId) {
      await db
        .update(users)
        .set({ passwordHash, updatedAt: new Date() })
        .where(eq(users.id, student.userId));
    } else {
      // Create user login account for this student
      const email = `${student.admissionNumber.toLowerCase()}@sdicusasa.edu.in`;
      const [newUser] = await db
        .insert(users)
        .values({
          email,
          passwordHash,
          role: 'student',
          status: student.status === 'active' ? 'active' : 'suspended',
        })
        .returning();

      await db
        .update(students)
        .set({ userId: newUser.id, updatedAt: new Date() })
        .where(eq(students.id, id));
    }

    return { success: true, message: `Password for ${student.firstName} ${student.lastName} updated successfully` };
  }
}
