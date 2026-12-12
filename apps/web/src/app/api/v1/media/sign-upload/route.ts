import { NextRequest } from 'next/server';
import { mediaSignUploadSchema } from '@sdicusasa/shared';
import { getSessionActor, resolveDefaultSchool } from '@/server/auth/auth.service';
import { signUploadRequest } from '@/server/modules/media/media.service';
import { enforceSameOriginCsrf, getClientIp, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    enforceSameOriginCsrf(req);
    const actor = await getSessionActor();
    const body = mediaSignUploadSchema.parse(await req.json().catch(() => null));
    const school = actor
      ? { id: actor.schoolId, code: actor.schoolCode }
      : await resolveDefaultSchool();

    const signed = await signUploadRequest({
      actor,
      schoolId: school.id,
      schoolCode: school.code,
      purpose: body.purpose,
      fileName: body.fileName,
      mimeType: body.mimeType,
      bytes: body.bytes,
      documentType: body.documentType,
      draftId: body.draftId,
      draftToken: body.draftToken || req.headers.get('x-draft-token') || undefined,
      applicationNumber: body.applicationNumber,
      trackingToken: body.trackingToken || req.headers.get('x-tracking-token') || undefined,
      academicSessionId: body.academicSessionId,
      ownerType: body.ownerType,
      ownerId: body.ownerId,
      clientIp: getClientIp(req),
      requestId,
    });
    return jsonOk(signed, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'media.sign_upload' });
  }
}
