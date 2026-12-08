import { NextRequest } from 'next/server';
import { getSessionActor, resolveDefaultSchool } from '@/server/auth/auth.service';
import { signUploadRequest } from '@/server/modules/media/media.service';
import { getClientIp, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

// Replaces legacy unauthenticated GET /admissions/upload-params with strict rate-limited & MIME-bounded upload signing
export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const sp = req.nextUrl.searchParams;
    const fileName = sp.get('fileName') || 'document.pdf';
    const mimeType = sp.get('mimeType') || 'application/pdf';
    const bytes = Math.max(1, Math.min(8 * 1024 * 1024, Number(sp.get('bytes') || 1024 * 1024)));

    const actor = await getSessionActor();
    const school = actor
      ? { id: actor.schoolId, code: actor.schoolCode }
      : await resolveDefaultSchool();

    const signed = await signUploadRequest({
      actor,
      schoolId: school.id,
      schoolCode: school.code,
      purpose: 'admission_document',
      fileName,
      mimeType,
      bytes,
      clientIp: getClientIp(req),
      requestId,
    });

    return jsonOk(signed, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.upload_params' });
  }
}
