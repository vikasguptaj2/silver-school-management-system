import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor, requireFullAdmin } from '@/server/auth/guards';
import { camelizeRows } from '@/server/db/pool';
import { cleanupExpiredDraftsAndOrphanMedia } from '@/server/modules/media/media.service';
import {
  getOperationsHealthSummary,
  processDueOutboxBatch,
  requeueOutboxEvents,
} from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const opsActionSchema = z.object({
  action: z.enum(['process_due', 'requeue_dead_letter', 'cleanup_media_dry_run', 'cleanup_media']),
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
    requireFullAdmin(actor);
    const body = opsActionSchema.parse(await req.json().catch(() => null));

    let result: Record<string, unknown>;
    if (body.action === 'process_due') {
      result = {
        batchResult: await processDueOutboxBatch({
          batchSize: 25,
          maxTotalRecords: 100,
          maxDurationMs: 8500,
          schoolId: actor.schoolId,
        }),
      };
    } else if (body.action === 'cleanup_media_dry_run' || body.action === 'cleanup_media') {
      await getOperationsHealthSummary(actor);
      result = {
        mediaCleanupResult: await cleanupExpiredDraftsAndOrphanMedia({
          schoolId: actor.schoolId,
          dryRun: body.action === 'cleanup_media_dry_run',
        }),
      };
    } else {
      result = await requeueOutboxEvents({
        actor,
        eventId: body.eventId,
        processNow: true,
        requestId,
      });
    }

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
