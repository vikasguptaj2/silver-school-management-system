import { NextRequest } from 'next/server';
import { enrollmentLifecycleActionSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { applyEnrollmentLifecycleAction } from '@/server/modules/promotion/promotion.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const body = enrollmentLifecycleActionSchema.parse({ ...(raw || {}), studentId: id });
    const res = await applyEnrollmentLifecycleAction({ ...body, actor, requestId });
    return jsonOk(res, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.lifecycle' });
  }
}
