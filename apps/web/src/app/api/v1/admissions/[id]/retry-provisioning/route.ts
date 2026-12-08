import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { retryAdmissionProvisioning } from '@/server/modules/admissions/admissions.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const result = await retryAdmissionProvisioning({ actor, admissionId: id, requestId });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.retry_provisioning' });
  }
}
