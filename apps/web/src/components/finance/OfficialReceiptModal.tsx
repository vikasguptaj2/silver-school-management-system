'use client';

import React from 'react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Printer, Receipt, AlertCircle } from 'lucide-react';
import { formatCurrency, formatDate } from '../../lib/utils';

export interface OfficialReceiptData {
  id: string;
  receiptNumber: string;
  issuedAt: string;
  paymentId: string;
  paymentStatus: string;
  method: string;
  environment?: string;
  collectionDate: string;
  amountPaise: number;
  remarks?: string | null;
  razorpayPaymentId?: string | null;
  razorpayOrderId?: string | null;
  utrNumber?: string | null;
  upiVpa?: string | null;
  gatewayFeePaise?: number;
  gatewayTaxPaise?: number;
  netSettlementPaise?: number | null;
  school: {
    name: string;
    code?: string | null;
    boardAffiliation?: string | null;
    address?: string | null;
    phone?: string | null;
  };
  student: {
    id: string;
    admissionNumber: string;
    fullName: string;
  };
  allocations: {
    studentFeeId: string;
    description: string;
    periodKey: string;
    monthLabel?: string | null;
    allocatedPaise: number;
  }[];
}

interface OfficialReceiptModalProps {
  isOpen: boolean;
  isLoading: boolean;
  error?: string | null;
  receipt: OfficialReceiptData | null;
  onClose: () => void;
}

export function OfficialReceiptModal({
  isOpen,
  isLoading,
  error,
  receipt,
  onClose,
}: OfficialReceiptModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={receipt ? `Official Fee Receipt — ${receipt.receiptNumber}` : 'Official Fee Receipt'}
      maxWidth="lg"
      printable
    >
      {isLoading ? (
        <div className="py-12 text-center text-xs text-slate-400">Loading verified receipt...</div>
      ) : error ? (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : !receipt ? null : (
        <div className="space-y-4 text-xs">
          <div className="printable-card p-5 rounded-2xl border-2 border-slate-200 bg-white space-y-4 print:border-slate-800">
            <div className="text-center border-b border-slate-200 pb-3 space-y-0.5">
              <div className="flex items-center justify-center gap-1.5 text-indigo-700 font-bold text-[11px] uppercase">
                <Receipt className="w-3.5 h-3.5" /> Official Fee Payment Receipt
              </div>
              <h3 className="text-base font-black text-slate-900 uppercase">{receipt.school.name}</h3>
              <p className="text-[11px] text-slate-500">
                {[receipt.school.boardAffiliation, receipt.school.code ? `Code: ${receipt.school.code}` : null]
                  .filter(Boolean)
                  .join(' • ')}
              </p>
              {receipt.school.address && (
                <p className="text-[11px] text-slate-500">{receipt.school.address}</p>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div>
                <span className="text-[10px] uppercase text-slate-500 block">Receipt No</span>
                <strong className="font-mono text-indigo-700">{receipt.receiptNumber}</strong>
              </div>
              <div>
                <span className="text-[10px] uppercase text-slate-500 block">Date</span>
                <strong className="font-mono text-slate-900">{formatDate(receipt.collectionDate)}</strong>
              </div>
              <div>
                <span className="text-[10px] uppercase text-slate-500 block">Method</span>
                <strong className="uppercase text-slate-900">
                  {receipt.method}
                  {receipt.method === 'upi' && receipt.environment === 'test' ? ' (TEST)' : ''}
                </strong>
              </div>
              <div>
                <span className="text-[10px] uppercase text-slate-500 block">Status</span>
                <strong
                  className={`uppercase ${
                    receipt.paymentStatus === 'posted'
                      ? 'text-emerald-700'
                      : receipt.paymentStatus === 'partially_refunded' || receipt.paymentStatus === 'suspense_review'
                        ? 'text-amber-700'
                        : 'text-rose-700'
                  }`}
                >
                  {receipt.paymentStatus}
                </strong>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 px-1">
              <div>
                <span className="text-[10px] uppercase text-slate-500 block">Student Name</span>
                <strong className="text-slate-900 text-sm">{receipt.student.fullName}</strong>
              </div>
              <div>
                <span className="text-[10px] uppercase text-slate-500 block">Admission No</span>
                <strong className="font-mono text-slate-900">{receipt.student.admissionNumber}</strong>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-bold uppercase text-[10px] border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3">Fee Particulars</th>
                    <th className="py-2.5 px-3">Period</th>
                    <th className="py-2.5 px-3 text-right">Amount Allocated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {receipt.allocations.map((a, idx) => (
                    <tr key={`${a.studentFeeId}-${idx}`}>
                      <td className="py-2.5 px-3 font-medium text-slate-800">{a.description}</td>
                      <td className="py-2.5 px-3 text-slate-600">{a.monthLabel || a.periodKey}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                        {formatCurrency(a.allocatedPaise / 100)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-900 text-white print:bg-slate-100 print:text-slate-900">
                  <tr>
                    <td colSpan={2} className="py-2.5 px-3 font-bold uppercase">
                      Total Amount Received
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-black text-sm">
                      {formatCurrency(receipt.amountPaise / 100)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {(receipt.razorpayPaymentId || receipt.razorpayOrderId || receipt.utrNumber || receipt.remarks) && (
              <div className="text-[11px] text-slate-500 space-y-0.5 pt-1 border-t border-slate-100">
                {receipt.razorpayOrderId && (
                  <p>
                    Razorpay Order ID: <span className="font-mono text-slate-700">{receipt.razorpayOrderId}</span>
                  </p>
                )}
                {receipt.razorpayPaymentId && (
                  <p>
                    Razorpay Payment ID: <span className="font-mono text-slate-700">{receipt.razorpayPaymentId}</span>
                  </p>
                )}
                {receipt.utrNumber && (
                  <p>
                    UPI / Bank UTR Reference: <span className="font-mono text-slate-700">{receipt.utrNumber}</span>
                  </p>
                )}
                {receipt.method === 'upi' && receipt.environment === 'test' && (
                  <p className="text-amber-700 font-semibold">
                    Notice: Issued under Razorpay Sandbox Test Mode (no real money moved).
                  </p>
                )}
                {receipt.remarks && <p>Remarks: {receipt.remarks}</p>}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 no-print print:hidden">
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button onClick={() => window.print()} className="gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white">
              <Printer className="w-3.5 h-3.5" /> Print Receipt
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
