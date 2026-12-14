import { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import {
  assertStudentFinanceAccess,
  requireActor,
} from '@/server/auth/guards';
import { withRlsTransaction } from '@/server/db/pool';
import {
  DomainError,
  getRequestId,
  jsonOk,
  toErrorResponse,
} from '@/server/observability/http';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const lookup = decodeURIComponent(id).trim();
    if (!lookup) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Receipt identifier is required.',
        httpStatus: 422,
      });
    }

    const { row, allocRows } = await withRlsTransaction(
      { userId: actor.userId, role: 'authenticated' },
      async (client) => {
        const receiptRes = await client.query<{
          id: string;
          receipt_number: string;
          issued_at: string;
          snapshot_json: Record<string, unknown>;
          payment_id: string;
          student_id: string;
          amount_paise: string | number;
          method: string;
          environment: string;
          status: string;
          collection_date: string;
          remarks: string | null;
          provider_payment_id: string | null;
          provider_order_id: string | null;
          utr_number: string | null;
          upi_vpa: string | null;
          gateway_fee_paise: string | number | null;
          gateway_tax_paise: string | number | null;
          net_settlement_paise: string | number | null;
          admission_number: string;
          first_name: string;
          last_name: string;
          school_name: string;
          school_code: string | null;
          board_affiliation: string | null;
          school_address: string | null;
          school_phone: string | null;
        }>(
          `SELECT r.id,
                  r.receipt_number,
                  r.issued_at::text,
                  r.snapshot_json,
                  fp.id AS payment_id,
                  fp.student_id,
                  fp.amount_paise,
                  fp.method,
                  fp.environment,
                  fp.status,
                  fp.collection_date::text,
                  fp.remarks,
                  fp.provider_payment_id,
                  fp.provider_order_id,
                  fp.utr_number,
                  fp.upi_vpa,
                  fp.gateway_fee_paise,
                  fp.gateway_tax_paise,
                  fp.net_settlement_paise,
                  st.admission_number,
                  st.first_name,
                  st.last_name,
                  s.name AS school_name,
                  s.code AS school_code,
                  s.board_affiliation,
                  NULLIF(ss.settings_json->>'address', '') AS school_address,
                  NULLIF(ss.settings_json->>'phone', '') AS school_phone
           FROM public.receipts r
           JOIN public.fee_payments fp ON fp.id = r.payment_id AND fp.school_id = r.school_id
           JOIN public.students st ON st.id = fp.student_id AND st.school_id = r.school_id
           JOIN public.schools s ON s.id = r.school_id
           LEFT JOIN public.school_settings ss ON ss.school_id = r.school_id
           WHERE r.school_id = $1
             AND (r.id::text = $2 OR r.payment_id::text = $2 OR r.receipt_number = $2)
           LIMIT 1`,
          [actor.schoolId, lookup]
        );

        const found = receiptRes.rows[0];
        if (!found) {
          throw new DomainError({
            code: ERROR_CODES.RESOURCE_NOT_FOUND,
            message: 'Official receipt not found.',
            httpStatus: 404,
          });
        }

        assertStudentFinanceAccess(actor, found.student_id);

        const allocRes = await client.query<{
          student_fee_id: string;
          allocated_paise: string | number;
          description_snapshot: string;
          period_key: string;
          month_label: string | null;
        }>(
          `SELECT pa.student_fee_id,
                  pa.amount_paise AS allocated_paise,
                  sf.description_snapshot,
                  sf.period_key,
                  sf.month_label
           FROM public.payment_allocations pa
           JOIN public.student_fees sf ON sf.id = pa.student_fee_id AND sf.school_id = pa.school_id
           WHERE pa.school_id = $1 AND pa.payment_id = $2 AND pa.is_reversal = false
           ORDER BY sf.due_date ASC`,
          [actor.schoolId, found.payment_id]
        );

        return { row: found, allocRows: allocRes.rows };
      }
    );

    return jsonOk(
      {
        id: row.id,
        receiptNumber: row.receipt_number,
        issuedAt: row.issued_at,
        paymentId: row.payment_id,
        paymentStatus: row.status,
        method: row.method,
        environment: row.environment,
        collectionDate: row.collection_date,
        amountPaise: Number(row.amount_paise || 0),
        remarks: row.remarks,
        razorpayPaymentId: row.provider_payment_id,
        razorpayOrderId: row.provider_order_id,
        utrNumber: row.utr_number,
        upiVpa: row.upi_vpa,
        gatewayFeePaise: Number(row.gateway_fee_paise || 0),
        gatewayTaxPaise: Number(row.gateway_tax_paise || 0),
        netSettlementPaise: row.net_settlement_paise !== null ? Number(row.net_settlement_paise) : null,
        school: {
          name: row.school_name,
          code: row.school_code,
          boardAffiliation: row.board_affiliation,
          address: row.school_address,
          phone: row.school_phone,
        },
        student: {
          id: row.student_id,
          admissionNumber: row.admission_number,
          fullName: `${row.first_name} ${row.last_name}`.trim(),
        },
        allocations: allocRows.map((a) => ({
          studentFeeId: a.student_fee_id,
          description: a.description_snapshot,
          periodKey: a.period_key,
          monthLabel: a.month_label,
          allocatedPaise: Number(a.allocated_paise || 0),
        })),
        snapshot: row.snapshot_json || {},
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'receipts.get' });
  }
}
