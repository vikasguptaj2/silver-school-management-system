import { NextRequest } from 'next/server';
import { studentVaultAttachSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import {
  attachStudentVaultDocument,
  listStudentDocuments,
} from '@/server/modules/students/students.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const academicSessionId = req.nextUrl.searchParams.get('academicSessionId') || undefined;
    const docs = await listStudentDocuments(actor, id, { academicSessionId });
    return jsonOk(camelizeRows(docs as Record<string, unknown>[]), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.documents.list' });
  }
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = studentVaultAttachSchema.parse(await req.json().catch(() => null));
    const attached = await attachStudentVaultDocument({
      actor,
      studentId: id,
      mediaAssetId: body.mediaAssetId,
      documentType: body.documentType,
      title: body.title,
      academicSessionId: body.academicSessionId ?? null,
      isVisibleToStudent: body.isVisibleToStudent,
      isVisibleToGuardian: body.isVisibleToGuardian,
      requestId,
    });
    return jsonOk(camelizeRow(attached as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.documents.attach' });
  }
}
