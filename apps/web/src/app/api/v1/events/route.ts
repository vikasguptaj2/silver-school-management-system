import { NextRequest } from 'next/server';
import { getSessionActor } from '@/server/auth/auth.service';
import { camelizeRows } from '@/server/db/pool';
import { listPublishedEvents } from '@/server/modules/communication/communication.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await getSessionActor();
    const includeDrafts = req.nextUrl.searchParams.get('includeDrafts') === 'true';
    const schoolCode = req.nextUrl.searchParams.get('schoolCode') || undefined;
    const rows = await listPublishedEvents(actor, includeDrafts, schoolCode);
    return jsonOk(camelizeRows(rows as Record<string, unknown>[]), requestId, includeDrafts ? undefined : { publicCacheSeconds: 60 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'events.list' });
  }
}
