import React from 'react';
import Link from 'next/link';
import { Navbar } from '../../components/layouts/Navbar';
import { Footer } from '../../components/layouts/Footer';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { siteConfig } from '../../config/site';
import {
  BookOpen,
  CheckCircle,
  Award,
  Atom,
  Calculator,
  Palette,
  Sparkles,
  ArrowRight,
  School,
  FileCheck,
} from 'lucide-react';
import { AcademicsCurriculumList } from '../../components/public/AcademicsCurriculumList';

export const metadata = {
  title: 'Academics & Class 1–12 Streams | Samudri Devi Inter College, Ballia',
  description: 'Academic pathways, curriculum, and senior secondary streams (Classes 1–12) under U.P. Board at SDICUSASA.',
};

export default function AcademicsPage() {
  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900">
      <Navbar />

      <main className="flex-1">
        {/* Hero */}
        <section className="bg-gradient-to-b from-slate-900 via-indigo-950 to-slate-900 text-white py-16 lg:py-20 border-b border-slate-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-4">
            <span className="text-[11px] font-black uppercase tracking-widest text-amber-400 bg-amber-400/10 px-3 py-1 rounded-full border border-amber-400/30">
              {siteConfig.affiliation}
            </span>
            <h1 className="text-3xl sm:text-5xl font-black tracking-tight">
              Academic Curriculum (Classes 1 to 12)
            </h1>
            <p className="text-slate-300 text-sm sm:text-base max-w-2xl mx-auto leading-relaxed">
              Empowering students through structured learning, dedicated laboratory practice, Hindi & English medium guidance, and U.P. Board examination preparation.
            </p>
          </div>
        </section>

        {/* Academic Structure Sections (Dynamic & Admin Manageable) */}
        <AcademicsCurriculumList />

        {/* CTA */}
        <section className="py-14 bg-slate-900 text-white text-center">
          <div className="max-w-4xl mx-auto px-4 space-y-4">
            <h2 className="text-2xl sm:text-3xl font-extrabold">Ready to Enroll for Session {siteConfig.academicSession}?</h2>
            <p className="text-xs sm:text-sm text-slate-300">
              Registrations are open for Classes 1 to 12. Submit your online application or visit our school admissions counter.
            </p>
            <div className="pt-2 flex justify-center gap-3">
              <Link href="/admission">
                <Button className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold">
                  Apply Online Now
                </Button>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
