import { NextRequest, NextResponse } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { enforceRateLimit } from '@/server/db/pool';
import {
  DEFAULT_REPORT_PAGE_SIZE,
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
    const isExport = format === 'csv';

    if (isExport) {
      await enforceRateLimit(`reports:csv:${actor.schoolId}:${actor.userId}`, 20, 60);
    }

    const pageParam = Number(sp.get('page') || 1);
    const pageSizeParam = Number(sp.get('pageSize') || DEFAULT_REPORT_PAGE_SIZE);

    const report = await generateReport({
      actor,
      reportType: type,
      academicSessionId,
      page: Number.isFinite(pageParam) ? pageParam : 1,
      pageSize: Number.isFinite(pageSizeParam) ? pageSizeParam : DEFAULT_REPORT_PAGE_SIZE,
      forExport: isExport,
    });

    if (isExport) {
      const csv = renderReportCsv(report.columns, report.rows);
      const dateStr = getSchoolLocalDateIso();
      const safeSlug = report.reportType.replace(/[^a-z0-9_-]/gi, '_');
      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${safeSlug}_${dateStr}.csv"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Report-Total-Count': String(report.pagination.totalCount),
          'X-Report-Returned-Count': String(report.pagination.returnedCount),
          'X-Report-Truncated': String(report.pagination.truncated),
          'X-Request-Id': requestId,
        },
      });
    }

    return jsonOk(report, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'reports.export' });
  }
}
