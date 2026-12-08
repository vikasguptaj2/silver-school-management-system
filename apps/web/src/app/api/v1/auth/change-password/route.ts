import { NextRequest } from 'next/server';
import { z } from 'zod';
import { changePasswordForActor } from '@/server/auth/auth.service';
import { requireActor } from '@/server/auth/guards';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({
  currentPassword: z.string().min(6).max(200),
  newPassword: z.string().min(8).max(200),
});

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { allowMustChangePassword: true });
    const body = schema.parse(await req.json().catch(() => null));
    await changePasswordForActor({
      actor,
      currentPassword: body.currentPassword,
      newPassword: body.newPassword,
      requestId,
    });
    return jsonOk({ success: true }, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'auth.change_password' });
  }
}
