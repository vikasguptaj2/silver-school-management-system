import React from 'react';
import Link from 'next/link';
import { Navbar } from '../../components/layouts/Navbar';
import { Footer } from '../../components/layouts/Footer';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { siteConfig } from '../../config/site';
import {
  FlaskConical,
  Library,
  Dumbbell,
  ShieldCheck,
  Cpu,
  SunMedium,
  CheckCircle2,
  ArrowRight,
  School,
} from 'lucide-react';

export const metadata = {
  title: 'Campus & Facilities | Samudri Devi Inter College, Usasa, Ballia',
  description: 'Explore modern classrooms, science laboratories, library, and sports grounds at SDICUSASA in Ballia (U.P.).',
};

export default function CampusPage() {
  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900">
      <Navbar />

      <main className="flex-1">
        {/* Hero */}
        <section className="bg-gradient-to-b from-slate-900 via-indigo-950 to-slate-900 text-white py-16 lg:py-20 border-b border-slate-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-4">
            <span className="text-[11px] font-black uppercase tracking-widest text-amber-400 bg-amber-400/10 px-3 py-1 rounded-full border border-amber-400/30">
              Campus & Infrastructure
            </span>
            <h1 className="text-3xl sm:text-5xl font-black tracking-tight">
              A Modern & Secure Learning Campus
            </h1>
            <p className="text-slate-300 text-sm sm:text-base max-w-2xl mx-auto leading-relaxed">
              Located on Sikandarpur Road in Usasa, Ballia, our campus is designed to provide clean, inspiring, and well-equipped academic spaces for students from Class 1 to Class 12.
            </p>
          </div>
        </section>

        {/* Facilities Grid */}
        <section className="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-12 space-y-2">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900">State-of-the-Art Facilities</h2>
            <p className="text-xs sm:text-sm text-slate-500">Equipped for academic rigor, safety, and physical development.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {siteConfig.facilities.map((f) => {
              const imageDict = (siteConfig.images || {}) as Record<string, string | undefined>;
              const facilityImg =
                f.image ||
                imageDict[f.id] ||
                (f.id === 'science-lab'
                  ? imageDict.scienceLab
                  : f.id === 'smart-class'
                  ? imageDict.smartClass
                  : imageDict[f.id.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]) ||
                '';

              return (
                <div
                  key={f.id}
                  className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm hover:shadow-lg hover:border-indigo-300 transition-all flex flex-col justify-between group"
                >
                  <div>
                    <div className="relative h-48 w-full overflow-hidden bg-slate-100 flex items-center justify-center">
                      {facilityImg ? (
                        <img
                          src={facilityImg}
                          alt={f.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-indigo-50 to-slate-100 text-indigo-900/40">
                          <School className="w-10 h-10 mb-1" />
                          <span className="text-[11px] font-semibold text-slate-500">{f.title}</span>
                        </div>
                      )}
                      <div className="absolute top-3 left-3">
                        <span className="px-2.5 py-1 rounded-md bg-slate-950/80 text-amber-300 text-[10px] font-bold uppercase tracking-wider">
                          {f.category}
                        </span>
                      </div>
                    </div>

                  <div className="p-6 space-y-2">
                    <h3 className="text-lg font-bold text-slate-900 group-hover:text-indigo-900 transition-colors">
                      {f.title}
                    </h3>
                    <p className="text-xs text-indigo-700 font-semibold">{f.subtitle}</p>
                    <p className="text-xs text-slate-600 leading-relaxed pt-1">
                      {f.description}
                    </p>
                  </div>
                </div>

                  <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center gap-2 text-xs font-semibold text-slate-600">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Maintained to Board standards</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Safety & Environment */}
        <section className="py-16 bg-white border-y border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-center">
              <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                <ShieldCheck className="w-8 h-8 text-indigo-600 mx-auto" />
                <h4 className="font-bold text-base text-slate-900">CCTV & Gate Security</h4>
                <p className="text-xs text-slate-500">24/7 boundary and corridor surveillance ensuring child safety at all times.</p>
              </div>
              <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                <SunMedium className="w-8 h-8 text-amber-600 mx-auto" />
                <h4 className="font-bold text-base text-slate-900">Green & Airy Campus</h4>
                <p className="text-xs text-slate-500">Spacious courtyards, natural light, and clean drinking water facilities.</p>
              </div>
              <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                <School className="w-8 h-8 text-emerald-600 mx-auto" />
                <h4 className="font-bold text-base text-slate-900">Peaceful Academic Zone</h4>
                <p className="text-xs text-slate-500">Quiet study atmosphere away from highway noise on Sikandarpur Road.</p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
