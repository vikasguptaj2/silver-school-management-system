import { NextRequest } from 'next/server';
import { verifyCronSecretRequest } from '@/server/auth/cron';
import { getServerEnv } from '@/server/config/env';
import { cleanupExpiredDraftsAndOrphanMedia } from '@/server/modules/media/media.service';
import { processDueOutboxBatch } from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    verifyCronSecretRequest(req);
    const env = getServerEnv();
    const result = await processDueOutboxBatch({
      batchSize: 25,
      maxTotalRecords: 200,
      maxDurationMs: 8500,
    });
    const liveMediaCleanup = env.ENABLE_MEDIA_ORPHAN_CLEANUP === 'true';
    const mediaCleanup = await cleanupExpiredDraftsAndOrphanMedia({
      dryRun: !liveMediaCleanup,
      batchLimit: 50,
    });
    return jsonOk({ ...result, mediaCleanup }, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'cron.outbox' });
  }
}

export async function GET(req: NextRequest) {
  return POST(req);
}
