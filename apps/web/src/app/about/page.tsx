import React from 'react';
import Link from 'next/link';
import { Navbar } from '../../components/layouts/Navbar';
import { Footer } from '../../components/layouts/Footer';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { siteConfig } from '../../config/site';
import {
  Compass,
  Target,
  Award,
  ShieldCheck,
  HeartHandshake,
  Users,
  BookOpen,
  Calendar,
  CheckCircle2,
  ArrowRight,
  School,
} from 'lucide-react';

export const metadata = {
  title: 'About Us | Samudri Devi Inter College, Usasa, Ballia',
  description: 'Heritage, vision, mission, and leadership of Samudri Devi Inter College, Usasa, Ballia (U.P. Board).',
};

export default function AboutPage() {
  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900">
      <Navbar />

      <main className="flex-1">
        {/* Page Hero */}
        <section className="bg-gradient-to-b from-slate-900 via-indigo-950 to-slate-900 text-white py-16 lg:py-20 border-b border-slate-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-4">
            <span className="text-[11px] font-black uppercase tracking-widest text-amber-400 bg-amber-400/10 px-3 py-1 rounded-full border border-amber-400/30">
              Our Heritage & Educational Vision
            </span>
            <h1 className="text-3xl sm:text-5xl font-black tracking-tight">
              About Samudri Devi Inter College
            </h1>
            <p className="text-slate-300 text-sm sm:text-base max-w-2xl mx-auto leading-relaxed">
              Serving the youth of Ballia, Uttar Pradesh with disciplined learning, strong ethical values, and comprehensive U.P. Board education from Classes 1 to 12.
            </p>
          </div>
        </section>

        {/* Core Institutional Highlights Strip */}
        <section className="py-8 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 text-center">
              <div>
                <span className="text-xs text-slate-500 font-semibold uppercase block">Established</span>
                <span className="text-xl sm:text-2xl font-black text-indigo-900 font-mono">{siteConfig.establishedYear}</span>
                <span className="text-[11px] text-slate-400 block">Dedicated Service</span>
              </div>
              <div>
                <span className="text-xs text-slate-500 font-semibold uppercase block">Affiliation</span>
                <span className="text-xl sm:text-2xl font-black text-amber-600 font-mono">{siteConfig.boardName}</span>
                <span className="text-[11px] text-slate-400 block">U.P. Madhyamik Shiksha</span>
              </div>
              <div>
                <span className="text-xs text-slate-500 font-semibold uppercase block">School Code</span>
                <span className="text-xl sm:text-2xl font-black text-slate-900 font-mono">{siteConfig.schoolCode}</span>
                <span className="text-[11px] text-slate-400 block">Official Index</span>
              </div>
              <div>
                <span className="text-xs text-slate-500 font-semibold uppercase block">Location</span>
                <span className="text-xl sm:text-2xl font-black text-emerald-700 font-mono">Ballia (U.P.)</span>
                <span className="text-[11px] text-slate-400 block">Sikandarpur Road</span>
              </div>
            </div>
          </div>
        </section>

        {/* Vision & Mission */}
        <section className="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {/* Vision Card */}
            <div className="p-8 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4 hover:border-indigo-300 transition-colors">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-700 flex items-center justify-center font-bold">
                <Compass className="w-6 h-6" />
              </div>
              <h2 className="text-2xl font-bold text-slate-900">Our Vision</h2>
              <p className="text-slate-600 text-sm leading-relaxed">
                To be a premier institution of holistic learning that empowers students from rural and semi-urban backgrounds with high academic standards, moral integrity, scientific mindset, and lifelong leadership skills.
              </p>
            </div>

            {/* Mission Card */}
            <div className="p-8 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4 hover:border-amber-300 transition-colors">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center font-bold">
                <Target className="w-6 h-6" />
              </div>
              <h2 className="text-2xl font-bold text-slate-900">Our Mission</h2>
              <p className="text-slate-600 text-sm leading-relaxed">
                To provide accessible, high-quality U.P. Board education across Primary, Middle, Secondary, and Senior Secondary wings, creating an encouraging environment for academic distinction, cultural appreciation, and physical well-being.
              </p>
            </div>
          </div>
        </section>

        {/* Founder's Desk */}
        <section className="py-16 bg-slate-50 border-t border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-4 text-center">
                <div className="relative mx-auto w-56 h-64 rounded-3xl overflow-hidden shadow-lg border-4 border-slate-100 bg-slate-900 flex items-center justify-center text-white">
                  {siteConfig.images?.founder ? (
                    <img
                      src={siteConfig.images.founder}
                      alt={siteConfig.founderName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center p-4">
                      <span className="w-16 h-16 rounded-full bg-amber-500/20 border border-amber-400 text-amber-300 flex items-center justify-center font-serif text-2xl font-black mx-auto mb-2">
                        DY
                      </span>
                      <h3 className="text-lg font-bold text-white">{siteConfig.founderName}</h3>
                      <p className="text-xs text-amber-400 font-semibold">Founder & Patron</p>
                    </div>
                  )}
                </div>
                <h4 className="text-base font-bold text-slate-900 mt-4">{siteConfig.founderName}</h4>
                <p className="text-xs font-semibold text-indigo-700">
                  Founder, Samudri Devi Inter College
                </p>
              </div>

              <div className="lg:col-span-8 space-y-4">
                <Badge variant="warning">From the Founder’s Desk</Badge>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                  Illuminating Lives Through Accessible, Value-Based Education
                </h2>
                <div className="space-y-3 text-sm text-slate-600 leading-relaxed font-serif italic border-l-4 border-amber-500 pl-4">
                  <p>
                    "Education is the greatest wealth and the most powerful catalyst for uplifting society. Samudri Devi Inter College was founded with a heartfelt mission: to ensure that the children and aspiring youth of Usasa and the surrounding rural landscape of Ballia receive exemplary modern education rooted in timeless cultural values."
                  </p>
                  <p>
                    "Established in revered memory of our inspiration, Samudri Devi, our institution stands as a temple of learning where discipline, intellectual curiosity, and moral integrity are cultivated. We believe that every student, regardless of background, deserves the opportunity to achieve excellence, serve their community, and build a glorious future for our nation."
                  </p>
                </div>
                <div className="pt-4 flex flex-wrap items-center gap-6 text-xs text-slate-500 font-semibold">
                  <span>• Founder: {siteConfig.founderName}</span>
                  <span>• Established: {siteConfig.establishedYear}</span>
                  <span>• Usasa, Ballia (U.P.)</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Principal's Desk */}
        <section className="py-16 bg-white border-y border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-4 text-center">
                <div className="relative mx-auto w-56 h-64 rounded-3xl overflow-hidden shadow-lg border-4 border-slate-100 bg-slate-900 flex items-center justify-center text-white">
                  {siteConfig.images?.principal ? (
                    <img
                      src={siteConfig.images.principal}
                      alt={siteConfig.principalName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center p-4">
                      <span className="w-16 h-16 rounded-full bg-amber-500/20 border border-amber-400 text-amber-300 flex items-center justify-center font-serif text-2xl font-black mx-auto mb-2">
                        VY
                      </span>
                      <h3 className="text-lg font-bold text-white">{siteConfig.principalName}</h3>
                      <p className="text-xs text-amber-400 font-semibold">Principal</p>
                    </div>
                  )}
                </div>
                <h4 className="text-base font-bold text-slate-900 mt-4">{siteConfig.principalName}</h4>
                <p className="text-xs font-semibold text-indigo-700">
                  Principal, Samudri Devi Inter College
                </p>
              </div>

              <div className="lg:col-span-8 space-y-4">
                <Badge variant="warning">From the Principal’s Desk</Badge>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                  Nurturing Character & Ambition in Every Student
                </h2>
                <div className="space-y-3 text-sm text-slate-600 leading-relaxed font-serif italic border-l-4 border-indigo-600 pl-4">
                  <p>
                    "Welcome to Samudri Devi Inter College, Usasa, Ballia. Since our establishment in 2016, our single-minded focus has been to bring high-quality, disciplined, and value-oriented education within reach of every family in our region."
                  </p>
                  <p>
                    "Under the U.P. Board curriculum, we offer structured pedagogy, well-maintained science laboratories, library facilities, and personalized teacher guidance to ensure our students excel in state examinations and build meaningful careers."
                  </p>
                </div>
                <div className="pt-4 flex items-center gap-6 text-xs text-slate-500 font-semibold">
                  <span>• Principal: Vidyabhusan Singh Yadav</span>
                  <span>• School Code: {siteConfig.schoolCode}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Values Strip */}
        <section className="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-10 space-y-2">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900">Our Core Principles</h2>
            <p className="text-xs sm:text-sm text-slate-500">Guiding our students and faculty every single day.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
            <div className="p-6 rounded-2xl bg-white border border-slate-200 text-center space-y-2">
              <ShieldCheck className="w-8 h-8 text-indigo-600 mx-auto" />
              <h4 className="font-bold text-base text-slate-900">Discipline & Integrity</h4>
              <p className="text-xs text-slate-500">Punctuality, respect for elders, and uncompromising honesty in personal and academic conduct.</p>
            </div>
            <div className="p-6 rounded-2xl bg-white border border-slate-200 text-center space-y-2">
              <Award className="w-8 h-8 text-amber-600 mx-auto" />
              <h4 className="font-bold text-base text-slate-900">Academic Rigor</h4>
              <p className="text-xs text-slate-500">Thorough conceptual foundation in Mathematics, Sciences, Social Studies, and Languages for Board exams.</p>
            </div>
            <div className="p-6 rounded-2xl bg-white border border-slate-200 text-center space-y-2">
              <HeartHandshake className="w-8 h-8 text-emerald-600 mx-auto" />
              <h4 className="font-bold text-base text-slate-900">Cultural Heritage</h4>
              <p className="text-xs text-slate-500">Pride in Indian traditions, civic responsibility, and active contribution to our local community.</p>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
