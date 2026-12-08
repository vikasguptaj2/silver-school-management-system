import { NextRequest, NextResponse } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import {
  generateReport,
  getSchoolLocalDateIso,
  renderReportCsv,
} from '@/server/modules/reports/reports.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ type: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { type } = await context.params;
    const sp = req.nextUrl.searchParams;
    const format = (sp.get('format') || 'json').toLowerCase();
    const academicSessionId = sp.get('academicSessionId') || undefined;

    const report = await generateReport({
      actor,
      reportType: type,
      academicSessionId,
    });

    if (format === 'csv') {
      const csv = renderReportCsv(report.columns, report.rows);
      const dateStr = getSchoolLocalDateIso();
      const safeSlug = report.reportType.replace(/[^a-z0-9_-]/gi, '_');
      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${safeSlug}_${dateStr}.csv"`,
          'Cache-Control': 'no-store',
          'X-Request-Id': requestId,
        },
      });
    }

    return jsonOk(report, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'reports.export' });
  }
}
