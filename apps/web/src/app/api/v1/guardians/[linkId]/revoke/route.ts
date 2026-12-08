import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { revokeGuardianLink } from '@/server/modules/students/students.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({ reason: z.string().trim().min(3).max(500) });

export async function POST(req: NextRequest, context: { params: Promise<{ linkId: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { linkId } = await context.params;
    const body = schema.parse(await req.json().catch(() => null));
    const res = await revokeGuardianLink({ actor, linkId, reason: body.reason, requestId });
    return jsonOk(res, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'guardians.revoke' });
  }
}
