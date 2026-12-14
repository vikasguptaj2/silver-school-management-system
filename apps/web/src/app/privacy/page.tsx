import React from 'react';
import Link from 'next/link';
import { Navbar } from '../../components/layouts/Navbar';
import { Footer } from '../../components/layouts/Footer';
import { Card } from '../../components/ui/Card';
import { siteConfig } from '../../config/site';
import { ShieldCheck, Lock, FileText } from 'lucide-react';

export const metadata = {
  title: `Privacy Policy | ${siteConfig.name}`,
  description: `Privacy policy governing student records, admissions documents, portal sessions, and online UPI fee payments at ${siteConfig.name}.`,
};

export default function PrivacyPolicyPage() {
  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900">
      <Navbar />

      <main className="flex-1 py-12">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="space-y-3 border-b border-slate-200 pb-6">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-indigo-700 bg-indigo-50 px-3 py-1 rounded-full border border-indigo-200">
              <ShieldCheck className="w-3.5 h-3.5" /> Institutional Governance
            </span>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              Privacy Policy
            </h1>
            <p className="text-sm text-slate-600">
              {siteConfig.name} ({siteConfig.affiliation} • School Code: {siteConfig.schoolCode})
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
            <strong>Notice for Live Payment Gateway Onboarding:</strong>
            <p>
              Institution-specific legal signatory details, data retention windows, and grievance officer disclosures below must be reviewed and formally approved by school management before enabling Razorpay Live transactions.
            </p>
          </div>

          <Card className="p-6 sm:p-8 bg-white border-slate-200 space-y-6 text-sm text-slate-700 leading-relaxed">
            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-indigo-600" /> 1. Information Collected
              </h2>
              <p>
                We collect only information required for educational administration, statutory board compliance, student admissions, attendance, examination reporting, parent communication, and school fee accounting. This includes student &amp; guardian contact particulars, admission records, academic performance, and supporting admission documents uploaded via our official admissions portal.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Lock className="w-4 h-4 text-indigo-600" /> 2. Payment &amp; UPI Financial Data
              </h2>
              <p>
                Online school fee payments are processed exclusively through authorized RBI-regulated payment aggregator infrastructure (Razorpay UPI Intent / UPI QR). The school ERP does <strong>not</strong> capture, store, or process UPI PINs, bank passwords, card numbers, or CVV credentials. Only verified transaction references (order ID, payment ID, UTR reference where returned, amount, and timestamp) are recorded in the school ledger for issuing official fee receipts.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900">3. Document Access &amp; Security Controls</h2>
              <p>
                Private admission certificates, student photographs, and academic documents are stored in access-controlled private media storage and delivered exclusively to authorized users (school staff, the student, or verified fee/academic guardians) over short-lived authenticated links. Authentication sessions use strictly essential HttpOnly security cookies solely to maintain signed-in portal access.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-slate-900">4. Data Sharing &amp; Statutory Disclosures</h2>
              <p>
                Student and parent records are never sold or rented to third parties. Data is disclosed only to authorized school personnel, essential infrastructure providers (database, private document storage, and payment gateway under confidentiality obligations), or regulatory/examination authorities (such as U.P. Madhyamik Shiksha Parishad) as required by law.
              </p>
            </section>

            <section className="space-y-2 border-t border-slate-100 pt-5">
              <h2 className="text-lg font-bold text-slate-900">5. Grievance &amp; Contact Office</h2>
              <p>
                For data correction requests, privacy questions, or guardian access updates, contact the school administrative office:
              </p>
              <ul className="list-disc pl-5 text-xs space-y-1 text-slate-600">
                <li><strong>Institution:</strong> {siteConfig.name}</li>
                <li><strong>Address:</strong> {siteConfig.address}</li>
                <li><strong>Phone:</strong> {siteConfig.phone} / {siteConfig.altPhone}</li>
                <li><strong>Email:</strong> {siteConfig.email}</li>
                <li><strong>Office Hours:</strong> {siteConfig.timings}</li>
              </ul>
              <div className="pt-2">
                <Link href="/contact" className="text-xs font-bold text-indigo-700 hover:underline">
                  Visit Contact &amp; Inquiry Page →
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
