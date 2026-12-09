import { NextRequest } from 'next/server';
import { z } from 'zod';
import { adminRevokeSessionsForUser } from '@/server/auth/auth.service';
import { requireActor, requireAnyPermission } from '@/server/auth/guards';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const bodySchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    requireAnyPermission(actor, ['teachers.manage', 'students.manage', 'settings.manage']);
    const { id } = await context.params;
    const body = bodySchema.parse((await req.json().catch(() => ({}))) || {});
    const result = await adminRevokeSessionsForUser({
      actor,
      targetUserId: id,
      reason: body.reason,
      requestId,
    });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admin.users.revoke_sessions' });
  }
}
