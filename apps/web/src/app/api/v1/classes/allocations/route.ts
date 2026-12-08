import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import { assignTeacherAllocation, listScopedTeacherAllocations } from '@/server/modules/academics/academics.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({
  teacherId: z.string().uuid(),
  academicSessionId: z.string().uuid(),
  classOfferingId: z.string().uuid(),
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid().optional().nullable(),
  assignmentType: z.enum(['class_teacher', 'subject_teacher']).default('subject_teacher'),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sessionId = req.nextUrl.searchParams.get('academicSessionId') || undefined;
    const rows = await listScopedTeacherAllocations(actor, sessionId);
    return jsonOk(camelizeRows(rows as Record<string, unknown>[]), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.allocations.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = schema.parse(await req.json().catch(() => null));
    const alloc = await assignTeacherAllocation({ actor, ...body, requestId });
    return jsonOk(camelizeRow(alloc as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.allocations.assign' });
  }
}
