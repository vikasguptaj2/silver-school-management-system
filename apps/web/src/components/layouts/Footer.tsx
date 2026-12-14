'use client';

import React from 'react';
import Link from 'next/link';
import { useSiteConfig } from '../../hooks/useSiteConfig';
import { SchoolLogo } from '../public/SchoolLogo';
import {
  Phone,
  Mail,
  MapPin,
  Globe,
} from 'lucide-react';

export function Footer() {
  const config = useSiteConfig();

  return (
    <footer className="bg-slate-950 text-slate-300 border-t border-slate-900">
      {/* Main Footer Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 lg:py-16">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10 lg:gap-8">
          {/* Column 1: School Identity (Col Span 4) */}
          <div className="lg:col-span-4 space-y-4">
            <SchoolLogo lightMode={true} />
            <p className="text-xs text-slate-400 leading-relaxed pr-4">
              Committed to academic excellence, character building, discipline, and holistic development for rural and semi-urban youth since 2016.
            </p>

            <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 text-xs space-y-1">
              <p className="font-bold text-slate-200">{config.affiliation}</p>
              <p className="text-amber-400 font-mono text-[11px]">School Code: {config.schoolCode} • Recognized Classes: 1–12</p>
            </div>
          </div>

          {/* Column 2: Quick Links (Col Span 2) */}
          <div className="lg:col-span-2 space-y-3">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider">Quick Links</h4>
            <ul className="space-y-2 text-xs">
              {config.navLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-slate-400 hover:text-amber-400 transition-colors flex items-center gap-1.5"
                  >
                    <span className="w-1 h-1 rounded-full bg-slate-700"></span>
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Column 3: Academics & Wings (Col Span 3) */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider">Academic Wings</h4>
            <ul className="space-y-2 text-xs">
              <li>
                <Link href="/academics" className="text-slate-400 hover:text-amber-400 transition-colors">
                  <strong>Primary Wing</strong> (Classes I–V)
                </Link>
              </li>
              <li>
                <Link href="/academics" className="text-slate-400 hover:text-amber-400 transition-colors">
                  <strong>Middle School</strong> (Classes VI–VIII)
                </Link>
              </li>
              <li>
                <Link href="/academics" className="text-slate-400 hover:text-amber-400 transition-colors">
                  <strong>Secondary Wing</strong> (Classes IX–X High School)
                </Link>
              </li>
              <li>
                <Link href="/academics" className="text-slate-400 hover:text-amber-400 transition-colors">
                  <strong>Senior Secondary</strong> (Classes XI–XII Intermediate)
                </Link>
              </li>
              <li className="pt-2 text-[11px] text-slate-500">
                <strong>Streams:</strong> Science (PCM/PCB), Arts / Humanities, Commerce
              </li>
            </ul>
          </div>

          {/* Column 4: Contact & Social (Col Span 3) */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider">Contact Information</h4>
            <div className="space-y-2.5 text-xs text-slate-400">
              <p className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>{config.address}</span>
              </p>
              <p className="flex items-center gap-2.5 font-mono">
                <Phone className="w-4 h-4 text-amber-400 shrink-0" />
                <a href={`tel:${config.phone}`} className="hover:text-white transition-colors">
                  {config.phone} / {config.altPhone}
                </a>
              </p>
              <p className="flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-amber-400 shrink-0" />
                <a href={`mailto:${config.email}`} className="hover:text-white transition-colors">
                  {config.email}
                </a>
              </p>
              <p className="flex items-center gap-2.5">
                <Globe className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="text-slate-300 font-mono">{config.website}</span>
              </p>
            </div>

            {/* Social SVGs */}
            <div className="pt-2 flex items-center gap-2">
              <a
                href="#"
                aria-label="Facebook"
                className="w-8 h-8 rounded-lg bg-slate-900 hover:bg-blue-600 text-slate-400 hover:text-white flex items-center justify-center transition-colors"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
                </svg>
              </a>
              <a
                href="#"
                aria-label="YouTube"
                className="w-8 h-8 rounded-lg bg-slate-900 hover:bg-rose-600 text-slate-400 hover:text-white flex items-center justify-center transition-colors"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                </svg>
              </a>
              <a
                href="#"
                aria-label="Instagram"
                className="w-8 h-8 rounded-lg bg-slate-900 hover:bg-pink-600 text-slate-400 hover:text-white flex items-center justify-center transition-colors"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
                </svg>
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Copyright Strip */}
      <div className="border-t border-slate-900 bg-black/40 text-[11px] text-slate-500 py-4 px-4 sm:px-8">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row justify-between items-center gap-2 text-center sm:text-left">
          <p>© {new Date().getFullYear()} {config.name}. All Rights Reserved.</p>
          <div className="flex flex-wrap items-center justify-center sm:justify-end gap-3 sm:gap-4">
            <Link href="/privacy" className="text-slate-400 hover:text-amber-400 transition-colors">
              Privacy Policy
            </Link>
            <span>•</span>
            <Link href="/terms" className="text-slate-400 hover:text-amber-400 transition-colors">
              Terms &amp; Conditions
            </Link>
            <span>•</span>
            <Link href="/refund-policy" className="text-slate-400 hover:text-amber-400 transition-colors">
              Refund &amp; Fee Policy
            </Link>
            <span>•</span>
            <span className="text-slate-400">Website: <strong className="text-slate-300 font-mono">{config.website}</strong></span>
            <span>•</span>
            <Link href="/login" className="text-indigo-400 hover:underline">
              Staff &amp; Student Portal
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
