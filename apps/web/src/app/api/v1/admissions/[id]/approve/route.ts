import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { approveAndEnrollAdmission } from '@/server/modules/admissions/admissions.service';
import { getIdempotencyKey, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const approveSchema = z.object({
  sectionId: z.string().uuid().optional(),
  rollNumber: z.string().trim().max(32).optional(),
  remarks: z.string().trim().max(1000).optional(),
  initialPassword: z.string().trim().min(8).max(200).optional(),
});

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = approveSchema.parse((await req.json().catch(() => ({}))) || {});
    const result = await approveAndEnrollAdmission({
      actor,
      admissionId: id,
      sectionId: body.sectionId,
      rollNumber: body.rollNumber,
      remarks: body.remarks,
      initialPassword: body.initialPassword,
      idempotencyKey: getIdempotencyKey(req),
      requestId,
    });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.approve' });
  }
}
