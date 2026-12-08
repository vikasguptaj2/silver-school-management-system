import React from 'react';
import { Navbar } from '../../components/layouts/Navbar';
import { Footer } from '../../components/layouts/Footer';
import { Card } from '../../components/ui/Card';
import { ContactInquiryForm } from '../../components/public/ContactInquiryForm';
import { siteConfig } from '../../config/site';
import { MapPin, Phone, Mail, Clock } from 'lucide-react';

export const metadata = {
  title: 'Contact Us | Samudri Devi Inter College, Usasa, Ballia',
  description: 'Reach out to the administrative and admissions desk at Samudri Devi Inter College in Ballia (U.P.).',
};

export default function ContactPage() {
  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900">
      <Navbar />

      <main className="flex-1 py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-12 space-y-3">
            <span className="text-[11px] font-black uppercase tracking-widest text-amber-600 bg-amber-50 px-3 py-1 rounded-full border border-amber-200">
              Get in Touch
            </span>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              Contact & Campus Location
            </h1>
            <p className="text-slate-600 text-sm max-w-xl mx-auto">
              Have questions regarding admissions for Session {siteConfig.academicSession}, U.P. Board academics, or campus visits? Reach out to us.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Contact Details Card */}
            <div className="lg:col-span-5 space-y-6">
              <div className="bg-slate-900 text-white p-8 rounded-3xl shadow-xl space-y-6 border border-slate-800">
                <div>
                  <h3 className="text-xl font-bold text-white">Campus Information</h3>
                  <p className="text-xs text-amber-400 font-semibold mt-0.5">{siteConfig.name}</p>
                </div>

                <div className="space-y-4 text-xs sm:text-sm">
                  <div className="flex items-start gap-3">
                    <MapPin className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block text-slate-200">School Address:</strong>
                      <span className="text-slate-300 leading-relaxed">{siteConfig.address}</span>
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <Phone className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block text-slate-200">Admissions Helpline:</strong>
                      <div className="font-mono text-slate-300 space-y-0.5 mt-0.5">
                        <a href={`tel:${siteConfig.phone}`} className="hover:text-amber-300 block">{siteConfig.phone}</a>
                        <a href={`tel:${siteConfig.altPhone}`} className="hover:text-amber-300 block">{siteConfig.altPhone}</a>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <Mail className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block text-slate-200">Official Email:</strong>
                      <a href={`mailto:${siteConfig.email}`} className="text-slate-300 hover:text-amber-300">
                        {siteConfig.email}
                      </a>
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <Clock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block text-slate-200">Office Working Hours:</strong>
                      <span className="text-slate-300">{siteConfig.timings}</span>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-800 text-xs text-slate-400">
                  <p><strong>Affiliation:</strong> {siteConfig.affiliation}</p>
                  <p className="font-mono text-amber-400 mt-1">School Code: {siteConfig.schoolCode}</p>
                </div>
              </div>
            </div>

            {/* Quick Inquiry Form */}
            <div className="lg:col-span-7">
              <Card className="p-8 bg-white border-slate-200 shadow-sm rounded-3xl space-y-5">
                <div>
                  <h3 className="text-xl font-bold text-slate-900">Send an Administrative Inquiry</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Fill in your contact details and our admissions desk will get in touch with you.
                  </p>
                </div>

                <ContactInquiryForm />
              </Card>
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
