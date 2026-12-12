import { NextRequest } from 'next/server';
import { admissionDraftPatchSchema, ERROR_CODES } from '@sdicusasa/shared';
import { getAdmissionDraft, updateAdmissionDraft } from '@/server/modules/admissions/admissions.service';
import { DomainError, enforceSameOriginCsrf, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

function extractDraftToken(req: NextRequest): string {
  const headerToken = req.headers.get('x-draft-token')?.trim();
  const queryToken = req.nextUrl.searchParams.get('token')?.trim();
  const token = headerToken || queryToken || '';
  if (!token) {
    throw new DomainError({
      code: ERROR_CODES.AUTH_REQUIRED,
      message: 'Draft authorization token is required.',
      httpStatus: 401,
    });
  }
  return token;
}

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const { id } = await context.params;
    const draftToken = extractDraftToken(req);
    const schoolCode = req.nextUrl.searchParams.get('schoolCode') || undefined;
    const draft = await getAdmissionDraft({ draftId: id, draftToken, schoolCode });
    return jsonOk(draft, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.draft.get' });
  }
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    enforceSameOriginCsrf(req);
    const { id } = await context.params;
    const draftToken = extractDraftToken(req);
    const body = admissionDraftPatchSchema.parse(await req.json().catch(() => null));
    const updated = await updateAdmissionDraft({
      draftId: id,
      draftToken,
      currentStep: body.currentStep,
      formSnapshot: body.formSnapshot,
    });
    return jsonOk(updated, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.draft.update' });
  }
}
