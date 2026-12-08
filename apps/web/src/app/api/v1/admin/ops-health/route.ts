import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRows } from '@/server/db/pool';
import {
  getOperationsHealthSummary,
  processDueOutboxBatch,
  requeueOutboxEvents,
} from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const opsActionSchema = z.object({
  action: z.enum(['process_due', 'requeue_dead_letter']),
  eventId: z.string().uuid().optional(),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const summary = await getOperationsHealthSummary(actor);
    return jsonOk(
      {
        outboxCounts: summary.outboxCounts,
        deadLetterEvents: camelizeRows(summary.deadLetterEvents as Record<string, unknown>[]),
        recentJobRuns: camelizeRows(summary.recentJobRuns as Record<string, unknown>[]),
        openReconciliationsCount: summary.openReconciliationsCount,
        failedProvisioningStudents: camelizeRows(
          summary.failedProvisioningStudents as Record<string, unknown>[]
        ),
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admin.ops_health.get' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = opsActionSchema.parse(await req.json().catch(() => null));

    const result =
      body.action === 'process_due'
        ? { batchResult: await processDueOutboxBatch(25, actor.schoolId) }
        : await requeueOutboxEvents({
            actor,
            eventId: body.eventId,
            processNow: true,
            requestId,
          });

    const summary = await getOperationsHealthSummary(actor);
    return jsonOk(
      {
        ...result,
        opsHealth: {
          outboxCounts: summary.outboxCounts,
          deadLetterEvents: camelizeRows(summary.deadLetterEvents as Record<string, unknown>[]),
          recentJobRuns: camelizeRows(summary.recentJobRuns as Record<string, unknown>[]),
          openReconciliationsCount: summary.openReconciliationsCount,
          failedProvisioningStudents: camelizeRows(
            summary.failedProvisioningStudents as Record<string, unknown>[]
          ),
        },
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admin.ops_health.post' });
  }
}
