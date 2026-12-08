import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { publishExamResults } from '@/server/modules/results/results.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const published = await publishExamResults({ actor, examId: id, requestId });
    return jsonOk(published, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'results.exams.publish' });
  }
}
