import { db, feeCategories, feeStructures, studentFees, feePayments, students, classes, academicSessions, users } from '@sdicusasa/database';
import { eq, and, or, desc, asc, sql, inArray } from 'drizzle-orm';
import {
  ACADEMIC_MONTHS,
  cleanMonthName,
  getCalendarYearForAcademicMonth,
  formatAcademicMonth,
  getAcademicMonthsForSession,
} from '@sdicusasa/shared';
import type {
  CreateFeeCategoryInput,
  CreateFeeStructureInput,
  UpdateFeeStructureInput,
  MarkFeePaidInput,
  FeeQueryInput,
} from '@sdicusasa/shared';
import { NotFoundError, BadRequestError, UnauthorizedError, ForbiddenError } from '../../lib/http-errors';

export class FeesService {
  // 1. Fee Statistics (Expected Collection, Paid, Due, Collection Rate)
  static async getStats(month?: string, classId?: string) {
    const activeSession = await db.query.academicSessions.findFirst({
      where: eq(academicSessions.isCurrent, true),
    });

    const sessionName = activeSession?.name || '2026-27';
    const conditions = [];
    if (activeSession) {
      conditions.push(eq(studentFees.academicSessionId, activeSession.id));
    }
    if (month && month !== 'All' && month !== 'all') {
      const parsedMonth = cleanMonthName(month);
      if (parsedMonth) {
        // Matches both canonical month (e.g. "January") and full label (e.g. "January 2027")
        conditions.push(or(eq(studentFees.month, parsedMonth), eq(studentFees.month, month)));
      } else {
        conditions.push(eq(studentFees.month, month));
      }
    }
    if (classId) {
      conditions.push(eq(studentFees.classId, classId));
    }

    const baseWhere = conditions.length > 0 ? and(...conditions) : undefined;

    // Total Expected
    const totalExpectedRes = await db
      .select({ sum: sql<string>`coalesce(sum(cast(${studentFees.amountDue} as numeric)), 0)` })
      .from(studentFees)
      .where(baseWhere);

    // Total Paid
    const paidRes = await db
      .select({
        sum: sql<string>`coalesce(sum(cast(${studentFees.amountPaid} as numeric)), 0)`,
        count: sql<number>`cast(count(*) as integer)`,
      })
      .from(studentFees)
      .where(and(baseWhere, eq(studentFees.status, 'paid')));

    // Total Due
    const dueRes = await db
      .select({
        sum: sql<string>`coalesce(sum(cast(${studentFees.amountDue} as numeric)), 0)`,
        count: sql<number>`cast(count(*) as integer)`,
      })
      .from(studentFees)
      .where(and(baseWhere, or(eq(studentFees.status, 'due'), eq(studentFees.status, 'unpaid'))));

    const totalExpected = parseFloat(totalExpectedRes[0]?.sum || '0');
    const totalPaid = parseFloat(paidRes[0]?.sum || '0');
    const totalDue = Math.max(0, totalExpected - totalPaid);
    const collectionRate = totalExpected > 0 ? ((totalPaid / totalExpected) * 100).toFixed(1) : '0.0';

    const rawMonth = month && month !== 'all' ? month : 'August';
    const cleanMonth = cleanMonthName(rawMonth) || 'August';
    const resolvedYear = getCalendarYearForAcademicMonth(sessionName, cleanMonth);
    const resolvedMonthLabel = `${cleanMonth} ${resolvedYear}`;

    return {
      academicSessionName: sessionName,
      currentMonth: cleanMonth,
      currentMonthLabel: resolvedMonthLabel,
      currentYear: resolvedYear,
      expectedCollection: totalExpected,
      totalPaid,
      totalDue,
      collectionRate: parseFloat(collectionRate),
      paidCount: paidRes[0]?.count || 0,
      dueCount: dueRes[0]?.count || 0,
    };
  }

  // 2. Paginated & Filtered Monthly Fees List
  static async getMonthlyFees(query: FeeQueryInput) {
    const { page = 1, limit = 50, classId, month, status, search } = query;
    const offset = (page - 1) * limit;

    const activeSession = await db.query.academicSessions.findFirst({
      where: eq(academicSessions.isCurrent, true),
    });

    const feeConditions = [];
    if (activeSession) {
      feeConditions.push(eq(studentFees.academicSessionId, activeSession.id));
    }
    if (classId) {
      feeConditions.push(eq(studentFees.classId, classId));
    }
    if (month && month !== 'All' && month !== 'all') {
      const parsedMonth = cleanMonthName(month);
      if (parsedMonth) {
        feeConditions.push(or(eq(studentFees.month, parsedMonth), eq(studentFees.month, month)));
      } else {
        feeConditions.push(eq(studentFees.month, month));
      }
    }
    if (status && status !== 'all') {
      if (status === 'due' || status === 'unpaid') {
        feeConditions.push(or(eq(studentFees.status, 'due'), eq(studentFees.status, 'unpaid')));
      } else {
        feeConditions.push(eq(studentFees.status, status));
      }
    }

    const whereClause = feeConditions.length > 0 ? and(...feeConditions) : undefined;

    const records = await db.query.studentFees.findMany({
      where: whereClause,
      limit: limit * 2, // load batch to allow search filter
      orderBy: [asc(studentFees.dueDate), asc(studentFees.month)],
      with: {
        student: {
          with: {
            class: true,
          },
        },
      },
    });

    let filtered = records;
    if (search) {
      const q = search.toLowerCase();
      filtered = records.filter((r) => {
        const s = r.student;
        if (!s) return false;
        return (
          s.firstName.toLowerCase().includes(q) ||
          s.lastName.toLowerCase().includes(q) ||
          s.admissionNumber.toLowerCase().includes(q)
        );
      });
    }

    const total = filtered.length;
    const paginated = filtered.slice(offset, offset + limit);

    const sessionName = activeSession?.name || '2026-27';
    const items = paginated.map((r) => {
      const cleanMonth = cleanMonthName(r.month) || r.month;
      const year = getCalendarYearForAcademicMonth(sessionName, cleanMonth);
      const monthLabel = `${cleanMonth} ${year}`;

      return {
        id: r.id,
        studentId: r.studentId,
        studentName: `${r.student?.firstName} ${r.student?.lastName}`,
        admissionNumber: r.student?.admissionNumber,
        rollNumber: r.student?.rollNumber,
        className: r.student?.class?.name || '--',
        classId: r.classId,
        month: r.month,
        monthLabel,
        year,
        requiredFee: parseFloat(r.amountDue),
        amountPaid: parseFloat(r.amountPaid),
        paymentDate: r.paymentDate,
        paymentMode: r.paymentMode,
        paymentReference: r.paymentReference,
        receiptNumber: r.receiptNumber,
        status: r.status === 'paid' ? 'paid' : 'due',
        recordedBy: 'Administrator',
        dueDate: r.dueDate,
        updatedAt: r.updatedAt,
      };
    });

    return {
      items,
      total,
      page,
      limit,
    };
  }

  // 3. Mark Monthly Fee as Paid (Direct Admin Authority)
  static async markPaid(input: MarkFeePaidInput, adminUserId?: string) {
    let adminUser = null;
    if (adminUserId) {
      adminUser = await db.query.users.findFirst({
        where: or(eq(users.id, adminUserId), eq(users.email, adminUserId)),
      });
    }
    if (!adminUser) {
      adminUser = await db.query.users.findFirst({
        where: eq(users.role, 'admin'),
      });
    }

    if (!adminUser || adminUser.role !== 'admin') {
      throw new ForbiddenError('Only School Administrators are authorized to record fee payments.');
    }

    const studentFee = await db.query.studentFees.findFirst({
      where: eq(studentFees.id, input.studentFeeId),
      with: {
        student: {
          with: {
            class: true,
          },
        },
      },
    });

    if (!studentFee) {
      throw new NotFoundError('Monthly fee record not found.');
    }

    if (studentFee.status === 'paid') {
      throw new BadRequestError('This monthly fee is already marked as Paid.');
    }

    // Resolve academic session and calendar year for receipt number
    const feeSession = await db.query.academicSessions.findFirst({
      where: eq(academicSessions.id, studentFee.academicSessionId),
    });
    const sessionName = feeSession?.name || '2026-27';
    const cleanMonth = cleanMonthName(studentFee.month) || studentFee.month;
    const paymentYear = input.paymentDate
      ? new Date(input.paymentDate).getFullYear()
      : getCalendarYearForAcademicMonth(sessionName, cleanMonth);

    // Generate unique receipt number
    const timestamp = Date.now().toString().slice(-6);
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    const receiptNumber = `REC-${paymentYear}-${timestamp}${randomSuffix}`;

    // Execute in transaction
    await db.transaction(async (tx) => {
      // Record payment transaction
      await tx.insert(feePayments).values({
        studentFeeId: studentFee.id,
        receiptNumber,
        amountPaid: studentFee.amountDue,
        paymentDate: input.paymentDate || new Date().toISOString().split('T')[0],
        paymentMode: input.paymentMode || 'cash',
        transactionReference: input.transactionReference || null,
        remarks: input.remarks || 'Monthly Fee Payment Confirmed by Administration',
        receivedBy: adminUser.id,
      });

      // Update student fee directly to PAID
      await tx
        .update(studentFees)
        .set({
          status: 'paid',
          amountPaid: studentFee.amountDue, // Full payment rule
          paymentDate: input.paymentDate || new Date().toISOString().split('T')[0],
          paymentMode: input.paymentMode || 'cash',
          paymentReference: input.transactionReference || null,
          receiptNumber,
          remarks: input.remarks || 'Confirmed by Admin',
          updatedAt: new Date(),
        })
        .where(eq(studentFees.id, studentFee.id));
    });

    return {
      success: true,
      message: `${studentFee.month} monthly fee marked as Paid for ${studentFee.student?.firstName} ${studentFee.student?.lastName}.`,
      receiptNumber,
    };
  }

  // 4. Revert / Correct a Payment
  static async revertPayment(studentFeeId: string, reason?: string, adminUserId?: string) {
    if (!adminUserId) {
      throw new UnauthorizedError('Authentication required.');
    }

    const adminUser = await db.query.users.findFirst({
      where: eq(users.id, adminUserId),
    });

    if (!adminUser || adminUser.role !== 'admin') {
      throw new ForbiddenError('Only School Administrators are authorized to revert payments.');
    }

    const studentFee = await db.query.studentFees.findFirst({
      where: eq(studentFees.id, studentFeeId),
    });

    if (!studentFee) {
      throw new NotFoundError('Monthly fee record not found.');
    }

    await db.transaction(async (tx) => {
      await tx.delete(feePayments).where(eq(feePayments.studentFeeId, studentFeeId));

      await tx
        .update(studentFees)
        .set({
          status: 'due',
          amountPaid: '0.00',
          paymentDate: null,
          paymentMode: null,
          paymentReference: null,
          receiptNumber: null,
          remarks: reason ? `Payment Reversal: ${reason}` : 'Payment reversed by administrator',
          updatedAt: new Date(),
        })
        .where(eq(studentFees.id, studentFeeId));
    });

    return {
      success: true,
      message: 'Payment reversed. Monthly fee is now marked as Due.',
    };
  }

  // 5. Annual Matrix (12 Months per Student with Compact Due / Paid)
  static async getMonthlyMatrix(query: { classId?: string; search?: string }) {
    const activeSession = await db.query.academicSessions.findFirst({
      where: eq(academicSessions.isCurrent, true),
    });

    const studentConditions = [eq(students.status, 'active')];
    if (query.classId) {
      studentConditions.push(eq(students.classId, query.classId));
    }

    const allStudents = await db.query.students.findMany({
      where: and(...studentConditions),
      orderBy: [asc(students.rollNumber), asc(students.firstName)],
      with: {
        class: true,
      },
    });

    let filteredStudents = allStudents;
    if (query.search) {
      const q = query.search.toLowerCase();
      filteredStudents = allStudents.filter(
        (s) =>
          s.firstName.toLowerCase().includes(q) ||
          s.lastName.toLowerCase().includes(q) ||
          s.admissionNumber.toLowerCase().includes(q)
      );
    }

    const feeConditions = [];
    if (activeSession) {
      feeConditions.push(eq(studentFees.academicSessionId, activeSession.id));
    }

    const allStudentFees = await db.query.studentFees.findMany({
      where: feeConditions.length > 0 ? and(...feeConditions) : undefined,
    });

    const sessionName = activeSession?.name || '2026-27';
    const academicMonths = getAcademicMonthsForSession(sessionName);

    return filteredStudents.map((stu) => {
      const stuFees = allStudentFees.filter((f) => f.studentId === stu.id);

      let totalDue = 0;
      let totalPaid = 0;

      const months = academicMonths.map((mObj) => {
        const matching = stuFees.find(
          (f) =>
            f.month === mObj.month ||
            f.month === mObj.label ||
            cleanMonthName(f.month) === mObj.month
        );
        const status: 'paid' | 'due' = matching?.status === 'paid' ? 'paid' : 'due';
        const requiredFee = matching ? parseFloat(matching.amountDue) : 0;
        const amountReceived = matching ? parseFloat(matching.amountPaid) : 0;

        totalDue += requiredFee;
        totalPaid += amountReceived;

        return {
          month: mObj.month,
          year: mObj.year,
          label: mObj.label,
          monthLabel: mObj.label,
          feeId: matching?.id || null,
          requiredFee,
          status,
          paymentDate: matching?.paymentDate || null,
          receiptNumber: matching?.receiptNumber || null,
        };
      });

      return {
        student: {
          id: stu.id,
          admissionNumber: stu.admissionNumber,
          rollNumber: stu.rollNumber,
          firstName: stu.firstName,
          lastName: stu.lastName,
          className: stu.class?.name || '--',
        },
        months,
        totalDue,
        totalPaid,
        outstanding: Math.max(0, totalDue - totalPaid),
      };
    });
  }

  // 6. Individual Student 12-Month Ledger
  static async getStudentLedger(studentId: string, requester?: { userId: string; role: string }) {
    const student = await db.query.students.findFirst({
      where: eq(students.id, studentId),
      with: {
        class: true,
      },
    });

    if (!student) {
      throw new NotFoundError('Student not found.');
    }

    // Role-based IDOR enforcement:
    // Only administrators or the student themselves are authorized to inspect fee ledgers.
    if (requester) {
      if (requester.role === 'student' && student.userId !== requester.userId) {
        throw new ForbiddenError('Access denied: You are only permitted to inspect your own fee ledger.');
      } else if (requester.role !== 'admin' && requester.role !== 'student') {
        throw new ForbiddenError('Access denied: Unauthorized to view student fee ledger.');
      }
    }

    const activeSession = await db.query.academicSessions.findFirst({
      where: eq(academicSessions.isCurrent, true),
    });
    const sessionName = activeSession?.name || '2026-27';
    const academicMonths = getAcademicMonthsForSession(sessionName);

    const fees = await db.query.studentFees.findMany({
      where: eq(studentFees.studentId, studentId),
      orderBy: [asc(studentFees.dueDate)],
    });

    let totalDue = 0;
    let totalPaid = 0;

    const formattedMonths = academicMonths.map((mObj) => {
      const found = fees.find(
        (f) =>
          f.month === mObj.month ||
          f.month === mObj.label ||
          cleanMonthName(f.month) === mObj.month
      );
      const status: 'paid' | 'due' = found?.status === 'paid' ? 'paid' : 'due';
      const requiredFee = found ? parseFloat(found.amountDue) : 0;
      const amountReceived = found ? parseFloat(found.amountPaid) : 0;

      totalDue += requiredFee;
      totalPaid += amountReceived;

      return {
        month: mObj.month,
        year: mObj.year,
        label: mObj.label,
        monthLabel: mObj.label,
        feeId: found?.id || null,
        requiredFee,
        amountReceived,
        status,
        dueDate: found?.dueDate || null,
        paymentDate: found?.paymentDate || null,
        paymentMode: found?.paymentMode || null,
        paymentReference: found?.paymentReference || null,
        receiptNumber: found?.receiptNumber || null,
        recordedBy: 'Administrator',
      };
    });

    return {
      student: {
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        admissionNumber: student.admissionNumber,
        rollNumber: student.rollNumber,
        className: student.class?.name || '--',
        fatherName: student.fatherName,
        contactPhone: student.contactPhone || student.fatherPhone,
      },
      summary: {
        totalDue,
        totalPaid,
        outstanding: Math.max(0, totalDue - totalPaid),
      },
      sessionName,
      months: formattedMonths,
    };
  }

  // 7. Class Collection Breakdown
  static async getClassSummary(month?: string) {
    const activeSession = await db.query.academicSessions.findFirst({
      where: eq(academicSessions.isCurrent, true),
    });

    const allClasses = await db.query.classes.findMany({
      orderBy: [asc(classes.displayOrder)],
    });

    const conditions = [];
    if (activeSession) conditions.push(eq(studentFees.academicSessionId, activeSession.id));
    if (month && month !== 'All' && month !== 'all') {
      const parsedMonth = cleanMonthName(month);
      if (parsedMonth) {
        conditions.push(or(eq(studentFees.month, parsedMonth), eq(studentFees.month, month)));
      } else {
        conditions.push(eq(studentFees.month, month));
      }
    }

    const fees = await db.query.studentFees.findMany({
      where: conditions.length > 0 ? and(...conditions) : undefined,
    });

    return allClasses.map((cls) => {
      const classFees = fees.filter((f) => f.classId === cls.id);
      const expected = classFees.reduce((sum, f) => sum + parseFloat(f.amountDue), 0);
      const paid = classFees.reduce((sum, f) => sum + parseFloat(f.amountPaid), 0);
      const due = Math.max(0, expected - paid);
      const paidCount = classFees.filter((f) => f.status === 'paid').length;
      const dueCount = classFees.filter((f) => f.status !== 'paid').length;

      return {
        classId: cls.id,
        className: cls.name,
        expected,
        paid,
        due,
        paidCount,
        dueCount,
        collectionRate: expected > 0 ? ((paid / expected) * 100).toFixed(1) : '0.0',
      };
    });
  }

  // 8. Structures (Class Tariffs)
  static async getStructures(sessionId?: string, classId?: string) {
    return db.query.feeStructures.findMany({
      where: and(
        sessionId ? eq(feeStructures.academicSessionId, sessionId) : undefined,
        classId ? eq(feeStructures.classId, classId) : undefined
      ),
      orderBy: [asc(feeStructures.amount)],
      with: {
        category: true,
        class: true,
        academicSession: true,
      },
    });
  }

  static async createStructure(input: CreateFeeStructureInput) {
    const [struct] = await db
      .insert(feeStructures)
      .values({
        ...input,
        amount: input.amount.toString(),
      })
      .returning();
    return struct;
  }

  static async updateStructure(id: string, input: UpdateFeeStructureInput) {
    const updateData: any = { updatedAt: new Date() };
    if (input.amount !== undefined) updateData.amount = input.amount.toString();
    if (input.dueDate !== undefined) updateData.dueDate = input.dueDate;

    const [struct] = await db
      .update(feeStructures)
      .set(updateData)
      .where(eq(feeStructures.id, id))
      .returning();

    return struct;
  }

  // 9. Categories
  static async getCategories() {
    return db.query.feeCategories.findMany({
      orderBy: [desc(feeCategories.createdAt)],
    });
  }

  static async createCategory(input: CreateFeeCategoryInput) {
    const [cat] = await db.insert(feeCategories).values(input).returning();
    return cat;
  }
}
