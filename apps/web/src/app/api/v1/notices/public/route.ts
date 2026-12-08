import { NextRequest } from 'next/server';
import { camelizeRows } from '@/server/db/pool';
import { listPublicNotices } from '@/server/modules/communication/communication.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const schoolCode = req.nextUrl.searchParams.get('schoolCode') || undefined;
    const rows = await listPublicNotices(schoolCode);
    return jsonOk(camelizeRows(rows as Record<string, unknown>[]), requestId, { publicCacheSeconds: 30 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'notices.public' });
  }
}
