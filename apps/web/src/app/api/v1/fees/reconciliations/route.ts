import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import {
  listReconciliationsAndPayments,
  reconcileStaleUpiPaymentsJob,
  resolveReconciliationItem,
} from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const resolveSchema = z.object({
  reconciliationId: z.string().uuid(),
  state: z.enum(['resolved', 'ignored']),
  resolutionNote: z.string().trim().min(3).max(500),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const data = await listReconciliationsAndPayments(actor);
    return jsonOk(
      {
        reconciliations: camelizeRows(data.reconciliations as Record<string, unknown>[]),
        pendingIntents: camelizeRows(data.pendingIntents as Record<string, unknown>[]),
        recentPayments: camelizeRows(data.recentPayments as Record<string, unknown>[]),
        refunds: camelizeRows(data.refunds as Record<string, unknown>[]),
        upiSummary: data.upiSummary,
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.reconciliations.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    requirePermission(actor, 'finance.manage');
    const summary = await reconcileStaleUpiPaymentsJob(actor.schoolId);
    return jsonOk(summary, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.reconciliations.run' });
  }
}

export async function PATCH(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = resolveSchema.parse(await req.json().catch(() => null));
    const resolved = await resolveReconciliationItem({ actor, ...body, requestId });
    return jsonOk(camelizeRow(resolved as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.reconciliations.resolve' });
  }
}
