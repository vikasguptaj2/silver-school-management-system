import { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import { DomainError, getRequestId, toErrorResponse } from '@/server/observability/http';

/**
 * Legacy unauthenticated GET /api/v1/admissions/upload-params endpoint.
 * Deprecated and closed with 410 Gone; public admissions must reserve a draft
 * via POST /api/v1/admissions/drafts and use POST /api/v1/media/sign-upload.
 */
export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  return toErrorResponse(
    new DomainError({
      code: ERROR_CODES.UPLOAD_REJECTED,
      message:
        'This legacy upload endpoint is deprecated. Reserve an admission draft and use POST /api/v1/media/sign-upload.',
      httpStatus: 410,
    }),
    requestId,
    { operation: 'admissions.upload_params.deprecated' }
  );
}
