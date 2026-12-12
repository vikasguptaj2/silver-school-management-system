import { NextRequest } from 'next/server';
import { admissionDraftCreateSchema } from '@sdicusasa/shared';
import { createAdmissionDraft } from '@/server/modules/admissions/admissions.service';
import { enforceSameOriginCsrf, getClientIp, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    enforceSameOriginCsrf(req);
    const body = admissionDraftCreateSchema.parse((await req.json().catch(() => ({}))) || {});
    const draft = await createAdmissionDraft({
      schoolCode: body.schoolCode,
      academicSessionId: body.academicSessionId,
      academicSession: body.academicSession,
      clientIp: getClientIp(req),
      requestId,
    });
    return jsonOk(draft, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.draft.create' });
  }
}
