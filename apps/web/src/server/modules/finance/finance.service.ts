import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  ERROR_CODES,
  cleanMonthName,
  getAcademicMonthsForSession,
  getCalendarYearForAcademicMonth,
  getDefaultAcademicMonth,
  getMonthNumber,
  paiseToRupees,
  parseAcademicSession,
} from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import { assertStudentFinanceAccess, requirePermission } from '../../authorization';
import { isOnlinePaymentActivated, isRazorpayConfigured } from '../../config/env';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  dbQuery,
  enqueueOutboxEvent,
  withRlsTransaction,
  withTransaction,
  writeAuditLog,
} from '../../db/pool';
import {
  createRazorpayOrder,
  createRazorpayRefund,
  fetchRazorpayOrderPayments,
  fetchRazorpayPayment,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from '../../integrations/razorpay';
import { DomainError } from '../../observability/http';
import { getSchoolLocalDateIso } from '../../utils/school-date';
import { resolveSessionYearCode } from '../academics/session-year';

export interface AllocationInput {
  studentFeeId: string;
  amountPaise: number;
}

export async function getStudentFeeStatement(params: {
  actor: AuthenticatedActor;
  studentId: string;
  academicSessionId?: string;
}) {
  await assertStudentFinanceAccess(params.actor, params.studentId);

  const { chargesRows, paymentsRows } = await withRlsTransaction(
    { userId: params.actor.userId, role: 'authenticated' },
    async (client) => {
      const chargesRes = await client.query<{
        id: string;
        enrollment_id: string;
        academic_session_id: string;
        session_name: string;
        category_name: string;
        period_key: string;
        month_label: string | null;
        description_snapshot: string;
        amount_paise: string;
        discount_paise: string;
        paid_paise: string;
        reserved_paise: string;
        status: string;
        due_date: string;
      }>(
        `SELECT sf.id, sf.enrollment_id, sf.academic_session_id, sess.name AS session_name,
                fc.name AS category_name, sf.period_key, sf.month_label, sf.description_snapshot,
                sf.amount_paise::text, sf.discount_paise::text, sf.paid_paise::text, sf.reserved_paise::text,
                sf.status, sf.due_date::text
         FROM public.student_fees sf
         JOIN public.academic_sessions sess ON sess.id = sf.academic_session_id
         JOIN public.fee_categories fc ON fc.id = sf.fee_category_id
         WHERE sf.school_id = $1 AND sf.student_id = $2
           ${params.academicSessionId ? 'AND sf.academic_session_id = $3' : ''}
         ORDER BY sess.start_date ASC, sf.due_date ASC`,
        params.academicSessionId
          ? [params.actor.schoolId, params.studentId, params.academicSessionId]
          : [params.actor.schoolId, params.studentId]
      );

      const paymentsRes = await client.query<{
        id: string;
        method: string;
        amount_paise: string;
        status: string;
        collection_date: string;
        posted_at: Date;
        receipt_id: string | null;
        receipt_number: string | null;
        remarks: string | null;
      }>(
        `SELECT fp.id, fp.method, fp.amount_paise::text, fp.status, fp.collection_date::text,
                fp.posted_at, r.id AS receipt_id, r.receipt_number, fp.remarks
         FROM public.fee_payments fp
         LEFT JOIN public.receipts r ON r.payment_id = fp.id
         WHERE fp.school_id = $1 AND fp.student_id = $2
           ${
             params.academicSessionId
               ? `AND EXISTS (
                    SELECT 1
                    FROM public.payment_allocations pa
                    JOIN public.student_fees sf ON sf.id = pa.student_fee_id AND sf.school_id = pa.school_id
                    WHERE pa.school_id = fp.school_id
                      AND pa.payment_id = fp.id
                      AND sf.academic_session_id = $3
                  )`
               : ''
           }
         ORDER BY fp.posted_at DESC`,
        params.academicSessionId
          ? [params.actor.schoolId, params.studentId, params.academicSessionId]
          : [params.actor.schoolId, params.studentId]
      );

      return { chargesRows: chargesRes.rows, paymentsRows: paymentsRes.rows };
    }
  );

  let totalDuePaise = 0;
  let totalPaidPaise = 0;
  let totalOutstandingPaise = 0;

  const charges = chargesRows.map((c) => {
    const amountPaise = Number(c.amount_paise);
    const discountPaise = Number(c.discount_paise);
    const paidPaise = Number(c.paid_paise);
    const isCancelledOrWaived = c.status === 'cancelled' || c.status === 'waived';
    const netDuePaise = c.status === 'cancelled' ? 0 : Math.max(0, amountPaise - discountPaise);
    const balancePaise = isCancelledOrWaived ? 0 : Math.max(0, netDuePaise - paidPaise);
    if (c.status !== 'cancelled') {
      totalDuePaise += netDuePaise;
      totalPaidPaise += paidPaise;
      totalOutstandingPaise += balancePaise;
    }
    return {
      ...c,
      amountPaise,
      discountPaise,
      paidPaise,
      reservedPaise: Number(c.reserved_paise),
      netDuePaise,
      balancePaise,
    };
  });

  return {
    studentId: params.studentId,
    summary: {
      totalDuePaise,
      totalPaidPaise,
      totalOutstandingPaise,
    },
    charges,
    payments: paymentsRows.map((p) => ({
      ...p,
      amountPaise: Number(p.amount_paise),
    })),
  };
}

async function lockAndPostAllocationsTx(
  client: PoolClient,
  params: {
    schoolId: string;
    studentId: string;
    payerProfileId: string | null;
    collectedBy: string | null;
    intentId?: string | null;
    method: 'cash' | 'upi';
    environment: 'test' | 'live';
    totalPaymentPaise: number;
    allocations: AllocationInput[];
    providerPaymentId?: string | null;
    providerOrderId?: string | null;
    collectionDate?: string;
    idempotencyKey: string;
    remarks?: string;
    requestId?: string;
    allowSuspenseOnConflict?: boolean;
  }
) {
  // Deterministic sorted lock order prevents deadlocks under concurrency
  const sorted = [...params.allocations].sort((a, b) => a.studentFeeId.localeCompare(b.studentFeeId));
  const feeIds = sorted.map((a) => a.studentFeeId);

  const lockedFees = await client.query<{
    id: string;
    amount_paise: string;
    discount_paise: string;
    paid_paise: string;
    description_snapshot: string;
    status: string;
  }>(
    `SELECT id, amount_paise::text, discount_paise::text, paid_paise::text, description_snapshot, status
     FROM public.student_fees
     WHERE school_id = $1 AND student_id = $2 AND id = ANY($3::uuid[])
     ORDER BY id ASC
     FOR UPDATE`,
    [params.schoolId, params.studentId, feeIds]
  );

  const feeMap = new Map(lockedFees.rows.map((f) => [f.id, f]));
  const sumRequested = sorted.reduce((acc, a) => acc + a.amountPaise, 0);
  if (sumRequested !== params.totalPaymentPaise) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Allocation sum must match total payment amount in integer paise.',
      httpStatus: 422,
    });
  }

  let conflictDetected = false;
  for (const item of sorted) {
    const f = feeMap.get(item.studentFeeId);
    if (!f || f.status === 'cancelled' || f.status === 'waived') {
      conflictDetected = true;
      break;
    }
    const remaining = Math.max(0, Number(f.amount_paise) - Number(f.discount_paise) - Number(f.paid_paise));
    if (item.amountPaise > remaining) {
      conflictDetected = true;
      break;
    }
  }

  if (conflictDetected && !params.allowSuspenseOnConflict) {
    throw new DomainError({
      code: ERROR_CODES.FEE_BALANCE_CHANGED,
      message: 'Fee balance has changed since preview. Reload current statement before payment.',
      httpStatus: 409,
    });
  }

  const stuRes = await client.query<{ admission_number: string; first_name: string; last_name: string }>(
    `SELECT admission_number, first_name, last_name FROM public.students WHERE id = $1 LIMIT 1`,
    [params.studentId]
  );
  const stu = stuRes.rows[0]!;

  const paymentStatus = conflictDetected ? 'suspense_review' : 'posted';
  const unallocatedPaise = conflictDetected ? params.totalPaymentPaise : 0;

  const effectiveCollectionDate = params.collectionDate || getSchoolLocalDateIso();
  const payRes = await client.query<{ id: string; posted_at: Date }>(
    `INSERT INTO public.fee_payments (
       school_id, student_id, payer_profile_id, intent_id, method, environment,
       amount_paise, unallocated_paise, status, provider_payment_id, provider_order_id,
       collected_by, collection_date, idempotency_key, remarks
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::date, $14, $15)
     RETURNING id, posted_at`,
    [
      params.schoolId,
      params.studentId,
      params.payerProfileId,
      params.intentId ?? null,
      params.method,
      params.environment,
      params.totalPaymentPaise,
      unallocatedPaise,
      paymentStatus,
      params.providerPaymentId ?? null,
      params.providerOrderId ?? null,
      params.collectedBy,
      effectiveCollectionDate,
      params.idempotencyKey,
      params.remarks ?? null,
    ]
  );
  const paymentId = payRes.rows[0]!.id;

  const allocationSnapshot: { feeId: string; label: string; amountPaise: number }[] = [];

  if (!conflictDetected) {
    for (const item of sorted) {
      const f = feeMap.get(item.studentFeeId)!;
      const netDue = Number(f.amount_paise) - Number(f.discount_paise);
      const nextPaid = Number(f.paid_paise) + item.amountPaise;
      const nextStatus = nextPaid >= netDue ? 'paid' : nextPaid > 0 ? 'partial' : 'due';

      await client.query(
        `INSERT INTO public.payment_allocations (school_id, payment_id, student_fee_id, amount_paise)
         VALUES ($1, $2, $3, $4)`,
        [params.schoolId, paymentId, item.studentFeeId, item.amountPaise]
      );

      await client.query(
        `UPDATE public.student_fees
         SET paid_paise = $2,
             reserved_paise = GREATEST(0, reserved_paise - $3),
             status = $4,
             version = version + 1,
             updated_at = now()
         WHERE id = $1`,
        [item.studentFeeId, nextPaid, params.intentId ? item.amountPaise : 0, nextStatus]
      );

      allocationSnapshot.push({
        feeId: item.studentFeeId,
        label: f.description_snapshot,
        amountPaise: item.amountPaise,
      });
    }
  } else {
    // PAY-10: Capture received when balance conflicted (e.g. concurrent cash) -> open reconciliation item
    await client.query(
      `INSERT INTO public.payment_reconciliations (
         school_id, provider_payment_id, provider_order_id, expected_amount_paise, captured_amount_paise, issue_type, state
       ) VALUES ($1, $2, $3, $4, $4, 'concurrent_balance_conflict', 'open')`,
      [params.schoolId, params.providerPaymentId || paymentId, params.providerOrderId ?? null, params.totalPaymentPaise]
    );
  }

  const receiptYear = await resolveSessionYearCode(params.schoolId, {
    client,
    preferStartDate: params.collectionDate,
  });
  const seqRes = await client.query<{ rcpt: string }>(
    `SELECT public.app_next_sequence_number($1, 'receipt', $2) AS rcpt`,
    [params.schoolId, `RCPT-${receiptYear}-`]
  );
  const receiptNumber = seqRes.rows[0]!.rcpt;

  const receiptSnapshot = {
    receiptNumber,
    studentId: params.studentId,
    studentName: `${stu.first_name} ${stu.last_name}`,
    admissionNumber: stu.admission_number,
    method: params.method,
    amountPaise: params.totalPaymentPaise,
    status: paymentStatus,
    allocations: allocationSnapshot,
    postedAt: payRes.rows[0]!.posted_at,
  };

  const rcptInsert = await client.query<{ id: string }>(
    `INSERT INTO public.receipts (school_id, payment_id, receipt_number, snapshot_json)
     VALUES ($1, $2, $3, $4::jsonb)
     RETURNING id`,
    [params.schoolId, paymentId, receiptNumber, JSON.stringify(receiptSnapshot)]
  );

  await writeAuditLog(client, {
    schoolId: params.schoolId,
    actorId: params.collectedBy ?? params.payerProfileId,
    operation: `payment.${params.method}.${paymentStatus}`,
    resourceType: 'fee_payment',
    resourceId: paymentId,
    requestId: params.requestId,
    changes: { amountPaise: params.totalPaymentPaise, receiptNumber },
  });

  await enqueueOutboxEvent(client, {
    schoolId: params.schoolId,
    eventType: 'payment.posted',
    eventKey: `payment.posted:${paymentId}`,
    payload: { paymentId, studentId: params.studentId, receiptNumber, amountPaise: params.totalPaymentPaise },
  });

  return {
    paymentId,
    receiptId: rcptInsert.rows[0]!.id,
    receiptNumber,
    status: paymentStatus,
    amountPaise: params.totalPaymentPaise,
    receipt: receiptSnapshot,
  };
}

export async function collectCashPayment(params: {
  actor: AuthenticatedActor;
  studentId: string;
  allocations: AllocationInput[];
  collectionDate?: string;
  remarks?: string;
  idempotencyKey: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'finance.manage');
  const totalPaise = params.allocations.reduce((sum, a) => sum + a.amountPaise, 0);

  const effectiveCollectionDate = params.collectionDate || getSchoolLocalDateIso();

  return withTransaction(
    async (client) => {
      const closedCheck = await client.query<{ id: string }>(
        `SELECT id FROM public.cash_closings
         WHERE school_id = $1 AND closing_date = $2::date
         LIMIT 1`,
        [params.actor.schoolId, effectiveCollectionDate]
      );
      if ((closedCheck.rowCount ?? 0) > 0) {
        throw new DomainError({
          code: ERROR_CODES.SESSION_LOCKED,
          message: 'Cash drawer has already been closed for this collection date.',
          httpStatus: 409,
        });
      }

      const claim = await claimIdempotencyKey(client, {
        schoolId: params.actor.schoolId,
        actorId: params.actor.userId,
        scope: 'payment.cash',
        key: params.idempotencyKey,
        payload: { studentId: params.studentId, allocations: params.allocations, collectionDate: effectiveCollectionDate },
      });
      if (!claim.claimed && claim.replayResponse) {
        return claim.replayResponse.body;
      }

      const posted = await lockAndPostAllocationsTx(client, {
        schoolId: params.actor.schoolId,
        studentId: params.studentId,
        payerProfileId: params.actor.userId,
        collectedBy: params.actor.userId,
        method: 'cash',
        environment: 'test',
        totalPaymentPaise: totalPaise,
        allocations: params.allocations,
        collectionDate: effectiveCollectionDate,
        idempotencyKey: `cash:${params.idempotencyKey}`,
        remarks: params.remarks,
        requestId: params.requestId,
      });

      await completeIdempotencyKey(client, {
        schoolId: params.actor.schoolId,
        scope: 'payment.cash',
        key: params.idempotencyKey,
        status: 'completed',
        responseStatus: 201,
        responseBody: posted,
      });

      return posted;
    },
    { retrySerialization: true }
  );
}

export async function createUpiPaymentOrder(params: {
  actor: AuthenticatedActor;
  studentId: string;
  allocations: AllocationInput[];
  idempotencyKey: string;
  requestId: string;
}) {
  await assertStudentFinanceAccess(params.actor, params.studentId);

  const sorted = [...params.allocations].sort((a, b) => a.studentFeeId.localeCompare(b.studentFeeId));
  const totalPaise = sorted.reduce((acc, a) => acc + a.amountPaise, 0);

  // Step 1: Validate balances, create durable payment_intent + charge reservations in DB transaction
  const intentData = await withTransaction(async (client) => {
    const claim = await claimIdempotencyKey(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      scope: 'payment.upi.order',
      key: params.idempotencyKey,
      payload: { studentId: params.studentId, allocations: sorted },
    });
    if (!claim.claimed && claim.replayResponse) {
      return { replayed: claim.replayResponse.body };
    }

    const feeIds = sorted.map((a) => a.studentFeeId);
    const feesRes = await client.query<{
      id: string;
      amount_paise: string;
      discount_paise: string;
      paid_paise: string;
      reserved_paise: string;
      status: string;
    }>(
      `SELECT id, amount_paise::text, discount_paise::text, paid_paise::text, reserved_paise::text, status
       FROM public.student_fees
       WHERE school_id = $1 AND student_id = $2 AND id = ANY($3::uuid[])
       ORDER BY id ASC FOR UPDATE`,
      [params.actor.schoolId, params.studentId, feeIds]
    );

    const feeMap = new Map(feesRes.rows.map((f) => [f.id, f]));
    for (const a of sorted) {
      const f = feeMap.get(a.studentFeeId);
      if (!f || f.status === 'paid' || f.status === 'waived' || f.status === 'cancelled') {
        throw new DomainError({ code: ERROR_CODES.FEE_BALANCE_CHANGED, message: 'Selected charge is no longer payable.', httpStatus: 409 });
      }
      const available =
        Number(f.amount_paise) - Number(f.discount_paise) - Number(f.paid_paise) - Number(f.reserved_paise);
      if (a.amountPaise > available) {
        throw new DomainError({
          code: ERROR_CODES.FEE_BALANCE_CHANGED,
          message: 'Charge already has a pending payment reservation or insufficient remaining balance.',
          httpStatus: 409,
        });
      }
    }

    for (const a of sorted) {
      await client.query(`UPDATE public.student_fees SET reserved_paise = reserved_paise + $2, updated_at = now() WHERE id = $1`, [
        a.studentFeeId,
        a.amountPaise,
      ]);
    }

    const intentId = crypto.randomUUID();
    const payloadHash = crypto.createHash('sha256').update(JSON.stringify(sorted)).digest('hex');

    await client.query(
      `INSERT INTO public.payment_intents (
         id, school_id, student_id, payer_profile_id, method, environment, amount_paise,
         requested_allocations, reservation_expires_at, status, idempotency_key, payload_hash
       ) VALUES ($1, $2, $3, $4, 'upi', 'test', $5, $6::jsonb, now() + interval '15 minutes', 'order_pending', $7, $8)`,
      [
        intentId,
        params.actor.schoolId,
        params.studentId,
        params.actor.userId,
        totalPaise,
        JSON.stringify(sorted),
        params.idempotencyKey,
        payloadHash,
      ]
    );

    return { intentId, totalPaise };
  });

  if ('replayed' in intentData) {
    return intentData.replayed;
  }

  // Step 2: Call Razorpay Orders API outside DB transaction lock (PAY-17)
  try {
    const receiptRef = `INT-${intentData.intentId.slice(0, 12)}`;
    const { order, keyId, environment } = await createRazorpayOrder({
      amountPaise: intentData.totalPaise,
      receipt: receiptRef,
      notes: {
        school_id: params.actor.schoolId,
        student_id: params.studentId,
        intent_id: intentData.intentId,
      },
    });

    const responseBody = {
      intentId: intentData.intentId,
      keyId,
      environment,
      orderId: order.id,
      amountPaise: order.amount,
      currency: order.currency,
      upiOnly: true,
    };

    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO public.payment_attempts (school_id, intent_id, provider, environment, provider_order_id, provider_status, amount_paise, receipt_ref)
         VALUES ($1, $2, 'razorpay', $3, $4, $5, $6, $7)`,
        [params.actor.schoolId, intentData.intentId, environment, order.id, order.status, order.amount, receiptRef]
      );
      await client.query(`UPDATE public.payment_intents SET status = 'checkout_pending', updated_at = now() WHERE id = $1`, [
        intentData.intentId,
      ]);
      await completeIdempotencyKey(client, {
        schoolId: params.actor.schoolId,
        scope: 'payment.upi.order',
        key: params.idempotencyKey,
        status: 'completed',
        responseStatus: 201,
        responseBody,
      });
    });

    return responseBody;
  } catch (err) {
    // Release reservation or mark uncertain for reconciliation instead of leaving hanging lock
    await dbQuery(`UPDATE public.payment_intents SET status = 'uncertain', updated_at = now() WHERE id = $1`, [
      intentData.intentId,
    ]).catch(() => undefined);
    throw err;
  }
}

export async function verifyUpiCheckoutAndPost(params: {
  actor: AuthenticatedActor;
  intentId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  requestId: string;
}) {
  // Load intent + stored provider order ID (never trust client order ID alone — PAY-02)
  const attemptRes = await dbQuery<{
    school_id: string;
    student_id: string;
    payer_profile_id: string;
    amount_paise: string;
    requested_allocations: AllocationInput[];
    provider_order_id: string;
    intent_status: string;
    environment: 'test' | 'live';
  }>(
    `SELECT pi.school_id, pi.student_id, pi.payer_profile_id, pi.amount_paise::text, pi.requested_allocations,
            pa.provider_order_id, pi.status AS intent_status, pi.environment
     FROM public.payment_intents pi
     JOIN public.payment_attempts pa ON pa.intent_id = pi.id
     WHERE pi.id = $1 AND pi.school_id = $2 AND pa.provider_order_id = $3
     LIMIT 1`,
    [params.intentId, params.actor.schoolId, params.razorpayOrderId]
  );

  const attempt = attemptRes.rows[0];
  if (!attempt) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Payment order attempt not found.', httpStatus: 404 });
  }

  await assertStudentFinanceAccess(params.actor, attempt.student_id);

  const sigValid = verifyRazorpayCheckoutSignature({
    storedOrderId: attempt.provider_order_id,
    razorpayPaymentId: params.razorpayPaymentId,
    razorpaySignature: params.razorpaySignature,
  });
  if (!sigValid) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Razorpay checkout signature verification failed.',
      httpStatus: 400,
    });
  }

  // Always check authoritative Razorpay payment capture state (PAY-05, PAY-06)
  const providerPayment = await fetchRazorpayPayment(params.razorpayPaymentId);
  if (
    !providerPayment.captured ||
    providerPayment.status !== 'captured' ||
    providerPayment.currency !== 'INR' ||
    providerPayment.method !== 'upi' ||
    providerPayment.order_id !== attempt.provider_order_id ||
    providerPayment.amount !== Number(attempt.amount_paise)
  ) {
    if (providerPayment.status === 'authorized' && !providerPayment.captured) {
      return { status: 'authorized_pending_capture', receipt: null };
    }
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Payment verification mismatch (method, capture state, currency, or amount).',
      httpStatus: 422,
    });
  }

  return withTransaction(
    async (client) => {
      // Check if webhook already posted this providerPaymentId cleanly (PAY-04)
      const existingPay = await client.query<{ id: string; receipt_number: string; status: string }>(
        `SELECT fp.id, r.receipt_number, fp.status
         FROM public.fee_payments fp
         LEFT JOIN public.receipts r ON r.payment_id = fp.id
         WHERE fp.provider_payment_id = $1 AND fp.environment = $2
         LIMIT 1`,
        [providerPayment.id, attempt.environment]
      );
      if (existingPay.rows[0]) {
        return {
          paymentId: existingPay.rows[0].id,
          receiptNumber: existingPay.rows[0].receipt_number,
          status: existingPay.rows[0].status,
          alreadyPosted: true,
        };
      }

      const posted = await lockAndPostAllocationsTx(client, {
        schoolId: attempt.school_id,
        studentId: attempt.student_id,
        payerProfileId: attempt.payer_profile_id,
        collectedBy: null,
        intentId: params.intentId,
        method: 'upi',
        environment: attempt.environment,
        totalPaymentPaise: Number(attempt.amount_paise),
        allocations: attempt.requested_allocations,
        providerPaymentId: providerPayment.id,
        providerOrderId: attempt.provider_order_id,
        idempotencyKey: `upi:${providerPayment.id}`,
        requestId: params.requestId,
        allowSuspenseOnConflict: true,
      });

      await client.query(`UPDATE public.payment_intents SET status = 'posted', updated_at = now() WHERE id = $1`, [
        params.intentId,
      ]);
      return posted;
    },
    { retrySerialization: true }
  );
}

export async function processRazorpayWebhookRaw(params: {
  rawBody: Buffer;
  signature: string | null;
  eventId: string | null;
  requestId: string;
}) {
  const sigOk = verifyRazorpayWebhookSignature(params.rawBody, params.signature);
  if (!sigOk) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Invalid webhook signature.',
      httpStatus: 401,
    });
  }

  const parsed = JSON.parse(params.rawBody.toString('utf8')) as {
    event?: string;
    payload?: {
      payment?: {
        entity?: {
          id: string;
          order_id: string | null;
          amount: number;
          currency: string;
          status: string;
          method: string;
          captured: boolean;
          notes?: { school_id?: string; intent_id?: string };
        };
      };
    };
  };

  const eventId = params.eventId || crypto.createHash('sha256').update(params.rawBody).digest('hex');
  const eventType = parsed.event || 'unknown';
  const payloadHash = crypto.createHash('sha256').update(params.rawBody).digest('hex');
  const entity = parsed.payload?.payment?.entity;

  return withTransaction(
    async (client) => {
      const insertEvt = await client.query<{ id: string }>(
        `INSERT INTO public.payment_webhook_events (
           school_id, provider, environment, provider_event_id, event_type, payload_sha256, payload_json, processing_state
         ) VALUES ($1, 'razorpay', 'test', $2, $3, $4, $5::jsonb, 'received')
         ON CONFLICT (provider, environment, provider_event_id) DO NOTHING
         RETURNING id`,
        [entity?.notes?.school_id ?? null, eventId, eventType, payloadHash, JSON.stringify(parsed)]
      );

      if (insertEvt.rowCount === 0) {
        return { duplicate: true, eventId };
      }

      if ((eventType === 'payment.captured' || eventType === 'order.paid') && entity?.order_id) {
        const attemptRes = await client.query<{
          school_id: string;
          student_id: string;
          payer_profile_id: string;
          intent_id: string;
          amount_paise: string;
          requested_allocations: AllocationInput[];
          environment: 'test' | 'live';
        }>(
          `SELECT pi.school_id, pi.student_id, pi.payer_profile_id, pi.id AS intent_id,
                  pi.amount_paise::text, pi.requested_allocations, pi.environment
           FROM public.payment_attempts pa
           JOIN public.payment_intents pi ON pi.id = pa.intent_id
           WHERE pa.provider_order_id = $1
           LIMIT 1 FOR UPDATE`,
          [entity.order_id]
        );
        const attempt = attemptRes.rows[0];
        if (!attempt) {
          await client.query(
            `UPDATE public.payment_webhook_events SET processing_state = 'quarantined', error_message = 'Unknown order_id', processed_at = now() WHERE id = $1`,
            [insertEvt.rows[0]!.id]
          );
          return { quarantined: true, eventId };
        }

        if (
          entity.method !== 'upi' ||
          entity.currency !== 'INR' ||
          entity.amount !== Number(attempt.amount_paise)
        ) {
          await client.query(
            `UPDATE public.payment_webhook_events SET processing_state = 'quarantined', error_message = 'Mismatch in method/currency/amount', processed_at = now() WHERE id = $1`,
            [insertEvt.rows[0]!.id]
          );
          return { quarantined: true, eventId };
        }

        const alreadyPosted = await client.query<{ id: string }>(
          `SELECT id FROM public.fee_payments WHERE provider_payment_id = $1 AND environment = $2 LIMIT 1`,
          [entity.id, attempt.environment]
        );

        if (alreadyPosted.rowCount === 0) {
          await lockAndPostAllocationsTx(client, {
            schoolId: attempt.school_id,
            studentId: attempt.student_id,
            payerProfileId: attempt.payer_profile_id,
            collectedBy: null,
            intentId: attempt.intent_id,
            method: 'upi',
            environment: attempt.environment,
            totalPaymentPaise: Number(attempt.amount_paise),
            allocations: attempt.requested_allocations,
            providerPaymentId: entity.id,
            providerOrderId: entity.order_id,
            idempotencyKey: `upi:${entity.id}`,
            requestId: params.requestId,
            allowSuspenseOnConflict: true,
          });
          await client.query(`UPDATE public.payment_intents SET status = 'posted', updated_at = now() WHERE id = $1`, [
            attempt.intent_id,
          ]);
        }
      }

      await client.query(
        `UPDATE public.payment_webhook_events SET processing_state = 'processed', processed_at = now() WHERE id = $1`,
        [insertEvt.rows[0]!.id]
      );

      return { processed: true, eventId };
    },
    { retrySerialization: true }
  );
}

export async function refundOrReversePayment(params: {
  actor: AuthenticatedActor;
  paymentId: string;
  amountPaise: number;
  reason: string;
  idempotencyKey: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'finance.refund');

  const prep = await withTransaction(async (client) => {
    const claim = await claimIdempotencyKey(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      scope: 'payment.refund',
      key: params.idempotencyKey,
      payload: { paymentId: params.paymentId, amountPaise: params.amountPaise },
    });
    if (!claim.claimed && claim.replayResponse) {
      return { replayed: claim.replayResponse.body };
    }

    const payRes = await client.query<{
      id: string;
      method: 'cash' | 'upi';
      amount_paise: string;
      status: string;
      provider_payment_id: string | null;
    }>(
      `SELECT id, method, amount_paise::text, status, provider_payment_id
       FROM public.fee_payments
       WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.paymentId, params.actor.schoolId]
    );
    const payment = payRes.rows[0];
    if (!payment || payment.status === 'refunded' || payment.status === 'reversed') {
      throw new DomainError({ code: ERROR_CODES.VERSION_CONFLICT, message: 'Payment cannot be refunded/reversed again.', httpStatus: 409 });
    }
    const priorRefRes = await client.query<{ refunded_paise: string }>(
      `SELECT COALESCE(SUM(amount_paise), 0)::text AS refunded_paise
       FROM public.refunds
       WHERE school_id = $1 AND payment_id = $2 AND status IN ('pending', 'confirmed')`,
      [params.actor.schoolId, payment.id]
    );
    const alreadyRefundedPaise = Number(priorRefRes.rows[0]?.refunded_paise ?? 0);
    const remainingRefundablePaise = Number(payment.amount_paise) - alreadyRefundedPaise;
    if (params.amountPaise > remainingRefundablePaise) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Refund exceeds remaining refundable balance on this payment.',
        httpStatus: 422,
      });
    }

    const refRes = await client.query<{ id: string }>(
      `INSERT INTO public.refunds (school_id, payment_id, method, amount_paise, reason, status, authorized_by, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7)
       RETURNING id`,
      [params.actor.schoolId, payment.id, payment.method, params.amountPaise, params.reason, params.actor.userId, params.idempotencyKey]
    );

    return {
      refundId: refRes.rows[0]!.id,
      method: payment.method,
      providerPaymentId: payment.provider_payment_id,
      fullPaymentPaise: Number(payment.amount_paise),
      alreadyRefundedPaise,
    };
  });

  if ('replayed' in prep) return prep.replayed;

  let providerRefundId: string | null = null;
  if (prep.method === 'upi' && prep.providerPaymentId) {
    const rpRefund = await createRazorpayRefund({
      providerPaymentId: prep.providerPaymentId,
      amountPaise: params.amountPaise,
      notes: { reason: params.reason },
    });
    providerRefundId = rpRefund.id;
  }

  return withTransaction(async (client) => {
    const totalRefundedAfter = (prep.alreadyRefundedPaise ?? 0) + params.amountPaise;
    const newPayStatus =
      totalRefundedAfter >= prep.fullPaymentPaise
        ? prep.method === 'cash'
          ? 'reversed'
          : 'refunded'
        : 'partially_refunded';

    await client.query(
      `UPDATE public.refunds SET status = 'confirmed', provider_refund_id = $2, confirmed_at = now(), updated_at = now() WHERE id = $1`,
      [prep.refundId, providerRefundId]
    );

    await client.query(`UPDATE public.fee_payments SET status = $2 WHERE id = $1`, [params.paymentId, newPayStatus]);

    // Reverse allocations back onto student_fees non-destructively (never DELETE!),
    // subtracting any previously confirmed partial reversals so cumulative partial refunds
    // advance cleanly across all allocated charges.
    let remainingToReverse = params.amountPaise;
    const allocs = await client.query<{ id: string; student_fee_id: string; reversible_paise: string }>(
      `SELECT pa.id,
              pa.student_fee_id,
              GREATEST(
                0,
                pa.amount_paise - COALESCE((
                  SELECT SUM(rev.amount_paise)
                  FROM public.payment_allocations rev
                  WHERE rev.school_id = pa.school_id
                    AND rev.reverses_allocation_id = pa.id
                    AND rev.is_reversal = true
                ), 0)
              )::text AS reversible_paise
       FROM public.payment_allocations pa
       WHERE pa.school_id = $1
         AND pa.payment_id = $2
         AND pa.is_reversal = false
       ORDER BY pa.posted_at DESC`,
      [params.actor.schoolId, params.paymentId]
    );

    for (const al of allocs.rows) {
      if (remainingToReverse <= 0) break;
      const reversiblePaise = Number(al.reversible_paise);
      if (reversiblePaise <= 0) continue;
      const revAmount = Math.min(remainingToReverse, reversiblePaise);
      await client.query(
        `INSERT INTO public.payment_allocations (school_id, payment_id, student_fee_id, amount_paise, is_reversal, reverses_allocation_id)
         VALUES ($1, $2, $3, $4, true, $5)`,
        [params.actor.schoolId, params.paymentId, al.student_fee_id, revAmount, al.id]
      );
      await client.query(
        `UPDATE public.student_fees
         SET paid_paise = GREATEST(0, paid_paise - $2),
             status = CASE
               WHEN GREATEST(0, paid_paise - $2) >= GREATEST(0, amount_paise - discount_paise) THEN 'paid'
               WHEN GREATEST(0, paid_paise - $2) = 0 THEN 'due'
               ELSE 'partial'
             END,
             version = version + 1,
             updated_at = now()
         WHERE id = $1`,
        [al.student_fee_id, revAmount]
      );
      remainingToReverse -= revAmount;
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'payment.refund_confirmed',
      resourceType: 'refund',
      resourceId: prep.refundId,
      requestId: params.requestId,
      reason: params.reason,
      changes: { amountPaise: params.amountPaise, providerRefundId },
    });

    const body = { refundId: prep.refundId, status: 'confirmed', providerRefundId, paymentStatus: newPayStatus };
    await completeIdempotencyKey(client, {
      schoolId: params.actor.schoolId,
      scope: 'payment.refund',
      key: params.idempotencyKey,
      status: 'completed',
      responseStatus: 200,
      responseBody: body,
    });
    return body;
  });
}

// -----------------------------------------------------------------------------
// Fee Categories, Versioned Structures, Bulk Charge Generation & Adjustments
// -----------------------------------------------------------------------------
export async function createFeeCategory(params: {
  actor: AuthenticatedActor;
  code: string;
  name: string;
  description?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'finance.manage');
  return withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO public.fee_categories (school_id, code, name, description)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (school_id, code) DO UPDATE SET name = EXCLUDED.name, description = COALESCE(EXCLUDED.description, public.fee_categories.description), updated_at = now()
       RETURNING *`,
      [params.actor.schoolId, params.code.trim().toUpperCase(), params.name.trim(), params.description?.trim() ?? null]
    );
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'finance.category_upsert',
      resourceType: 'fee_category',
      resourceId: res.rows[0].id,
      requestId: params.requestId,
    });
    return res.rows[0];
  });
}

export async function upsertFeeStructure(params: {
  actor: AuthenticatedActor;
  structureId?: string;
  academicSessionId?: string;
  classOfferingId?: string;
  feeCategoryId?: string;
  amountPaise: number;
  frequency?: 'monthly' | 'term' | 'annual' | 'one_time';
  dueDate: string;
  isActive?: boolean;
  requestId: string;
}) {
  requirePermission(params.actor, 'finance.manage');

  return withTransaction(async (client) => {
    if (params.structureId) {
      const checkRes = await client.query<{ session_status: string }>(
        `SELECT sess.status AS session_status
         FROM public.fee_structures fs
         JOIN public.academic_sessions sess ON sess.id = fs.academic_session_id
         WHERE fs.id = $1 AND fs.school_id = $2
         LIMIT 1`,
        [params.structureId, params.actor.schoolId]
      );
      if (!checkRes.rows[0]) {
        throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Fee structure not found.', httpStatus: 404 });
      }
      if (checkRes.rows[0].session_status === 'archived') {
        throw new DomainError({
          code: ERROR_CODES.SESSION_LOCKED,
          message: 'Fee tariffs for archived academic sessions are read-only.',
          httpStatus: 409,
        });
      }

      // PAY-21: Updating a fee structure increments version & updates future template ONLY; never rewrites issued student_fees
      const updated = await client.query(
        `UPDATE public.fee_structures
         SET amount_paise = $3,
             due_date = $4::date,
             is_active = COALESCE($5, is_active),
             version = version + 1,
             updated_at = now()
         WHERE id = $1 AND school_id = $2
         RETURNING *`,
        [params.structureId, params.actor.schoolId, params.amountPaise, params.dueDate, params.isActive ?? null]
      );
      await writeAuditLog(client, {
        schoolId: params.actor.schoolId,
        actorId: params.actor.userId,
        actorRole: params.actor.activeRole,
        operation: 'finance.structure_update',
        resourceType: 'fee_structure',
        resourceId: params.structureId,
        requestId: params.requestId,
        changes: { amountPaise: params.amountPaise, dueDate: params.dueDate },
      });
      return updated.rows[0];
    }

    if (!params.academicSessionId || !params.classOfferingId || !params.feeCategoryId) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'academicSessionId, classOfferingId, and feeCategoryId are required when creating a fee structure.',
        httpStatus: 400,
      });
    }

    const sessRes = await client.query<{ status: string }>(
      `SELECT status FROM public.academic_sessions WHERE id = $1 AND school_id = $2 LIMIT 1`,
      [params.academicSessionId, params.actor.schoolId]
    );
    if (!sessRes.rows[0]) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Academic session not found.', httpStatus: 404 });
    }
    if (sessRes.rows[0].status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Fee tariffs cannot be created in an archived academic session.',
        httpStatus: 409,
      });
    }

    const ins = await client.query(
      `INSERT INTO public.fee_structures (
         school_id, academic_session_id, class_offering_id, fee_category_id, amount_paise, frequency, due_date, is_active
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::date, true)
       ON CONFLICT (school_id, academic_session_id, class_offering_id, fee_category_id, frequency) WHERE is_active = true
       DO UPDATE SET amount_paise = EXCLUDED.amount_paise, due_date = EXCLUDED.due_date, version = public.fee_structures.version + 1, updated_at = now()
       RETURNING *`,
      [
        params.actor.schoolId,
        params.academicSessionId,
        params.classOfferingId,
        params.feeCategoryId,
        params.amountPaise,
        params.frequency ?? 'monthly',
        params.dueDate,
      ]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'finance.structure_upsert',
      resourceType: 'fee_structure',
      resourceId: ins.rows[0].id,
      requestId: params.requestId,
      changes: { amountPaise: params.amountPaise, frequency: params.frequency ?? 'monthly' },
    });
    return ins.rows[0];
  });
}

function buildValidSessionMonths(session: {
  name: string;
  startDate?: string | null;
  endDate?: string | null;
}): Array<{ key: string; monthName: string; monthIndex: number; year: number; label: string }> {
  if (session.startDate && session.endDate) {
    const startMatch = session.startDate.match(/^(\d{4})-(\d{2})-\d{2}/);
    const endMatch = session.endDate.match(/^(\d{4})-(\d{2})-\d{2}/);
    if (startMatch && endMatch) {
      let curYear = Number(startMatch[1]);
      let curMonth = Number(startMatch[2]);
      const endYear = Number(endMatch[1]);
      const endMonth = Number(endMatch[2]);
      if (
        curMonth >= 1 &&
        curMonth <= 12 &&
        endMonth >= 1 &&
        endMonth <= 12 &&
        (curYear < endYear || (curYear === endYear && curMonth <= endMonth))
      ) {
        const list: Array<{ key: string; monthName: string; monthIndex: number; year: number; label: string }> = [];
        const monthNames = [
          'January', 'February', 'March', 'April', 'May', 'June',
          'July', 'August', 'September', 'October', 'November', 'December',
        ];
        let guard = 0;
        while ((curYear < endYear || (curYear === endYear && curMonth <= endMonth)) && guard < 24) {
          const monthName = monthNames[curMonth - 1]!;
          list.push({
            key: `${curYear}-${String(curMonth).padStart(2, '0')}`,
            monthName,
            monthIndex: curMonth,
            year: curYear,
            label: `${monthName} ${curYear}`,
          });
          curMonth++;
          if (curMonth > 12) {
            curMonth = 1;
            curYear++;
          }
          guard++;
        }
        return list;
      }
    }
  }

  return getAcademicMonthsForSession(session.name).map((m) => ({
    key: `${m.year}-${String(m.monthIndex).padStart(2, '0')}`,
    monthName: m.month,
    monthIndex: m.monthIndex,
    year: m.year,
    label: m.label,
  }));
}

export function isStructureCompatibleWithPeriod(
  frequency: string,
  periodKey: string,
  configuredTermKeys: readonly string[] = []
): boolean {
  const norm = periodKey.trim().toUpperCase();
  const isOneTimePeriod = /^(ADMISSION|ONE[-_\s]?TIME)$/.test(norm);
  const isAnnualPeriod = /^(ANNUAL|YEARLY)$/.test(norm);
  const quarterMatch = norm.match(/^(?:QUARTER|Q)[-_ ]?(\d+)$/);
  const isQuarterPeriod = Boolean(quarterMatch && Number(quarterMatch[1]) >= 1 && Number(quarterMatch[1]) <= 4);
  const termMatch = norm.match(/^TERM[-_ ]?(\d+)$/);
  const isNumericTermPeriod = Boolean(termMatch && Number(termMatch[1]) >= 1 && Number(termMatch[1]) <= 4);
  const isConfiguredTerm = configuredTermKeys.some((t) => t.trim().toUpperCase() === norm);

  const isoMonthMatch = norm.match(/^(\d{4})-(\d{2})$/);
  const isIsoMonth = Boolean(isoMonthMatch && Number(isoMonthMatch[2]) >= 1 && Number(isoMonthMatch[2]) <= 12);
  const cleanM = cleanMonthName(periodKey);
  const isNamedMonth = Boolean(cleanM && !isOneTimePeriod && !isAnnualPeriod && !isQuarterPeriod && !isNumericTermPeriod);
  const isMonthlyPeriod = isIsoMonth || isNamedMonth;

  if (frequency === 'one_time') return isOneTimePeriod;
  if (frequency === 'annual') return isAnnualPeriod;
  if (frequency === 'quarterly') return isQuarterPeriod || isNumericTermPeriod;
  if (frequency === 'term') return isQuarterPeriod || isNumericTermPeriod || isConfiguredTerm;
  if (frequency === 'monthly') return isMonthlyPeriod;
  return false;
}

export function normalizePeriodKeyForSession(
  sessionInput: string | { name: string; startDate?: string | null; endDate?: string | null },
  rawPeriodOrMonth: string,
  configuredTermNames: readonly string[] = []
): {
  periodKey: string;
  monthLabel: string;
} {
  const sessionObj = typeof sessionInput === 'string' ? { name: sessionInput } : sessionInput;
  const trimmed = rawPeriodOrMonth.trim();
  const upper = trimmed.toUpperCase();

  if (!trimmed) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Billing period is required.',
      httpStatus: 422,
    });
  }

  if (/^(ADMISSION|ONE[-_\s]?TIME)$/.test(upper)) {
    return { periodKey: 'ADMISSION', monthLabel: 'Admission Charge' };
  }

  if (/^(ANNUAL|YEARLY)$/.test(upper)) {
    return { periodKey: 'ANNUAL', monthLabel: 'Annual Charge' };
  }

  const quarterMatch = upper.match(/^(?:QUARTER|Q)[-_ ]?(\d+)$/);
  if (quarterMatch) {
    const q = Number(quarterMatch[1]);
    if (q < 1 || q > 4) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Invalid quarter '${trimmed}'. Allowed quarter identifiers are Q1, Q2, Q3, and Q4.`,
        httpStatus: 422,
      });
    }
    return { periodKey: `Q${q}`, monthLabel: `Quarter ${q}` };
  }

  const termMatch = upper.match(/^TERM[-_ ]?(\d+)$/);
  if (termMatch) {
    const t = Number(termMatch[1]);
    if (t < 1 || t > 4) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Invalid term '${trimmed}'. Allowed term identifiers are TERM-1 through TERM-4.`,
        httpStatus: 422,
      });
    }
    return { periodKey: `TERM-${t}`, monthLabel: `Term ${t}` };
  }

  const matchedConfiguredTerm = configuredTermNames.find((t) => t.trim().toUpperCase() === upper);
  if (matchedConfiguredTerm) {
    return { periodKey: upper, monthLabel: matchedConfiguredTerm.trim() };
  }

  const validMonths = buildValidSessionMonths(sessionObj);
  const firstMonthKey = validMonths[0]?.key;
  const lastMonthKey = validMonths[validMonths.length - 1]?.key;

  const isoMonthMatch = trimmed.match(/^(\d{4})-(\d{1,2})$/);
  if (isoMonthMatch) {
    const yr = Number(isoMonthMatch[1]);
    const mo = Number(isoMonthMatch[2]);
    if (isoMonthMatch[2]!.length !== 2 || mo < 1 || mo > 12) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Invalid billing month '${trimmed}'. Expected valid YYYY-MM format (01-12).`,
        httpStatus: 422,
      });
    }
    const canonicalKey = `${yr}-${String(mo).padStart(2, '0')}`;
    const found = validMonths.find((m) => m.key === canonicalKey);
    if (!found) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Billing month '${canonicalKey}' falls outside academic session ${sessionObj.name} (${firstMonthKey} to ${lastMonthKey}).`,
        httpStatus: 422,
      });
    }
    return { periodKey: found.key, monthLabel: found.label };
  }

  const cleanMonth = cleanMonthName(trimmed);
  if (cleanMonth) {
    const explicitYearMatch = trimmed.match(/\b(\d{4})\b/);
    const monthNum = getMonthNumber(cleanMonth);
    if (explicitYearMatch) {
      const explicitYear = Number(explicitYearMatch[1]);
      const canonicalKey = `${explicitYear}-${String(monthNum).padStart(2, '0')}`;
      const found = validMonths.find((m) => m.key === canonicalKey);
      if (!found) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: `Billing month '${trimmed}' (${canonicalKey}) falls outside academic session ${sessionObj.name} (${firstMonthKey} to ${lastMonthKey}).`,
          httpStatus: 422,
        });
      }
      return { periodKey: found.key, monthLabel: found.label };
    }

    const foundByMonth = validMonths.find((m) => m.monthIndex === monthNum);
    if (!foundByMonth) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Month '${cleanMonth}' does not fall inside academic session ${sessionObj.name} boundaries.`,
        httpStatus: 422,
      });
    }
    return { periodKey: foundByMonth.key, monthLabel: foundByMonth.label };
  }

  throw new DomainError({
    code: ERROR_CODES.VALIDATION_FAILED,
    message: `Unsupported billing period identifier '${trimmed}'. Use session month (e.g. April or 2026-04), Q1-Q4, TERM-1..4, ANNUAL, or ADMISSION.`,
    httpStatus: 422,
  });
}

/**
 * Generates idempotent initial ('one_time' / 'annual') fee charges for newly
 * admitted or direct-enrolled students across online approvals, direct admissions,
 * and bulk imports without prematurely billing monthly tuition as INITIAL-DUE.
 */
export async function generateInitialEnrollmentFeesTx(
  client: PoolClient,
  params: {
    schoolId: string;
    academicSessionId: string;
    classOfferingId: string;
    enrollmentId: string;
    studentId: string;
  }
): Promise<number> {
  const structures = await client.query<{
    id: string;
    fee_category_id: string;
    amount_paise: string;
    due_date: string;
    frequency: string;
    cat_name: string;
  }>(
    `SELECT fs.id, fs.fee_category_id, fs.amount_paise::text, fs.due_date::text, fs.frequency, fc.name AS cat_name
     FROM public.fee_structures fs
     JOIN public.fee_categories fc ON fc.id = fs.fee_category_id
     WHERE fs.school_id = $1
       AND fs.academic_session_id = $2
       AND fs.class_offering_id = $3
       AND fs.is_active = true
       AND fs.frequency IN ('one_time', 'annual')`,
    [params.schoolId, params.academicSessionId, params.classOfferingId]
  );

  let created = 0;
  for (const fs of structures.rows) {
    const amount = Number(fs.amount_paise);
    if (amount <= 0) continue;

    if (fs.frequency === 'one_time') {
      const priorOneTime = await client.query<{ id: string }>(
        `SELECT id FROM public.student_fees
         WHERE school_id = $1 AND student_id = $2 AND fee_category_id = $3 AND status <> 'cancelled'
         LIMIT 1`,
        [params.schoolId, params.studentId, fs.fee_category_id]
      );
      if ((priorOneTime.rowCount ?? 0) > 0) continue;
    }

    const periodKey = fs.frequency === 'one_time' ? 'ADMISSION' : 'ANNUAL';
    const monthLabel = fs.frequency === 'one_time' ? 'Admission Charge' : 'Annual Charge';
    const ins = await client.query(
      `INSERT INTO public.student_fees (
         school_id, student_id, enrollment_id, academic_session_id, fee_structure_id, fee_category_id,
         period_key, month_label, description_snapshot, amount_paise, status, due_date
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'due', $11::date)
       ON CONFLICT (school_id, enrollment_id, fee_category_id, period_key) DO NOTHING
       RETURNING id`,
      [
        params.schoolId,
        params.studentId,
        params.enrollmentId,
        params.academicSessionId,
        fs.id,
        fs.fee_category_id,
        periodKey,
        monthLabel,
        `${fs.cat_name} — ${monthLabel}`,
        amount,
        fs.due_date,
      ]
    );
    if ((ins.rowCount ?? 0) > 0) created++;
  }
  return created;
}

export async function generateStudentFeesFromStructure(params: {
  actor: AuthenticatedActor;
  academicSessionId: string;
  classOfferingId?: string;
  feeStructureId?: string;
  periodKey: string;
  monthLabel?: string;
  dueDate?: string;
  idempotencyKey: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'finance.manage');

  return withTransaction(async (client) => {
    const sessRes = await client.query<{
      name: string;
      status: string;
      start_date: string;
      end_date: string;
    }>(
      `SELECT name, status, start_date::text, end_date::text
       FROM public.academic_sessions
       WHERE id = $1 AND school_id = $2
       LIMIT 1`,
      [params.academicSessionId, params.actor.schoolId]
    );
    const sess = sessRes.rows[0];
    if (!sess) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Academic session not found.', httpStatus: 404 });
    }
    if (sess.status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Cannot generate fee charges in an archived academic session.',
        httpStatus: 409,
      });
    }

    const termsRes = await client.query<{ name: string }>(
      `SELECT name FROM public.exam_terms WHERE school_id = $1 AND academic_session_id = $2`,
      [params.actor.schoolId, params.academicSessionId]
    );
    const configuredTerms = termsRes.rows.map((r) => r.name);

    const normalized = normalizePeriodKeyForSession(
      { name: sess.name, startDate: sess.start_date, endDate: sess.end_date },
      params.periodKey,
      configuredTerms
    );
    const finalPeriodKey = normalized.periodKey;
    const finalLabel = params.monthLabel?.trim() || normalized.monthLabel;

    const claim = await claimIdempotencyKey(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      scope: 'finance.generate_charges',
      key: params.idempotencyKey,
      payload: {
        academicSessionId: params.academicSessionId,
        classOfferingId: params.classOfferingId ?? null,
        feeStructureId: params.feeStructureId ?? null,
        periodKey: finalPeriodKey,
      },
    });
    if (!claim.claimed && claim.replayResponse) {
      return claim.replayResponse.body;
    }

    const structsRes = await client.query<{
      id: string;
      class_offering_id: string;
      fee_category_id: string;
      category_name: string;
      amount_paise: string;
      frequency: string;
      due_date: string;
    }>(
      `SELECT fs.id, fs.class_offering_id, fs.fee_category_id, fc.name AS category_name,
              fs.amount_paise::text, fs.frequency, fs.due_date::text
       FROM public.fee_structures fs
       JOIN public.fee_categories fc ON fc.id = fs.fee_category_id
       WHERE fs.school_id = $1
         AND fs.academic_session_id = $2
         AND fs.is_active = true
         ${params.classOfferingId ? 'AND fs.class_offering_id = $3' : ''}
         ${params.feeStructureId ? `AND fs.id = $${params.classOfferingId ? 4 : 3}` : ''}`,
      [
        params.actor.schoolId,
        params.academicSessionId,
        ...(params.classOfferingId ? [params.classOfferingId] : []),
        ...(params.feeStructureId ? [params.feeStructureId] : []),
      ]
    );

    if (structsRes.rowCount === 0) {
      throw new DomainError({
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: 'No active fee structures matched the selection.',
        httpStatus: 404,
      });
    }

    let generatedCount = 0;
    let skippedCount = 0;
    let compatibleStructureCount = 0;

    for (const fs of structsRes.rows) {
      const compatible = isStructureCompatibleWithPeriod(fs.frequency, finalPeriodKey, configuredTerms);
      if (!compatible) {
        if (params.feeStructureId) {
          throw new DomainError({
            code: ERROR_CODES.VALIDATION_FAILED,
            message: `Fee structure "${fs.category_name}" (${fs.frequency}) is not compatible with billing period "${finalPeriodKey}".`,
            httpStatus: 422,
          });
        }
        continue;
      }
      compatibleStructureCount++;

      const enrollments = await client.query<{ id: string; student_id: string }>(
        `SELECT id, student_id FROM public.student_enrollments
         WHERE school_id = $1 AND academic_session_id = $2 AND class_offering_id = $3 AND status IN ('active', 'prepared')`,
        [params.actor.schoolId, params.academicSessionId, fs.class_offering_id]
      );

      for (const enr of enrollments.rows) {
        if (fs.frequency === 'one_time') {
          const priorOneTime = await client.query<{ id: string }>(
            `SELECT id FROM public.student_fees
             WHERE school_id = $1 AND student_id = $2 AND fee_category_id = $3 AND status <> 'cancelled'
             LIMIT 1`,
            [params.actor.schoolId, enr.student_id, fs.fee_category_id]
          );
          if ((priorOneTime.rowCount ?? 0) > 0) {
            skippedCount++;
            continue;
          }
        } else if (fs.frequency === 'annual') {
          const priorAnnual = await client.query<{ id: string }>(
            `SELECT id FROM public.student_fees
             WHERE school_id = $1 AND enrollment_id = $2 AND fee_category_id = $3 AND status <> 'cancelled'
             LIMIT 1`,
            [params.actor.schoolId, enr.id, fs.fee_category_id]
          );
          if ((priorAnnual.rowCount ?? 0) > 0) {
            skippedCount++;
            continue;
          }
        }

        const desc = `${fs.category_name} — ${finalLabel}`;
        const ins = await client.query(
          `INSERT INTO public.student_fees (
             school_id, student_id, enrollment_id, academic_session_id, fee_structure_id, fee_category_id,
             period_key, month_label, description_snapshot, amount_paise, due_date, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, 'due')
           ON CONFLICT (school_id, enrollment_id, fee_category_id, period_key) DO NOTHING
           RETURNING id`,
          [
            params.actor.schoolId,
            enr.student_id,
            enr.id,
            params.academicSessionId,
            fs.id,
            fs.fee_category_id,
            finalPeriodKey,
            finalLabel,
            desc,
            Number(fs.amount_paise),
            params.dueDate || fs.due_date,
          ]
        );
        if (ins.rowCount && ins.rowCount > 0) generatedCount++;
        else skippedCount++;
      }
    }

    if (compatibleStructureCount === 0) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `No active fee structures matched billing period "${finalPeriodKey}". Verify fee frequency and period format.`,
        httpStatus: 422,
      });
    }

    const result = { generatedCount, skippedCount, periodKey: finalPeriodKey, monthLabel: finalLabel };
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'finance.generate_charges',
      resourceType: 'fee_batch',
      resourceId: params.academicSessionId,
      requestId: params.requestId,
      changes: result,
    });

    await completeIdempotencyKey(client, {
      schoolId: params.actor.schoolId,
      scope: 'finance.generate_charges',
      key: params.idempotencyKey,
      status: 'completed',
      responseStatus: 201,
      responseBody: result,
    });

    return result;
  });
}

export async function applyStudentFeeAdjustment(params: {
  actor: AuthenticatedActor;
  studentFeeId: string;
  adjustmentType: 'discount' | 'waiver' | 'late_fee' | 'correction';
  amountPaise: number;
  reason: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'finance.manage');

  return withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      amount_paise: string;
      discount_paise: string;
      paid_paise: string;
      status: string;
    }>(
      `SELECT id, amount_paise::text, discount_paise::text, paid_paise::text, status
       FROM public.student_fees WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.studentFeeId, params.actor.schoolId]
    );
    const fee = res.rows[0];
    if (!fee || fee.status === 'cancelled') {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Fee item not found or cancelled.', httpStatus: 404 });
    }

    let nextAmount = Number(fee.amount_paise);
    let nextDiscount = Number(fee.discount_paise);
    const paid = Number(fee.paid_paise);

    if (params.adjustmentType === 'late_fee') {
      nextAmount += params.amountPaise;
    } else if (params.adjustmentType === 'waiver') {
      nextDiscount = Math.max(0, nextAmount - paid);
    } else {
      nextDiscount = Math.min(nextAmount - paid, nextDiscount + params.amountPaise);
    }

    const netDue = Math.max(0, nextAmount - nextDiscount);
    const nextStatus =
      params.adjustmentType === 'waiver' && paid === 0
        ? 'waived'
        : paid >= netDue
          ? 'paid'
          : paid > 0
            ? 'partial'
            : 'due';

    await client.query(
      `INSERT INTO public.fee_adjustments (school_id, student_fee_id, adjustment_type, amount_paise, reason, approved_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [params.actor.schoolId, fee.id, params.adjustmentType, params.amountPaise, params.reason.trim(), params.actor.userId]
    );

    const updated = await client.query(
      `UPDATE public.student_fees
       SET amount_paise = $3, discount_paise = $4, status = $5, version = version + 1, updated_at = now()
       WHERE id = $1 AND school_id = $2
       RETURNING *`,
      [fee.id, params.actor.schoolId, nextAmount, nextDiscount, nextStatus]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: `finance.adjustment.${params.adjustmentType}`,
      resourceType: 'student_fee',
      resourceId: fee.id,
      requestId: params.requestId,
      reason: params.reason,
      changes: { amountPaise: params.amountPaise, nextAmount, nextDiscount, nextStatus },
    });

    return updated.rows[0];
  });
}

// -----------------------------------------------------------------------------
// Daily Cash Closing (PAY-19) & UPI / Reconciliation Desk (PAY-07, PAY-08)
// -----------------------------------------------------------------------------
export async function listCashClosings(actor: AuthenticatedActor, closingDate?: string) {
  requirePermission(actor, 'finance.read');
  const targetDate = closingDate || getSchoolLocalDateIso();

  const [closingsRes, liveRes] = await Promise.all([
    dbQuery(
      `SELECT cc.*, p.full_name AS closed_by_name
       FROM public.cash_closings cc
       LEFT JOIN public.profiles p ON p.id = cc.closed_by
       WHERE cc.school_id = $1
       ORDER BY cc.closing_date DESC
       LIMIT 30`,
      [actor.schoolId]
    ),
    dbQuery<{ cash_collected_paise: string; cash_refunded_paise: string }>(
      `SELECT
         COALESCE((SELECT SUM(amount_paise) FROM public.fee_payments WHERE school_id = $1 AND method = 'cash' AND status IN ('posted', 'partially_refunded', 'refunded', 'reversed') AND collection_date = $2::date), 0)::text AS cash_collected_paise,
         COALESCE((SELECT SUM(amount_paise) FROM public.refunds WHERE school_id = $1 AND method = 'cash' AND status = 'confirmed' AND (confirmed_at AT TIME ZONE 'Asia/Kolkata')::date = $2::date), 0)::text AS cash_refunded_paise`,
      [actor.schoolId, targetDate]
    ),
  ]);

  const collected = Number(liveRes.rows[0]?.cash_collected_paise ?? 0);
  const refunded = Number(liveRes.rows[0]?.cash_refunded_paise ?? 0);

  return {
    targetDate,
    liveSystemCashPaise: collected - refunded,
    cashCollectedPaise: collected,
    cashRefundedPaise: refunded,
    closings: closingsRes.rows,
  };
}

export async function recordCashClosing(params: {
  actor: AuthenticatedActor;
  closingDate: string;
  declaredCashPaise: number;
  notes?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'finance.manage');

  return withTransaction(async (client) => {
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM public.cash_closings WHERE school_id = $1 AND closing_date = $2::date LIMIT 1`,
      [params.actor.schoolId, params.closingDate]
    );
    if (existing.rowCount && existing.rowCount > 0) {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'Cash drawer has already been closed for this date.',
        httpStatus: 409,
      });
    }

    const agg = await client.query<{ cash_collected_paise: string; cash_refunded_paise: string }>(
      `SELECT
         COALESCE((SELECT SUM(amount_paise) FROM public.fee_payments WHERE school_id = $1 AND method = 'cash' AND status IN ('posted', 'partially_refunded', 'refunded', 'reversed') AND collection_date = $2::date), 0)::text AS cash_collected_paise,
         COALESCE((SELECT SUM(amount_paise) FROM public.refunds WHERE school_id = $1 AND method = 'cash' AND status = 'confirmed' AND (confirmed_at AT TIME ZONE 'Asia/Kolkata')::date = $2::date), 0)::text AS cash_refunded_paise`,
      [params.actor.schoolId, params.closingDate]
    );

    const systemCashPaise = Number(agg.rows[0]?.cash_collected_paise ?? 0) - Number(agg.rows[0]?.cash_refunded_paise ?? 0);
    const variancePaise = params.declaredCashPaise - systemCashPaise;

    const ins = await client.query(
      `INSERT INTO public.cash_closings (
         school_id, closing_date, system_cash_paise, declared_cash_paise, variance_paise, notes, closed_by
       ) VALUES ($1, $2::date, $3, $4, $5, $6, $7)
       RETURNING *`,
      [params.actor.schoolId, params.closingDate, systemCashPaise, params.declaredCashPaise, variancePaise, params.notes?.trim() ?? null, params.actor.userId]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'finance.cash_closing',
      resourceType: 'cash_closing',
      resourceId: ins.rows[0].id,
      requestId: params.requestId,
      changes: { closingDate: params.closingDate, systemCashPaise, declaredCashPaise: params.declaredCashPaise, variancePaise },
    });

    return ins.rows[0];
  });
}

export async function listReconciliationsAndPayments(actor: AuthenticatedActor) {
  requirePermission(actor, 'finance.read');

  const [reconsRes, intentsRes, paymentsRes] = await Promise.all([
    dbQuery(
      `SELECT * FROM public.payment_reconciliations WHERE school_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [actor.schoolId]
    ),
    dbQuery(
      `SELECT pi.id, pi.student_id, st.admission_number, (st.first_name || ' ' || st.last_name) AS student_name,
              pi.amount_paise::text, pi.status, pi.reservation_expires_at, pi.created_at,
              pa.provider_order_id
       FROM public.payment_intents pi
       JOIN public.students st ON st.id = pi.student_id
       LEFT JOIN public.payment_attempts pa ON pa.intent_id = pi.id
       WHERE pi.school_id = $1 AND pi.status IN ('order_pending', 'checkout_pending', 'uncertain', 'expired')
       ORDER BY pi.created_at DESC LIMIT 50`,
      [actor.schoolId]
    ),
    dbQuery(
      `SELECT fp.id, fp.student_id, st.admission_number, (st.first_name || ' ' || st.last_name) AS student_name,
              fp.method, fp.amount_paise::text, fp.status, fp.collection_date::text, fp.posted_at,
              r.receipt_number, fp.provider_payment_id, fp.remarks
       FROM public.fee_payments fp
       JOIN public.students st ON st.id = fp.student_id
       LEFT JOIN public.receipts r ON r.payment_id = fp.id
       WHERE fp.school_id = $1
       ORDER BY fp.posted_at DESC LIMIT 50`,
      [actor.schoolId]
    ),
  ]);

  return {
    reconciliations: reconsRes.rows,
    pendingIntents: intentsRes.rows.map((i) => ({ ...i, amountPaise: Number(i.amount_paise) })),
    recentPayments: paymentsRes.rows.map((p) => ({ ...p, amountPaise: Number(p.amount_paise) })),
  };
}

export async function resolveReconciliationItem(params: {
  actor: AuthenticatedActor;
  reconciliationId: string;
  state: 'resolved' | 'ignored';
  resolutionNote: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'finance.manage');
  return withTransaction(async (client) => {
    const res = await client.query(
      `UPDATE public.payment_reconciliations
       SET state = $3, resolution_note = $4, resolved_by = $5, resolved_at = now(), updated_at = now()
       WHERE id = $1 AND school_id = $2
       RETURNING *`,
      [params.reconciliationId, params.actor.schoolId, params.state, params.resolutionNote.trim(), params.actor.userId]
    );
    if (res.rowCount === 0) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Reconciliation entry not found.', httpStatus: 404 });
    }
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'finance.reconciliation_resolve',
      resourceType: 'payment_reconciliation',
      resourceId: params.reconciliationId,
      requestId: params.requestId,
      reason: params.resolutionNote,
    });
    return res.rows[0];
  });
}

export async function reconcileStaleUpiPaymentsJob(schoolIdFilter?: string) {
  const onlineEnabled = isOnlinePaymentActivated();
  const razorpayReady = isRazorpayConfigured();

  if (!onlineEnabled) {
    // Check unresolved intents read-only first: never disable recovery of prior intents if Razorpay keys are active,
    // and never abandon/release reservations if zero intents exist or Razorpay credentials are unavailable.
    const unresolvedRes = await dbQuery<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM public.payment_intents
       WHERE status IN ('order_pending', 'checkout_pending', 'uncertain')
         ${schoolIdFilter ? 'AND school_id = $1' : ''}`,
      schoolIdFilter ? [schoolIdFilter] : []
    );
    const unresolvedReservedCount = Number(unresolvedRes.rows[0]?.cnt ?? 0);

    if (unresolvedReservedCount === 0 || !razorpayReady) {
      const reason =
        unresolvedReservedCount === 0
          ? 'online_payment_disabled_no_pending'
          : 'razorpay_unavailable_preserving_intents';
      const summary = {
        skipped: true,
        onlinePaymentEnabled: false,
        razorpayConfigured: razorpayReady,
        reason,
        checked: 0,
        unresolvedReservedCount,
        postedRecovered: 0,
        expiredReleased: 0,
        uncertainSkipped: unresolvedReservedCount,
      };
      await dbQuery(
        `INSERT INTO public.job_runs (job_name, status, details_json, finished_at)
         VALUES ('finance.reconcile_payments', 'succeeded', $1::jsonb, now())`,
        [JSON.stringify(summary)]
      ).catch(() => undefined);

      return summary;
    }
  }

  const staleIntents = await dbQuery<{
    id: string;
    school_id: string;
    student_id: string;
    payer_profile_id: string;
    amount_paise: string;
    requested_allocations: AllocationInput[];
    environment: 'test' | 'live';
    reservation_expires_at: Date;
    provider_order_id: string | null;
  }>(
    `SELECT pi.id, pi.school_id, pi.student_id, pi.payer_profile_id, pi.amount_paise::text,
            pi.requested_allocations, pi.environment, pi.reservation_expires_at,
            pa.provider_order_id
     FROM public.payment_intents pi
     LEFT JOIN public.payment_attempts pa ON pa.intent_id = pi.id
     WHERE pi.status IN ('order_pending', 'checkout_pending', 'uncertain')
       ${schoolIdFilter ? 'AND pi.school_id = $1' : ''}
     ORDER BY pi.created_at ASC
     LIMIT 30`,
    schoolIdFilter ? [schoolIdFilter] : []
  );

  let postedRecovered = 0;
  let expiredReleased = 0;
  let uncertainSkipped = 0;

  for (const intent of staleIntents.rows) {
    let recoveredPayment: { id: string; order_id: string | null } | null = null;
    let hasAuthorizedPendingCapture = false;
    let providerLookupConfirmedEmpty = false;
    let providerLookupFailed = false;

    if (intent.provider_order_id) {
      if (!isRazorpayConfigured()) {
        // Cannot verify gateway status without Razorpay credentials; keep reservation protected as uncertain
        providerLookupFailed = true;
      } else {
        try {
          const payments = await fetchRazorpayOrderPayments(intent.provider_order_id);
          const validCap = payments.find(
            (p) =>
              p.captured &&
              p.status === 'captured' &&
              p.currency === 'INR' &&
              p.method === 'upi' &&
              p.amount === Number(intent.amount_paise)
          );
          if (validCap) {
            recoveredPayment = { id: validCap.id, order_id: validCap.order_id };
          } else if (payments.some((p) => p.status === 'authorized' && !p.captured)) {
            hasAuthorizedPendingCapture = true;
          } else {
            providerLookupConfirmedEmpty = true;
          }
        } catch {
          providerLookupFailed = true;
        }
      }
    } else if (intent.environment === 'test') {
      providerLookupConfirmedEmpty = true;
    } else {
      providerLookupFailed = true;
    }

    if (recoveredPayment) {
      await withTransaction(
        async (client) => {
          const exists = await client.query<{ id: string }>(
            `SELECT id FROM public.fee_payments WHERE provider_payment_id = $1 AND environment = $2 LIMIT 1`,
            [recoveredPayment!.id, intent.environment]
          );
          if (exists.rowCount === 0) {
            await lockAndPostAllocationsTx(client, {
              schoolId: intent.school_id,
              studentId: intent.student_id,
              payerProfileId: intent.payer_profile_id,
              collectedBy: null,
              intentId: intent.id,
              method: 'upi',
              environment: intent.environment,
              totalPaymentPaise: Number(intent.amount_paise),
              allocations: intent.requested_allocations,
              providerPaymentId: recoveredPayment!.id,
              providerOrderId: intent.provider_order_id,
              idempotencyKey: `upi:${recoveredPayment!.id}`,
              allowSuspenseOnConflict: true,
            });
          }
          await client.query(`UPDATE public.payment_intents SET status = 'posted', updated_at = now() WHERE id = $1`, [intent.id]);
        },
        { retrySerialization: true }
      );
      postedRecovered++;
    } else if (providerLookupFailed || hasAuthorizedPendingCapture) {
      // Never expire/release reserved balance when provider lookup errored or payment is authorized pending capture
      await dbQuery(
        `UPDATE public.payment_intents SET status = 'uncertain', updated_at = now()
         WHERE id = $1 AND status IN ('order_pending', 'checkout_pending')`,
        [intent.id]
      );
      uncertainSkipped++;
    } else if (providerLookupConfirmedEmpty && new Date(intent.reservation_expires_at).getTime() <= Date.now()) {
      await withTransaction(async (client) => {
        const locked = await client.query<{ status: string }>(
          `SELECT status FROM public.payment_intents WHERE id = $1 FOR UPDATE`,
          [intent.id]
        );
        if (!locked.rows[0] || locked.rows[0].status === 'posted' || locked.rows[0].status === 'expired') return;

        for (const alloc of intent.requested_allocations) {
          await client.query(
            `UPDATE public.student_fees
             SET reserved_paise = GREATEST(0, reserved_paise - $2), updated_at = now()
             WHERE id = $1`,
            [alloc.studentFeeId, alloc.amountPaise]
          );
        }
        await client.query(`UPDATE public.payment_intents SET status = 'expired', updated_at = now() WHERE id = $1`, [intent.id]);
      });
      expiredReleased++;
    }
  }

  const finalSummary = {
    skipped: false,
    onlinePaymentEnabled: onlineEnabled,
    razorpayConfigured: razorpayReady,
    checked: staleIntents.rowCount ?? 0,
    postedRecovered,
    expiredReleased,
    uncertainSkipped,
  };

  await dbQuery(
    `INSERT INTO public.job_runs (job_name, status, details_json, finished_at)
     VALUES ('finance.reconcile_payments', 'succeeded', $1::jsonb, now())`,
    [JSON.stringify(finalSummary)]
  ).catch(() => undefined);

  return finalSummary;
}

export async function getFeeStatsSummary(params: {
  actor: AuthenticatedActor;
  academicSessionId?: string;
  month?: string;
  classId?: string;
  classOfferingId?: string;
  sectionId?: string;
}) {
  requirePermission(params.actor, 'finance.read');

  const sessRes = await dbQuery<{ id: string; name: string; status: string }>(
    params.academicSessionId
      ? `SELECT id, name, status FROM public.academic_sessions WHERE school_id = $1 AND id = $2 LIMIT 1`
      : `SELECT id, name, status FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
    params.academicSessionId ? [params.actor.schoolId, params.academicSessionId] : [params.actor.schoolId]
  );
  const sess = sessRes.rows[0];
  const fallbackSession = parseAcademicSession(sess?.name);
  const defaultMonthInfo = getDefaultAcademicMonth(fallbackSession);

  if (!sess) {
    return {
      academicSessionId: null,
      academicSessionName: fallbackSession.sessionName,
      academicSessionStatus: null,
      currentMonth: defaultMonthInfo.month,
      currentMonthLabel: defaultMonthInfo.label,
      currentYear: defaultMonthInfo.year,
      expectedCollection: 0,
      totalPaid: 0,
      totalDue: 0,
      collectionRate: 0,
      paidCount: 0,
      dueCount: 0,
      expectedPaise: 0,
      paidPaise: 0,
      duePaise: 0,
    };
  }

  const conditions = ['sf.school_id = $1', 'sf.academic_session_id = $2', "sf.status NOT IN ('cancelled', 'waived')"];
  const values: unknown[] = [params.actor.schoolId, sess.id];
  let idx = 3;

  let displayMonth = defaultMonthInfo;
  if (params.month && params.month.toLowerCase() !== 'all') {
    const clean = cleanMonthName(params.month);
    const norm = normalizePeriodKeyForSession(sess.name, params.month);
    if (clean) {
      displayMonth = {
        month: clean,
        year: getCalendarYearForAcademicMonth(sess.name, clean),
        label: norm.monthLabel,
        monthIndex: getMonthNumber(clean),
      };
    }
    conditions.push(`(upper(sf.period_key) = upper($${idx}) OR sf.month_label ILIKE $${idx + 1})`);
    values.push(norm.periodKey, `%${clean || params.month}%`);
    idx += 2;
  }

  if (params.classOfferingId) {
    conditions.push(`se.class_offering_id = $${idx++}`);
    values.push(params.classOfferingId);
  } else if (params.classId) {
    conditions.push(`co.class_id = $${idx++}`);
    values.push(params.classId);
  }
  if (params.sectionId) {
    conditions.push(`se.section_id = $${idx++}`);
    values.push(params.sectionId);
  }

  const aggRes = await dbQuery<{
    expected_paise: string;
    paid_paise: string;
    paid_count: string;
    due_count: string;
  }>(
    `SELECT
       COALESCE(SUM(sf.amount_paise - sf.discount_paise), 0)::text AS expected_paise,
       COALESCE(SUM(sf.paid_paise), 0)::text AS paid_paise,
       COUNT(*) FILTER (WHERE sf.status = 'paid')::text AS paid_count,
       COUNT(DISTINCT sf.student_id) FILTER (WHERE (sf.amount_paise - sf.discount_paise - sf.paid_paise) > 0 AND sf.status IN ('due', 'partial'))::text AS due_count
     FROM public.student_fees sf
     JOIN public.student_enrollments se ON se.id = sf.enrollment_id
     JOIN public.class_offerings co ON co.id = se.class_offering_id
     WHERE ${conditions.join(' AND ')}`,
    values
  );

  const row = aggRes.rows[0]!;
  const expectedPaise = Number(row.expected_paise);
  const paidPaise = Number(row.paid_paise);
  const duePaise = Math.max(0, expectedPaise - paidPaise);
  const collectionRate = expectedPaise > 0 ? Math.round((paidPaise / expectedPaise) * 100) : 0;

  return {
    academicSessionId: sess.id,
    academicSessionName: sess.name,
    academicSessionStatus: sess.status,
    currentMonth: displayMonth.month,
    currentMonthLabel: displayMonth.label,
    currentYear: displayMonth.year,
    expectedCollection: paiseToRupees(expectedPaise),
    totalPaid: paiseToRupees(paidPaise),
    totalDue: paiseToRupees(duePaise),
    collectionRate,
    paidCount: Number(row.paid_count),
    dueCount: Number(row.due_count),
    expectedPaise,
    paidPaise,
    duePaise,
  };
}

export async function getMonthlyFeesMatrix(params: {
  actor: AuthenticatedActor;
  academicSessionId?: string;
  classId?: string;
  classOfferingId?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  requirePermission(params.actor, 'finance.read');

  const sessRes = await dbQuery<{ id: string; name: string }>(
    params.academicSessionId
      ? `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND id = $2 LIMIT 1`
      : `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
    params.academicSessionId ? [params.actor.schoolId, params.academicSessionId] : [params.actor.schoolId]
  );
  const sess = sessRes.rows[0];
  if (!sess) {
    return { items: [], meta: { page: 1, limit: 50, total: 0, totalPages: 1 } };
  }

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 50));
  const offset = (page - 1) * limit;

  const conditions = [
    'se.school_id = $1',
    'se.academic_session_id = $2',
    "se.status IN ('active', 'prepared', 'completed', 'retained', 'graduated')",
  ];
  const values: unknown[] = [params.actor.schoolId, sess.id];
  let idx = 3;

  if (params.classOfferingId) {
    conditions.push(`se.class_offering_id = $${idx++}`);
    values.push(params.classOfferingId);
  } else if (params.classId) {
    conditions.push(`co.class_id = $${idx++}`);
    values.push(params.classId);
  }
  if (params.search && params.search.trim()) {
    conditions.push(
      `(st.admission_number ILIKE $${idx} OR st.first_name ILIKE $${idx} OR st.last_name ILIKE $${idx})`
    );
    values.push(`%${params.search.trim()}%`);
    idx++;
  }

  const whereSql = conditions.join(' AND ');
  const [countRes, enrRes] = await Promise.all([
    dbQuery<{ total: string }>(
      `SELECT count(*)::text AS total
       FROM public.student_enrollments se
       JOIN public.students st ON st.id = se.student_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       WHERE ${whereSql}`,
      values
    ),
    dbQuery<{
      enrollment_id: string;
      student_id: string;
      admission_number: string;
      first_name: string;
      last_name: string;
      class_name: string;
      section_name: string;
    }>(
      `SELECT se.id AS enrollment_id, se.student_id, st.admission_number, st.first_name, st.last_name,
              c.name AS class_name, sec.name AS section_name
       FROM public.student_enrollments se
       JOIN public.students st ON st.id = se.student_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.sections sec ON sec.id = se.section_id
       WHERE ${whereSql}
       ORDER BY c.display_order ASC, sec.name ASC, st.first_name ASC
       LIMIT $${idx++} OFFSET $${idx++}`,
      [...values, limit, offset]
    ),
  ]);

  const enrollmentIds = enrRes.rows.map((r) => r.enrollment_id);
  const feeRowsRes =
    enrollmentIds.length > 0
      ? await dbQuery<{
          enrollment_id: string;
          period_key: string;
          month_label: string | null;
          amount_paise: string;
          discount_paise: string;
          paid_paise: string;
          status: string;
          receipt_number: string | null;
        }>(
          `SELECT sf.enrollment_id, sf.period_key, sf.month_label,
                  sf.amount_paise::text, sf.discount_paise::text, sf.paid_paise::text, sf.status,
                  (SELECT r.receipt_number
                   FROM public.payment_allocations pa
                   JOIN public.fee_payments fp ON fp.id = pa.payment_id
                   LEFT JOIN public.receipts r ON r.payment_id = fp.id
                   WHERE pa.student_fee_id = sf.id AND pa.is_reversal = false
                   ORDER BY pa.posted_at DESC LIMIT 1) AS receipt_number
           FROM public.student_fees sf
           WHERE sf.school_id = $1 AND sf.academic_session_id = $2
             AND sf.enrollment_id = ANY($3::uuid[])
             AND sf.status <> 'cancelled'`,
          [params.actor.schoolId, sess.id, enrollmentIds]
        )
      : { rows: [] };

  const feesByEnrollment = new Map<string, typeof feeRowsRes.rows>();
  for (const f of feeRowsRes.rows) {
    const list = feesByEnrollment.get(f.enrollment_id) ?? [];
    list.push(f);
    feesByEnrollment.set(f.enrollment_id, list);
  }

  const sessionMonths = getAcademicMonthsForSession(sess.name);
  const items = enrRes.rows.map((enr) => {
    const studentFees = feesByEnrollment.get(enr.enrollment_id) ?? [];
    let totalDuePaise = 0;
    let totalPaidPaise = 0;
    for (const f of studentFees) {
      if (f.status === 'waived') continue;
      totalDuePaise += Math.max(0, Number(f.amount_paise) - Number(f.discount_paise));
      totalPaidPaise += Number(f.paid_paise);
    }

    const months = sessionMonths.map((m) => {
      const periodKey = `${m.year}-${String(m.monthIndex).padStart(2, '0')}`;
      const matches = studentFees.filter(
        (f) =>
          f.period_key === periodKey ||
          (f.month_label &&
            (f.month_label.toLowerCase() === m.label.toLowerCase() ||
              f.month_label.toLowerCase() === m.month.toLowerCase()))
      );
      if (matches.length === 0) {
        return { month: m.label, status: 'due', requiredFee: 0, receiptNumber: null };
      }
      let mNetPaise = 0;
      let mPaidPaise = 0;
      let receiptNumber: string | null = null;
      let allWaived = true;
      for (const f of matches) {
        if (f.status !== 'waived') allWaived = false;
        mNetPaise += Math.max(0, Number(f.amount_paise) - Number(f.discount_paise));
        mPaidPaise += Number(f.paid_paise);
        if (f.receipt_number) receiptNumber = f.receipt_number;
      }
      const status = allWaived
        ? 'waived'
        : mNetPaise > 0 && mPaidPaise >= mNetPaise
        ? 'paid'
        : mPaidPaise > 0
        ? 'partial'
        : 'due';
      return {
        month: m.label,
        status,
        requiredFee: paiseToRupees(mNetPaise),
        receiptNumber,
      };
    });

    const totalDue = paiseToRupees(totalDuePaise);
    const totalPaid = paiseToRupees(totalPaidPaise);
    return {
      student: {
        id: enr.student_id,
        firstName: enr.first_name,
        lastName: enr.last_name,
        admissionNumber: enr.admission_number,
        className: `${enr.class_name} - ${enr.section_name}`,
      },
      months,
      totalDue,
      totalPaid,
      outstanding: paiseToRupees(Math.max(0, totalDuePaise - totalPaidPaise)),
    };
  });

  const total = Number(countRes.rows[0]?.total ?? 0);
  return {
    items,
    meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function getClassCollectionSummary(params: {
  actor: AuthenticatedActor;
  academicSessionId?: string;
  month?: string;
}) {
  requirePermission(params.actor, 'finance.read');

  const sessRes = await dbQuery<{ id: string; name: string }>(
    params.academicSessionId
      ? `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND id = $2 LIMIT 1`
      : `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
    params.academicSessionId ? [params.actor.schoolId, params.academicSessionId] : [params.actor.schoolId]
  );
  const sess = sessRes.rows[0];
  if (!sess) return [];

  const conditions = ['co.school_id = $1', 'co.academic_session_id = $2'];
  const values: unknown[] = [params.actor.schoolId, sess.id];
  let monthJoinClause = '';

  if (params.month && params.month.toLowerCase() !== 'all') {
    const clean = cleanMonthName(params.month);
    const norm = normalizePeriodKeyForSession(sess.name, params.month);
    monthJoinClause = `AND (upper(sf.period_key) = upper($3) OR sf.month_label ILIKE $4)`;
    values.push(norm.periodKey, `%${clean || params.month}%`);
  }

  const res = await dbQuery<{
    class_id: string;
    class_offering_id: string;
    class_name: string;
    stream_name: string | null;
    expected_paise: string;
    paid_paise: string;
    paid_count: string;
    due_count: string;
  }>(
    `SELECT c.id AS class_id, co.id AS class_offering_id, c.name AS class_name, str.name AS stream_name,
            COALESCE(SUM(CASE WHEN sf.id IS NOT NULL AND sf.status NOT IN ('cancelled', 'waived') THEN (sf.amount_paise - sf.discount_paise) ELSE 0 END), 0)::text AS expected_paise,
            COALESCE(SUM(CASE WHEN sf.id IS NOT NULL AND sf.status NOT IN ('cancelled', 'waived') THEN sf.paid_paise ELSE 0 END), 0)::text AS paid_paise,
            COUNT(sf.id) FILTER (WHERE sf.status = 'paid')::text AS paid_count,
            COUNT(sf.id) FILTER (WHERE sf.status IN ('due', 'partial') AND (sf.amount_paise - sf.discount_paise - sf.paid_paise) > 0)::text AS due_count
     FROM public.class_offerings co
     JOIN public.classes c ON c.id = co.class_id
     LEFT JOIN public.streams str ON str.id = co.stream_id
     LEFT JOIN public.student_enrollments se ON se.class_offering_id = co.id AND se.school_id = co.school_id
     LEFT JOIN public.student_fees sf ON sf.enrollment_id = se.id AND sf.school_id = co.school_id ${monthJoinClause}
     WHERE ${conditions.join(' AND ')}
     GROUP BY c.id, co.id, c.name, c.display_order, str.name
     ORDER BY c.display_order ASC, str.name ASC`,
    values
  );

  return res.rows.map((r) => {
    const expectedPaise = Number(r.expected_paise);
    const paidPaise = Number(r.paid_paise);
    const duePaise = Math.max(0, expectedPaise - paidPaise);
    return {
      classId: r.class_id,
      classOfferingId: r.class_offering_id,
      className: r.stream_name && r.stream_name !== 'General' ? `${r.class_name} (${r.stream_name})` : r.class_name,
      expected: paiseToRupees(expectedPaise),
      paid: paiseToRupees(paidPaise),
      due: paiseToRupees(duePaise),
      paidCount: Number(r.paid_count),
      dueCount: Number(r.due_count),
      collectionRate: expectedPaise > 0 ? Math.round((paidPaise / expectedPaise) * 100) : 0,
    };
  });
}
