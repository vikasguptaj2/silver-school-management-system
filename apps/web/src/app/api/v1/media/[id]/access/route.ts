import { NextRequest, NextResponse } from 'next/server';
import { getSessionActor } from '@/server/auth/auth.service';
import { requireActor } from '@/server/auth/guards';
import {
  authorizeAssetDownload,
  deleteMediaAsset,
  streamAuthorizedMediaAsset,
} from '@/server/modules/media/media.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const { id } = await context.params;
    const mode = req.nextUrl.searchParams.get('mode');
    const download = req.nextUrl.searchParams.get('download') === '1';

    if (mode === 'stream') {
      const token = req.nextUrl.searchParams.get('token') || '';
      const file = await streamAuthorizedMediaAsset({
        assetId: id,
        token,
        download,
        requestId,
      });
      return new NextResponse(new Uint8Array(file.buffer), {
        status: 200,
        headers: {
          'Content-Type': file.contentType,
          'Content-Disposition': `${file.download ? 'attachment' : 'inline'}; filename="${file.fileName}"`,
          'Cache-Control': 'private, no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'SAMEORIGIN',
          'Content-Security-Policy': "frame-ancestors 'self'",
          'X-Request-Id': requestId,
        },
      });
    }

    const actor = await getSessionActor();
    const access = await authorizeAssetDownload({
      actor,
      assetId: id,
      download,
      draftId: req.nextUrl.searchParams.get('draftId') || undefined,
      draftToken: req.headers.get('x-draft-token') || req.nextUrl.searchParams.get('draftToken') || undefined,
      applicationNumber: req.nextUrl.searchParams.get('applicationNumber') || undefined,
      trackingToken:
        req.headers.get('x-tracking-token') || req.nextUrl.searchParams.get('trackingToken') || undefined,
      requestId,
    });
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
