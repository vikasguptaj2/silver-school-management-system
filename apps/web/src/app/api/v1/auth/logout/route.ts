import { NextRequest } from 'next/server';
import { logoutCurrentSession } from '@/server/auth/auth.service';
import { enforceSameOriginCsrf, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    enforceSameOriginCsrf(req);
    await logoutCurrentSession(requestId);
    return jsonOk({ loggedOut: true }, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'auth.logout' });
  }
}
