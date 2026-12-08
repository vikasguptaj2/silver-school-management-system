import { NextRequest } from 'next/server';
import { z } from 'zod';
import { serializeActorForClient, switchSessionRole } from '@/server/auth/auth.service';
import { requireActor } from '@/server/auth/guards';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({ role: z.string().trim().min(2).max(40) });

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { allowMustChangePassword: true });
    const body = schema.parse(await req.json().catch(() => null));
    const result = await switchSessionRole(actor, body.role, requestId);
    return jsonOk(
      {
        user: serializeActorForClient(result.actor),
        portalPath: result.portalPath,
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'auth.switch_role' });
  }
}
