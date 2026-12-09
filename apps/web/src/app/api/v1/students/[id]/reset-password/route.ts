import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { resetStudentPassword } from '@/server/modules/students/students.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({
  newPassword: z.string().trim().min(8).max(200).optional(),
});

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = schema.parse((await req.json().catch(() => ({}))) || {});
    const result = await resetStudentPassword({
      actor,
      studentId: id,
      newPassword: body.newPassword,
      requestId,
    });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.reset_password' });
  }
}
