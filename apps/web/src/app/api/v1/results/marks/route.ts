import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { submitSubjectMarks } from '@/server/modules/results/results.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const marksSchema = z.object({
  examSubjectId: z.string().uuid(),
  submitForReview: z.boolean().optional(),
  entries: z.array(z.object({
    enrollmentId: z.string().uuid(),
    assessmentStatus: z.enum(['present', 'absent', 'exempt', 'not_entered']),
    marksObtained: z.number().min(0).max(1000).nullable(),
    remarks: z.string().trim().max(255).optional(),
  })).min(1).max(300),
});

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = marksSchema.parse(await req.json().catch(() => null));
    const res = await submitSubjectMarks({ actor, ...body, requestId });
    return jsonOk(res, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'results.marks.submit' });
  }
}
