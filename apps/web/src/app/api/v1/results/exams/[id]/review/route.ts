import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow } from '@/server/db/pool';
import { reviewExamSubmissions } from '@/server/modules/results/results.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const reviewSchema = z.object({
  decision: z.enum(['reviewed', 'correction_requested']),
  reason: z.string().trim().max(500).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = reviewSchema.parse(await req.json().catch(() => null));
    const exam = await reviewExamSubmissions({
      actor,
      examId: id,
      decision: body.decision,
      reason: body.reason,
      requestId,
    });
    return jsonOk(camelizeRow(exam as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'results.exam_review' });
  }
}
