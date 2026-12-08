import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import {
  listHomeworkSubmissionsForTeacher,
  reviewHomeworkSubmission,
  submitStudentHomework,
} from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const submitSchema = z.object({
  submissionText: z.string().trim().min(2).max(4000),
  attachmentAssetId: z.string().uuid().optional().nullable(),
});

const reviewSchema = z.object({
  submissionId: z.string().uuid(),
  teacherFeedback: z.string().trim().min(2).max(1000),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const rows = await listHomeworkSubmissionsForTeacher({ actor, homeworkId: id });
    return jsonOk(camelizeRows(rows as Record<string, unknown>[]), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'homework.submissions.list' });
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = submitSchema.parse(await req.json().catch(() => null));
    const saved = await submitStudentHomework({
      actor,
      homeworkId: id,
      submissionText: body.submissionText,
      attachmentAssetId: body.attachmentAssetId ?? null,
      requestId,
    });
    return jsonOk(camelizeRow(saved as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'homework.submit' });
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = reviewSchema.parse(await req.json().catch(() => null));
    const reviewed = await reviewHomeworkSubmission({
      actor,
      homeworkId: id,
      submissionId: body.submissionId,
      teacherFeedback: body.teacherFeedback,
      requestId,
    });
    return jsonOk(camelizeRow(reviewed as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'homework.review' });
  }
}
