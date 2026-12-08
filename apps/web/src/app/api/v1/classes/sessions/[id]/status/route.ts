import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow } from '@/server/db/pool';
import { updateAcademicSessionStatus } from '@/server/modules/academics/academics.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const statusSchema = z.object({
  status: z.enum(['active', 'closing', 'archived']),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = statusSchema.parse(await req.json().catch(() => null));
    const updated = await updateAcademicSessionStatus({
      actor,
      sessionId: id,
      targetStatus: body.status,
      requestId,
    });
    return jsonOk(camelizeRow(updated as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'academics.session_status' });
  }
}
