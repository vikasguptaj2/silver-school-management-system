import { NextRequest } from 'next/server';
import { z } from 'zod';
import { camelizeDeepRow } from '@/server/db/pool';
import { lookupAdmissionStatus } from '@/server/modules/admissions/admissions.service';
import { enforceSameOriginCsrf, getClientIp, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const lookupSchema = z.object({
  applicationNumber: z.string().trim().min(3).max(50),
  trackingToken: z.string().trim().min(10).max(200),
  schoolCode: z.string().trim().max(32).optional(),
});

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    enforceSameOriginCsrf(req);
    const body = lookupSchema.parse(await req.json().catch(() => null));
    const result = await lookupAdmissionStatus({
      ...body,
      clientIp: getClientIp(req),
    });
    return jsonOk(camelizeDeepRow(result as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.lookup_status' });
  }
}
