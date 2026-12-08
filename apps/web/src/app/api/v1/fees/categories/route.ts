import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRow, camelizeRows, dbQuery } from '@/server/db/pool';
import { createFeeCategory } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const createSchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    requirePermission(actor, 'finance.read');
    const res = await dbQuery(
      `SELECT id, code, name, description, is_active FROM public.fee_categories WHERE school_id = $1 ORDER BY name ASC`,
      [actor.schoolId]
    );
    return jsonOk(camelizeRows(res.rows), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.categories.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = createSchema.parse(await req.json().catch(() => null));
    const created = await createFeeCategory({ actor, ...body, requestId });
    return jsonOk(camelizeRow(created as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.categories.create' });
  }
}
