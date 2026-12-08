import { db, admissions } from '@sdicusasa/database';
import { eq, and, ilike, or, count, desc } from 'drizzle-orm';
import type { PublicAdmissionInquiryInput, UpdateAdmissionStatusInput } from '@sdicusasa/shared';
import { NotFoundError } from '../../lib/http-errors';
import { EmailService } from '../../integrations/email/email.service';

export class AdmissionsService {
  static async submitInquiry(input: PublicAdmissionInquiryInput) {
    const year = new Date().getFullYear();
    const [totalRecord] = await db.select({ count: count() }).from(admissions);
    const seq = (Number(totalRecord?.count || 0) + 1).toString().padStart(6, '0');
    const applicationNumber = `ADM-${year}-${seq}`;

    const { documents, ...scalarData } = input;
    const documentsJson = JSON.stringify(documents || []);

    const [created] = await db
      .insert(admissions)
      .values({
        ...scalarData,
        documents: documentsJson,
        applicationNumber,
        status: 'pending',
      })
      .returning();

    // Trigger acknowledgment notification in background
    EmailService.sendAdmissionAcknowledgment(
      input.email,
      `${input.studentFirstName} ${input.studentLastName}`,
      applicationNumber
    ).catch((err) => console.error('Failed to send admission email:', err));

    return {
      ...created,
      documents: documents || [],
    };
  }

  static async getAdmissions(query: {
    page?: number;
    limit?: number;
    status?: string;
    classId?: string;
    session?: string;
    search?: string;
  }) {
    const { page = 1, limit = 50, status, classId, session, search } = query;
    const offset = (page - 1) * limit;

    const conditions = [];
    if (status && status !== 'all') conditions.push(eq(admissions.status, status));
    if (classId && classId !== 'all') conditions.push(eq(admissions.applyingForClass, classId));
    if (session && session !== 'all') conditions.push(eq(admissions.academicSession, session));

    if (search) {
      conditions.push(
        or(
          ilike(admissions.studentFirstName, `%${search}%`),
          ilike(admissions.studentLastName, `%${search}%`),
          ilike(admissions.applicationNumber, `%${search}%`),
          ilike(admissions.parentName, `%${search}%`),
          ilike(admissions.phone, `%${search}%`),
          ilike(admissions.email, `%${search}%`)
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalRecord] = await db
      .select({ count: count() })
      .from(admissions)
      .where(whereClause);

    const total = Number(totalRecord?.count || 0);

    const rawData = await db.query.admissions.findMany({
      where: whereClause,
      limit,
      offset,
      orderBy: [desc(admissions.createdAt)],
      with: {
        reviewer: {
          columns: {
            id: true,
            email: true,
          },
        },
      },
    });

    const data = rawData.map((item) => {
      let parsedDocs = [];
      try {
        parsedDocs = typeof item.documents === 'string' ? JSON.parse(item.documents) : item.documents || [];
      } catch {
        parsedDocs = [];
      }
      return {
        ...item,
        documents: parsedDocs,
      };
    });

    return { data, total, page, limit };
  }

  static async getAdmissionById(id: string) {
    const admission = await db.query.admissions.findFirst({
      where: eq(admissions.id, id),
      with: {
        reviewer: {
          columns: {
            id: true,
            email: true,
          },
        },
      },
    });

    if (!admission) {
      throw new NotFoundError('Admission application not found');
    }

    let parsedDocs = [];
    try {
      parsedDocs = typeof admission.documents === 'string' ? JSON.parse(admission.documents) : admission.documents || [];
    } catch {
      parsedDocs = [];
    }

    return {
      ...admission,
      documents: parsedDocs,
    };
  }

  static async updateStatus(id: string, input: UpdateAdmissionStatusInput, reviewerId?: string) {
    const existing = await db.query.admissions.findFirst({
      where: eq(admissions.id, id),
    });

    if (!existing) {
      throw new NotFoundError('Admission application not found');
    }

    const [updated] = await db
      .update(admissions)
      .set({
        status: input.status,
        adminRemarks: input.adminRemarks,
        reviewedBy: reviewerId,
        reviewedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(admissions.id, id))
      .returning();

    return this.getAdmissionById(updated.id);
  }
}
