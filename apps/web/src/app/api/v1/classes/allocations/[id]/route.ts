import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { revokeTeacherAllocation } from '@/server/modules/academics/academics.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const res = await revokeTeacherAllocation({ actor, allocationId: id, requestId });
    return jsonOk(res, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.allocations.revoke' });
  }
}
