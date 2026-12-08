import { NextRequest } from 'next/server';
import { mediaFinalizeSchema } from '@sdicusasa/shared';
import { getSessionActor, resolveDefaultSchool } from '@/server/auth/auth.service';
import { finalizeUploadedAsset } from '@/server/modules/media/media.service';
import { enforceSameOriginCsrf, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    enforceSameOriginCsrf(req);
    const actor = await getSessionActor();
    const body = mediaFinalizeSchema.parse(await req.json().catch(() => null));
    const school = actor
      ? { id: actor.schoolId }
      : await resolveDefaultSchool();

    const finalized = await finalizeUploadedAsset({
      actor,
      schoolId: school.id,
      ...body,
      requestId,
    });
    return jsonOk(finalized, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'media.finalize' });
  }
}
