import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { activateAcademicSession } from '@/server/modules/academics/academics.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const activated = await activateAcademicSession({ actor, sessionId: id });
    return jsonOk(activated, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'sessions.activate' });
  }
}
