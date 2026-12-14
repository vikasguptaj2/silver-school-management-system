import React from 'react';
import { Navbar } from '../../components/layouts/Navbar';
import { Footer } from '../../components/layouts/Footer';
import { Card } from '../../components/ui/Card';
import { siteConfig } from '../../config/site';
import { RotateCcw, Clock, CheckCircle2 } from 'lucide-react';

export const metadata = {
  title: `Refund, Cancellation & Fee Policy | ${siteConfig.name}`,
  description: `Fee payment refund, duplicate UPI charge resolution, and cancellation policy for ${siteConfig.name}.`,
};

export default function RefundPolicyPage() {
  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900">
      <Navbar />

      <main className="flex-1 py-12">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="space-y-3 border-b border-slate-200 pb-6">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-indigo-700 bg-indigo-50 px-3 py-1 rounded-full border border-indigo-200">
              <RotateCcw className="w-3.5 h-3.5" /> Financial &amp; Refund Policy
            </span>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              Fee Refund &amp; Cancellation Policy
            </h1>
            <p className="text-sm text-slate-600">
              {siteConfig.name} • U.P. Board Recognized School (Code: {siteConfig.schoolCode})
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
            <strong>School Management Approval Required Before Live Razorpay Review:</strong>
            <p>
              Specific institutional fee refund eligibility criteria (such as admission fee vs monthly tuition adjustment rules upon withdrawal or Transfer Certificate issuance) are subject to formal confirmation by the Principal and Managing Committee prior to Live payment activation.
            </p>
          </div>

          <Card className="p-6 sm:p-8 bg-white border-slate-200 space-y-6 text-sm text-slate-700 leading-relaxed">
            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" /> 1. General Fee Policy
              </h2>
              <p>
                Fees paid towards approved tuition, examination, or annual academic obligations are normally non-transferable and credited immediately to the student&apos;s official ledger upon payment confirmation. Specific fee cancellation or withdrawal adjustment requests must be submitted in writing to the Principal&apos;s Office.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Clock className="w-4 h-4 text-indigo-600" /> 2. Failed, Pending or Duplicate UPI Transactions
              </h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  If an amount is debited from your UPI app/bank account but no receipt is shown immediately due to network interruption, please click <strong>Verify / Refresh Status</strong> in the Fee Portal or allow automated background reconciliation to verify gateway settlement.
                </li>
                <li>
                  If Razorpay settles a valid fee charge asynchronously via webhook or reconciliation, your official fee receipt will be generated automatically without requiring a second payment.
                </li>
                <li>
                  If a transaction fails or expires uncaptured, banks/NPCI typically reverse the debit automatically within <strong>5–7 working days</strong> to the originating UPI bank account.
                </li>
                <li>
                  In the event of a verified duplicate payment or accidental overpayment against an already-cleared fee obligation (for example, simultaneous counter cash and UPI completion), the school accounts administrator will initiate an audited online refund to the original payment source after verification.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900">3. Refund Processing &amp; Settlement Timeline</h2>
              <p>
                Once an online refund is approved and initiated by the school administrator via Razorpay, the corresponding student fee balance is updated only after Razorpay confirms final refund settlement. Approved UPI refunds are credited to the payer&apos;s original UPI-linked bank account within <strong>5–7 working days</strong>, depending on NPCI and issuing bank processing cycles.
              </p>
            </section>

            <section className="space-y-2 border-t border-slate-100 pt-5">
              <h2 className="text-lg font-bold text-slate-900">4. Fee Desk Support</h2>
              <p>
                For payment reconciliation or refund queries, please share the Student Admission Number, Payment/Receipt Reference, and Razorpay Order/Payment ID with the school office:
              </p>
              <ul className="list-disc pl-5 text-xs space-y-1 text-slate-600">
                <li><strong>Helpline:</strong> {siteConfig.phone} / {siteConfig.altPhone}</li>
                <li><strong>Email:</strong> {siteConfig.email}</li>
                <li><strong>Campus Counter Hours:</strong> {siteConfig.timings}</li>
              </ul>
            </section>
          </Card>
        </div>
      </main>

      <Footer />
    </div>
  );
}
