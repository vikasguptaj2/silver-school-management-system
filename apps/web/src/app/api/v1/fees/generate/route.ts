import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { generateStudentFeesFromStructure } from '@/server/modules/finance/finance.service';
import { getIdempotencyKey, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const generateSchema = z.object({
  academicSessionId: z.string().uuid(),
  classOfferingId: z.string().uuid().optional(),
  feeStructureId: z.string().uuid().optional(),
  periodKey: z.string().trim().min(2).max(40),
  monthLabel: z.string().trim().max(100).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = generateSchema.parse(await req.json().catch(() => null));
    const idempotencyKey =
      getIdempotencyKey(req) ||
      `gen:${body.academicSessionId}:${body.classOfferingId || 'all'}:${body.feeStructureId || 'all'}:${body.periodKey}`;
    const result = await generateStudentFeesFromStructure({
      actor,
      ...body,
      idempotencyKey,
      requestId,
    });
    return jsonOk(result, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.generate' });
  }
}
