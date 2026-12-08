import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import { createExamWithSubjects, listExams } from '@/server/modules/results/results.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const createSchema = z.object({
  academicSessionId: z.string().uuid(),
  name: z.string().trim().min(2).max(150),
  examType: z.string().trim().min(2).max(50),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  subjects: z.array(z.object({
    classOfferingId: z.string().uuid(),
    subjectId: z.string().uuid(),
    maxMarks: z.number().int().positive().max(1000),
    passMarks: z.number().int().min(0).max(1000),
    examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })).default([]),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const academicSessionId = req.nextUrl.searchParams.get('academicSessionId') || undefined;
    const exams = await listExams(actor, academicSessionId);
    return jsonOk(camelizeRows(exams as Record<string, unknown>[]), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'results.exams.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = createSchema.parse(await req.json().catch(() => null));
    const created = await createExamWithSubjects({ actor, ...body, requestId });
    return jsonOk(camelizeRow(created as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'results.exams.create' });
  }
}
