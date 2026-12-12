import { NextRequest, NextResponse } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { buildAdmissionZipExport } from '@/server/modules/admissions/admissions.service';
import { getRequestId, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const archive = await buildAdmissionZipExport({
      actor,
      admissionId: id,
      requestId,
    });
    return new NextResponse(new Uint8Array(archive.buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${archive.fileName}"`,
        'Cache-Control': 'private, no-store, max-age=0',
        'X-Content-Type-Options': 'nosniff',
        'X-Request-Id': requestId,
      },
    });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.export_zip' });
  }
}
