import { NextRequest } from 'next/server';
import { contactInquiryCreateSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { listContactInquiries, submitContactInquiry } from '@/server/modules/schools/settings.service';
import { enforceSameOriginCsrf, getClientIp, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const rows = await listContactInquiries(actor);
    return jsonOk(rows, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'contact.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    enforceSameOriginCsrf(req);
    const body = contactInquiryCreateSchema.parse(await req.json().catch(() => null));
    const created = await submitContactInquiry({
      ...body,
      ip: getClientIp(req),
      requestId,
    });
    return jsonOk(created, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'contact.submit' });
  }
}
