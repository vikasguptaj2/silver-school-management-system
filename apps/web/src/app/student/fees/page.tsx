'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { OfficialReceiptModal, type OfficialReceiptData } from '../../../components/finance/OfficialReceiptModal';
import { useAuth } from '../../../hooks/useAuth';
import { useParentChild } from '../../../contexts/ParentChildContext';
import { api, formatApiError } from '../../../lib/api';
import { formatDate, formatCurrency } from '../../../lib/utils';
import { CheckCircle2, AlertCircle, Smartphone, Receipt, Users, Layers, Printer } from 'lucide-react';

interface FeeChargeItem {
  id: string;
  session_name: string;
  category_name: string;
  period_key: string;
  month_label: string | null;
  description_snapshot: string;
  amountPaise: number;
  discountPaise: number;
  paidPaise: number;
  balancePaise: number;
  status: string;
  due_date: string;
}

interface PaymentReceiptItem {
  id: string;
  method: string;
  amountPaise: number;
  status: string;
  collection_date: string;
  receipt_number: string | null;
  remarks: string | null;
}

interface StatementData {
  studentId: string;
  summary: {
    totalDuePaise: number;
    totalPaidPaise: number;
    totalOutstandingPaise: number;
  };
  charges: FeeChargeItem[];
  payments: PaymentReceiptItem[];
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

async function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.Razorpay) return true;
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function StudentFeesPage() {
  const { user } = useAuth();
  const isParent = user?.role === 'parent' || user?.activeRole === 'guardian';
  const parentCtx = useParentChild();
  const [studentSelfId, setStudentSelfId] = useState<string | null>(null);
  const [enrollments, setEnrollments] = useState<{ academic_session_id: string; session_name: string }[]>([]);
  const [studentSessionId, setStudentSessionId] = useState<string>('');
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [statement, setStatement] = useState<StatementData | null>(null);
  const [selectedChargeIds, setSelectedChargeIds] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [isPaying, setIsPaying] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [paymentMessage, setPaymentMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<OfficialReceiptData | null>(null);
  const [onlinePaymentEnabled, setOnlinePaymentEnabled] = useState(false);

  const children = parentCtx.children;
  const studentId = isParent ? (parentCtx.selectedChildId || null) : (user?.studentId || studentSelfId);
  const selectedSessionId = isParent ? parentCtx.selectedSessionId : studentSessionId;
  const setSelectedSessionId = isParent ? parentCtx.setSelectedSessionId : setStudentSessionId;
  const effectiveFetchSessionId = showAllSessions ? '' : selectedSessionId;
  const canReadFees = isParent ? parentCtx.canReadFees : true;

  useEffect(() => {
    const controller = new AbortController();
    api.schoolSettings
      .get(controller.signal)
      .then((res) => {
        const enabled = Boolean((res.data as { onlinePaymentEnabled?: boolean })?.onlinePaymentEnabled);
        setOnlinePaymentEnabled(enabled);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const handleViewReceipt = async (paymentOrReceiptId: string) => {
    setIsReceiptOpen(true);
    setReceiptLoading(true);
    setReceiptError(null);
    setActiveReceipt(null);
    try {
      const res = await api.receipts.get(paymentOrReceiptId);
      setActiveReceipt(res.data as OfficialReceiptData);
    } catch (err: unknown) {
      setReceiptError(err instanceof Error ? err.message : 'Unable to load official receipt.');
    } finally {
      setReceiptLoading(false);
    }
  };

  useEffect(() => {
    if (!user || isParent) return;
    const sp = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const querySessionId = sp?.get('academicSessionId') || '';
    if (user.studentId) {
      const t = setTimeout(() => {
        if (querySessionId) setStudentSessionId(querySessionId);
      }, 0);
      return () => clearTimeout(t);
    }
    const controller = new AbortController();
    async function resolveIdentity() {
      try {
        if (querySessionId) {
          setStudentSessionId(querySessionId);
        }

        const meRes = await api.auth.me(controller.signal);
        const stuId = meRes.data?.profile?.studentId || meRes.data?.user?.studentId || null;
        if (!stuId) {
          setLoadError('No linked student profile found.');
          setIsLoading(false);
          return;
        }
        setStudentSelfId(stuId);
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setLoadError(err instanceof Error ? err.message : 'Unable to resolve student profile.');
          setIsLoading(false);
        }
      }
    }
    void resolveIdentity();
    return () => controller.abort();
  }, [user, isParent]);

  const fetchFeesForSession = useCallback(async (targetId: string, sessionId: string, signal?: AbortSignal) => {
    const [histRes, res] = await Promise.all([
      api.students.getHistory(targetId, signal),
      api.fees.getStudentStatement(targetId, sessionId || undefined, signal),
    ]);
    const enrList = ((histRes.data as { enrollments?: { academic_session_id: string; session_name: string }[] })?.enrollments || []);
    setEnrollments(enrList);
    if (res.data) {
      setStatement(res.data as StatementData);
    }
  }, []);

  const loadFees = useCallback(async (signal?: AbortSignal) => {
    if (!studentId) return;
    setIsLoading(true);
    setLoadError(null);
    try {
      await fetchFeesForSession(studentId, effectiveFetchSessionId, signal);
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') return;
      setLoadError(err instanceof Error ? err.message : 'Unable to load student fee statement.');
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  }, [studentId, effectiveFetchSessionId, fetchFeesForSession]);

  useEffect(() => {
    if (isParent && parentCtx.isLoadingChildren) return;
    if (!studentId || !canReadFees) {
      const t = setTimeout(() => {
        setStatement(null);
        setEnrollments([]);
        if (isParent && !canReadFees) {
          setLoadError('Fee ledger access is hidden for this child under your academics-only guardian scope.');
        }
        setIsLoading(false);
      }, 0);
      return () => clearTimeout(t);
    }
    const controller = new AbortController();
    async function runLoad() {
      setIsLoading(true);
      setLoadError(null);
      try {
        await fetchFeesForSession(studentId!, effectiveFetchSessionId, controller.signal);
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load student fee statement.');
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void runLoad();
    return () => controller.abort();
  }, [studentId, effectiveFetchSessionId, fetchFeesForSession, isParent, parentCtx.isLoadingChildren, canReadFees]);

  const toggleCharge = (id: string) => {
    setSelectedChargeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedCharges = (statement?.charges || []).filter(
    (c) => selectedChargeIds.has(c.id) && c.balancePaise > 0
  );
  const selectedTotalPaise = selectedCharges.reduce((sum, c) => sum + c.balancePaise, 0);

  const handlePayWithUpi = async () => {
    if (!studentId || selectedCharges.length === 0) return;
    setIsPaying(true);
    setPaymentMessage(null);

    try {
      const idempotencyKey = `upi-stu-${studentId.slice(0, 8)}-${crypto.randomUUID()}`;
      const orderRes = await api.fees.createUpiOrder(
        {
          studentId,
          allocations: selectedCharges.map((c) => ({
            studentFeeId: c.id,
            amountPaise: c.balancePaise,
          })),
        },
        idempotencyKey
      );

      const orderData = orderRes.data as {
        intentId: string;
        keyId: string;
        orderId: string;
        amountPaise: number;
        currency: string;
      };

      const scriptLoaded = await loadRazorpayCheckoutScript();
      if (!scriptLoaded || !window.Razorpay) {
        throw new Error('Could not load Razorpay UPI Checkout script. Check network connectivity.');
      }

      const rzp = new window.Razorpay({
        key: orderData.keyId,
        amount: orderData.amountPaise,
        currency: orderData.currency,
        order_id: orderData.orderId,
        name: 'SDICUSASA School ERP',
        description: `School Fee Payment (${selectedCharges.length} item${selectedCharges.length > 1 ? 's' : ''})`,
        method: {
          upi: true,
          card: false,
          netbanking: false,
          wallet: false,
          emi: false,
        },
        config: {
          display: {
            blocks: {
              upi: { name: 'Pay via UPI', instruments: [{ method: 'upi' }] },
            },
            sequence: ['block.upi'],
            preferences: { show_default_blocks: false },
          },
        },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const verifyRes = await api.fees.verifyUpiCheckout({
              intentId: orderData.intentId,
              razorpayOrderId: response.razorpay_order_id,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature,
            });
            const verifiedData = verifyRes.data as { receiptNumber?: string; status?: string };
            setPaymentMessage({
              type: 'success',
              text:
                verifiedData.status === 'authorized_pending_capture'
                  ? 'Payment authorized — waiting for capture verification before issuing receipt.'
                  : `UPI payment verified! Receipt ${verifiedData.receiptNumber || ''} issued.`,
            });
            setSelectedChargeIds(new Set());
            await loadFees();
          } catch (vErr: unknown) {
            setPaymentMessage({
              type: 'error',
              text: vErr instanceof Error ? vErr.message : 'Payment verification pending reconciliation.',
            });
          }
        },
        modal: {
          ondismiss: () => {
            setIsPaying(false);
          },
        },
      });

      rzp.open();
    } catch (err: unknown) {
      setPaymentMessage({
        type: 'error',
        text: formatApiError(err, 'Failed to initiate UPI payment.'),
      });
    } finally {
      setIsPaying(false);
    }
  };

  return (
    <PortalLayout
      role={isParent ? 'parent' : 'student'}
      title={onlinePaymentEnabled ? 'Fee Dues, UPI & Receipts' : 'Fee Dues & Official Receipts'}
      subtitle="Current and Historical Academic Session Fee Statement & Official Receipts"
    >
      {((isParent && children.length > 0) || enrollments.length > 0) && (
        <Card className="p-4 border-slate-200 flex flex-wrap items-center justify-between gap-4 no-print print:hidden">
          {isParent && children.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <Users className="w-4 h-4 text-indigo-600" />
              <span className="font-bold text-slate-700">Child:</span>
              <select
                value={studentId || ''}
                onChange={(e) => {
                  setShowAllSessions(false);
                  setSelectedChargeIds(new Set());
                  parentCtx.setSelectedChildId(e.target.value);
                }}
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-slate-50 text-slate-900"
              >
                {children.map((c) => (
                  <option key={c.studentId} value={c.studentId}>
                    {c.firstName} {c.lastName} {c.admissionNumber ? `(${c.admissionNumber})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {enrollments.length > 0 && (
            <div className="flex items-center gap-2 text-xs ml-auto">
              <Layers className="w-4 h-4 text-indigo-600" />
              <span className="font-bold text-slate-700">Session:</span>
              <select
                value={showAllSessions ? '__ALL__' : selectedSessionId}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__ALL__') {
                    setShowAllSessions(true);
                  } else {
                    setShowAllSessions(false);
                    setSelectedSessionId(val);
                  }
                }}
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-slate-50 text-slate-900"
              >
                <option value="__ALL__">All Academic Sessions</option>
                {enrollments.map((enr) => (
                  <option key={enr.academic_session_id} value={enr.academic_session_id}>
                    {enr.session_name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </Card>
      )}
      {loadError && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {paymentMessage && (
        <div
          className={`p-4 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            paymentMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-amber-50 border-amber-200 text-amber-800'
          }`}
        >
          {paymentMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{paymentMessage.text}</span>
        </div>
      )}

      <Card className="p-0 overflow-hidden border-slate-200 shadow-xs">
        <CardHeader className="px-6 py-4 border-b border-slate-100 flex flex-row flex-wrap items-center justify-between gap-4">
          <div>
            <CardTitle className="text-sm font-bold text-slate-800">Fee Ledger Statement</CardTitle>
            <p className="text-xs text-slate-400 mt-0.5">
              {onlinePaymentEnabled
                ? 'Select due items below to pay securely via Razorpay UPI or view cash receipts.'
                : 'View session fee obligations and download official counter cash receipts.'}
            </p>
          </div>

          {statement?.summary && (
            <div className="flex items-center gap-4 text-xs font-mono">
              <div className="text-right">
                <span className="text-[10px] text-slate-400 block uppercase">Total Paid</span>
                <strong className="text-emerald-700 font-black">
                  {formatCurrency(statement.summary.totalPaidPaise / 100)}
                </strong>
              </div>
              <div className="text-right">
                <span className="text-[10px] text-slate-400 block uppercase">Outstanding Balance</span>
                <strong className="text-rose-700 font-black">
                  {formatCurrency(statement.summary.totalOutstandingPaise / 100)}
                </strong>
              </div>
            </div>
          )}
        </CardHeader>

        {isLoading ? (
          <div className="py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading fee records...</p>
          </div>
        ) : loadError ? (
          <div className="py-16 text-center text-rose-600">
            <AlertCircle className="w-10 h-10 mx-auto mb-2" />
            <h4 className="font-bold text-slate-800">Fee Statement Unavailable</h4>
            <p className="text-xs text-slate-500 mt-1">Please retry loading your account statement.</p>
          </div>
        ) : !statement?.charges || statement.charges.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-500 mb-2" />
            <h4 className="font-bold text-slate-700">No fee charges issued</h4>
            <p className="text-xs text-slate-400 mt-1">No academic fee charges are pending on your profile.</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wider border-b border-slate-200 text-[10px]">
                  <tr>
                    <th className="px-4 py-3.5 w-10">Pay</th>
                    <th className="px-4 py-3.5">Session</th>
                    <th className="px-4 py-3.5">Fee Item</th>
                    <th className="px-4 py-3.5">Due Date</th>
                    <th className="px-4 py-3.5 text-right">Amount</th>
                    <th className="px-4 py-3.5 text-right">Paid</th>
                    <th className="px-4 py-3.5 text-right">Balance</th>
                    <th className="px-4 py-3.5 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {statement.charges.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-4">
                        <input
                          type="checkbox"
                          disabled={c.balancePaise <= 0}
                          checked={selectedChargeIds.has(c.id)}
                          onChange={() => toggleCharge(c.id)}
                          aria-label={`Select ${c.description_snapshot}`}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer disabled:opacity-40"
                        />
                      </td>
                      <td className="px-4 py-4 font-mono text-slate-600">{c.session_name}</td>
                      <td className="px-4 py-4 font-bold text-slate-900">
                        {c.description_snapshot}
                        <span className="block text-[10px] font-normal text-slate-400">{c.category_name}</span>
                      </td>
                      <td className="px-4 py-4 text-slate-600">{formatDate(c.due_date)}</td>
                      <td className="px-4 py-4 text-right font-mono font-bold text-slate-900">
                        {formatCurrency((c.amountPaise - c.discountPaise) / 100)}
                      </td>
                      <td className="px-4 py-4 text-right font-mono font-semibold text-emerald-700">
                        {formatCurrency(c.paidPaise / 100)}
                      </td>
                      <td className="px-4 py-4 text-right font-mono font-bold text-rose-700">
                        {formatCurrency(c.balancePaise / 100)}
                      </td>
                      <td className="px-4 py-4 text-center">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-md border font-bold text-[10px] uppercase ${
                            c.status === 'paid'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : c.status === 'partial'
                              ? 'bg-sky-50 border-sky-200 text-sky-700'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          {c.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selectedTotalPaise > 0 && (
              <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div className="text-xs">
                  <span className="text-slate-500">Selected Total ({selectedCharges.length} charges): </span>
                  <strong className="font-mono text-base text-slate-900">
                    {formatCurrency(selectedTotalPaise / 100)}
                  </strong>
                  <span className="block text-[11px] text-slate-500 mt-0.5">
                    {onlinePaymentEnabled
                      ? 'Cash payments are accepted at the school fee counter, or pay online via UPI.'
                      : 'Online UPI activation is temporarily deferred. Please settle fee dues in Cash at the school fee counter.'}
                  </span>
                </div>
                {onlinePaymentEnabled ? (
                  <Button
                    onClick={handlePayWithUpi}
                    isLoading={isPaying}
                    className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs"
                  >
                    <Smartphone className="w-4 h-4" /> Pay via Razorpay UPI
                  </Button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                    <Smartphone className="w-3.5 h-3.5" /> Online UPI Deferred (Counter Cash Active)
                  </span>
                )}
              </div>
            )}
          </>
        )}
      </Card>

      {/* Official Receipts History */}
      {statement?.payments && statement.payments.length > 0 && (
        <Card className="p-0 overflow-hidden border-slate-200 shadow-xs">
          <CardHeader className="px-6 py-4 border-b border-slate-100">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-indigo-600" /> Payment History & Receipts
            </CardTitle>
          </CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wider border-b border-slate-200 text-[10px]">
                <tr>
                  <th className="px-6 py-3">Receipt No</th>
                  <th className="px-6 py-3">Date</th>
                  <th className="px-6 py-3">Method</th>
                  <th className="px-6 py-3 text-right">Amount</th>
                  <th className="px-6 py-3 text-center">Status</th>
                  <th className="px-6 py-3 text-right no-print print:hidden">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {statement.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-6 py-3 font-mono font-bold text-indigo-600">{p.receipt_number || '--'}</td>
                    <td className="px-6 py-3 text-slate-600">{formatDate(p.collection_date)}</td>
                    <td className="px-6 py-3 uppercase font-semibold">{p.method}</td>
                    <td className="px-6 py-3 text-right font-mono font-bold">{formatCurrency(p.amountPaise / 100)}</td>
                    <td className="px-6 py-3 text-center uppercase text-[10px] font-bold">{p.status}</td>
                    <td className="px-6 py-3 text-right no-print print:hidden">
                      {p.receipt_number ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleViewReceipt(p.id)}
                          className="text-[11px] py-1 px-2.5 gap-1 cursor-pointer"
                        >
                          <Printer className="w-3 h-3" /> View Receipt
                        </Button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <OfficialReceiptModal
        isOpen={isReceiptOpen}
        isLoading={receiptLoading}
        error={receiptError}
        receipt={activeReceipt}
        onClose={() => setIsReceiptOpen(false)}
      />
    </PortalLayout>
  );
}
