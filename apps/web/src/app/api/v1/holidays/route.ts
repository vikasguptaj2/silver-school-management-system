import { NextRequest } from 'next/server';
import { getSessionActor } from '@/server/auth/auth.service';
import { camelizeRows } from '@/server/db/pool';
import { listHolidays } from '@/server/modules/communication/communication.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await getSessionActor();
    const academicSessionId = req.nextUrl.searchParams.get('academicSessionId') || undefined;
    const schoolCode = req.nextUrl.searchParams.get('schoolCode') || undefined;
    const rows = await listHolidays(actor, academicSessionId, schoolCode);
    return jsonOk(camelizeRows(rows as Record<string, unknown>[]), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'holidays.list' });
  }
}
