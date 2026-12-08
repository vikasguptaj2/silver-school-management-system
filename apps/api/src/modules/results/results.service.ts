import { db, exams, examSubjects, studentMarks, students, teachers, subjects } from '@sdicusasa/database';
import { eq, and, desc, inArray } from 'drizzle-orm';
import type {
  CreateExamInput,
  UpdateExamInput,
  CreateExamSubjectInput,
  SubmitSubjectMarksInput,
  ReportCardQueryInput,
} from '@sdicusasa/shared';
import { NotFoundError, ForbiddenError } from '../../lib/http-errors';

export class ResultsService {
  // Exams
  static async getExams(academicSessionId?: string) {
    return db.query.exams.findMany({
      where: academicSessionId ? eq(exams.academicSessionId, academicSessionId) : undefined,
      orderBy: [desc(exams.startDate)],
      with: {
        academicSession: true,
        subjects: {
          with: {
            class: true,
            subject: true,
          },
        },
      },
    });
  }

  static async createExam(input: CreateExamInput) {
    const [exam] = await db.insert(exams).values(input).returning();

    // Auto-map school subjects for this new exam
    const allSubjects = await db.query.subjects.findMany();
    for (const sub of allSubjects) {
      await db.insert(examSubjects).values({
        examId: exam.id,
        classId: sub.classId,
        subjectId: sub.id,
        maxMarks: 100,
        passMarks: 33,
      }).onConflictDoNothing();
    }

    return exam;
  }

  static async updateExam(id: string, input: UpdateExamInput) {
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    if (!isUUID) {
      throw new NotFoundError('Exam not found');
    }

    const [updated] = await db
      .update(exams)
      .set({
        ...input,
        updatedAt: new Date(),
      })
      .where(eq(exams.id, id))
      .returning();

    if (!updated) {
      throw new NotFoundError('Exam not found');
    }

    return updated;
  }

  static async deleteExam(id: string) {
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    if (!isUUID) {
      return { success: true, message: 'Exam deleted successfully' };
    }
    await db.delete(exams).where(eq(exams.id, id));
    return { success: true, message: 'Exam schedule deleted successfully' };
  }

  // Exam Subjects
  static async getExamSubjects(
    examId?: string,
    classId?: string,
    requester?: { userId: string; role: string }
  ) {
    // If examId is provided, ensure subjects exist for this exam
    if (examId) {
      const countExisting = await db.query.examSubjects.findFirst({
        where: eq(examSubjects.examId, examId),
      });

      if (!countExisting) {
        const allSubjects = await db.query.subjects.findMany();
        for (const sub of allSubjects) {
          await db.insert(examSubjects).values({
            examId,
            classId: sub.classId,
            subjectId: sub.id,
            maxMarks: 100,
            passMarks: 33,
          }).onConflictDoNothing();
        }
      }
    }

    let allocatedClassIds: string[] | undefined = undefined;
    let allocatedSubjectIds: string[] | undefined = undefined;

    if (requester?.role === 'teacher') {
      const teacher = await db.query.teachers.findFirst({
        where: eq(teachers.userId, requester.userId),
        with: { allocations: true },
      });

      if (!teacher || !teacher.allocations || teacher.allocations.length === 0) {
        return [];
      }

      allocatedClassIds = Array.from(new Set(teacher.allocations.map((a) => a.classId)));
      allocatedSubjectIds = Array.from(
        new Set(teacher.allocations.map((a) => a.subjectId).filter(Boolean) as string[])
      );
    }

    const conditions = [];
    if (examId) conditions.push(eq(examSubjects.examId, examId));
    if (classId) conditions.push(eq(examSubjects.classId, classId));
    if (allocatedClassIds && allocatedClassIds.length > 0) {
      conditions.push(inArray(examSubjects.classId, allocatedClassIds));
    }
    if (allocatedSubjectIds && allocatedSubjectIds.length > 0) {
      conditions.push(inArray(examSubjects.subjectId, allocatedSubjectIds));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    return db.query.examSubjects.findMany({
      where: whereClause,
      with: {
        exam: true,
        class: true,
        subject: true,
        marks: {
          with: {
            student: true,
          },
        },
      },
    });
  }

  static async createExamSubject(input: CreateExamSubjectInput) {
    const [examSub] = await db.insert(examSubjects).values(input).returning();
    return examSub;
  }

  // Submit Marks
  static async submitMarks(input: SubmitSubjectMarksInput, requester?: { userId: string; role: string }) {
    // If teacher is recording, verify teacher has allocation for this exam subject's class and subject
    if (requester?.role === 'teacher') {
      const teacher = await db.query.teachers.findFirst({
        where: eq(teachers.userId, requester.userId),
        with: { allocations: true },
      });

      const examSub = await db.query.examSubjects.findFirst({
        where: eq(examSubjects.id, input.examSubjectId),
      });

      if (!examSub) {
        throw new NotFoundError('Exam subject not found');
      }

      const isAllocated = teacher?.allocations?.some(
        (a) =>
          a.classId === examSub.classId &&
          (!a.subjectId || a.subjectId === examSub.subjectId)
      );

      if (!isAllocated) {
        throw new ForbiddenError('You are only authorized to enter marks for your assigned classes and subjects');
      }
    }

    const results = [];

    for (const record of input.records) {
      const [saved] = await db
        .insert(studentMarks)
        .values({
          examSubjectId: input.examSubjectId,
          studentId: record.studentId,
          marksObtained: record.marksObtained.toString(),
          grade: record.grade || this.calculateGrade(record.marksObtained),
          remarks: record.remarks,
          enteredBy: requester?.userId,
        })
        .onConflictDoUpdate({
          target: [studentMarks.examSubjectId, studentMarks.studentId],
          set: {
            marksObtained: record.marksObtained.toString(),
            grade: record.grade || this.calculateGrade(record.marksObtained),
            remarks: record.remarks,
            enteredBy: requester?.userId,
            updatedAt: new Date(),
          },
        })
        .returning();

      results.push(saved);
    }

    return results;
  }

  // Calculate UP Board / CBSE Style Grades
  private static calculateGrade(marks: number, maxMarks = 100): string {
    const percentage = (marks / maxMarks) * 100;
    if (percentage >= 91) return 'A1';
    if (percentage >= 81) return 'A2';
    if (percentage >= 71) return 'B1';
    if (percentage >= 61) return 'B2';
    if (percentage >= 51) return 'C1';
    if (percentage >= 41) return 'C2';
    if (percentage >= 33) return 'D';
    return 'E';
  }

  // Generate Student Report Card
  static async getStudentReportCard(
    query: ReportCardQueryInput,
    requester?: { userId: string; role: string }
  ) {
    const student = await db.query.students.findFirst({
      where: eq(students.id, query.studentId),
      with: {
        class: true,
        academicSession: true,
      },
    });

    if (!student) {
      throw new NotFoundError('Student not found');
    }

    if (requester?.role === 'student' && student.userId !== requester.userId) {
      throw new ForbiddenError('Access denied: You can only view your own report card');
    }

    const marksRecords = await db.query.studentMarks.findMany({
      where: eq(studentMarks.studentId, query.studentId),
      with: {
        examSubject: {
          with: {
            exam: true,
            subject: true,
          },
        },
      },
    });

    const filtered = query.examId
      ? marksRecords.filter((m) => m.examSubject.examId === query.examId)
      : marksRecords;

    let totalMaxMarks = 0;
    let totalObtained = 0;

    const subjectsData = filtered.map((m) => {
      const obtained = parseFloat(m.marksObtained);
      const max = m.examSubject.maxMarks;
      totalMaxMarks += max;
      totalObtained += obtained;

      return {
        subjectName: m.examSubject.subject.name,
        subjectCode: m.examSubject.subject.code,
        examName: m.examSubject.exam.name,
        maxMarks: max,
        passMarks: m.examSubject.passMarks,
        marksObtained: obtained,
        grade: m.grade,
        remarks: m.remarks,
      };
    });

    const overallPercentage =
      totalMaxMarks > 0 ? Math.round((totalObtained / totalMaxMarks) * 1000) / 10 : 0;

    return {
      student,
      subjects: subjectsData,
      summary: {
        totalMaxMarks,
        totalObtained,
        percentage: overallPercentage,
        overallGrade: this.calculateGrade(overallPercentage, 100),
        result: overallPercentage >= 33 ? 'Passed' : 'Needs Reassessment',
      },
    };
  }
}
