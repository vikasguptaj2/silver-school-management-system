import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { correctPublishedSubjectMarks } from '@/server/modules/results/results.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({
  examSubjectId: z.string().uuid(),
  enrollmentId: z.string().uuid(),
  assessmentStatus: z.enum(['present', 'absent', 'exempt']),
  marksObtained: z.number().min(0).max(1000).nullable(),
  reason: z.string().trim().min(5).max(500),
  remarks: z.string().trim().max(255).optional(),
});

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = schema.parse(await req.json().catch(() => null));
    const res = await correctPublishedSubjectMarks({ actor, ...body, requestId });
    return jsonOk(res, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'results.marks.post_publication_correction' });
  }
}
