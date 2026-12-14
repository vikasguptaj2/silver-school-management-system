import React from 'react';
import Link from 'next/link';
import { Navbar } from '../../components/layouts/Navbar';
import { Footer } from '../../components/layouts/Footer';
import { Card } from '../../components/ui/Card';
import { siteConfig } from '../../config/site';
import { Scale, CheckCircle2 } from 'lucide-react';

export const metadata = {
  title: `Terms & Conditions | ${siteConfig.name}`,
  description: `Portal access, admission submissions, fee payments, and online service terms for ${siteConfig.name}.`,
};

export default function TermsPage() {
  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900">
      <Navbar />

      <main className="flex-1 py-12">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="space-y-3 border-b border-slate-200 pb-6">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-indigo-700 bg-indigo-50 px-3 py-1 rounded-full border border-indigo-200">
              <Scale className="w-3.5 h-3.5" /> Portal &amp; Service Terms
            </span>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              Terms &amp; Conditions
            </h1>
            <p className="text-sm text-slate-600">
              {siteConfig.name} • {siteConfig.address}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
            <strong>Notice for Live Payment Gateway Onboarding:</strong>
            <p>
              Standard institutional clauses below are structured for portal compliance and must be reviewed and confirmed by school management (including governing trust/society name and local jurisdiction) before Razorpay Live KYC approval.
            </p>
          </div>

          <Card className="p-6 sm:p-8 bg-white border-slate-200 space-y-6 text-sm text-slate-700 leading-relaxed">
            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900">1. Authorized Portal Usage</h2>
              <p>
                Access to student, parent/guardian, teacher, and administrator portals is strictly restricted to individuals provisioned by {siteConfig.name}. Account holders are responsible for keeping login credentials confidential and updating initial temporary passwords upon first sign-in.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900">2. Admissions &amp; Document Verification</h2>
              <p>
                Submission of an online admission application does not guarantee enrollment until original documents (Transfer Certificate, Birth Certificate, Aadhaar verification, and previous mark sheets as applicable) are physically verified and formally approved by the Admissions Desk.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900">3. School Fees &amp; Online UPI Settlement</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>Fee obligations displayed in the student and parent ledger reflect official school tariff structures approved for the selected academic session.</li>
                <li>When online payment is enabled, fee payments may be made via Razorpay UPI (UPI Intent on mobile or UPI QR on desktop) or directly in cash at the school fee counter.</li>
                <li>Official digital receipts are generated only after authoritative payment capture verification from the gateway or confirmed counter entry.</li>
                <li>If a UPI attempt is debited without immediate receipt confirmation, users should use <strong>Verify / Refresh Status</strong> in the fee portal or contact the school accounts desk with the UPI transaction/order reference before initiating a duplicate payment.</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900">4. Service Delivery Policy (Digital Fee Accounting)</h2>
              <p className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-1" />
                <span>
                  This portal facilitates educational administration and school fee collection; no physical goods are shipped or couriered via online fee checkout. Upon confirmed UPI capture, the corresponding student fee items are marked settled immediately in the ERP ledger and an official printable fee receipt is delivered electronically in the portal.
                </span>
              </p>
            </section>

            <section className="space-y-2 border-t border-slate-100 pt-5">
              <h2 className="text-lg font-bold text-slate-900">5. Governing Jurisdiction &amp; Contact</h2>
              <p>
                Any dispute relating to portal fee settlements or institutional records is subject to school management review at {siteConfig.address} and applicable laws of Uttar Pradesh, India (subject to formal signatory confirmation by the school trust/society before Live gateway activation).
              </p>
              <div className="pt-2 flex flex-wrap gap-4 text-xs font-bold">
                <Link href="/refund-policy" className="text-indigo-700 hover:underline">
                  Read Refund &amp; Fee Policy →
                </Link>
                <Link href="/privacy" className="text-indigo-700 hover:underline">
                  Read Privacy Policy →
                </Link>
              </div>
            </section>
          </Card>
        </div>
      </main>

      <Footer />
    </div>
  );
}
