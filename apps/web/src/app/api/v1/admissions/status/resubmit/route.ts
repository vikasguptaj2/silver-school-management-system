import { NextRequest } from 'next/server';
import { admissionCorrectionUploadSchema } from '@sdicusasa/shared';
import { resubmitAdmissionDocuments } from '@/server/modules/admissions/admissions.service';
import { enforceSameOriginCsrf, getClientIp, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    enforceSameOriginCsrf(req);
    const body = admissionCorrectionUploadSchema.parse(await req.json().catch(() => null));
    const result = await resubmitAdmissionDocuments({
      applicationNumber: body.applicationNumber,
      trackingToken: body.trackingToken,
      documents: body.documents,
      applicantRemarks: body.applicantRemarks,
      clientIp: getClientIp(req),
      requestId,
    });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.resubmit_documents' });
  }
}
