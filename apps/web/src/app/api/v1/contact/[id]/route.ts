import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { updateContactInquiryStatus } from '@/server/modules/schools/settings.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({
  status: z.enum(['new', 'in_progress', 'resolved', 'archived']),
});

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = schema.parse(await req.json().catch(() => null));
    const updated = await updateContactInquiryStatus(actor, id, body.status);
    return jsonOk(updated, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'contact.update_status' });
  }
}
