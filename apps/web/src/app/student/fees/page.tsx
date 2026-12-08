'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { api } from '../../../lib/api';
import { formatDate, formatCurrency } from '../../../lib/utils';
import { CheckCircle2, Receipt, AlertCircle } from 'lucide-react';

export default function StudentFeesPage() {
  const [ledgerData, setLedgerData] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function loadStudentFees() {
      try {
        const meRes = await api.auth.me();
        if (meRes.data?.profile?.id) {
          const res = await api.fees.getStudentLedger(meRes.data.profile.id);
          if (res.data) setLedgerData(res.data);
        }
      } catch (err) {
        console.error('Failed to load student fees', err);
      } finally {
        setIsLoading(false);
      }
    }
    loadStudentFees();
  }, []);

  return (
    <PortalLayout
      role="student"
      title="Monthly Fee Dues & Receipts"
      subtitle={`Academic Session ${ledgerData?.sessionName || '2026–27'} Monthly Account Statement & Official Counter Receipts`}
    >
      <Card className="p-0 overflow-hidden border-slate-200 shadow-xs">
        <CardHeader className="px-6 py-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-sm font-bold text-slate-800">Annual Monthly Fee Statement</CardTitle>
            <p className="text-xs text-slate-400 mt-0.5">Track your payment status across all 12 academic months.</p>
          </div>

          {ledgerData?.summary && (
            <div className="flex items-center gap-4 text-xs font-mono">
              <div className="text-right">
                <span className="text-[10px] text-slate-400 block uppercase">Total Cleared</span>
                <strong className="text-emerald-700 font-black">{formatCurrency(ledgerData.summary.totalPaid)}</strong>
              </div>
              <div className="text-right">
                <span className="text-[10px] text-slate-400 block uppercase">Outstanding Balance</span>
                <strong className="text-rose-700 font-black">{formatCurrency(ledgerData.summary.outstanding)}</strong>
              </div>
            </div>
          )}
        </CardHeader>

        {isLoading ? (
          <div className="py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading fee records...</p>
          </div>
        ) : !ledgerData?.months || ledgerData.months.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-500 mb-2" />
            <h4 className="font-bold text-slate-700">No fee dues recorded</h4>
            <p className="text-xs text-slate-400 mt-1">All academic fee accounts are clear and up to date.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wider border-b border-slate-200 text-[10px]">
                <tr>
                  <th className="px-6 py-3.5">Academic Month</th>
                  <th className="px-6 py-3.5 text-right">Required Monthly Fee</th>
                  <th className="px-6 py-3.5 text-right">Amount Received</th>
                  <th className="px-6 py-3.5">Payment Date</th>
                  <th className="px-6 py-3.5 text-center">Status</th>
                  <th className="px-6 py-3.5 text-right">Official Receipt Number</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledgerData.months.map((m: any) => (
                  <tr key={m.month} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-6 py-4 font-bold text-slate-900">
                      {m.monthLabel || m.label || m.month}
                    </td>
                    <td className="px-6 py-4 text-right font-mono font-bold text-slate-900">
                      {formatCurrency(m.requiredFee)}
                    </td>
                    <td className="px-6 py-4 text-right font-mono font-bold text-slate-700">
                      {formatCurrency(m.amountReceived)}
                    </td>
                    <td className="px-6 py-4 text-slate-600">
                      {m.paymentDate ? formatDate(m.paymentDate) : '—'}
                    </td>
                    <td className="px-6 py-4 text-center">
                      {m.status === 'paid' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[10px]">
                          ✓ Paid
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[10px]">
                          ○ Due
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right font-mono font-bold text-indigo-600">
                      {m.receiptNumber || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </PortalLayout>
  );
}
