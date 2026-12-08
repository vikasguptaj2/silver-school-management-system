import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import { createOrMapSubject, listClassSubjects } from '@/server/modules/academics/academics.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const upsertSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(120),
  isOptional: z.boolean().optional(),
  classOfferingId: z.string().uuid().optional(),
  maxMarks: z.number().int().positive().max(1000).optional(),
  passMarks: z.number().int().min(0).max(1000).optional(),
  isMandatory: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const classOfferingId = req.nextUrl.searchParams.get('classOfferingId') || undefined;
    const rows = await listClassSubjects(actor, classOfferingId);
    return jsonOk(camelizeRows(rows as Record<string, unknown>[]), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.subjects.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = upsertSchema.parse(await req.json().catch(() => null));
    const subject = await createOrMapSubject({ actor, ...body, requestId });
    return jsonOk(camelizeRow(subject as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.subjects.upsert' });
  }
}
