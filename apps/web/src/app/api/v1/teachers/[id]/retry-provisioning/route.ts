import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { retryTeacherProvisioning } from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({
  email: z.string().trim().email().max(255).optional(),
  initialPassword: z.string().trim().min(8).max(200).optional(),
});

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = schema.parse((await req.json().catch(() => ({}))) || {});
    const res = await retryTeacherProvisioning({
      actor,
      teacherId: id,
      email: body.email,
      initialPassword: body.initialPassword,
      requestId,
    });
    return jsonOk(res, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'teachers.retry_provisioning' });
  }
}
