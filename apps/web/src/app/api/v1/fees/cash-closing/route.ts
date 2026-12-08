import { NextRequest } from 'next/server';
import { z } from 'zod';
import { nonNegativePaiseSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import { listCashClosings, recordCashClosing } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const closingSchema = z.object({
  closingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  declaredCashPaise: nonNegativePaiseSchema,
  notes: z.string().trim().max(1000).optional(),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const closingDate = req.nextUrl.searchParams.get('closingDate') || undefined;
    const data = await listCashClosings(actor, closingDate);
    return jsonOk(
      {
        ...data,
        closings: camelizeRows(data.closings as Record<string, unknown>[]).map((c) => ({
          ...c,
          systemCashPaise: Number(c.systemCashPaise),
          declaredCashPaise: Number(c.declaredCashPaise),
          variancePaise: Number(c.variancePaise),
        })),
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.cash_closing.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = closingSchema.parse(await req.json().catch(() => null));
    const saved = await recordCashClosing({ actor, ...body, requestId });
    return jsonOk(camelizeRow(saved as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.cash_closing.record' });
  }
}
