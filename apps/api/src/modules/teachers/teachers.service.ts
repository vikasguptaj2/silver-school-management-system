import { db, teachers, users } from '@sdicusasa/database';
import { eq, and, ilike, or, count, desc } from 'drizzle-orm';
import bcrypt from 'bcrypt';
import type { CreateTeacherInput, UpdateTeacherInput, TeacherQueryInput } from '@sdicusasa/shared';
import { NotFoundError, ConflictError } from '../../lib/http-errors';

export class TeachersService {
  static async getTeachers(query: TeacherQueryInput, requester?: { userId: string; role: string }) {
    const { page = 1, limit = 50, search, status } = query;
    const offset = (page - 1) * limit;

    const conditions = [];
    if (status) conditions.push(eq(teachers.status, status));

    if (search) {
      conditions.push(
        or(
          ilike(teachers.firstName, `%${search}%`),
          ilike(teachers.lastName, `%${search}%`),
          ilike(teachers.employeeCode, `%${search}%`),
          ilike(teachers.specialization, `%${search}%`)
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalRecord] = await db
      .select({ count: count() })
      .from(teachers)
      .where(whereClause);

    const total = Number(totalRecord?.count || 0);

    const data = await db.query.teachers.findMany({
      where: whereClause,
      limit,
      offset,
      orderBy: [desc(teachers.createdAt)],
      with: {
        user: {
          columns: {
            id: true,
            email: true,
            status: true,
          },
        },
        allocations: {
          with: {
            class: true,
            subject: true,
          },
        },
      },
    });

    const isAdmin = requester?.role === 'admin';

    // Sanitize output: Redact private phone numbers, home addresses, and personal DOB for public/non-admin requests
    const sanitizedData = data.map((t) => {
      if (isAdmin) return t;

      return {
        id: t.id,
        employeeCode: t.employeeCode,
        firstName: t.firstName,
        middleName: t.middleName,
        lastName: t.lastName,
        gender: t.gender,
        qualification: t.qualification,
        specialization: t.specialization,
        experienceYears: t.experienceYears,
        profilePhotoUrl: t.profilePhotoUrl,
        status: t.status,
        allocations: t.allocations,
      };
    });

    return { data: sanitizedData, total, page, limit };
  }

  static async getTeacherById(id: string, requester?: { userId: string; role: string }) {
    const teacher = await db.query.teachers.findFirst({
      where: eq(teachers.id, id),
      with: {
        user: {
          columns: {
            id: true,
            email: true,
            status: true,
          },
        },
        allocations: {
          with: {
            class: true,
            subject: true,
            academicSession: true,
          },
        },
      },
    });

    if (!teacher) {
      throw new NotFoundError('Faculty member not found');
    }

    const isAdmin = requester?.role === 'admin';
    const isSelf = requester && teacher.userId === requester.userId;

    if (isAdmin || isSelf) {
      return teacher;
    }

    // Public sanitized faculty profile
    return {
      id: teacher.id,
      employeeCode: teacher.employeeCode,
      firstName: teacher.firstName,
      middleName: teacher.middleName,
      lastName: teacher.lastName,
      gender: teacher.gender,
      qualification: teacher.qualification,
      specialization: teacher.specialization,
      experienceYears: teacher.experienceYears,
      profilePhotoUrl: teacher.profilePhotoUrl,
      status: teacher.status,
      allocations: teacher.allocations,
    };
  }

  static async createTeacher(input: CreateTeacherInput) {
    const existing = await db.query.teachers.findFirst({
      where: eq(teachers.employeeCode, input.employeeCode.toUpperCase()),
    });

    if (existing) {
      throw new ConflictError(`Employee code ${input.employeeCode} is already registered to another faculty member`);
    }

    let linkedUserId: string | undefined = undefined;

    // Create linked user login account
    if (input.email) {
      const existingUser = await db.query.users.findFirst({
        where: eq(users.email, input.email.toLowerCase()),
      });

      if (existingUser) {
        throw new ConflictError(`A user with email ${input.email} already exists in the system`);
      }

      const passwordHash = await bcrypt.hash(input.password || 'Teacher@12345', 10);
      const [newUser] = await db
        .insert(users)
        .values({
          email: input.email.toLowerCase(),
          passwordHash,
          role: 'teacher',
          status: 'active',
        })
        .returning();

      linkedUserId = newUser.id;
    }

    const { email, password, ...teacherData } = input;

    const [newTeacher] = await db
      .insert(teachers)
      .values({
        ...teacherData,
        employeeCode: input.employeeCode.toUpperCase(),
        userId: linkedUserId,
        status: 'active',
      })
      .returning();

    return this.getTeacherById(newTeacher.id);
  }

  static async updateTeacher(id: string, input: UpdateTeacherInput) {
    const existing = await db.query.teachers.findFirst({
      where: eq(teachers.id, id),
    });

    if (!existing) {
      throw new NotFoundError('Faculty member not found');
    }

    // If updating linked user email
    if (input.email && existing.userId) {
      const existingUser = await db.query.users.findFirst({
        where: eq(users.email, input.email.toLowerCase()),
      });

      if (existingUser && existingUser.id !== existing.userId) {
        throw new ConflictError(`Email ${input.email} is already in use by another account`);
      }

      await db
        .update(users)
        .set({ email: input.email.toLowerCase(), updatedAt: new Date() })
        .where(eq(users.id, existing.userId));
    }

    const { email, password, ...teacherData } = input;

    await db
      .update(teachers)
      .set({
        ...teacherData,
        updatedAt: new Date(),
      })
      .where(eq(teachers.id, id));

    if (teacherData.status && existing.userId) {
      await db
        .update(users)
        .set({
          status: teacherData.status === 'active' ? 'active' : 'suspended',
          updatedAt: new Date(),
        })
        .where(eq(users.id, existing.userId));
    }

    return this.getTeacherById(id);
  }

  static async deleteTeacher(id: string) {
    const existing = await db.query.teachers.findFirst({
      where: eq(teachers.id, id),
    });

    if (!existing) {
      throw new NotFoundError('Faculty member not found');
    }

    // Soft delete / deactivation
    const newStatus = existing.status === 'active' ? 'inactive' : 'active';

    await db
      .update(teachers)
      .set({ status: newStatus, updatedAt: new Date() })
      .where(eq(teachers.id, id));

    if (existing.userId) {
      await db
        .update(users)
        .set({ status: newStatus === 'active' ? 'active' : 'suspended', updatedAt: new Date() })
        .where(eq(users.id, existing.userId));
    }

    return {
      success: true,
      message: `Faculty record ${newStatus === 'inactive' ? 'deactivated' : 'reactivated'} successfully`,
    };
  }

  static async setPassword(id: string, newPassword: string) {
    const teacher = await db.query.teachers.findFirst({
      where: eq(teachers.id, id),
    });

    if (!teacher) {
      throw new NotFoundError('Faculty member not found');
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);

    if (teacher.userId) {
      await db
        .update(users)
        .set({ passwordHash, updatedAt: new Date() })
        .where(eq(users.id, teacher.userId));
    } else {
      // Create user login account for this teacher
      const email = `${teacher.employeeCode.toLowerCase()}@sdicusasa.edu.in`;
      const [newUser] = await db
        .insert(users)
        .values({
          email,
          passwordHash,
          role: 'teacher',
          status: teacher.status === 'active' ? 'active' : 'suspended',
        })
        .returning();

      await db
        .update(teachers)
        .set({ userId: newUser.id, updatedAt: new Date() })
        .where(eq(teachers.id, id));
    }

    return { success: true, message: `Password for ${teacher.firstName} ${teacher.lastName} updated successfully` };
  }
}
