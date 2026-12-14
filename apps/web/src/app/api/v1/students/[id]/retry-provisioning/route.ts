import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { retryStudentProvisioning } from '@/server/modules/students/students.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({
  initialPassword: z.string().trim().min(8).max(200).optional(),
});

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = schema.parse((await req.json().catch(() => ({}))) || {});
    const result = await retryStudentProvisioning({
      actor,
      studentId: id,
      initialPassword: body.initialPassword,
      requestId,
    });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.retry_provisioning' });
  }
}
