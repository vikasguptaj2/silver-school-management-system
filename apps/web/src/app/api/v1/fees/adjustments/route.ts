import { NextRequest } from 'next/server';
import { z } from 'zod';
import { positivePaiseSchema, rupeesToPaise } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow } from '@/server/db/pool';
import { applyStudentFeeAdjustment } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({
  studentFeeId: z.string().uuid(),
  adjustmentType: z.enum(['discount', 'waiver', 'late_fee', 'correction']),
  amountPaise: positivePaiseSchema.optional(),
  amount: z.number().positive().optional(),
  reason: z.string().trim().min(3).max(500),
});

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = schema.parse(await req.json().catch(() => null));
    const amountPaise = body.amountPaise ?? rupeesToPaise(body.amount ?? 1);
    const updated = await applyStudentFeeAdjustment({
      actor,
      studentFeeId: body.studentFeeId,
      adjustmentType: body.adjustmentType,
      amountPaise,
      reason: body.reason,
      requestId,
    });
    return jsonOk(camelizeRow(updated as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.adjustments.create' });
  }
}
