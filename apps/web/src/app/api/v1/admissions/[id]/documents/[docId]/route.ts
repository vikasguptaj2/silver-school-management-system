import { NextRequest } from 'next/server';
import { admissionDocReviewSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { reviewAdmissionDocument } from '@/server/modules/admissions/admissions.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string; docId: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id, docId } = await context.params;
    const body = admissionDocReviewSchema.parse(await req.json().catch(() => null));
    const result = await reviewAdmissionDocument({
      actor,
      admissionId: id,
      documentId: docId,
      status: body.status,
      remarks: body.remarks,
      requestId,
    });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.document_review' });
  }
}
