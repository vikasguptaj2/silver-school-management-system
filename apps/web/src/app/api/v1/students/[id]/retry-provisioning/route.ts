import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { retryStudentProvisioning } from '@/server/modules/students/students.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const result = await retryStudentProvisioning({ actor, studentId: id, requestId });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.retry_provisioning' });
  }
}
