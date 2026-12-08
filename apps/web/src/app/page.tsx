'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Navbar } from '../components/layouts/Navbar';
import { Footer } from '../components/layouts/Footer';
import { siteConfig } from '../config/site';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { api } from '../lib/api';
import {
  ArrowRight,
  Sparkles,
  BookOpen,
  GraduationCap,
  Shield,
  Award,
  Users,
  CheckCircle2,
  Phone,
  MapPin,
  UserCheck,
  School,
  Calendar,
  Eye,
  ChevronRight,
  ExternalLink,
  HeartHandshake,
  Lightbulb,
  Compass,
  FlaskConical,
  Library,
  Dumbbell,
  Cpu,
  Palette,
} from 'lucide-react';

export default function HomePage() {
  const [latestNotice, setLatestNotice] = useState<string>(
    'Admission registration for Session 2026–27 is now open for Classes 1 to 12.'
  );

  useEffect(() => {
    async function loadLatestNotice() {
      try {
        const res = await api.notices.listPublic();
        if (res.data && res.data.length > 0) {
          setLatestNotice(res.data[0].title);
        }
      } catch {}
    }
    loadLatestNotice();
  }, []);

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900 selection:bg-amber-100 selection:text-amber-900">
      <Navbar />

      {/* ========================================================================= */}
      {/* 1. HERO SECTION (MATCHING SCREENSHOT WITH HIGH-END EXECUTION) */}
      {/* ========================================================================= */}
      <section className="relative bg-gradient-to-b from-slate-900 via-indigo-950 to-slate-900 text-white overflow-hidden py-14 lg:py-20">
        {/* Subtle Background Glow */}
        <div className="absolute inset-0 opacity-20 pointer-events-none">
          <div className="absolute -top-40 -left-40 w-96 h-96 rounded-full bg-blue-500 blur-3xl"></div>
          <div className="absolute -bottom-40 -right-40 w-96 h-96 rounded-full bg-amber-500 blur-3xl"></div>
        </div>

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left Column: Hero Copy & CTAs (7 Cols) */}
            <div className="lg:col-span-7 space-y-6 text-center lg:text-left">
              {/* Admissions Badge */}
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-400/10 border border-amber-400/30 text-amber-300 text-xs font-semibold shadow-inner">
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>
                <span>Admissions Open for Session {siteConfig.academicSession} (Classes 1 to 12)</span>
              </div>

              {/* Main Headline */}
              <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight leading-[1.15]">
                Building Character.{' '}
                <span className="text-amber-400">Inspiring Excellence.</span>{' '}
                Shaping Tomorrow.
              </h1>

              {/* Subtext */}
              <p className="text-slate-300 text-sm sm:text-base leading-relaxed max-w-2xl mx-auto lg:mx-0">
                {siteConfig.description}
              </p>

              {/* CTAs */}
              <div className="flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-4 pt-2">
                <Link href="/admission" className="w-full sm:w-auto">
                  <Button
                    size="lg"
                    className="w-full sm:w-auto bg-amber-500 hover:bg-amber-600 text-slate-950 font-black shadow-lg shadow-amber-500/20 gap-2 text-sm px-7 py-3.5"
                  >
                    Apply for Admission <ArrowRight className="w-4 h-4" />
                  </Button>
                </Link>
                <Link href="/campus" className="w-full sm:w-auto">
                  <Button
                    size="lg"
                    variant="ghost"
                    className="w-full sm:w-auto border border-slate-700 bg-slate-800/80 hover:bg-slate-800 text-slate-100 hover:text-white text-sm px-6 py-3.5 gap-2 font-bold shadow-sm transition-colors" 
                  >
                    Explore Our Campus <ArrowRight className="w-4 h-4" />
                  </Button>
                </Link>
              </div>
            </div>

            {/* Right Column: Hero Image with Floating Stats Card (5 Cols) */}
            <div className="lg:col-span-5 relative">
              <div className="relative rounded-3xl overflow-hidden border-2 border-slate-700/60 shadow-2xl shadow-black/50 aspect-4/3 sm:aspect-16/11 group bg-slate-900 flex items-center justify-center">
                {siteConfig.images.heroCampus ? (
                  <img
                    src={siteConfig.images.heroCampus}
                    alt="Samudri Devi Inter College Campus Gate"
                    className="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-700"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900">
                    <School className="w-16 h-16 text-indigo-400/50 mb-2" />
                    <span className="text-xs font-semibold text-slate-400">Campus View</span>
                  </div>
                )}

                {/* Gate Arch Label Overlay (Shown as fallback if no real gate photo is present) */}
                {!siteConfig.images.heroCampus && (
                  <div className="absolute top-4 left-4 right-4 bg-slate-950/85 backdrop-blur-md rounded-xl p-2.5 border border-slate-700/80 text-center shadow-lg">
                    <span className="block text-amber-300 font-extrabold text-sm sm:text-base tracking-wide">
                      {siteConfig.hindiName}
                    </span>
                    <span className="block text-[11px] text-slate-300 font-medium">
                      {siteConfig.hindiSub}
                    </span>
                  </div>
                )}
              </div>

              {/* Floating Institutional Stats Overlay */}
              <div className="mt-4 sm:absolute sm:-bottom-6 sm:-left-6 sm:right-6 bg-slate-900/95 backdrop-blur-md rounded-2xl border border-slate-700/80 p-4 shadow-xl grid grid-cols-2 sm:grid-cols-4 gap-3 text-center sm:text-left">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">Established</span>
                  <strong className="text-sm font-bold text-white block">{siteConfig.establishedYear}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">Affiliation</span>
                  <strong className="text-sm font-bold text-amber-400 block">{siteConfig.boardName}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">Students</span>
                  <strong className="text-sm font-bold text-white block">500+</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">Faculty</span>
                  <strong className="text-sm font-bold text-white block">15+ Staff</strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 2. KEY INSTITUTIONAL INFO STRIP (4 Rounded Pill Cards) */}
      {/* ========================================================================= */}
      <section className="bg-white border-b border-slate-200 py-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Pill 1: School Code */}
            <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 hover:border-indigo-300 transition-colors">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
                <School className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[11px] text-slate-500 font-semibold block uppercase">School Code</span>
                <span className="font-mono font-bold text-slate-900 text-sm">{siteConfig.schoolCode}</span>
              </div>
            </div>

            {/* Pill 2: Address */}
            <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 hover:border-indigo-300 transition-colors">
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <MapPin className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[11px] text-slate-500 font-semibold block uppercase">Address</span>
                <span className="font-semibold text-slate-900 text-xs line-clamp-1">{siteConfig.addressShort}</span>
              </div>
            </div>

            {/* Pill 3: Contact */}
            <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 hover:border-indigo-300 transition-colors">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <Phone className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[11px] text-slate-500 font-semibold block uppercase">Contact Helpline</span>
                <span className="font-mono font-bold text-slate-900 text-xs">{siteConfig.phone} / {siteConfig.altPhone}</span>
              </div>
            </div>

            {/* Pill 4: Principal */}
            <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 hover:border-indigo-300 transition-colors">
              <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
                <UserCheck className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[11px] text-slate-500 font-semibold block uppercase">Principal</span>
                <span className="font-bold text-slate-900 text-xs">{siteConfig.principalName}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 3. LATEST NOTICE / ANNOUNCEMENT TICKER */}
      {/* ========================================================================= */}
      <section className="bg-slate-100/90 border-b border-slate-200 py-3">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3 w-full sm:w-auto">
              <span className="px-2.5 py-1 rounded-md bg-rose-600 text-white font-extrabold tracking-wider uppercase text-[10px] shrink-0 shadow-xs">
                Latest Notice
              </span>
              <span className="font-medium text-slate-800 truncate">
                {latestNotice}
              </span>
            </div>

            <Link
              href="/notices"
              className="font-bold text-indigo-900 hover:text-amber-600 transition-colors flex items-center gap-1 shrink-0 self-end sm:self-center"
            >
              View All Notices <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 4. ACADEMIC PATHWAYS (CLASSES 1 TO 12) */}
      {/* ========================================================================= */}
      <section className="py-16 lg:py-24 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Section Header */}
          <div className="text-center max-w-3xl mx-auto mb-14 space-y-3">
            <span className="text-[11px] font-extrabold uppercase tracking-widest text-indigo-900 bg-indigo-50 px-3 py-1 rounded-full border border-indigo-100">
              Academic Excellence from Beginning to Beyond
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              Our Academic Pathways
            </h2>
            <p className="text-slate-600 text-sm leading-relaxed">
              Structured learning under the guidance of experienced educators from Classes 1 to 12.
            </p>
          </div>

          {/* 4 Academic Wing Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {siteConfig.academicPathways.map((pathway, idx) => {
              const pathwayImg =
                pathway.image ||
                (idx === 0
                  ? siteConfig.images?.primaryWing
                  : idx === 1
                  ? siteConfig.images?.middleSchool
                  : idx === 2
                  ? siteConfig.images?.secondaryWing
                  : siteConfig.images?.seniorSecondary);

              return (
                <div
                  key={idx}
                  className="group bg-white rounded-2xl border border-slate-200 overflow-hidden hover:border-indigo-300 hover:shadow-xl transition-all flex flex-col justify-between"
                >
                  <div>
                    {/* Card Image */}
                    <div className="relative h-44 w-full overflow-hidden bg-slate-100 flex items-center justify-center">
                      {pathwayImg ? (
                        <img
                          src={pathwayImg}
                          alt={pathway.wing}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-indigo-50 to-slate-100 text-indigo-900/50">
                          <BookOpen className="w-10 h-10 mb-1" />
                          <span className="text-[11px] font-semibold text-slate-500">{pathway.wing}</span>
                        </div>
                      )}
                      <div className="absolute top-3 right-3">
                        <span className="px-2.5 py-1 rounded-lg bg-slate-950/80 backdrop-blur-xs text-white text-[11px] font-bold">
                          {pathway.stage}
                        </span>
                      </div>
                    </div>

                    {/* Card Content */}
                    <div className="p-5 space-y-2.5">
                      <div>
                        <h3 className="font-extrabold text-lg text-slate-900 group-hover:text-indigo-900 transition-colors">
                          {pathway.wing}
                        </h3>
                        <p className="text-xs font-bold text-indigo-900">{pathway.classes}</p>
                      </div>

                      <p className="text-xs text-slate-600 leading-relaxed">
                        {pathway.description}
                      </p>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[11px] font-semibold text-slate-500">
                    <span>{pathway.age}</span>
                    <span className="text-amber-700 font-bold">{pathway.boardLabel}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 5. WHY FAMILIES CHOOSE SDICUSASA (EDITORIAL SPLIT & IMAGE COLLAGE) */}
      {/* ========================================================================= */}
      <section className="py-16 lg:py-24 bg-slate-50 border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            {/* Left Editorial Column (5 Cols) */}
            <div className="lg:col-span-5 space-y-6">
              <div className="space-y-2">
                <span className="text-xs font-black uppercase tracking-widest text-amber-600">
                  Why Families Choose SDICUSASA
                </span>
                <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight leading-tight">
                  A Nurturing Environment for Every Child
                </h2>
                <p className="text-slate-600 text-sm leading-relaxed">
                  We blend traditional Indian values with modern teaching methods to develop confident, responsible, and compassionate citizens.
                </p>
              </div>

              {/* 6 Trust Points */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                {siteConfig.trustPoints.map((tp, idx) => (
                  <div key={idx} className="p-3.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs space-y-1">
                    <h4 className="font-bold text-xs text-slate-900">{tp.title}</h4>
                    <p className="text-[11px] text-slate-500 leading-normal">{tp.description}</p>
                  </div>
                ))}
              </div>

              <div className="pt-2">
                <Link href="/about">
                  <Button className="bg-slate-900 hover:bg-slate-800 text-white font-bold gap-2 text-xs">
                    Discover More About Us <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </Link>
              </div>
            </div>

            {/* Right Asymmetric Image Collage (7 Cols) */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {siteConfig.facilities.map((fac) => {
                const imageDict = (siteConfig.images || {}) as Record<string, string | undefined>;
                const facImg =
                  fac.image ||
                  imageDict[fac.id] ||
                  (fac.id === 'science-lab'
                    ? imageDict.scienceLab
                    : fac.id === 'smart-class'
                    ? imageDict.smartClass
                    : imageDict[fac.id.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]) ||
                  '';

                const renderFacilityIcon = () => {
                  switch (fac.id) {
                    case 'science-lab':
                      return <FlaskConical className="w-10 h-10 text-indigo-400/50 mb-2" />;
                    case 'library':
                      return <Library className="w-10 h-10 text-amber-400/50 mb-2" />;
                    case 'sports':
                      return <Dumbbell className="w-10 h-10 text-emerald-400/50 mb-2" />;
                    case 'smart-class':
                      return <Cpu className="w-10 h-10 text-sky-400/50 mb-2" />;
                    case 'arts':
                      return <Palette className="w-10 h-10 text-pink-400/50 mb-2" />;
                    case 'events':
                      return <Sparkles className="w-10 h-10 text-amber-300/50 mb-2" />;
                    default:
                      return <School className="w-10 h-10 text-indigo-400/50 mb-2" />;
                  }
                };

                return (
                  <div
                    key={fac.id}
                    className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-md group h-48 bg-slate-900"
                  >
                    {facImg ? (
                      <img
                        src={facImg}
                        alt={fac.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 opacity-90 group-hover:opacity-100"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-slate-900 via-indigo-950/80 to-slate-900 flex flex-col items-center justify-center pb-8 opacity-90">
                        {renderFacilityIcon()}
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent flex flex-col justify-end p-4">
                      <span className="text-[10px] uppercase tracking-wider font-bold text-amber-400 block">
                        {fac.category}
                      </span>
                      <h4 className="text-sm font-bold text-white leading-tight">
                        {fac.title}
                      </h4>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 6. PRINCIPAL'S MESSAGE / INSTITUTIONAL VISION */}
      {/* ========================================================================= */}
      <section className="py-16 lg:py-20 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="p-8 sm:p-12 rounded-3xl bg-gradient-to-br from-indigo-950 via-slate-900 to-slate-950 text-white border border-slate-800 shadow-xl">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-4 text-center lg:text-left space-y-3">
                <div className="w-24 h-24 rounded-2xl bg-amber-500/20 border-2 border-amber-400 p-1 mx-auto lg:mx-0 shadow-lg overflow-hidden">
                  {siteConfig.images?.principal ? (
                    <img
                      src={siteConfig.images.principal}
                      alt={siteConfig.principalName}
                      className="w-full h-full object-cover object-top rounded-xl"
                    />
                  ) : (
                    <div className="w-full h-full rounded-xl bg-slate-800 flex items-center justify-center text-amber-300 font-bold text-2xl font-serif">
                      VY
                    </div>
                  )}
                </div>
                <div>
                  <h3 className="text-xl font-bold text-white">{siteConfig.principalName}</h3>
                  <p className="text-xs text-amber-400 font-semibold">Principal, Samudri Devi Inter College</p>
                  <p className="text-[11px] text-slate-400">M.A., B.Ed. | 15+ Years in Educational Leadership</p>
                </div>
              </div>

              <div className="lg:col-span-8 space-y-4 border-t lg:border-t-0 lg:border-l border-slate-800 pt-6 lg:pt-0 lg:pl-8">
                <span className="text-xs font-bold tracking-widest text-amber-400 uppercase">
                  Principal’s Message
                </span>
                <blockquote className="text-sm sm:text-base text-slate-200 leading-relaxed italic font-serif">
                  "Education is the most powerful tool to uplift individuals and rural communities. At Samudri Devi Inter College, we strive to nurture discipline, academic curiosity, and cultural pride in every student, preparing them for competitive examinations and responsible citizenship under the U.P. Board curriculum."
                </blockquote>
                <div className="pt-2 flex items-center gap-4 text-xs text-slate-400">
                  <span>• Established 2016</span>
                  <span>• Usasa, Ballia (U.P.)</span>
                  <span>• School Code: {siteConfig.schoolCode}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 7. ADMISSIONS CALL-TO-ACTION (REDESIGNED INSTITUTIONAL NAVY & GOLD) */}
      {/* ========================================================================= */}
      <section className="py-14 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col lg:flex-row items-center justify-between gap-8 text-center lg:text-left">
            <div className="space-y-2 max-w-2xl">
              <span className="text-xs font-black uppercase tracking-widest text-amber-400">
                Session {siteConfig.academicSession}
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white">
                Admissions Open for Classes 1 to 12
              </h2>
              <p className="text-xs sm:text-sm text-slate-300">
                Begin your child's journey with quality education, values, and a brighter future at Samudri Devi Inter College, Usasa, Ballia.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link href="/admission">
                <Button size="lg" className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-6 text-sm">
                  Apply Online Now
                </Button>
              </Link>
              <Link href="/contact">
                <Button
                  size="lg"
                  variant="ghost"
                  className="border border-slate-700 bg-slate-800/80 hover:bg-slate-800 text-slate-100 hover:text-white text-sm font-bold px-6 shadow-sm transition-colors"
                >
                  Contact Admissions
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
