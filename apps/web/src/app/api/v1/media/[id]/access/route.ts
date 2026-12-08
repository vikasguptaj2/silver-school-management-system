import { NextRequest } from 'next/server';
import { getSessionActor } from '@/server/auth/auth.service';
import { requireActor } from '@/server/auth/guards';
import { authorizeAssetDownload, deleteMediaAsset } from '@/server/modules/media/media.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const { id } = await context.params;
    const actor = await getSessionActor();
    const access = await authorizeAssetDownload({ actor, assetId: id });
    return jsonOk(access, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'media.access' });
  }
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const deleted = await deleteMediaAsset({ actor, assetId: id, requestId });
    return jsonOk(deleted, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'media.delete' });
  }
}
