import { NextRequest } from 'next/server';
import { loginAliasSchema } from '@sdicusasa/shared';
import { loginWithIdentifier, serializeActorForClient } from '@/server/auth/auth.service';
import { enforceSameOriginCsrf, getClientIp, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    enforceSameOriginCsrf(req);
    const rawBody = await req.json().catch(() => null);
    const parsed = loginAliasSchema.parse(rawBody);
    const identifier = (parsed.identifier || parsed.email || '').trim();

    const result = await loginWithIdentifier({
      identifier,
      password: parsed.password,
      schoolCode: parsed.schoolCode,
      loginContext: parsed.loginContext,
      ip: getClientIp(req),
      userAgent: req.headers.get('user-agent') || '',
      requestId,
    });

    return jsonOk(
      {
        user: serializeActorForClient(result.actor),
        portalPath: result.portalPath,
        tokenType: 'http_only_cookie',
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'auth.login' });
  }
}
