import bcrypt from 'bcrypt';
import type { FastifyInstance } from 'fastify';
import { db, users, teachers, students } from '@sdicusasa/database';
import { eq, ilike } from 'drizzle-orm';
import type { LoginInput, ChangePasswordInput } from '@sdicusasa/shared';
import { UnauthorizedError, NotFoundError, BadRequestError } from '../../lib/http-errors';

export class AuthService {
  static async login(input: LoginInput, fastify: FastifyInstance) {
    const rawIdentifier = input.email.trim();

    // 1. Attempt to find user by email
    let user = await db.query.users.findFirst({
      where: ilike(users.email, rawIdentifier),
    });

    // 2. If not found by email, attempt lookup by Teacher Employee Code (e.g. EMP001 / EMP2026001)
    if (!user) {
      const teacher = await db.query.teachers.findFirst({
        where: ilike(teachers.employeeCode, rawIdentifier),
      });

      if (teacher && teacher.userId) {
        user = await db.query.users.findFirst({
          where: eq(users.id, teacher.userId),
        });
      }
    }

    // 3. If not found by teacher code, attempt lookup by Student Admission Number (e.g. ADM20260001)
    if (!user) {
      const student = await db.query.students.findFirst({
        where: ilike(students.admissionNumber, rawIdentifier),
      });

      if (student && student.userId) {
        user = await db.query.users.findFirst({
          where: eq(users.id, student.userId),
        });
      }
    }

    // 4. If identifier is ADMIN001 or admin alias, resolve to admin user account
    if (!user && (rawIdentifier.toUpperCase() === 'ADMIN001' || rawIdentifier.toLowerCase() === 'admin')) {
      user = await db.query.users.findFirst({
        where: eq(users.role, 'admin'),
      });
    }

    if (!user) {
      throw new UnauthorizedError('Invalid login credentials.');
    }

    // 4. Check if account is inactive or suspended
    if (user.status === 'inactive' || user.status === 'suspended') {
      throw new UnauthorizedError('Your portal account has been deactivated. Please contact the school administration.');
    }

    // 5. Compare password hash
    const isMatch = await bcrypt.compare(input.password, user.passwordHash);
    if (!isMatch) {
      throw new UnauthorizedError('Invalid login credentials.');
    }

    // Update last login timestamp
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));

    // Retrieve associated profile ID if teacher or student
    let profileId: string | null = null;
    let profileName: string | null = null;

    if (user.role === 'teacher') {
      const teacher = await db.query.teachers.findFirst({
        where: eq(teachers.userId, user.id),
      });
      if (teacher) {
        profileId = teacher.id;
        profileName = `${teacher.firstName} ${teacher.lastName}`.trim();
      }
    } else if (user.role === 'student') {
      const student = await db.query.students.findFirst({
        where: eq(students.userId, user.id),
      });
      if (student) {
        profileId = student.id;
        profileName = `${student.firstName} ${student.lastName}`.trim();
      }
    }

    // Generate JWT token
    const token = fastify.jwt.sign({
      userId: user.id,
      email: user.email,
      role: user.role,
    });

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        profileId,
        profileName: profileName || user.email.split('@')[0],
      },
    };
  }

  static async getMe(userId: string) {
    const user = await db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: {
        id: true,
        email: true,
        role: true,
        status: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new NotFoundError('User not found');
    }

    let profile = null;
    if (user.role === 'teacher') {
      profile = await db.query.teachers.findFirst({
        where: eq(teachers.userId, user.id),
        with: {
          allocations: {
            with: {
              class: true,
              subject: true,
            },
          },
        },
      });
    } else if (user.role === 'student') {
      profile = await db.query.students.findFirst({
        where: eq(students.userId, user.id),
        with: {
          class: true,
          academicSession: true,
        },
      });
    }

    return {
      user,
      profile,
    };
  }

  static async changePassword(userId: string, input: ChangePasswordInput) {
    const user = await db.query.users.findFirst({
      where: eq(users.id, userId),
    });

    if (!user) {
      throw new NotFoundError('User not found');
    }

    const isMatch = await bcrypt.compare(input.currentPassword, user.passwordHash);
    if (!isMatch) {
      throw new BadRequestError('Current password is incorrect');
    }

    const newHash = await bcrypt.hash(input.newPassword, 10);
    await db.update(users).set({ passwordHash: newHash, updatedAt: new Date() }).where(eq(users.id, userId));

    return { success: true };
  }
}
