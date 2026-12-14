import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedActor } from '../auth/auth.service';
import { getServerEnv, isOnlinePaymentActivated, isRazorpayConfigured, resetServerEnvCacheForTests } from '../config/env';
import { RazorpayProviderError, fetchRazorpayOrderPayments } from '../integrations/razorpay';
import {
  collectCashPayment,
  createUpiPaymentOrder,
  listCashClosings,
  listReconciliationsAndPayments,
  processRazorpayWebhookRaw,
  reconcileStaleUpiPaymentsJob,
  recordCashClosing,
  refreshUpiPaymentStatus,
  refundOrReversePayment,
  verifyUpiCheckoutAndPost,
} from '../modules/finance/finance.service';
import { getSchoolLocalDateIso } from '../utils/school-date';

interface DbState {
  studentFees: Array<{
    id: string;
    school_id: string;
    student_id: string;
    amount_paise: number;
    discount_paise: number;
    paid_paise: number;
    reserved_paise: number;
    description_snapshot: string;
    status: string;
  }>;
  paymentIntents: Array<{
    id: string;
    school_id: string;
    student_id: string;
    payer_profile_id: string;
    method: 'cash' | 'upi';
    environment: 'test' | 'live';
    amount_paise: number;
    requested_allocations: Array<{ studentFeeId: string; amountPaise: number }>;
    reservation_expires_at: Date;
    status: string;
    idempotency_key: string;
    payload_hash: string;
    last_error_code: string | null;
    last_error_message: string | null;
    updated_by_source: string | null;
    created_at: Date;
  }>;
  paymentAttempts: Array<{
    id: string;
    school_id: string;
    intent_id: string;
    provider: string;
    environment: 'test' | 'live';
    provider_order_id: string;
    provider_payment_id: string | null;
    provider_status: string | null;
    amount_paise: number;
    receipt_ref: string | null;
    failure_code: string | null;
    failure_reason: string | null;
    provider_payload: unknown;
    webhook_event_id: string | null;
    created_at: Date;
  }>;
  feePayments: Array<{
    id: string;
    school_id: string;
    student_id: string;
    payer_profile_id: string | null;
    intent_id: string | null;
    method: 'cash' | 'upi';
    environment: 'test' | 'live';
    amount_paise: number;
    unallocated_paise: number;
    status: string;
    provider_payment_id: string | null;
    provider_order_id: string | null;
    gateway_fee_paise: number;
    gateway_tax_paise: number;
    net_settlement_paise: number | null;
    utr_number: string | null;
    upi_vpa: string | null;
    collected_by: string | null;
    collection_date: string;
    posted_at: Date;
    idempotency_key: string;
    remarks: string | null;
  }>;
  paymentAllocations: Array<{
    id: string;
    school_id: string;
    payment_id: string;
    student_fee_id: string;
    amount_paise: number;
    is_reversal: boolean;
    reverses_allocation_id: string | null;
    posted_at: Date;
  }>;
  receipts: Array<{
    id: string;
    school_id: string;
    payment_id: string;
    receipt_number: string;
    snapshot_json: unknown;
  }>;
  refunds: Array<{
    id: string;
    school_id: string;
    payment_id: string;
    method: 'cash' | 'upi';
    environment: 'test' | 'live';
    amount_paise: number;
    reason: string;
    status: string;
    provider_refund_id: string | null;
    provider_status: string | null;
    failure_reason: string | null;
    provider_payload: unknown;
    authorized_by: string | null;
    confirmed_at: Date | null;
    requested_at: Date;
    idempotency_key: string;
    created_at: Date;
  }>;
  webhookEvents: Array<{
    id: string;
    school_id: string | null;
    provider: string;
    environment: 'test' | 'live';
    provider_event_id: string;
    event_type: string;
    payload_sha256: string;
    payload_json: unknown;
    processing_state: string;
    error_message: string | null;
    quarantine_reason: string | null;
    details_json: unknown;
  }>;
  reconciliations: Array<{
    id: string;
    school_id: string;
    environment: 'test' | 'live';
    provider_payment_id: string;
    provider_order_id: string | null;
    payment_id: string | null;
    intent_id: string | null;
    refund_id: string | null;
    expected_amount_paise: number | null;
    captured_amount_paise: number | null;
    gateway_fee_paise: number;
    gateway_tax_paise: number;
    net_settlement_paise: number;
    issue_type: string;
    state: string;
    resolution_note: string | null;
    created_at: Date;
  }>;
  cashClosings: Array<{
    id: string;
    school_id: string;
    closing_date: string;
    system_cash_paise: number;
    declared_cash_paise: number;
    variance_paise: number;
    notes: string | null;
    closed_by: string | null;
  }>;
  idempotencyRecords: Array<{
    id: string;
    school_id: string;
    actor_id: string | null;
    operation_scope: string;
    idempotency_key: string;
    payload_hash: string;
    status: string;
    response_status: number | null;
    response_body: unknown;
  }>;
  auditLogs: Array<{ operation: string; resourceType: string; resourceId: string | null }>;
  outboxEvents: Array<{ eventType: string; eventKey: string }>;
  jobRuns: Array<{ jobName: string; details: unknown }>;
  receiptSeq: number;
}

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_SCHOOL_ID = '99999999-9999-4999-8999-999999999999';
const STUDENT_1_ID = '22222222-2222-4222-8222-222222222201';
const STUDENT_2_ID = '22222222-2222-4222-8222-222222222202';
const STUDENT_OTHER_ID = '22222222-2222-4222-8222-222222222299';
const FEE_1_ID = '33333333-3333-4333-8333-333333333301';
const FEE_2_ID = '33333333-3333-4333-8333-333333333302';
const FEE_ACAD_ONLY_ID = '33333333-3333-4333-8333-333333333303';
const ADMIN_USER_ID = 'aaaa0000-0000-4000-8000-000000000001';
const STUDENT_1_USER_ID = 'aaaa0000-0000-4000-8000-000000000002';
const GUARDIAN_USER_ID = 'aaaa0000-0000-4000-8000-000000000003';
const KEY_SECRET_TEST = 'rzp_test_secret_1234567890abcdef';
const KEY_SECRET_LIVE = 'rzp_live_secret_1234567890abcdef';
const WEBHOOK_SECRET = 'whsec_primary_super_secret_1234567890';
const PREV_WEBHOOK_SECRET = 'whsec_previous_rotated_secret_123456';

function createInitialDbState(): DbState {
  return {
    studentFees: [
      {
        id: FEE_1_ID,
        school_id: SCHOOL_ID,
        student_id: STUDENT_1_ID,
        amount_paise: 120000,
        discount_paise: 0,
        paid_paise: 0,
        reserved_paise: 0,
        description_snapshot: 'Tuition Fee — April 2026',
        status: 'due',
      },
      {
        id: FEE_2_ID,
        school_id: SCHOOL_ID,
        student_id: STUDENT_1_ID,
        amount_paise: 80000,
        discount_paise: 0,
        paid_paise: 0,
        reserved_paise: 0,
        description_snapshot: 'Computer Lab Fee — April 2026',
        status: 'due',
      },
      {
        id: FEE_ACAD_ONLY_ID,
        school_id: SCHOOL_ID,
        student_id: STUDENT_2_ID,
        amount_paise: 50000,
        discount_paise: 0,
        paid_paise: 0,
        reserved_paise: 0,
        description_snapshot: 'Tuition Fee — April 2026',
        status: 'due',
      },
    ],
    paymentIntents: [],
    paymentAttempts: [],
    feePayments: [],
    paymentAllocations: [],
    receipts: [],
    refunds: [],
    webhookEvents: [],
    reconciliations: [],
    cashClosings: [],
    idempotencyRecords: [],
    auditLogs: [],
    outboxEvents: [],
    jobRuns: [],
    receiptSeq: 0,
  };
}

const sim = vi.hoisted(() => ({
  db: null as unknown as DbState,
}));

function executeSimSql(sqlText: string, params: unknown[] = []) {
  const s = sqlText.replace(/\s+/g, ' ').trim();
  const db = sim.db;

  if (s.startsWith('SELECT name, start_date::text FROM public.academic_sessions')) {
    return { rows: [{ name: '2026-27', start_date: '2026-04-01' }], rowCount: 1 };
  }

  if (s.startsWith('INSERT INTO public.idempotency_records')) {
    const [schoolId, actorId, scope, key, payloadHash] = params as [string, string | null, string, string, string];
    const exists = db.idempotencyRecords.find(
      (r) => r.school_id === schoolId && r.operation_scope === scope && r.idempotency_key === key
    );
    if (exists) return { rows: [], rowCount: 0 };
    const id = crypto.randomUUID();
    db.idempotencyRecords.push({
      id,
      school_id: schoolId,
      actor_id: actorId,
      operation_scope: scope,
      idempotency_key: key,
      payload_hash: payloadHash,
      status: 'in_progress',
      response_status: null,
      response_body: null,
    });
    return { rows: [{ id }], rowCount: 1 };
  }

  if (s.startsWith('SELECT payload_hash, status, response_status, response_body FROM public.idempotency_records')) {
    const [schoolId, scope, key] = params as [string, string, string];
    const row = db.idempotencyRecords.find(
      (r) => r.school_id === schoolId && r.operation_scope === scope && r.idempotency_key === key
    );
    return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
  }

  if (s.startsWith('UPDATE public.idempotency_records')) {
    const [schoolId, scope, key, status, resStatus, resBodyJson] = params as [string, string, string, string, number, string];
    const row = db.idempotencyRecords.find(
      (r) => r.school_id === schoolId && r.operation_scope === scope && r.idempotency_key === key
    );
    if (row) {
      row.status = status;
      row.response_status = resStatus;
      row.response_body = JSON.parse(resBodyJson);
    }
    return { rows: [], rowCount: row ? 1 : 0 };
  }

  if (s.startsWith('SELECT id FROM public.cash_closings WHERE school_id = $1 AND closing_date = $2::date')) {
    const [schoolId, date] = params as [string, string];
    const found = db.cashClosings.find((c) => c.school_id === schoolId && c.closing_date === date);
    return { rows: found ? [{ id: found.id }] : [], rowCount: found ? 1 : 0 };
  }

  if (s.startsWith('SELECT cc.*, p.full_name AS closed_by_name FROM public.cash_closings')) {
    const [schoolId] = params as [string];
    const rows = db.cashClosings
      .filter((c) => c.school_id === schoolId)
      .map((c) => ({ ...c, closed_by_name: 'Admin User' }));
    return { rows, rowCount: rows.length };
  }

  if (s.startsWith('INSERT INTO public.cash_closings')) {
    const [schoolId, date, sysCash, decCash, varCash, notes, closedBy] = params as [
      string,
      string,
      number,
      number,
      number,
      string | null,
      string,
    ];
    const row = {
      id: crypto.randomUUID(),
      school_id: schoolId,
      closing_date: date,
      system_cash_paise: sysCash,
      declared_cash_paise: decCash,
      variance_paise: varCash,
      notes,
      closed_by: closedBy,
    };
    db.cashClosings.push(row);
    return { rows: [row], rowCount: 1 };
  }

  if (s.includes('AS cash_collected_paise') && s.includes('AS cash_refunded_paise')) {
    const [schoolId, date] = params as [string, string];
    const collected = db.feePayments
      .filter(
        (p) =>
          p.school_id === schoolId &&
          p.method === 'cash' &&
          ['posted', 'partially_refunded', 'refunded', 'reversed'].includes(p.status) &&
          p.collection_date === date
      )
      .reduce((acc, p) => acc + p.amount_paise, 0);
    const refunded = db.refunds
      .filter((r) => r.school_id === schoolId && r.method === 'cash' && r.status === 'confirmed')
      .reduce((acc, r) => acc + r.amount_paise, 0);
    return {
      rows: [{ cash_collected_paise: String(collected), cash_refunded_paise: String(refunded) }],
      rowCount: 1,
    };
  }

  if (s.startsWith('SELECT id, amount_paise::text, discount_paise::text, paid_paise::text,') && s.includes('FROM public.student_fees')) {
    const [schoolId, studentId, feeIds] = params as [string, string, string[]];
    const rows = db.studentFees
      .filter((f) => f.school_id === schoolId && f.student_id === studentId && feeIds.includes(f.id))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((f) => ({
        ...f,
        amount_paise: String(f.amount_paise),
        discount_paise: String(f.discount_paise),
        paid_paise: String(f.paid_paise),
        reserved_paise: String(f.reserved_paise),
      }));
    return { rows, rowCount: rows.length };
  }

  if (s.startsWith('UPDATE public.student_fees SET reserved_paise = reserved_paise + $2')) {
    const [id, delta] = params as [string, number];
    const f = db.studentFees.find((x) => x.id === id);
    if (f) f.reserved_paise += delta;
    return { rows: [], rowCount: f ? 1 : 0 };
  }

  if (s.startsWith('UPDATE public.student_fees SET reserved_paise = GREATEST(0, reserved_paise - $2)')) {
    const [id, delta] = params as [string, number];
    const f = db.studentFees.find((x) => x.id === id);
    if (f) f.reserved_paise = Math.max(0, f.reserved_paise - delta);
    return { rows: [], rowCount: f ? 1 : 0 };
  }

  if (s.startsWith('UPDATE public.student_fees SET paid_paise = $2')) {
    const [id, nextPaid, releaseReserved, nextStatus] = params as [string, number, number, string];
    const f = db.studentFees.find((x) => x.id === id);
    if (f) {
      f.paid_paise = nextPaid;
      f.reserved_paise = Math.max(0, f.reserved_paise - releaseReserved);
      f.status = nextStatus;
    }
    return { rows: [], rowCount: f ? 1 : 0 };
  }

  if (s.startsWith('UPDATE public.student_fees SET paid_paise = GREATEST(0, paid_paise - $2)')) {
    const [id, delta] = params as [string, number];
    const f = db.studentFees.find((x) => x.id === id);
    if (f) {
      f.paid_paise = Math.max(0, f.paid_paise - delta);
      const netDue = Math.max(0, f.amount_paise - f.discount_paise);
      f.status = f.paid_paise >= netDue ? 'paid' : f.paid_paise === 0 ? 'due' : 'partial';
    }
    return { rows: [], rowCount: f ? 1 : 0 };
  }

  if (s.startsWith('SELECT admission_number, first_name, last_name FROM public.students')) {
    return { rows: [{ admission_number: 'ADM-2026-001', first_name: 'Aarav', last_name: 'Verma' }], rowCount: 1 };
  }

  if (s.startsWith('SELECT public.app_next_sequence_number')) {
    db.receiptSeq += 1;
    const prefix = (params[1] as string) || 'RCPT-2026-';
    return { rows: [{ rcpt: `${prefix}${String(db.receiptSeq).padStart(5, '0')}` }], rowCount: 1 };
  }

  if (s.startsWith('INSERT INTO public.fee_payments')) {
    const [
      schoolId,
      studentId,
      payerId,
      intentId,
      method,
      env,
      amt,
      unalloc,
      status,
      provPayId,
      provOrdId,
      gwFee,
      gwTax,
      netSettle,
      utr,
      vpa,
      collectedBy,
      collDate,
      idemKey,
      remarks,
    ] = params as [
      string,
      string,
      string | null,
      string | null,
      'cash' | 'upi',
      'test' | 'live',
      number,
      number,
      string,
      string | null,
      string | null,
      number,
      number,
      number | null,
      string | null,
      string | null,
      string | null,
      string,
      string,
      string | null,
    ];
    if (provPayId && db.feePayments.some((p) => p.provider_payment_id === provPayId && p.environment === env)) {
      throw new Error('duplicate key value violates unique constraint fee_payments_provider_id_unique_idx');
    }
    const id = crypto.randomUUID();
    const posted_at = new Date();
    db.feePayments.push({
      id,
      school_id: schoolId,
      student_id: studentId,
      payer_profile_id: payerId,
      intent_id: intentId,
      method,
      environment: env,
      amount_paise: amt,
      unallocated_paise: unalloc,
      status,
      provider_payment_id: provPayId,
      provider_order_id: provOrdId,
      gateway_fee_paise: gwFee,
      gateway_tax_paise: gwTax,
      net_settlement_paise: netSettle,
      utr_number: utr,
      upi_vpa: vpa,
      collected_by: collectedBy,
      collection_date: collDate,
      posted_at,
      idempotency_key: idemKey,
      remarks,
    });
    return { rows: [{ id, posted_at }], rowCount: 1 };
  }

  if (s.startsWith('SELECT fp.id, r.receipt_number, fp.status, fp.gateway_fee_paise::text')) {
    const [provPayId, env] = params as [string, string];
    const p = db.feePayments.find((x) => x.provider_payment_id === provPayId && x.environment === env);
    if (!p) return { rows: [], rowCount: 0 };
    const r = db.receipts.find((x) => x.payment_id === p.id);
    return {
      rows: [
        {
          id: p.id,
          receipt_number: r?.receipt_number ?? null,
          status: p.status,
          gateway_fee_paise: String(p.gateway_fee_paise),
          utr_number: p.utr_number,
        },
      ],
      rowCount: 1,
    };
  }

  if (s.startsWith('SELECT fp.id, r.receipt_number, fp.status FROM public.fee_payments fp') && s.includes('WHERE fp.intent_id = $1')) {
    const [intentId, schoolId] = params as [string, string];
    const p = db.feePayments.find((x) => x.intent_id === intentId && x.school_id === schoolId);
    if (!p) return { rows: [], rowCount: 0 };
    const r = db.receipts.find((x) => x.payment_id === p.id);
    return { rows: [{ id: p.id, receipt_number: r?.receipt_number ?? null, status: p.status }], rowCount: 1 };
  }

  if (s.startsWith('UPDATE public.fee_payments SET gateway_fee_paise')) {
    const [id, gwFee, gwTax, netSettle, utr, vpa] = params as [string, number, number, number | null, string | null, string | null];
    const p = db.feePayments.find((x) => x.id === id);
    if (p) {
      if (p.gateway_fee_paise === 0) p.gateway_fee_paise = gwFee;
      if (p.gateway_tax_paise === 0) p.gateway_tax_paise = gwTax;
      if (p.net_settlement_paise === null && netSettle !== null) p.net_settlement_paise = netSettle;
      if (!p.utr_number && utr) p.utr_number = utr;
      if (!p.upi_vpa && vpa) p.upi_vpa = vpa;
    }
    return { rows: [], rowCount: p ? 1 : 0 };
  }

  if (s.startsWith('UPDATE public.fee_payments SET status = $2 WHERE id = $1')) {
    const [id, nextStatus] = params as [string, string];
    const p = db.feePayments.find((x) => x.id === id);
    if (p) p.status = nextStatus;
    return { rows: [], rowCount: p ? 1 : 0 };
  }

  if (s.startsWith('SELECT id, method, environment, amount_paise::text, status, provider_payment_id FROM public.fee_payments')) {
    const [id, schoolId] = params as [string, string];
    const p = db.feePayments.find((x) => x.id === id && x.school_id === schoolId);
    return {
      rows: p ? [{ ...p, amount_paise: String(p.amount_paise) }] : [],
      rowCount: p ? 1 : 0,
    };
  }

  if (s.startsWith('SELECT id, method, amount_paise::text, status FROM public.fee_payments')) {
    const [id, schoolId] = params as [string, string];
    const p = db.feePayments.find((x) => x.id === id && x.school_id === schoolId);
    return { rows: p ? [{ ...p, amount_paise: String(p.amount_paise) }] : [], rowCount: p ? 1 : 0 };
  }

  if (s.startsWith('INSERT INTO public.payment_allocations')) {
    const isReversal = s.includes('is_reversal, reverses_allocation_id');
    const [schoolId, paymentId, studentFeeId, amountPaise, reversesId] = params as [
      string,
      string,
      string,
      number,
      string | undefined,
    ];
    db.paymentAllocations.push({
      id: crypto.randomUUID(),
      school_id: schoolId,
      payment_id: paymentId,
      student_fee_id: studentFeeId,
      amount_paise: amountPaise,
      is_reversal: isReversal,
      reverses_allocation_id: reversesId ?? null,
      posted_at: new Date(),
    });
    return { rows: [], rowCount: 1 };
  }

  if (s.startsWith('SELECT pa.id, pa.student_fee_id, GREATEST( 0, pa.amount_paise - COALESCE')) {
    const [schoolId, paymentId] = params as [string, string];
    const origs = db.paymentAllocations
      .filter((a) => a.school_id === schoolId && a.payment_id === paymentId && !a.is_reversal)
      .reverse();
    const rows = origs.map((orig) => {
      const reversedSum = db.paymentAllocations
        .filter((r) => r.school_id === schoolId && r.reverses_allocation_id === orig.id && r.is_reversal)
        .reduce((acc, r) => acc + r.amount_paise, 0);
      return {
        id: orig.id,
        student_fee_id: orig.student_fee_id,
        reversible_paise: String(Math.max(0, orig.amount_paise - reversedSum)),
      };
    });
    return { rows, rowCount: rows.length };
  }

  if (s.startsWith('INSERT INTO public.receipts')) {
    const [schoolId, paymentId, rcptNum, snap] = params as [string, string, string, string];
    const id = crypto.randomUUID();
    db.receipts.push({ id, school_id: schoolId, payment_id: paymentId, receipt_number: rcptNum, snapshot_json: JSON.parse(snap) });
    return { rows: [{ id }], rowCount: 1 };
  }

  if (s.startsWith('INSERT INTO public.payment_intents')) {
    const [id, schoolId, studentId, payerId, env, amt, allocJson, idemKey, payloadHash] = params as [
      string,
      string,
      string,
      string,
      'test' | 'live',
      number,
      string,
      string,
      string,
    ];
    db.paymentIntents.push({
      id,
      school_id: schoolId,
      student_id: studentId,
      payer_profile_id: payerId,
      method: 'upi',
      environment: env,
      amount_paise: amt,
      requested_allocations: JSON.parse(allocJson),
      reservation_expires_at: new Date(Date.now() + 15 * 60_000),
      status: 'order_pending',
      idempotency_key: idemKey,
      payload_hash: payloadHash,
      last_error_code: null,
      last_error_message: null,
      updated_by_source: null,
      created_at: new Date(),
    });
    return { rows: [], rowCount: 1 };
  }

  if (s.startsWith('SELECT pi.school_id, pi.student_id, pi.payer_profile_id, pi.amount_paise::text')) {
    const [intentId, schoolId, orderId] = params as [string, string, string];
    const pi = db.paymentIntents.find((i) => i.id === intentId && i.school_id === schoolId);
    const pa = pi ? db.paymentAttempts.find((a) => a.intent_id === pi.id && a.provider_order_id === orderId) : undefined;
    if (!pi || !pa) return { rows: [], rowCount: 0 };
    return {
      rows: [
        {
          school_id: pi.school_id,
          student_id: pi.student_id,
          payer_profile_id: pi.payer_profile_id,
          amount_paise: String(pi.amount_paise),
          requested_allocations: pi.requested_allocations,
          provider_order_id: pa.provider_order_id,
          intent_status: pi.status,
          environment: pi.environment,
        },
      ],
      rowCount: 1,
    };
  }

  if (s.startsWith('SELECT pi.id AS intent_id, pi.school_id, pi.student_id')) {
    const [key, schoolId] = params as [string, string];
    const pi = s.includes('FROM public.payment_intents pi')
      ? db.paymentIntents.find((i) => i.id === key && i.school_id === schoolId)
      : (() => {
          const att = db.paymentAttempts.find((a) => a.provider_order_id === key && a.school_id === schoolId);
          return att ? db.paymentIntents.find((i) => i.id === att.intent_id) : undefined;
        })();
    if (!pi) return { rows: [], rowCount: 0 };
    const pa = db.paymentAttempts.find((a) => a.intent_id === pi.id);
    return {
      rows: [
        {
          intent_id: pi.id,
          school_id: pi.school_id,
          student_id: pi.student_id,
          payer_profile_id: pi.payer_profile_id,
          amount_paise: String(pi.amount_paise),
          requested_allocations: pi.requested_allocations,
          status: pi.status,
          environment: pi.environment,
          reservation_expires_at: pi.reservation_expires_at,
          last_error_code: pi.last_error_code,
          last_error_message: pi.last_error_message,
          provider_order_id: pa?.provider_order_id ?? null,
        },
      ],
      rowCount: 1,
    };
  }

  if (s.startsWith('SELECT pi.school_id, pi.student_id, pi.payer_profile_id, pi.id AS intent_id')) {
    const [orderId] = params as [string];
    const pa = db.paymentAttempts.find((a) => a.provider_order_id === orderId);
    const pi = pa ? db.paymentIntents.find((i) => i.id === pa.intent_id) : undefined;
    if (!pi || !pa) return { rows: [], rowCount: 0 };
    return {
      rows: [
        {
          school_id: pi.school_id,
          student_id: pi.student_id,
          payer_profile_id: pi.payer_profile_id,
          intent_id: pi.id,
          amount_paise: String(pi.amount_paise),
          requested_allocations: pi.requested_allocations,
          environment: pa.environment,
          provider_order_id: pa.provider_order_id,
        },
      ],
      rowCount: 1,
    };
  }

  if (s.startsWith('SELECT status FROM public.payment_intents WHERE id = $1 FOR UPDATE')) {
    const [id] = params as [string];
    const pi = db.paymentIntents.find((i) => i.id === id);
    return { rows: pi ? [{ status: pi.status }] : [], rowCount: pi ? 1 : 0 };
  }

  if (s.startsWith('SELECT count(*)::text AS cnt FROM public.payment_intents')) {
    const targetStatuses = ['order_pending', 'checkout_pending', 'authorized', 'uncertain'];
    const schoolFilter = params[0] as string | undefined;
    const cnt = db.paymentIntents.filter(
      (i) => targetStatuses.includes(i.status) && (!schoolFilter || i.school_id === schoolFilter)
    ).length;
    return { rows: [{ cnt: String(cnt) }], rowCount: 1 };
  }

  if (s.startsWith('SELECT pi.id, pi.school_id, pi.student_id, pi.payer_profile_id, pi.amount_paise::text')) {
    const targetStatuses = ['order_pending', 'checkout_pending', 'authorized', 'uncertain'];
    const schoolFilter = params[0] as string | undefined;
    const rows = db.paymentIntents
      .filter((i) => targetStatuses.includes(i.status) && (!schoolFilter || i.school_id === schoolFilter))
      .map((i) => {
        const pa = db.paymentAttempts.find((a) => a.intent_id === i.id);
        return {
          ...i,
          amount_paise: String(i.amount_paise),
          provider_order_id: pa?.provider_order_id ?? null,
        };
      });
    return { rows, rowCount: rows.length };
  }

  if (s.startsWith('UPDATE public.payment_intents')) {
    const id = params[0] as string;
    const pi = db.paymentIntents.find((i) => i.id === id);
    if (!pi) return { rows: [], rowCount: 0 };
    if (s.includes("SET status = 'checkout_pending'")) {
      pi.status = 'checkout_pending';
    } else if (s.includes("SET status = 'failed'")) {
      pi.status = 'failed';
      pi.last_error_code = params[1] as string;
      pi.last_error_message = params[2] as string;
    } else if (s.includes("SET status = 'uncertain'")) {
      pi.status = 'uncertain';
      pi.last_error_code = params[1] as string;
      pi.last_error_message = params[2] as string;
    } else if (s.includes("SET status = 'authorized'")) {
      if (!['posted', 'suspense_review'].includes(pi.status)) pi.status = 'authorized';
    } else if (s.includes("SET status = 'expired'")) {
      pi.status = 'expired';
      pi.updated_by_source = 'reconciliation';
    } else if (s.includes('SET last_error_code = $2, last_error_message = $3')) {
      pi.last_error_code = params[1] as string;
      pi.last_error_message = params[2] as string;
      if (s.includes("updated_by_source = 'webhook'")) pi.updated_by_source = 'webhook';
    } else if (s.includes('SET status = CASE WHEN status IN')) {
      if (!['posted', 'suspense_review', 'refunded'].includes(pi.status)) {
        pi.status = params[1] as string;
        pi.updated_by_source = params[2] as string;
      }
    } else if (s.includes('SET status = $2') && s.includes('last_error_code = NULL')) {
      pi.status = params[1] as string;
      pi.last_error_code = null;
      pi.last_error_message = null;
      pi.updated_by_source = params[2] as string;
    } else if (s.includes('SET status = $2') && s.includes("status IN ('order_pending', 'checkout_pending', 'authorized')")) {
      if (['order_pending', 'checkout_pending', 'authorized'].includes(pi.status)) {
        pi.status = params[1] as string;
        pi.updated_by_source = 'reconciliation';
      }
    }
    return { rows: [], rowCount: 1 };
  }

  if (s.startsWith('INSERT INTO public.payment_attempts')) {
    const [schoolId, intentId, env, orderId, status, amt, receiptRef] = params as [
      string,
      string,
      'test' | 'live',
      string,
      string,
      number,
      string,
    ];
    if (s.includes('ON CONFLICT') && db.paymentAttempts.some((a) => a.provider_order_id === orderId)) {
      return { rows: [], rowCount: 0 };
    }
    db.paymentAttempts.push({
      id: crypto.randomUUID(),
      school_id: schoolId,
      intent_id: intentId,
      provider: 'razorpay',
      environment: env,
      provider_order_id: orderId,
      provider_payment_id: null,
      provider_status: status,
      amount_paise: amt,
      receipt_ref: receiptRef,
      failure_code: null,
      failure_reason: null,
      provider_payload: {},
      webhook_event_id: null,
      created_at: new Date(),
    });
    return { rows: [], rowCount: 1 };
  }

  if (s.startsWith('UPDATE public.payment_attempts')) {
    const intentId = params[0] as string;
    const orderId = params[params.length - 1] as string;
    const att = db.paymentAttempts.find((a) => a.intent_id === intentId && a.provider_order_id === orderId);
    if (att) {
      if (s.includes("SET provider_payment_id = $2, provider_status = 'captured'")) {
        att.provider_payment_id = params[1] as string;
        att.provider_status = 'captured';
        att.provider_payload = JSON.parse(params[2] as string);
        if (params[3]) att.webhook_event_id = params[3] as string;
      } else if (s.includes("provider_status = 'authorized'")) {
        att.provider_payment_id = params[1] as string;
        att.provider_status = 'authorized';
      } else if (s.includes('failure_code = $3')) {
        if (params[1]) att.provider_payment_id = params[1] as string;
        if (att.provider_status !== 'captured') att.provider_status = 'failed';
        att.failure_code = params[2] as string;
        att.failure_reason = params[3] as string;
        att.provider_payload = JSON.parse(params[4] as string);
        att.webhook_event_id = params[5] as string;
      }
    }
    return { rows: [], rowCount: att ? 1 : 0 };
  }

  if (s.startsWith('SELECT COALESCE(SUM(amount_paise), 0)::text AS refunded_paise FROM public.refunds')) {
    const [schoolId, paymentId] = params as [string, string];
    const sum = db.refunds
      .filter(
        (r) =>
          r.school_id === schoolId &&
          r.payment_id === paymentId &&
          ['requested', 'pending', 'confirmed', 'uncertain'].includes(r.status)
      )
      .reduce((acc, r) => acc + r.amount_paise, 0);
    return { rows: [{ refunded_paise: String(sum) }], rowCount: 1 };
  }

  if (s.startsWith('SELECT COALESCE(SUM(amount_paise), 0)::text AS confirmed_paise FROM public.refunds')) {
    const [schoolId, paymentId, excludeId] = params as [string, string, string];
    const sum = db.refunds
      .filter((r) => r.school_id === schoolId && r.payment_id === paymentId && r.status === 'confirmed' && r.id !== excludeId)
      .reduce((acc, r) => acc + r.amount_paise, 0);
    return { rows: [{ confirmed_paise: String(sum) }], rowCount: 1 };
  }

  if (s.startsWith('INSERT INTO public.refunds')) {
    const [schoolId, paymentId, method, env, amountPaise, reason, authBy, idemKey] = params as [
      string,
      string,
      'cash' | 'upi',
      'test' | 'live',
      number,
      string,
      string,
      string,
    ];
    const id = crypto.randomUUID();
    db.refunds.push({
      id,
      school_id: schoolId,
      payment_id: paymentId,
      method,
      environment: env,
      amount_paise: amountPaise,
      reason,
      status: 'requested',
      provider_refund_id: null,
      provider_status: null,
      failure_reason: null,
      provider_payload: {},
      authorized_by: authBy,
      confirmed_at: null,
      requested_at: new Date(),
      idempotency_key: idemKey,
      created_at: new Date(),
    });
    return { rows: [{ id }], rowCount: 1 };
  }

  if (s.startsWith('SELECT id, payment_id, method, environment, amount_paise::text, reason, status, idempotency_key, provider_refund_id FROM public.refunds')) {
    const [refundId, schoolId] = params as [string, string];
    const r = db.refunds.find((x) => x.id === refundId && x.school_id === schoolId);
    return { rows: r ? [{ ...r, amount_paise: String(r.amount_paise) }] : [], rowCount: r ? 1 : 0 };
  }

  if (s.startsWith('SELECT id, school_id, environment, provider_payment_id FROM public.fee_payments WHERE provider_payment_id = $1')) {
    const [provPayId, env] = params as [string, string];
    const p = db.feePayments.find((x) => x.provider_payment_id === provPayId && x.environment === env);
    return {
      rows: p ? [{ id: p.id, school_id: p.school_id, environment: p.environment, provider_payment_id: p.provider_payment_id }] : [],
      rowCount: p ? 1 : 0,
    };
  }

  if (s.startsWith('SELECT id FROM public.refunds WHERE provider_refund_id = $1 AND environment = $2 AND id <> $3')) {
    const [provRefId, env, exclId] = params as [string, string, string];
    const r = db.refunds.find((x) => x.provider_refund_id === provRefId && x.environment === env && x.id !== exclId);
    return { rows: r ? [{ id: r.id }] : [], rowCount: r ? 1 : 0 };
  }

  if (s.startsWith('SELECT provider_refund_id FROM public.refunds WHERE school_id = $1 AND payment_id = $2')) {
    const [schoolId, paymentId, env, exclId] = params as [string, string, string, string];
    const rows = db.refunds
      .filter((x) => x.school_id === schoolId && x.payment_id === paymentId && x.environment === env && x.id !== exclId && x.provider_refund_id)
      .map((x) => ({ provider_refund_id: x.provider_refund_id! }));
    return { rows, rowCount: rows.length };
  }

  if (s.includes('FROM public.refunds r') && s.includes('OR ($2::uuid IS NOT NULL AND r.id = $2)')) {
    const [provRefId, noteRefId, env] = params as [string | null, string | null, string];
    const rows = db.refunds
      .filter((x) => (provRefId && x.provider_refund_id === provRefId && x.environment === env) || (noteRefId && x.id === noteRefId))
      .map((r) => {
        const p = db.feePayments.find((fp) => fp.id === r.payment_id);
        return { ...r, amount_paise: String(r.amount_paise), provider_payment_id: p?.provider_payment_id ?? null };
      });
    return { rows, rowCount: rows.length };
  }

  if (s.startsWith('SELECT r.id, r.school_id, r.payment_id, r.method, r.environment, r.amount_paise::text')) {
    const [idOrPayId, schoolId] = params as [string, string];
    const list = db.refunds.filter((r) => {
      if (r.school_id !== schoolId) return false;
      return s.includes('WHERE r.id = $1') ? r.id === idOrPayId : r.payment_id === idOrPayId;
    });
    const r = list[0];
    if (!r) return { rows: [], rowCount: 0 };
    const p = db.feePayments.find((fp) => fp.id === r.payment_id);
    return {
      rows: [{ ...r, amount_paise: String(r.amount_paise), provider_payment_id: p?.provider_payment_id ?? null }],
      rowCount: 1,
    };
  }

  if (s.startsWith('SELECT count(*)::text AS cnt FROM public.refunds')) {
    const schoolFilter = params[0] as string | undefined;
    const cnt = db.refunds.filter(
      (r) => r.method === 'upi' && ['requested', 'pending', 'uncertain'].includes(r.status) && (!schoolFilter || r.school_id === schoolFilter)
    ).length;
    return { rows: [{ cnt: String(cnt) }], rowCount: 1 };
  }

  if (s.startsWith('SELECT r.id, r.school_id, r.payment_id, r.environment, r.amount_paise::text')) {
    const schoolFilter = params[0] as string | undefined;
    const rows = db.refunds
      .filter((r) => r.method === 'upi' && ['requested', 'pending', 'uncertain'].includes(r.status) && (!schoolFilter || r.school_id === schoolFilter))
      .map((r) => {
        const p = db.feePayments.find((fp) => fp.id === r.payment_id);
        return { ...r, amount_paise: String(r.amount_paise), provider_payment_id: p?.provider_payment_id ?? null };
      });
    return { rows, rowCount: rows.length };
  }

  if (s.startsWith('UPDATE public.refunds')) {
    const id = params[0] as string;
    const r = db.refunds.find((x) => x.id === id);
    if (!r) return { rows: [], rowCount: 0 };
    if (s.includes("SET status = 'confirmed'")) {
      r.status = 'confirmed';
      if (params[1]) r.provider_refund_id = params[1] as string;
      if (params[2]) r.provider_status = params[2] as string;
      if (params[3]) r.provider_payload = JSON.parse(params[3] as string);
      r.failure_reason = null;
      r.confirmed_at = r.confirmed_at ?? new Date();
    } else if (s.includes("SET status = 'pending'")) {
      if (['requested', 'uncertain', 'pending'].includes(r.status)) {
        r.status = 'pending';
        if (params[1]) r.provider_refund_id = params[1] as string;
        r.provider_status = (params[2] as string) || 'pending';
        if (params[3]) r.provider_payload = JSON.parse(params[3] as string);
      }
    } else if (s.includes("SET status = 'failed'")) {
      r.status = 'failed';
      if (params.length === 4) {
        r.provider_refund_id = (params[1] as string) || r.provider_refund_id;
        r.provider_status = 'failed';
        r.provider_payload = JSON.parse(params[2] as string);
        r.failure_reason = params[3] ? String(params[3]) : 'Razorpay reported refund failure';
      } else {
        r.provider_refund_id = params[1] as string;
        r.provider_status = 'failed';
        r.provider_payload = JSON.parse(params[2] as string);
        r.failure_reason = 'Razorpay declined or failed refund immediately.';
      }
    } else if (s.includes('SET status = CASE WHEN status = \'confirmed\'')) {
      if (r.status !== 'confirmed') {
        r.status = 'failed';
        if (params[1]) r.provider_refund_id = params[1] as string;
        r.provider_status = 'failed';
        r.failure_reason = params[2] as string;
        r.provider_payload = JSON.parse(params[3] as string);
      }
    } else if (s.includes('SET status = $2, failure_reason = $3')) {
      if (r.status === 'requested') {
        r.status = params[1] as string;
        r.failure_reason = params[2] as string;
      }
    }
    return { rows: [], rowCount: 1 };
  }

  if (s.startsWith('INSERT INTO public.payment_webhook_events')) {
    const [schoolId, env, evtId, evtType, hash, payloadJson] = params as [
      string | null,
      'test' | 'live',
      string,
      string,
      string,
      string,
    ];
    if (db.webhookEvents.some((w) => w.provider === 'razorpay' && w.environment === env && w.provider_event_id === evtId)) {
      return { rows: [], rowCount: 0 };
    }
    const id = crypto.randomUUID();
    db.webhookEvents.push({
      id,
      school_id: schoolId,
      provider: 'razorpay',
      environment: env,
      provider_event_id: evtId,
      event_type: evtType,
      payload_sha256: hash,
      payload_json: JSON.parse(payloadJson),
      processing_state: 'received',
      error_message: null,
      quarantine_reason: null,
      details_json: {},
    });
    return { rows: [{ id }], rowCount: 1 };
  }

  if (s.startsWith('UPDATE public.payment_webhook_events')) {
    const id = params[0] as string;
    const w = db.webhookEvents.find((x) => x.id === id);
    if (w) {
      if (s.includes("'quarantined'")) {
        w.processing_state = 'quarantined';
        w.error_message = params[1] as string;
        w.quarantine_reason = params[1] as string;
        w.details_json = JSON.parse(params[2] as string);
      } else if (s.includes("'processed'")) {
        w.processing_state = 'processed';
      } else if (s.includes("'ignored'")) {
        w.processing_state = 'ignored';
      }
    }
    return { rows: [], rowCount: w ? 1 : 0 };
  }

  if (s.startsWith('INSERT INTO public.payment_reconciliations')) {
    const [
      schoolId,
      env,
      provPayId,
      provOrdId,
      payId,
      intentId,
      refundId,
      expAmt,
      capAmt,
      gwFee,
      gwTax,
      netSettle,
      issueType,
    ] = params as [
      string,
      'test' | 'live',
      string,
      string | null,
      string | null,
      string | null,
      string | null,
      number | null,
      number | null,
      number,
      number,
      number | null,
      string,
    ];
    const existing = db.reconciliations.find(
      (r) =>
        r.school_id === schoolId &&
        r.environment === env &&
        r.provider_payment_id === provPayId &&
        r.issue_type === issueType &&
        r.state === 'open'
    );
    if (existing) return { rows: [], rowCount: 1 };
    db.reconciliations.push({
      id: crypto.randomUUID(),
      school_id: schoolId,
      environment: env,
      provider_payment_id: provPayId,
      provider_order_id: provOrdId,
      payment_id: payId,
      intent_id: intentId,
      refund_id: refundId,
      expected_amount_paise: expAmt,
      captured_amount_paise: capAmt,
      gateway_fee_paise: gwFee,
      gateway_tax_paise: gwTax,
      net_settlement_paise: netSettle ?? 0,
      issue_type: issueType,
      state: 'open',
      resolution_note: null,
      created_at: new Date(),
    });
    return { rows: [], rowCount: 1 };
  }

  if (s.startsWith('UPDATE public.payment_reconciliations SET state = \'resolved\'')) {
    const [schoolId, refundId] = params as [string, string];
    for (const r of db.reconciliations) {
      if (r.school_id === schoolId && r.refund_id === refundId && r.state === 'open') {
        r.state = 'resolved';
      }
    }
    return { rows: [], rowCount: 1 };
  }

  if (s.startsWith('SELECT * FROM public.payment_reconciliations')) {
    const rows = db.reconciliations.filter((r) => r.school_id === params[0]);
    return { rows, rowCount: rows.length };
  }

  if (s.startsWith('SELECT pi.id, pi.student_id, st.admission_number')) {
    const rows = db.paymentIntents
      .filter(
        (i) =>
          i.school_id === params[0] &&
          ['order_pending', 'checkout_pending', 'authorized', 'uncertain', 'failed', 'expired'].includes(i.status)
      )
      .map((i) => {
        const pa = db.paymentAttempts.find((a) => a.intent_id === i.id);
        return {
          ...i,
          admission_number: 'ADM-2026-001',
          student_name: 'Aarav Verma',
          amount_paise: String(i.amount_paise),
          provider_order_id: pa?.provider_order_id ?? null,
        };
      });
    return { rows, rowCount: rows.length };
  }

  if (s.startsWith('SELECT fp.id, fp.student_id, st.admission_number')) {
    const rows = db.feePayments
      .filter((p) => p.school_id === params[0])
      .map((p) => {
        const r = db.receipts.find((rc) => rc.payment_id === p.id);
        return {
          ...p,
          admission_number: 'ADM-2026-001',
          student_name: 'Aarav Verma',
          amount_paise: String(p.amount_paise),
          gateway_fee_paise: String(p.gateway_fee_paise),
          gateway_tax_paise: String(p.gateway_tax_paise),
          net_settlement_paise: p.net_settlement_paise !== null ? String(p.net_settlement_paise) : null,
          receipt_number: r?.receipt_number ?? null,
        };
      });
    return { rows, rowCount: rows.length };
  }

  if (s.startsWith('SELECT ref.id, ref.payment_id, ref.method')) {
    const rows = db.refunds
      .filter((r) => r.school_id === params[0])
      .map((r) => {
        const p = db.feePayments.find((fp) => fp.id === r.payment_id);
        const rc = p ? db.receipts.find((x) => x.payment_id === p.id) : undefined;
        return {
          ...r,
          amount_paise: String(r.amount_paise),
          provider_payment_id: p?.provider_payment_id ?? null,
          admission_number: 'ADM-2026-001',
          student_name: 'Aarav Verma',
          receipt_number: rc?.receipt_number ?? null,
        };
      });
    return { rows, rowCount: rows.length };
  }

  if (s.includes('AS upi_gross_paise') && s.includes('AS upi_refunded_pending_paise')) {
    const schoolId = params[0] as string;
    const upiPays = db.feePayments.filter((p) => p.school_id === schoolId && p.method === 'upi');
    const validUpis = upiPays.filter((p) => ['posted', 'partially_refunded', 'refunded'].includes(p.status));
    const upiRefs = db.refunds.filter((r) => r.school_id === schoolId && r.method === 'upi');
    return {
      rows: [
        {
          upi_gross_paise: String(validUpis.reduce((a, p) => a + p.amount_paise, 0)),
          upi_fee_paise: String(upiPays.reduce((a, p) => a + p.gateway_fee_paise, 0)),
          upi_tax_paise: String(upiPays.reduce((a, p) => a + p.gateway_tax_paise, 0)),
          upi_net_paise: String(validUpis.reduce((a, p) => a + (p.net_settlement_paise ?? p.amount_paise - p.gateway_fee_paise), 0)),
          upi_count: String(upiPays.length),
          upi_refunded_confirmed_paise: String(upiRefs.filter((r) => r.status === 'confirmed').reduce((a, r) => a + r.amount_paise, 0)),
          upi_refunded_pending_paise: String(upiRefs.filter((r) => ['requested', 'pending', 'uncertain'].includes(r.status)).reduce((a, r) => a + r.amount_paise, 0)),
        },
      ],
      rowCount: 1,
    };
  }

  if (s.startsWith('INSERT INTO public.audit_logs')) {
    db.auditLogs.push({
      operation: params[3] as string,
      resourceType: params[4] as string,
      resourceId: params[5] as string | null,
    });
    return { rows: [], rowCount: 1 };
  }

  if (s.startsWith('INSERT INTO public.outbox_events')) {
    db.outboxEvents.push({ eventType: params[1] as string, eventKey: params[2] as string });
    return { rows: [], rowCount: 1 };
  }

  if (s.startsWith('INSERT INTO public.job_runs')) {
    db.jobRuns.push({ jobName: 'finance.reconcile_payments', details: JSON.parse(params[0] as string) });
    return { rows: [], rowCount: 1 };
  }

  throw new Error(`Unhandled simulation SQL in razorpay-production.test.ts: ${s}`);
}

vi.mock('../db/pool', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/pool')>();
  const makeClient = (): PoolClient =>
    ({
      query: vi.fn(async (text: string, params?: unknown[]) => executeSimSql(text, params)),
    }) as unknown as PoolClient;

  return {
    ...actual,
    dbQuery: vi.fn(async (text: string, params?: unknown[]) => executeSimSql(text, params)),
    withTransaction: vi.fn(async (fn: (client: PoolClient) => Promise<unknown>) => {
      const snapshot = structuredClone(sim.db);
      try {
        return await fn(makeClient());
      } catch (err) {
        sim.db = snapshot;
        throw err;
      }
    }),
    withRlsTransaction: vi.fn(async (_ctx: unknown, fn: (client: PoolClient) => Promise<unknown>) => {
      const snapshot = structuredClone(sim.db);
      try {
        return await fn(makeClient());
      } catch (err) {
        sim.db = snapshot;
        throw err;
      }
    }),
  };
});

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    sessionId: 'sess-1',
    userId: ADMIN_USER_ID,
    schoolId: SCHOOL_ID,
    schoolCode: 'SDICUSASA',
    email: 'admin@gmail.com',
    fullName: 'Principal Admin',
    activeRole: 'admin',
    availableRoles: ['admin'],
    permissions: new Set(['*']),
    mustChangePassword: false,
    studentId: null,
    teacherId: null,
    guardianId: null,
    linkedStudentIds: new Set<string>(),
    linkedStudentScopes: new Map(),
    ...overrides,
  };
}

function makeStudentActor(): AuthenticatedActor {
  return makeActor({
    userId: STUDENT_1_USER_ID,
    activeRole: 'student',
    availableRoles: ['student'],
    permissions: new Set(),
    studentId: STUDENT_1_ID,
  });
}

function makeGuardianActor(): AuthenticatedActor {
  return makeActor({
    userId: GUARDIAN_USER_ID,
    activeRole: 'guardian',
    availableRoles: ['guardian'],
    permissions: new Set(),
    guardianId: 'grd-1',
    linkedStudentIds: new Set([STUDENT_1_ID, STUDENT_2_ID]),
    linkedStudentScopes: new Map([
      [STUDENT_1_ID, 'fees_only'],
      [STUDENT_2_ID, 'academics_only'],
    ]),
  });
}

function signCheckout(orderId: string, paymentId: string, secret = KEY_SECRET_TEST) {
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

function signWebhook(body: unknown, secret = WEBHOOK_SECRET) {
  const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
  const signature = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return { rawBody, signature };
}

function setTestGatewayEnv(enabled = true) {
  process.env.APP_ENV = 'staging';
  process.env.DEMO_MODE = 'false';
  process.env.NEXT_PUBLIC_DEMO_MODE = 'false';
  process.env.ENABLE_ONLINE_PAYMENT = enabled ? 'true' : 'false';
  process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_school_key_1234';
  process.env.RAZORPAY_KEY_SECRET = KEY_SECRET_TEST;
  process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
  process.env.RAZORPAY_PREVIOUS_WEBHOOK_SECRET = PREV_WEBHOOK_SECRET;
  resetServerEnvCacheForTests();
}

describe('Razorpay UPI & Cash ERP 28-Scenario Production Suite', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    sim.db = createInitialDbState();
    setTestGatewayEnv(true);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    resetServerEnvCacheForTests();
    vi.restoreAllMocks();
  });

  it('Scenarios 1-5: supports full/partial cash collection, reversals, day lock, and excludes UPI from cash closings', async () => {
    const admin = makeActor();
    const today = getSchoolLocalDateIso();

    // 1 & 2: Partial cash then completion
    const c1 = (await collectCashPayment({
      actor: admin,
      studentId: STUDENT_1_ID,
      allocations: [{ studentFeeId: FEE_1_ID, amountPaise: 50_000 }],
      collectionDate: today,
      idempotencyKey: 'cash-partial-1',
      requestId: 'req-c1',
    })) as { paymentId: string; receiptNumber: string };
    expect(c1.receiptNumber).toBe('RCPT-2026-00001');
    expect(sim.db.studentFees[0]!.status).toBe('partial');

    const c2 = (await collectCashPayment({
      actor: admin,
      studentId: STUDENT_1_ID,
      allocations: [{ studentFeeId: FEE_1_ID, amountPaise: 70_000 }],
      collectionDate: today,
      idempotencyKey: 'cash-partial-2',
      requestId: 'req-c2',
    })) as { paymentId: string };
    expect(sim.db.studentFees[0]!.status).toBe('paid');

    // Add a UPI payment row on same date to ensure cash closing ignores it completely
    sim.db.feePayments.push({
      id: crypto.randomUUID(),
      school_id: SCHOOL_ID,
      student_id: STUDENT_1_ID,
      payer_profile_id: STUDENT_1_USER_ID,
      intent_id: null,
      method: 'upi',
      environment: 'test',
      amount_paise: 80_000,
      unallocated_paise: 0,
      status: 'posted',
      provider_payment_id: 'pay_upi_ignore_closing',
      provider_order_id: 'order_upi_ignore_closing',
      gateway_fee_paise: 0,
      gateway_tax_paise: 0,
      net_settlement_paise: 80_000,
      utr_number: '611100011122',
      upi_vpa: null,
      collected_by: null,
      collection_date: today,
      posted_at: new Date(),
      idempotency_key: 'upi:ignore-closing',
      remarks: null,
    });

    // 4 & 3: Partial cash reversal then remaining cash reversal
    await refundOrReversePayment({
      actor: admin,
      paymentId: c2.paymentId,
      amountPaise: 20_000,
      reason: 'Cashier entered excess amount',
      idempotencyKey: 'rev-partial-1',
      requestId: 'req-rev1',
    });
    expect(sim.db.studentFees[0]!.paid_paise).toBe(100_000);
    expect(sim.db.feePayments.find((p) => p.id === c2.paymentId)?.status).toBe('partially_refunded');

    await refundOrReversePayment({
      actor: admin,
      paymentId: c2.paymentId,
      amountPaise: 50_000,
      reason: 'Remaining cash receipt reversed',
      idempotencyKey: 'rev-partial-2',
      requestId: 'req-rev2',
    });
    expect(sim.db.studentFees[0]!.paid_paise).toBe(50_000);
    expect(sim.db.feePayments.find((p) => p.id === c2.paymentId)?.status).toBe('reversed');

    // 5: Cash closing excludes 80,000 UPI and reflects 120,000 cash collected - 70,000 cash refunded = 50,000
    const summary = await listCashClosings(admin, today);
    expect(summary.cashCollectedPaise).toBe(120_000);
    expect(summary.cashRefundedPaise).toBe(70_000);
    expect(summary.liveSystemCashPaise).toBe(50_000);

    await recordCashClosing({
      actor: admin,
      closingDate: today,
      declaredCashPaise: 50_000,
      notes: 'Tallied',
      requestId: 'req-close',
    });

    await expect(
      collectCashPayment({
        actor: admin,
        studentId: STUDENT_1_ID,
        allocations: [{ studentFeeId: FEE_2_ID, amountPaise: 80_000 }],
        collectionDate: today,
        idempotencyKey: 'cash-after-close',
        requestId: 'req-locked',
      })
    ).rejects.toMatchObject({ httpStatus: 409 });
  });

  it('Scenarios 6-9: authorizes student/guardian UPI orders, blocks academics-only/unlinked, replays idempotency, rejects tampering', async () => {
    let orderCallCount = 0;
    globalThis.fetch = vi.fn(async () => {
      orderCallCount += 1;
      return new Response(
        JSON.stringify({
          id: `order_rzp_${orderCallCount}`,
          amount: 120_000,
          currency: 'INR',
          receipt: 'INT-123',
          status: 'created',
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const student = makeStudentActor();
    const guardian = makeGuardianActor();

    // 6 & 8: Student order creation + duplicate idempotency key replays without second Razorpay API call
    const ord1 = (await createUpiPaymentOrder({
      actor: student,
      studentId: STUDENT_1_ID,
      allocations: [{ studentFeeId: FEE_1_ID, amountPaise: 120_000 }],
      idempotencyKey: 'idem-stu-order-1',
      requestId: 'req-o1',
    })) as { intentId: string; orderId: string; upiOnly: boolean; environment: string };
    expect(ord1.upiOnly).toBe(true);
    expect(ord1.environment).toBe('test');
    expect(orderCallCount).toBe(1);

    const ordReplay = await createUpiPaymentOrder({
      actor: student,
      studentId: STUDENT_1_ID,
      allocations: [{ studentFeeId: FEE_1_ID, amountPaise: 120_000 }],
      idempotencyKey: 'idem-stu-order-1',
      requestId: 'req-o2',
    });
    expect(ordReplay).toEqual(ord1);
    expect(orderCallCount).toBe(1);

    // 7: Parent allowed on fees_only child (FEE_2_ID), blocked on academics_only child & unlinked student
    const ordParent = (await createUpiPaymentOrder({
      actor: guardian,
      studentId: STUDENT_1_ID,
      allocations: [{ studentFeeId: FEE_2_ID, amountPaise: 80_000 }],
      idempotencyKey: 'idem-par-order-1',
      requestId: 'req-p1',
    })) as { intentId: string };
    expect(ordParent.intentId).toBeTruthy();

    await expect(
      createUpiPaymentOrder({
        actor: guardian,
        studentId: STUDENT_2_ID,
        allocations: [{ studentFeeId: FEE_ACAD_ONLY_ID, amountPaise: 50_000 }],
        idempotencyKey: 'idem-par-blocked',
        requestId: 'req-p2',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });

    await expect(
      createUpiPaymentOrder({
        actor: guardian,
        studentId: STUDENT_OTHER_ID,
        allocations: [{ studentFeeId: FEE_ACAD_ONLY_ID, amountPaise: 50_000 }],
        idempotencyKey: 'idem-par-unlinked',
        requestId: 'req-p3',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });

    // 9: Attempting to create order over already-reserved charge fails
    await expect(
      createUpiPaymentOrder({
        actor: student,
        studentId: STUDENT_1_ID,
        allocations: [{ studentFeeId: FEE_1_ID, amountPaise: 1_000 }],
        idempotencyKey: 'idem-over-reserve',
        requestId: 'req-o3',
      })
    ).rejects.toMatchObject({ httpStatus: 409 });
  });

  it('Scenarios 10-14: verifies captured UPI, blocks tampered sig & authorized uncaptured, handles payment.failed, recovers closed modal', async () => {
    const student = makeStudentActor();
    let paymentFixture: Record<string, unknown> = {};
    let orderPaymentsFixture: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.endsWith('/v1/orders')) {
        return new Response(
          JSON.stringify({ id: 'order_flow_1', amount: 120_000, currency: 'INR', receipt: 'INT-flow', status: 'created' }),
          { status: 200 }
        );
      }
      if (u.endsWith('/v1/orders/order_flow_1')) {
        return new Response(
          JSON.stringify({ id: 'order_flow_1', amount: 120_000, currency: 'INR', receipt: 'INT-flow', status: 'attempted' }),
          { status: 200 }
        );
      }
      if (u.endsWith('/v1/orders/order_flow_1/payments')) {
        return new Response(JSON.stringify({ items: orderPaymentsFixture }), { status: 200 });
      }
      if (u.includes('/v1/payments/')) {
        return new Response(JSON.stringify(paymentFixture), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${u}`);
    }) as typeof fetch;

    const order = (await createUpiPaymentOrder({
      actor: student,
      studentId: STUDENT_1_ID,
      allocations: [{ studentFeeId: FEE_1_ID, amountPaise: 120_000 }],
      idempotencyKey: 'idem-flow-1',
      requestId: 'req-f1',
    })) as { intentId: string; orderId: string };

    // 11: Tampered checkout signature
    await expect(
      verifyUpiCheckoutAndPost({
        actor: student,
        intentId: order.intentId,
        razorpayOrderId: order.orderId,
        razorpayPaymentId: 'pay_tampered',
        razorpaySignature: '0'.repeat(64),
        requestId: 'req-f2',
      })
    ).rejects.toMatchObject({ httpStatus: 400 });

    // 12: Authorized but uncaptured payment must NOT issue receipt
    paymentFixture = {
      id: 'pay_auth_only',
      order_id: order.orderId,
      amount: 120_000,
      currency: 'INR',
      status: 'authorized',
      method: 'upi',
      captured: false,
    };
    const authRes = await verifyUpiCheckoutAndPost({
      actor: student,
      intentId: order.intentId,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: 'pay_auth_only',
      razorpaySignature: signCheckout(order.orderId, 'pay_auth_only'),
      requestId: 'req-f3',
    });
    expect(authRes).toMatchObject({ status: 'authorized_pending_capture', receipt: null });
    expect(sim.db.receipts).toHaveLength(0);
    expect(sim.db.studentFees[0]!.reserved_paise).toBe(120_000);

    // 13: payment.failed webhook records diagnostics on attempt without destroying active reservation prematurely
    const failWh = signWebhook({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: 'pay_failed_1',
            order_id: order.orderId,
            amount: 120_000,
            currency: 'INR',
            status: 'failed',
            method: 'upi',
            captured: false,
            error_code: 'BAD_REQUEST_ERROR',
            error_description: 'UPI collect request expired by payer',
          },
        },
      },
    });
    const failRes = await processRazorpayWebhookRaw({
      rawBody: failWh.rawBody,
      signature: failWh.signature,
      eventId: 'evt_fail_1',
      requestId: 'req-f4',
    });
    expect(failRes).toMatchObject({ processed: true, eventType: 'payment.failed' });
    expect(sim.db.paymentAttempts[0]!.failure_code).toBe('BAD_REQUEST_ERROR');
    expect(sim.db.receipts).toHaveLength(0);

    // 14 & 10: Interrupted checkout recovered via refreshUpiPaymentStatus when payment captures
    orderPaymentsFixture = [
      {
        id: 'pay_upi_recovered',
        order_id: order.orderId,
        amount: 120_000,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
        captured: true,
        fee: 2832,
        tax: 432,
        vpa: 'parent@okicici',
        acquirer_data: { rrn: '634210987654' },
        notes: { school_id: SCHOOL_ID, intent_id: order.intentId },
      },
    ];
    const recovered = (await refreshUpiPaymentStatus({
      actor: student,
      intentId: order.intentId,
      requestId: 'req-f5',
    })) as { recovered: boolean; receiptNumber: string; paymentId: string };
    expect(recovered.recovered).toBe(true);
    expect(recovered.receiptNumber).toBe('RCPT-2026-00001');
    expect(sim.db.studentFees[0]!.paid_paise).toBe(120_000);
    expect(sim.db.studentFees[0]!.reserved_paise).toBe(0);
    const savedPayment = sim.db.feePayments.find((p) => p.id === recovered.paymentId)!;
    expect(savedPayment.gateway_fee_paise).toBe(2832);
    expect(savedPayment.gateway_tax_paise).toBe(432);
    expect(savedPayment.net_settlement_paise).toBe(120_000 - 2832);
    expect(savedPayment.utr_number).toBe('634210987654');
  });

  it('Scenarios 15-20: handles webhook-before-callback, replay, rotated secret, env/amount/school quarantine & suspense', async () => {
    const student = makeStudentActor();
    const admin = makeActor();

    let orderSeq = 0;
    let currentPayFetch: Record<string, unknown> = {};
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.endsWith('/v1/orders')) {
        orderSeq += 1;
        return new Response(
          JSON.stringify({ id: `order_wh_${orderSeq}`, amount: 80_000, currency: 'INR', receipt: 'INT-wh', status: 'created' }),
          { status: 200 }
        );
      }
      if (u.includes('/v1/payments/')) {
        return new Response(JSON.stringify(currentPayFetch), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${u}`);
    }) as typeof fetch;

    // Create order on FEE_2_ID (80,000)
    const ord = (await createUpiPaymentOrder({
      actor: student,
      studentId: STUDENT_1_ID,
      allocations: [{ studentFeeId: FEE_2_ID, amountPaise: 80_000 }],
      idempotencyKey: 'idem-wh-1',
      requestId: 'req-w1',
    })) as { intentId: string; orderId: string };

    // 17: Invalid webhook signature rejected (401), rotated previous secret accepted
    const badWh = signWebhook({ event: 'payment.captured', payload: {} }, 'wrong_secret');
    await expect(
      processRazorpayWebhookRaw({
        rawBody: badWh.rawBody,
        signature: badWh.signature,
        eventId: 'evt_bad_sig',
        requestId: 'req-w2',
      })
    ).rejects.toMatchObject({ httpStatus: 401 });

    // 19: Amount, currency, school note, and uncaptured claim mismatches quarantine safely
    for (const [label, override] of [
      ['amount_mismatch', { amount: 100 }],
      ['currency_mismatch', { currency: 'USD' }],
      ['school_mismatch', { notes: { school_id: OTHER_SCHOOL_ID, intent_id: ord.intentId } }],
      ['uncaptured', { captured: false, status: 'authorized' }],
    ] as Array<[string, Record<string, unknown>]>) {
      const qWh = signWebhook(
        {
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: `pay_${label}`,
                order_id: ord.orderId,
                amount: 80_000,
                currency: 'INR',
                status: 'captured',
                method: 'upi',
                captured: true,
                ...override,
              },
            },
          },
        },
        PREV_WEBHOOK_SECRET // Also verifies rotated previous webhook secret works!
      );
      const res = await processRazorpayWebhookRaw({
        rawBody: qWh.rawBody,
        signature: qWh.signature,
        eventId: `evt_${label}`,
        requestId: `req-${label}`,
      });
      expect(res).toMatchObject({ quarantined: true });
    }
    expect(sim.db.feePayments).toHaveLength(0);
    expect(sim.db.reconciliations.filter((r) => r.state === 'open').length).toBeGreaterThanOrEqual(4);

    // 15 & 16: Webhook before callback (order.paid), duplicate replay, then verify callback
    const validWh = signWebhook({
      event: 'order.paid',
      payload: {
        order: { entity: { id: ord.orderId, amount: 80_000, currency: 'INR', status: 'paid' } },
        payment: {
          entity: {
            id: 'pay_wh_ok_1',
            order_id: ord.orderId,
            amount: 80_000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            captured: true,
            notes: { school_id: SCHOOL_ID, intent_id: ord.intentId },
          },
        },
      },
    });
    await processRazorpayWebhookRaw({
      rawBody: validWh.rawBody,
      signature: validWh.signature,
      eventId: 'evt_ok_1',
      requestId: 'req-ok1',
    });
    expect(sim.db.feePayments).toHaveLength(1);
    expect(sim.db.receipts).toHaveLength(1);

    const dupWh = await processRazorpayWebhookRaw({
      rawBody: validWh.rawBody,
      signature: validWh.signature,
      eventId: 'evt_ok_1',
      requestId: 'req-ok-dup',
    });
    expect(dupWh).toMatchObject({ duplicate: true });

    currentPayFetch = {
      id: 'pay_wh_ok_1',
      order_id: ord.orderId,
      amount: 80_000,
      currency: 'INR',
      status: 'captured',
      method: 'upi',
      captured: true,
    };
    const cbAfterWh = await verifyUpiCheckoutAndPost({
      actor: student,
      intentId: ord.intentId,
      razorpayOrderId: ord.orderId,
      razorpayPaymentId: 'pay_wh_ok_1',
      razorpaySignature: signCheckout(ord.orderId, 'pay_wh_ok_1'),
      requestId: 'req-ok-cb',
    });
    expect(cbAfterWh).toMatchObject({ alreadyPosted: true, receiptNumber: 'RCPT-2026-00001' });
    expect(sim.db.feePayments).toHaveLength(1);

    // 18: Defect A fix — live webhook must record environment='live' and quarantine test orders
    process.env.APP_ENV = 'production';
    process.env.DEMO_MODE = 'false';
    process.env.NEXT_PUBLIC_DEMO_MODE = 'false';
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_live_school_999';
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET_LIVE;
    resetServerEnvCacheForTests();

    const envMismatchWh = signWebhook({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_live_cross_env',
            order_id: ord.orderId, // test order!
            amount: 80_000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            captured: true,
          },
        },
      },
    });
    const envRes = await processRazorpayWebhookRaw({
      rawBody: envMismatchWh.rawBody,
      signature: envMismatchWh.signature,
      eventId: 'evt_env_mismatch',
      requestId: 'req-env-mismatch',
    });
    expect(envRes).toMatchObject({ quarantined: true });
    const storedEvt = sim.db.webhookEvents.find((e) => e.provider_event_id === 'evt_env_mismatch')!;
    expect(storedEvt.environment).toBe('live'); // Never hardcoded 'test'!
    expect(sim.db.reconciliations.some((r) => r.issue_type === 'env_mismatch')).toBe(true);

    // 20: Concurrent cash counter settlement + UPI capture triggers suspense_review safely
    setTestGatewayEnv(true);
    const ordConc = (await createUpiPaymentOrder({
      actor: student,
      studentId: STUDENT_1_ID,
      allocations: [{ studentFeeId: FEE_1_ID, amountPaise: 120_000 }],
      idempotencyKey: 'idem-conc-1',
      requestId: 'req-conc1',
    })) as { intentId: string; orderId: string };

    // Counter cashier collects cash for FEE_1_ID concurrently before UPI captures!
    await collectCashPayment({
      actor: admin,
      studentId: STUDENT_1_ID,
      allocations: [{ studentFeeId: FEE_1_ID, amountPaise: 120_000 }],
      idempotencyKey: 'cash-conc-win',
      requestId: 'req-conc-cash',
    });

    const concWh = signWebhook({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_upi_conc_late',
            order_id: ordConc.orderId,
            amount: 120_000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            captured: true,
          },
        },
      },
    });
    await processRazorpayWebhookRaw({
      rawBody: concWh.rawBody,
      signature: concWh.signature,
      eventId: 'evt_conc_late',
      requestId: 'req-conc-wh',
    });
    const suspensePay = sim.db.feePayments.find((p) => p.provider_payment_id === 'pay_upi_conc_late')!;
    expect(suspensePay.status).toBe('suspense_review');
    expect(suspensePay.unallocated_paise).toBe(120_000);
    expect(sim.db.studentFees[0]!.paid_paise).toBe(120_000); // Never double-credited!
    expect(sim.db.studentFees[0]!.reserved_paise).toBe(0);
    expect(sim.db.reconciliations.some((r) => r.issue_type === 'concurrent_balance_conflict')).toBe(true);
  });

  it('Scenarios 21-25: enforces async UPI refund lifecycle (pending -> processed/failed, timeout uncertain, partial cumulative caps)', async () => {
    const admin = makeActor();
    // Seed a posted 100,000 paise (₹1,000) UPI payment with allocation on FEE_1_ID
    const payId = crypto.randomUUID();
    sim.db.studentFees[0]!.amount_paise = 100_000;
    sim.db.studentFees[0]!.paid_paise = 100_000;
    sim.db.studentFees[0]!.status = 'paid';
    sim.db.feePayments.push({
      id: payId,
      school_id: SCHOOL_ID,
      student_id: STUDENT_1_ID,
      payer_profile_id: STUDENT_1_USER_ID,
      intent_id: null,
      method: 'upi',
      environment: 'test',
      amount_paise: 100_000,
      unallocated_paise: 0,
      status: 'posted',
      provider_payment_id: 'pay_upi_refund_base',
      provider_order_id: 'order_upi_refund_base',
      gateway_fee_paise: 2360,
      gateway_tax_paise: 360,
      net_settlement_paise: 97_640,
      utr_number: '611122233344',
      upi_vpa: 'parent@upi',
      collected_by: null,
      collection_date: '2026-04-10',
      posted_at: new Date(),
      idempotency_key: 'upi:pay_upi_refund_base',
      remarks: null,
    });
    sim.db.paymentAllocations.push({
      id: crypto.randomUUID(),
      school_id: SCHOOL_ID,
      payment_id: payId,
      student_fee_id: FEE_1_ID,
      amount_paise: 100_000,
      is_reversal: false,
      reverses_allocation_id: null,
      posted_at: new Date(),
    });

    let refundBehavior: 'pending' | 'failed_wh' | 'timeout' | 'processed' = 'pending';
    let rzpRefundSeq = 0;
    let lastRequestedNoteRefundId = '';
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/refund') && !u.endsWith('/refunds')) {
        if (typeof init?.body === 'string') {
          try {
            const parsedBody = JSON.parse(init.body) as { notes?: { refund_id?: string } };
            if (parsedBody.notes?.refund_id) lastRequestedNoteRefundId = parsedBody.notes.refund_id;
          } catch {
            // ignore
          }
        }
        if (refundBehavior === 'timeout') {
          throw new DOMException('Timed out', 'AbortError');
        }
        rzpRefundSeq += 1;
        return new Response(
          JSON.stringify({
            id: `rfnd_${rzpRefundSeq}`,
            payment_id: 'pay_upi_refund_base',
            amount: refundBehavior === 'pending' ? 40_000 : 60_000,
            currency: 'INR',
            status: refundBehavior === 'processed' ? 'processed' : 'pending',
          }),
          { status: 200 }
        );
      }
      if (u.endsWith('/refunds')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'rfnd_uncertain_settled',
                payment_id: 'pay_upi_refund_base',
                amount: 60_000,
                currency: 'INR',
                status: 'processed',
                notes: {
                  school_id: SCHOOL_ID,
                  payment_id: payId,
                  refund_id: lastRequestedNoteRefundId,
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch: ${u}`);
    }) as typeof fetch;

    // 21: Async Razorpay refund status='pending' MUST NOT reverse student fee until refund.processed!
    refundBehavior = 'pending';
    const ref1 = (await refundOrReversePayment({
      actor: admin,
      paymentId: payId,
      amountPaise: 40_000,
      reason: 'First partial UPI refund',
      idempotencyKey: 'ref-upi-1',
      requestId: 'req-r1',
    })) as { refundId: string; status: string; providerRefundId: string };
    expect(ref1.status).toBe('pending');
    expect(sim.db.studentFees[0]!.paid_paise).toBe(100_000); // Still paid until settlement!
    expect(sim.db.feePayments[0]!.status).toBe('posted');

    // 25: Attempting > remaining (e.g. 60,001 while 40,000 pending) is rejected by reservation cap
    await expect(
      refundOrReversePayment({
        actor: admin,
        paymentId: payId,
        amountPaise: 60_001,
        reason: 'Exceeds remaining cap',
        idempotencyKey: 'ref-upi-over',
        requestId: 'req-rover',
      })
    ).rejects.toMatchObject({ httpStatus: 422 });

    // 23: refund.failed webhook marks first refund failed, leaves fee paid, releases 40,000 cap
    const refFailWh = signWebhook({
      event: 'refund.failed',
      payload: {
        refund: {
          entity: {
            id: ref1.providerRefundId,
            payment_id: 'pay_upi_refund_base',
            amount: 40_000,
            currency: 'INR',
            status: 'failed',
          },
        },
      },
    });
    await processRazorpayWebhookRaw({
      rawBody: refFailWh.rawBody,
      signature: refFailWh.signature,
      eventId: 'evt_rfnd_fail_1',
      requestId: 'req-rf1',
    });
    expect(sim.db.refunds.find((r) => r.id === ref1.refundId)?.status).toBe('failed');
    expect(sim.db.studentFees[0]!.paid_paise).toBe(100_000);
    expect(sim.db.reconciliations.some((r) => r.issue_type === 'refund_failed')).toBe(true);

    // Now re-request 40,000 (allowed since prior failed released cap!) and confirm via refund.processed webhook (22)
    refundBehavior = 'pending';
    const ref2 = (await refundOrReversePayment({
      actor: admin,
      paymentId: payId,
      amountPaise: 40_000,
      reason: 'Re-try partial UPI refund',
      idempotencyKey: 'ref-upi-2',
      requestId: 'req-r2',
    })) as { refundId: string; status: string; providerRefundId: string };
    expect(ref2.status).toBe('pending');

    const refProcWh = signWebhook({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: ref2.providerRefundId,
            payment_id: 'pay_upi_refund_base',
            amount: 40_000,
            currency: 'INR',
            status: 'processed',
          },
        },
      },
    });
    await processRazorpayWebhookRaw({
      rawBody: refProcWh.rawBody,
      signature: refProcWh.signature,
      eventId: 'evt_rfnd_proc_2',
      requestId: 'req-rp2',
    });
    expect(sim.db.refunds.find((r) => r.id === ref2.refundId)?.status).toBe('confirmed');
    expect(sim.db.studentFees[0]!.paid_paise).toBe(60_000);
    expect(sim.db.feePayments[0]!.status).toBe('partially_refunded');

    // 24: Timeout creates 'uncertain' refund without double call, then refreshUpiPaymentStatus resolves it!
    refundBehavior = 'timeout';
    const ref3 = (await refundOrReversePayment({
      actor: admin,
      paymentId: payId,
      amountPaise: 60_000,
      reason: 'Final remaining UPI refund',
      idempotencyKey: 'ref-upi-3',
      requestId: 'req-r3',
    })) as { refundId: string; status: string };
    expect(ref3.status).toBe('uncertain');
    expect(sim.db.studentFees[0]!.paid_paise).toBe(60_000);
    expect(sim.db.reconciliations.some((r) => r.issue_type === 'refund_uncertain')).toBe(true);

    // Retrying exact same idempotency key while uncertain returns 409 IN_PROGRESS (no duplicate refund!)
    await expect(
      refundOrReversePayment({
        actor: admin,
        paymentId: payId,
        amountPaise: 60_000,
        reason: 'Final remaining UPI refund',
        idempotencyKey: 'ref-upi-3',
        requestId: 'req-r3-dup',
      })
    ).rejects.toMatchObject({ httpStatus: 409 });

    // Refresh resolves uncertain refund via GET /v1/payments/:id/refunds
    const refreshed = await refreshUpiPaymentStatus({
      actor: admin,
      refundId: ref3.refundId,
      requestId: 'req-r3-refresh',
    });
    expect(refreshed).toMatchObject({ status: 'confirmed', providerRefundId: 'rfnd_uncertain_settled' });
    expect(sim.db.studentFees[0]!.paid_paise).toBe(0);
    expect(sim.db.studentFees[0]!.status).toBe('due');
    expect(sim.db.feePayments[0]!.status).toBe('refunded');
  });

  it('Scenarios 26-28: prevents expiry release on Razorpay HTTP error (Defect C), expires verified empty orders, and enforces env/disablement guards', async () => {
    const expiredId = crypto.randomUUID();
    sim.db.studentFees[0]!.reserved_paise = 120_000;
    sim.db.paymentIntents.push({
      id: expiredId,
      school_id: SCHOOL_ID,
      student_id: STUDENT_1_ID,
      payer_profile_id: STUDENT_1_USER_ID,
      method: 'upi',
      environment: 'test',
      amount_paise: 120_000,
      requested_allocations: [{ studentFeeId: FEE_1_ID, amountPaise: 120_000 }],
      reservation_expires_at: new Date(Date.now() - 30 * 60_000), // Expired 30m ago!
      status: 'checkout_pending',
      idempotency_key: 'idem-stale-recon',
      payload_hash: 'abc',
      last_error_code: null,
      last_error_message: null,
      updated_by_source: null,
      created_at: new Date(Date.now() - 45 * 60_000),
    });
    sim.db.paymentAttempts.push({
      id: crypto.randomUUID(),
      school_id: SCHOOL_ID,
      intent_id: expiredId,
      provider: 'razorpay',
      environment: 'test',
      provider_order_id: 'order_stale_1',
      provider_payment_id: null,
      provider_status: 'created',
      amount_paise: 120_000,
      receipt_ref: 'INT-stale',
      failure_code: null,
      failure_reason: null,
      provider_payload: {},
      webhook_event_id: null,
      created_at: new Date(),
    });

    // 26: Defect C fix — 502/401 from Razorpay THROWS in fetchRazorpayOrderPayments and preserves reservation!
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: { description: 'Gateway error' } }), { status: 503 })) as typeof fetch;
    await expect(fetchRazorpayOrderPayments('order_stale_1')).rejects.toBeInstanceOf(RazorpayProviderError);

    const reconOnError = await reconcileStaleUpiPaymentsJob(SCHOOL_ID);
    expect(reconOnError.uncertainSkipped).toBe(1);
    expect(reconOnError.expiredReleased).toBe(0);
    expect(sim.db.paymentIntents[0]!.status).toBe('uncertain');
    expect(sim.db.studentFees[0]!.reserved_paise).toBe(120_000); // Reserved balance preserved safely!

    // 27: When Razorpay confirms 200 { items: [] } for expired order, reservation releases cleanly
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 })) as typeof fetch;
    const reconEmpty = await reconcileStaleUpiPaymentsJob(SCHOOL_ID);
    expect(reconEmpty.expiredReleased).toBe(1);
    expect(sim.db.paymentIntents[0]!.status).toBe('expired');
    expect(sim.db.studentFees[0]!.reserved_paise).toBe(0);

    // 28: Environment & partial disablement checks
    setTestGatewayEnv(false); // ENABLE_ONLINE_PAYMENT=false with Razorpay keys present
    expect(isRazorpayConfigured()).toBe(true);
    expect(isOnlinePaymentActivated()).toBe(false);
    await expect(
      createUpiPaymentOrder({
        actor: makeStudentActor(),
        studentId: STUDENT_1_ID,
        allocations: [{ studentFeeId: FEE_1_ID, amountPaise: 10_000 }],
        idempotencyKey: 'idem-disabled',
        requestId: 'req-dis',
      })
    ).rejects.toMatchObject({ httpStatus: 503 });

    // Production guard: production + ENABLE_ONLINE_PAYMENT=true must reject rzp_test_*, demo mode, or missing webhook secret
    process.env.APP_ENV = 'production';
    process.env.DEMO_MODE = 'false';
    process.env.ENABLE_ONLINE_PAYMENT = 'true';
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_forbidden_in_prod';
    resetServerEnvCacheForTests();
    expect(() => getServerEnv()).toThrow(/rzp_live_\*/);

    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_live_valid_prod_key';
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET_LIVE;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    resetServerEnvCacheForTests();
    expect(() => getServerEnv()).toThrow(/RAZORPAY_WEBHOOK_SECRET/);

    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
    resetServerEnvCacheForTests();
    expect(isOnlinePaymentActivated()).toBe(true);

    // Confirm admin listReconciliationsAndPayments returns upiSummary & refunds cleanly
    const adminOverview = await listReconciliationsAndPayments(makeActor());
    expect(adminOverview.upiSummary).toBeDefined();
    expect(Array.isArray(adminOverview.refunds)).toBe(true);
  });

  it('Scenarios 29-32: blocks payment_id+amount refund fallback, quarantines ambiguous/conflicting refund identities, and isolates equal-value partial refunds', async () => {
    const admin = makeActor();
    const payId = crypto.randomUUID();
    sim.db.feePayments.push({
      id: payId,
      school_id: SCHOOL_ID,
      student_id: STUDENT_1_ID,
      payer_profile_id: STUDENT_1_USER_ID,
      intent_id: null,
      method: 'upi',
      environment: 'test',
      amount_paise: 100_000,
      unallocated_paise: 0,
      status: 'posted',
      provider_payment_id: 'pay_eq_refunds',
      provider_order_id: 'order_eq_refunds',
      gateway_fee_paise: 2000,
      gateway_tax_paise: 300,
      net_settlement_paise: 98_000,
      utr_number: 'UTR-EQ-001',
      upi_vpa: 'parent@upi',
      collected_by: null,
      collection_date: '2026-04-12',
      posted_at: new Date(),
      idempotency_key: 'upi:pay_eq_refunds',
      remarks: null,
    });
    sim.db.paymentAllocations.push({
      id: crypto.randomUUID(),
      school_id: SCHOOL_ID,
      payment_id: payId,
      student_fee_id: FEE_1_ID,
      amount_paise: 100_000,
      is_reversal: false,
      reverses_allocation_id: null,
      posted_at: new Date(),
    });
    sim.db.studentFees[0]!.paid_paise = 100_000;
    sim.db.studentFees[0]!.status = 'paid';

    // Two concurrent/timed-out equal-value ₹400 refunds (provider_refund_id still null)
    globalThis.fetch = vi.fn(async () => {
      throw new DOMException('Timed out', 'AbortError');
    }) as typeof fetch;

    const r1 = (await refundOrReversePayment({
      actor: admin,
      paymentId: payId,
      amountPaise: 40_000,
      reason: 'Equal refund #1',
      idempotencyKey: 'eq-ref-1',
      requestId: 'req-eq-1',
    })) as { refundId: string; status: string };
    const r2 = (await refundOrReversePayment({
      actor: admin,
      paymentId: payId,
      amountPaise: 40_000,
      reason: 'Equal refund #2',
      idempotencyKey: 'eq-ref-2',
      requestId: 'req-eq-2',
    })) as { refundId: string; status: string };
    expect(r1.status).toBe('uncertain');
    expect(r2.status).toBe('uncertain');

    // 29a: Provider returns single refund WITHOUT notes.refund_id (list.length === 1 + matching amount 40_000).
    // Manual refresh MUST refuse to guess and quarantine as refund_ambiguous_identity!
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: 'rfnd_missing_notes',
              payment_id: 'pay_eq_refunds',
              amount: 40_000,
              currency: 'INR',
              status: 'processed',
            },
          ],
        }),
        { status: 200 }
      )
    ) as typeof fetch;

    const refreshRes = await refreshUpiPaymentStatus({
      actor: admin,
      refundId: r1.refundId,
      requestId: 'req-eq-refresh',
    });
    expect(refreshRes).toMatchObject({
      target: 'refund',
      refundId: r1.refundId,
      status: 'uncertain',
      quarantined: true,
      providerStatus: 'refund_ambiguous_identity',
    });
    expect(sim.db.studentFees[0]!.paid_paise).toBe(100_000);
    expect(sim.db.reconciliations.some((r) => r.issue_type === 'refund_ambiguous_identity')).toBe(true);

    // 29b: Scheduled cron ALSO refuses to guess without authoritative notes.refund_id
    const cronRes1 = await reconcileStaleUpiPaymentsJob(SCHOOL_ID);
    expect(cronRes1.refundsConfirmed).toBe(0);
    expect(cronRes1.uncertainSkipped).toBe(2);
    expect(sim.db.studentFees[0]!.paid_paise).toBe(100_000);

    // 30: Out-of-order refund.processed webhook WITHOUT notes.refund_id or matching provider_refund_id MUST quarantine cleanly (with authoritative school_id)
    const ambigWh = signWebhook({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_unmapped_wh',
            payment_id: 'pay_eq_refunds',
            amount: 40_000,
            currency: 'INR',
            status: 'processed',
          },
        },
      },
    });
    const whOut = await processRazorpayWebhookRaw({
      rawBody: ambigWh.rawBody,
      signature: ambigWh.signature,
      eventId: 'evt_ambig_wh_1',
      requestId: 'req-ambig-wh',
    });
    expect(whOut).toMatchObject({ quarantined: true });
    expect(sim.db.webhookEvents.at(-1)?.processing_state).toBe('quarantined');
    expect(sim.db.webhookEvents.at(-1)?.school_id).toBe(SCHOOL_ID);
    expect(sim.db.studentFees[0]!.paid_paise).toBe(100_000);

    // 31: Authoritative notes.refund_id confirms ONLY r2 cleanly; then conflicting provider_refund_id claiming r1 is rejected!
    const validR2Wh = signWebhook({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_authoritative_r2',
            payment_id: 'pay_eq_refunds',
            amount: 40_000,
            currency: 'INR',
            status: 'processed',
            notes: { refund_id: r2.refundId, school_id: SCHOOL_ID },
          },
        },
      },
    });
    const r2Processed = await processRazorpayWebhookRaw({
      rawBody: validR2Wh.rawBody,
      signature: validR2Wh.signature,
      eventId: 'evt_auth_r2',
      requestId: 'req-auth-r2',
    });
    expect(r2Processed).toMatchObject({ processed: true });
    expect(sim.db.refunds.find((r) => r.id === r2.refundId)?.status).toBe('confirmed');
    expect(sim.db.refunds.find((r) => r.id === r1.refundId)?.status).toBe('uncertain');
    expect(sim.db.studentFees[0]!.paid_paise).toBe(60_000);

    // Conflicting webhook re-using rfnd_authoritative_r2 while claiming notes.refund_id = r1.refundId MUST quarantine!
    const conflictWh = signWebhook({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_authoritative_r2',
            payment_id: 'pay_eq_refunds',
            amount: 40_000,
            currency: 'INR',
            status: 'processed',
            notes: { refund_id: r1.refundId, school_id: SCHOOL_ID },
          },
        },
      },
    });
    const conflictOut = await processRazorpayWebhookRaw({
      rawBody: conflictWh.rawBody,
      signature: conflictWh.signature,
      eventId: 'evt_conflict_r1_r2',
      requestId: 'req-conflict',
    });
    expect(conflictOut).toMatchObject({ quarantined: true });
    expect(sim.db.refunds.find((r) => r.id === r1.refundId)?.status).toBe('uncertain');
    expect(sim.db.studentFees[0]!.paid_paise).toBe(60_000);

    // 32: Malformed notes.refund_id webhook also quarantines safely without crashing ::uuid
    const malformedWh = signWebhook({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_authoritative_r2',
            payment_id: 'pay_eq_refunds',
            amount: 40_000,
            currency: 'INR',
            status: 'processed',
            notes: { refund_id: 'not-a-valid-uuid' },
          },
        },
      },
    });
    const malformedOut = await processRazorpayWebhookRaw({
      rawBody: malformedWh.rawBody,
      signature: malformedWh.signature,
      eventId: 'evt_malformed_note',
      requestId: 'req-malformed',
    });
    expect(malformedOut).toMatchObject({ quarantined: true });

    // Cron now confirms r1 cleanly once Razorpay returns authoritative notes.refund_id = r1.refundId (and ignores owned rfnd_authoritative_r2!)
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: 'rfnd_authoritative_r2',
              payment_id: 'pay_eq_refunds',
              amount: 40_000,
              currency: 'INR',
              status: 'processed',
              notes: { refund_id: r2.refundId },
            },
            {
              id: 'rfnd_authoritative_r1',
              payment_id: 'pay_eq_refunds',
              amount: 40_000,
              currency: 'INR',
              status: 'processed',
              notes: { refund_id: r1.refundId, school_id: SCHOOL_ID },
            },
          ],
        }),
        { status: 200 }
      )
    ) as typeof fetch;

    const cronRes2 = await reconcileStaleUpiPaymentsJob(SCHOOL_ID);
    expect(cronRes2.refundsConfirmed).toBe(1);
    expect(sim.db.refunds.find((r) => r.id === r1.refundId)?.status).toBe('confirmed');
    expect(sim.db.refunds.find((r) => r.id === r1.refundId)?.provider_refund_id).toBe('rfnd_authoritative_r1');
    expect(sim.db.studentFees[0]!.paid_paise).toBe(20_000);
    expect(sim.db.feePayments.find((p) => p.id === payId)?.status).toBe('partially_refunded');

    // Teacher actor cannot trigger refunds or reconciliation actions
    const teacher = makeActor({
      activeRole: 'teacher',
      availableRoles: ['teacher'],
      permissions: new Set(['attendance.mark', 'academics.read']),
      teacherId: crypto.randomUUID(),
    });
    await expect(
      refundOrReversePayment({
        actor: teacher,
        paymentId: payId,
        amountPaise: 10_000,
        reason: 'Unauthorized teacher attempt',
        idempotencyKey: 'teacher-ref-block',
        requestId: 'req-teach-ref',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });
  });
});
