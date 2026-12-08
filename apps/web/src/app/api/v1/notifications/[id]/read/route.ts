import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { markMyNotificationRead } from '@/server/modules/communication/communication.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const updated = await markMyNotificationRead(actor, id);
    return jsonOk(updated, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'notifications.mark_read' });
  }
}
