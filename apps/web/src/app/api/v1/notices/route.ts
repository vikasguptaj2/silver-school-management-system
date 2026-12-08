import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import { createNotice, listScopedNotices } from '@/server/modules/communication/communication.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const createSchema = z.object({
  title: z.string().trim().min(3).max(255),
  content: z.string().trim().min(5).max(5000),
  category: z.string().trim().max(100).default('General'),
  targetAudience: z.enum(['public', 'all', 'teachers', 'students', 'guardians', 'class_section']).default('all'),
  academicSessionId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  isImportant: z.boolean().optional(),
  status: z.enum(['draft', 'published']).default('published'),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const category = req.nextUrl.searchParams.get('category') || undefined;
    const rows = await listScopedNotices(actor, category);
    return jsonOk(camelizeRows(rows as Record<string, unknown>[]), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'notices.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = createSchema.parse(await req.json().catch(() => null));
    const notice = await createNotice({ actor, ...body, requestId });
    return jsonOk(camelizeRow(notice as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'notices.create' });
  }
}
