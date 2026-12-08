'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X, Shield, Phone, Clock, Bookmark, ArrowRight, Sparkles } from 'lucide-react';
import { useSiteConfig } from '../../hooks/useSiteConfig';
import { SchoolLogo } from '../public/SchoolLogo';
import { Button } from '../ui/Button';
import { cn } from '../../lib/utils';

export function Navbar() {
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();
  const config = useSiteConfig();

  return (
    <header className="sticky top-0 z-50 w-full bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs">
      {/* Top Institutional Bar */}
      <div className="bg-slate-900 text-slate-300 text-[10px] sm:text-[11px] py-1.5 px-3 sm:px-8 border-b border-slate-800">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
          {/* Left: Affiliation & School Code */}
          <div className="flex items-center gap-2 min-w-0 truncate">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 shrink-0 animate-pulse"></span>
            <span className="font-semibold text-slate-200 truncate">
              <span className="sm:hidden">U.P. Board • Code: {config.schoolCode}</span>
              <span className="hidden sm:inline">{config.affiliation}</span>
            </span>
            <span className="hidden sm:inline text-slate-500">|</span>
            <span className="hidden sm:inline text-amber-400 font-bold font-mono">
              Code: {config.schoolCode}
            </span>
          </div>

          {/* Right: Helpline & Timings */}
          <div className="flex items-center gap-3 shrink-0 text-slate-300 font-medium">
            <a
              href={`tel:${config.phone}`}
              className="flex items-center gap-1.5 hover:text-amber-400 transition-colors font-mono font-bold text-slate-200"
            >
              <Phone className="w-3 h-3 text-amber-400 shrink-0" />
              <span className="hidden sm:inline">Helpline: </span>
              <span>{config.phone}</span>
              <span className="hidden md:inline"> / {config.altPhone}</span>
            </a>
            <span className="hidden md:inline text-slate-600">|</span>
            <span className="hidden md:flex items-center gap-1 text-slate-400">
              <Clock className="w-3 h-3 text-slate-400" />
              {config.timings}
            </span>
          </div>
        </div>
      </div>

      {/* Main Navbar */}
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 sm:h-20 gap-2">
          {/* Brand Logo & Name */}
          <Link href="/" className="flex items-center min-w-0 group">
            <SchoolLogo />
          </Link>

          {/* Desktop Navigation Links */}
          <nav className="hidden xl:flex items-center gap-1">
            {config.navLinks.map((link) => {
              const isActive = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cn(
                    'px-3 py-2 rounded-xl text-xs font-bold transition-all',
                    isActive
                      ? 'text-indigo-900 bg-indigo-50 border border-indigo-100 shadow-2xs font-extrabold'
                      : 'text-slate-700 hover:text-indigo-900 hover:bg-slate-50'
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          {/* Desktop Action CTAs */}
          <div className="hidden lg:flex items-center gap-2.5 shrink-0">
            <Link href="/admission">
              <Button
                size="sm"
                className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold border border-amber-400/40 shadow-xs gap-1.5 px-4"
              >
                <Sparkles className="w-3.5 h-3.5" /> Apply Online
              </Button>
            </Link>
            <Link href="/login">
              <Button
                size="sm"
                className="gap-2 bg-slate-900 hover:bg-slate-800 text-white font-bold border border-slate-800 shadow-xs px-4"
              >
                <Shield className="w-3.5 h-3.5 text-amber-400" />
                Portal Login
              </Button>
            </Link>
          </div>

          {/* Mobile Action Controls */}
          <div className="flex xl:hidden items-center gap-1.5 sm:gap-2 shrink-0">
            <Link href="/admission">
              <Button
                size="sm"
                className="bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs px-2.5 sm:px-3 py-1 font-bold h-8 rounded-lg shadow-2xs"
              >
                Apply
              </Button>
            </Link>
            <Link href="/login">
              <Button
                size="sm"
                variant="secondary"
                className="text-xs px-2.5 sm:px-3 py-1 h-8 font-bold rounded-lg border border-slate-200"
              >
                Portal
              </Button>
            </Link>
            <button
              type="button"
              onClick={() => setIsOpen(!isOpen)}
              className="p-1.5 sm:p-2 rounded-lg text-slate-700 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label="Toggle navigation"
            >
              {isOpen ? <X className="w-5 h-5 sm:w-6 sm:h-6" /> : <Menu className="w-5 h-5 sm:w-6 sm:h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Drawer / Overlay */}
      {isOpen && (
        <div className="xl:hidden bg-white border-b border-slate-200 px-4 pt-3 pb-6 space-y-4 shadow-xl animate-in slide-in-from-top-3 duration-200">
          <nav className="grid grid-cols-2 gap-2">
            {config.navLinks.map((link) => {
              const isActive = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setIsOpen(false)}
                  className={cn(
                    'px-3 py-2.5 rounded-xl text-xs font-bold transition-all text-center',
                    isActive
                      ? 'bg-indigo-900 text-white shadow-sm'
                      : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
            <Link href="/admission" onClick={() => setIsOpen(false)}>
              <Button className="w-full justify-center bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold">
                Apply for Admission (2026–27)
              </Button>
            </Link>
            <Link href="/login" onClick={() => setIsOpen(false)}>
              <Button className="w-full justify-center bg-slate-900 text-white font-bold gap-2">
                <Shield className="w-4 h-4 text-amber-400" /> Portal Login
              </Button>
            </Link>
          </div>

          <div className="text-[11px] text-slate-500 text-center space-y-0.5 pt-1">
            <p><strong>U.P. Board Affiliated</strong> • School Code: {config.schoolCode}</p>
            <p>Usasa, Sikandarpur Road, Ballia (U.P.)</p>
          </div>
        </div>
      )}
    </header>
  );
}
