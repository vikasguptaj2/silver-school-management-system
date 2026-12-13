'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { usePathname } from 'next/navigation';
import {
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

/**
 * SDICUSASA — Ultimate Cinematic Institutional Intro Experience
 * 
 * Features:
 * - Renders ONLY on the public homepage (`/`)
 * - Supports Escape / Skip Intro button and respects `prefers-reduced-motion`
 * - Guaranteed timer and body overflow cleanup on skip, completion, or navigation
 * - 100% Standalone Frontend Component (Zero backend / API / database impact)
 */
export function WebsiteIntro() {
  const pathname = usePathname();
  const isHomepage = pathname === '/';
  const [mounted, setMounted] = useState(false);
  const [stage, setStage] = useState<number>(0); // 0 to 8
  const [isDismissing, setIsDismissing] = useState(false);
  const [isFinished, setIsFinished] = useState(false);

  // Parallax cursor tracking for desktop
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const isFinePointer = useRef(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearQueuedTimers = useCallback(() => {
    for (const timer of timersRef.current) {
      clearTimeout(timer);
    }
    timersRef.current = [];
  }, []);

  const finishIntro = useCallback(() => {
    clearQueuedTimers();
    setIsDismissing(true);
    try {
      sessionStorage.setItem('sdicusasa_intro_seen', 'true');
    } catch {}

    if (typeof document !== 'undefined') {
      document.body.style.overflow = '';
    }

    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
    }
    // Completely unmount after 3D spatial exit
    dismissTimerRef.current = setTimeout(() => {
      setIsFinished(true);
    }, 1000);
  }, [clearQueuedTimers]);

  useEffect(() => {
    if (!isHomepage) {
      clearQueuedTimers();
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      if (typeof document !== 'undefined') {
        document.body.style.overflow = '';
      }
      const resetTimer = setTimeout(() => setMounted(false), 0);
      return () => clearTimeout(resetTimer);
    }

    let cancelled = false;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        finishIntro();
      }
    };

    const initTimer = setTimeout(() => {
      if (cancelled) return;
      // 1. Session check: play only on initial public site entry
      try {
        if (sessionStorage.getItem('sdicusasa_intro_seen') === 'true') {
          setIsFinished(true);
          return;
        }
      } catch {}

      // 2. Accessibility: respect reduced motion preferences
      if (typeof window !== 'undefined') {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          try {
            sessionStorage.setItem('sdicusasa_intro_seen', 'true');
          } catch {}
          setIsFinished(true);
          return;
        }
        isFinePointer.current = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
        window.addEventListener('keydown', handleKeyDown);
      }

      setMounted(true);

      // 3. Lock background page scroll while intro is playing
      if (typeof document !== 'undefined') {
        document.body.style.overflow = 'hidden';
      }

      // 4. Extended Sequence Timeline (~6.9s Total)
      timersRef.current = [
        setTimeout(() => setStage(1), 300),
        setTimeout(() => setStage(2), 1100),
        setTimeout(() => setStage(3), 2000),
        setTimeout(() => setStage(4), 3200),
        setTimeout(() => setStage(5), 4400),
        setTimeout(() => setStage(6), 5200),
        setTimeout(() => setStage(7), 5800),
        setTimeout(() => setStage(8), 6300),
        setTimeout(() => finishIntro(), 6900),
      ];
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(initTimer);
      clearQueuedTimers();
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', handleKeyDown);
      }
      if (typeof document !== 'undefined') {
        document.body.style.overflow = '';
      }
    };
  }, [isHomepage, clearQueuedTimers, finishIntro]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isFinePointer.current || isDismissing) return;
    const { innerWidth, innerHeight } = window;
    const x = (e.clientX / innerWidth - 0.5) * 2; // -1 to 1
    const y = (e.clientY / innerHeight - 0.5) * 2;
    setMousePos({ x, y });
  };

  if (!isHomepage || isFinished || !mounted) {
    return null;
  }

  const primaryGroup1 = ['S', 'D', 'I', 'C'];
  const primaryGroup2 = ['U', 'S', 'A', 'S', 'A'];

  const englishWords = [
    { word: 'Samudri', letters: ['S', 'a', 'm', 'u', 'd', 'r', 'i'] },
    { word: 'Devi', letters: ['D', 'e', 'v', 'i'] },
    { word: 'Inter', letters: ['I', 'n', 't', 'e', 'r'] },
    { word: 'College', letters: ['C', 'o', 'l', 'l', 'e', 'g', 'e'] },
  ];

  const hindiWords = ['समुद्री', 'देवी', 'इन्टर', 'कॉलेज'];

  let globalEnglishLetterIdx = 0;

  return (
    <div
      onMouseMove={handleMouseMove}
      className={`fixed inset-0 z-[99999] flex items-center justify-center bg-[#02040b] text-slate-100 select-none overflow-hidden transition-all duration-1000 ease-[cubic-bezier(0.7,0,0.3,1)] ${
        isDismissing ? 'opacity-0 scale-[1.08] pointer-events-none' : 'opacity-100 scale-100'
      }`}
      style={{
        perspective: '1200px',
      }}
      aria-label="Samudri Devi Inter College Cinematic Experience"
      role="region"
    >
      {/* ========================================================================= */}
      {/* 1. CINEMA LETTERBOX BARS (Top & Bottom Theatrical Framing) */}
      {/* ========================================================================= */}
      <div
        className={`absolute top-0 left-0 right-0 bg-black z-30 transition-all duration-1000 ease-[cubic-bezier(0.7,0,0.3,1)] ${
          stage >= 8 ? 'h-0' : 'h-6 sm:h-10'
        }`}
      />
      <div
        className={`absolute bottom-0 left-0 right-0 bg-black z-30 transition-all duration-1000 ease-[cubic-bezier(0.7,0,0.3,1)] ${
          stage >= 8 ? 'h-0' : 'h-6 sm:h-10'
        }`}
      />

      {/* ========================================================================= */}
      {/* 2. 3D BACKGROUND DEPTH LAYER (translateZ: -90px) */}
      {/* ========================================================================= */}
      <div
        className="absolute inset-0 pointer-events-none transition-transform duration-700 ease-out"
        style={{
          transform: `translate3d(${mousePos.x * 22}px, ${mousePos.y * 16}px, -90px)`,
        }}
      >
        {/* Volumetric Nebular Lights */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[600px] bg-gradient-to-tr from-indigo-950/50 via-blue-900/30 to-amber-500/10 blur-[130px] rounded-full" />
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[420px] h-[280px] bg-blue-600/20 blur-[100px] rounded-full" />

        {/* Anamorphic Flare Streak */}
        <div
          className={`absolute top-1/2 left-0 right-0 h-[1.5px] bg-gradient-to-r from-transparent via-blue-400/50 to-transparent -translate-y-1/2 blur-[1px] transition-all duration-1000 ${
            stage >= 1 ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-50'
          }`}
        />
      </div>

      {/* 3D Perspective Micro-Grid Texture */}
      <div
        className="absolute inset-0 opacity-[0.035] pointer-events-none transition-transform duration-700 ease-out"
        style={{
          backgroundImage: `
            linear-gradient(to right, rgba(255,255,255,0.15) 1px, transparent 1px),
            linear-gradient(to bottom, rgba(255,255,255,0.15) 1px, transparent 1px)
          `,
          backgroundSize: '44px 44px',
          transform: `rotateX(${mousePos.y * -4}deg) rotateY(${mousePos.x * 4}deg)`,
        }}
      />
      <div className="absolute inset-0 bg-radial-vignette pointer-events-none shadow-[inset_0_0_180px_rgba(0,0,0,0.9)]" />

      {/* Skip Button (Top Right) */}
      <button
        type="button"
        onClick={finishIntro}
        className="group absolute top-8 right-6 sm:top-12 sm:right-9 z-50 inline-flex items-center gap-2 text-[10px] sm:text-xs font-semibold tracking-widest uppercase text-slate-400 hover:text-white px-3.5 py-1.5 rounded-full border border-slate-800 hover:border-slate-600 bg-slate-950/70 backdrop-blur-md transition-all cursor-pointer shadow-lg shadow-black/40 focus:outline-none focus:ring-1 focus:ring-amber-400/50"
      >
        <span>Skip Intro</span>
        <span className="text-amber-400 transition-transform duration-200 group-hover:translate-x-0.5">
          &rarr;
        </span>
      </button>

      {/* ========================================================================= */}
      {/* 3. 3D CENTRAL CARD WITH GYROSCOPIC TILT & PRESERVE-3D */}
      {/* ========================================================================= */}
      <div
        className="relative z-10 max-w-3xl w-full px-6 sm:px-8 text-center flex flex-col items-center justify-center transition-transform duration-500 ease-out"
        style={{
          transformStyle: 'preserve-3d',
          transform: `rotateX(${mousePos.y * -6}deg) rotateY(${mousePos.x * 6}deg) translateZ(${
            stage >= 8 ? '140px' : '20px'
          })`,
        }}
      >
        {/* 3D ARCHITECTURAL CORNER BRACKETS */}
        <div
          className={`absolute -top-7 -left-3 sm:-top-9 sm:-left-7 w-5 h-5 border-t border-l border-indigo-400/50 transition-all duration-1000 ease-out pointer-events-none ${
            stage >= 2 && stage < 8
              ? 'opacity-100 translate-x-0 translate-y-0 scale-100'
              : stage >= 8
              ? 'opacity-0 -translate-x-12 -translate-y-12 scale-150'
              : 'opacity-0 -translate-x-5 -translate-y-5 scale-75'
          }`}
          style={{ transform: 'translateZ(30px)' }}
        />
        <div
          className={`absolute -top-7 -right-3 sm:-top-9 sm:-right-7 w-5 h-5 border-t border-r border-indigo-400/50 transition-all duration-1000 ease-out pointer-events-none ${
            stage >= 2 && stage < 8
              ? 'opacity-100 translate-x-0 translate-y-0 scale-100'
              : stage >= 8
              ? 'opacity-0 translate-x-12 -translate-y-12 scale-150'
              : 'opacity-0 translate-x-5 -translate-y-5 scale-75'
          }`}
          style={{ transform: 'translateZ(30px)' }}
        />
        <div
          className={`absolute -bottom-7 -left-3 sm:-bottom-9 sm:-left-7 w-5 h-5 border-b border-l border-indigo-400/50 transition-all duration-1000 ease-out pointer-events-none ${
            stage >= 2 && stage < 8
              ? 'opacity-100 translate-x-0 translate-y-0 scale-100'
              : stage >= 8
              ? 'opacity-0 -translate-x-12 translate-y-12 scale-150'
              : 'opacity-0 -translate-x-5 translate-y-5 scale-75'
          }`}
          style={{ transform: 'translateZ(30px)' }}
        />
        <div
          className={`absolute -bottom-7 -right-3 sm:-bottom-9 sm:-right-7 w-5 h-5 border-b border-r border-indigo-400/50 transition-all duration-1000 ease-out pointer-events-none ${
            stage >= 2 && stage < 8
              ? 'opacity-100 translate-x-0 translate-y-0 scale-100'
              : stage >= 8
              ? 'opacity-0 translate-x-12 translate-y-12 scale-150'
              : 'opacity-0 translate-x-5 translate-y-5 scale-75'
          }`}
          style={{ transform: 'translateZ(30px)' }}
        />

        {/* ========================================================================= */}
        {/* TOP LINE WITH GLOWING GOLDEN LASER SPARK (Left -> Center) */}
        {/* ========================================================================= */}
        <div
          className="relative w-full flex items-center justify-center mb-5 sm:mb-6"
          style={{ transform: 'translateZ(45px)' }}
        >
          <div
            className={`relative h-[1.5px] bg-gradient-to-r from-transparent via-amber-400 to-indigo-400 shadow-[0_0_12px_rgba(251,191,36,0.6)] transition-all duration-1000 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              stage >= 8
                ? 'w-full sm:w-[130%] opacity-0 scale-x-150'
                : stage >= 1
                ? 'w-52 sm:w-88 opacity-100 translate-x-0'
                : 'w-52 sm:w-88 opacity-0 -translate-x-full'
            }`}
          >
            {/* Golden Spark Diamond Tip */}
            <div
              className={`absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-2.5 h-2.5 rounded-full bg-amber-300 shadow-[0_0_15px_#fde047,0_0_30px_#f59e0b] rotate-45 transition-all duration-500 ${
                stage >= 1 ? 'scale-100 opacity-100' : 'scale-0 opacity-0'
              }`}
            >
              <div className="absolute inset-0 bg-white rounded-full animate-ping opacity-75" />
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 3D GYROSCOPIC ACADEMIC CREST WITH LAUREL WREATH (translateZ: 75px) */}
        {/* ========================================================================= */}
        <div
          className="flex items-center justify-center gap-3 sm:gap-4 mb-3 sm:mb-4"
          style={{ transformStyle: 'preserve-3d', transform: 'translateZ(75px)' }}
        >
          <div
            className={`h-[1px] w-8 sm:w-14 bg-gradient-to-r from-transparent to-indigo-400/60 transition-all duration-700 delay-100 ease-out ${
              stage >= 2 ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-0'
            }`}
          />

          <div
            className={`relative flex items-center justify-center transition-all duration-1000 ease-out ${
              stage >= 2
                ? 'opacity-100 scale-100 filter-none'
                : 'opacity-0 scale-50 blur-[5px]'
            }`}
            style={{ transformStyle: 'preserve-3d' }}
          >
            {/* Outer 3D Tilted Golden Dashed Orbital Ring */}
            <div
              className="absolute -inset-4 rounded-full border border-dashed border-amber-400/40 animate-spin pointer-events-none"
              style={{
                animationDuration: '24s',
                transform: 'rotateX(55deg) rotateZ(0deg)',
              }}
            />
            {/* Inner Counter-Tilted 3D Cyan Ring */}
            <div
              className="absolute -inset-2 rounded-full border border-indigo-400/30 pointer-events-none"
              style={{
                transform: 'rotateY(55deg)',
              }}
            />

            {/* Glowing 3D Glass Hexagonal Badge */}
            <div
              className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-indigo-900/95 via-indigo-950/85 to-slate-900 border border-indigo-400/60 flex items-center justify-center shadow-[0_10px_35px_rgba(99,102,241,0.45)] relative overflow-hidden p-1"
              style={{
                transform: 'translateZ(20px)',
              }}
            >
              <img
                src="/logo/samudri_logo.png"
                alt="SDIC USASA Logo"
                className="w-full h-full object-contain scale-120 drop-shadow-[0_2px_12px_rgba(255,255,255,0.6)]"
              />
              <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)] animate-pulse" />
            </div>
          </div>

          <div
            className={`h-[1px] w-8 sm:w-14 bg-gradient-to-l from-transparent to-indigo-400/60 transition-all duration-700 delay-100 ease-out ${
              stage >= 2 ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-0'
            }`}
          />
        </div>

        {/* ========================================================================= */}
        {/* 1. PRIMARY TITLE: "SDIC USASA" WITH LIGHT SHIMMER (3D Depth Z: 65px) */}
        {/* ========================================================================= */}
        <div
          className="relative overflow-hidden py-1 mb-1.5 flex items-center justify-center gap-4 sm:gap-6 flex-wrap group"
          style={{ transform: 'translateZ(65px)' }}
        >
          {/* SDIC */}
          <div className="flex items-center gap-1 sm:gap-1.5">
            {primaryGroup1.map((char, idx) => {
              const charDelay = idx * 90;
              const isVisible = stage >= 3;
              return (
                <span key={`sdic-${idx}`} className="overflow-hidden inline-block leading-tight">
                  <span
                    className="inline-block text-3xl sm:text-5xl md:text-6xl font-black uppercase text-transparent bg-clip-text bg-gradient-to-b from-white via-slate-100 to-slate-300 transition-all duration-900 ease-[cubic-bezier(0.16,1,0.3,1)]"
                    style={{
                      transitionDelay: `${charDelay}ms`,
                      transform: isVisible ? 'translateY(0)' : 'translateY(120%)',
                      opacity: isVisible ? 1 : 0,
                      filter: isVisible ? 'none' : 'blur(5px)',
                      textShadow: '0 8px 30px rgba(99, 102, 241, 0.4)',
                    }}
                  >
                    {char}
                  </span>
                </span>
              );
            })}
          </div>

          {/* USASA */}
          <div className="flex items-center gap-1 sm:gap-1.5">
            {primaryGroup2.map((char, idx) => {
              const charDelay = (primaryGroup1.length + idx) * 90;
              const isVisible = stage >= 3;
              return (
                <span key={`usasa-${idx}`} className="overflow-hidden inline-block leading-tight">
                  <span
                    className="inline-block text-3xl sm:text-5xl md:text-6xl font-black uppercase text-transparent bg-clip-text bg-gradient-to-b from-indigo-100 via-white to-slate-300 transition-all duration-900 ease-[cubic-bezier(0.16,1,0.3,1)]"
                    style={{
                      transitionDelay: `${charDelay}ms`,
                      transform: isVisible ? 'translateY(0)' : 'translateY(120%)',
                      opacity: isVisible ? 1 : 0,
                      filter: isVisible ? 'none' : 'blur(5px)',
                      textShadow: '0 8px 30px rgba(99, 102, 241, 0.4)',
                    }}
                  >
                    {char}
                  </span>
                </span>
              );
            })}
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 2. ENGLISH SCHOOL NAME (3D Depth Z: 50px) */}
        {/* ========================================================================= */}
        <div
          className="overflow-hidden py-1 mb-1.5 flex items-center justify-center gap-2 sm:gap-3 flex-wrap"
          style={{ transform: 'translateZ(50px)' }}
        >
          {englishWords.map((item) => (
            <div key={item.word} className="flex items-center">
              {item.letters.map((char, cIdx) => {
                const charDelay = globalEnglishLetterIdx++ * 35;
                const isVisible = stage >= 4;
                return (
                  <span key={`${item.word}-${cIdx}`} className="overflow-hidden inline-block leading-tight">
                    <span
                      className="inline-block text-sm sm:text-lg md:text-xl font-semibold text-slate-200 transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]"
                      style={{
                        transitionDelay: `${charDelay}ms`,
                        transform: isVisible ? 'translateY(0)' : 'translateY(115%)',
                        opacity: isVisible ? 1 : 0,
                        filter: isVisible ? 'none' : 'blur(3px)',
                      }}
                    >
                      {char}
                    </span>
                  </span>
                );
              })}
            </div>
          ))}
        </div>

        {/* ========================================================================= */}
        {/* 3. HINDI SCHOOL NAME (3D Depth Z: 50px) */}
        {/* ========================================================================= */}
        <div
          className="overflow-hidden py-1 mb-2 flex items-center justify-center gap-2 sm:gap-3 flex-wrap"
          style={{ transform: 'translateZ(50px)' }}
        >
          {hindiWords.map((word, idx) => {
            const wordDelay = idx * 150;
            const isVisible = stage >= 5;
            return (
              <span key={word} className="overflow-hidden inline-block leading-tight">
                <span
                  className="inline-block text-base sm:text-xl md:text-2xl font-bold tracking-normal text-indigo-200/95 transition-all duration-800 ease-[cubic-bezier(0.16,1,0.3,1)]"
                  style={{
                    transitionDelay: `${wordDelay}ms`,
                    transform: isVisible ? 'translateY(0)' : 'translateY(115%)',
                    opacity: isVisible ? 1 : 0,
                    filter: isVisible ? 'none' : 'blur(3px)',
                  }}
                >
                  {word}
                </span>
              </span>
            );
          })}
        </div>

        {/* ========================================================================= */}
        {/* 4. INSTITUTIONAL MOTTO & VISION TAG (3D Depth Z: 55px) */}
        {/* ========================================================================= */}
        <div
          className="overflow-hidden py-1 mb-3.5"
          style={{ transform: 'translateZ(55px)' }}
        >
          <p
            className={`text-[11px] sm:text-xs font-medium tracking-[0.25em] uppercase text-amber-200/80 transition-all duration-800 ease-out flex items-center justify-center gap-2 ${
              stage >= 6
                ? 'opacity-100 translate-y-0 filter-none'
                : 'opacity-0 translate-y-3 blur-[2px]'
            }`}
          >
            <Sparkles className="w-3 h-3 text-amber-400 animate-pulse" />
            <span>Knowledge • Integrity • Excellence</span>
            <Sparkles className="w-3 h-3 text-amber-400 animate-pulse" />
          </p>
        </div>

        {/* ========================================================================= */}
        {/* 5. INSTITUTIONAL METADATA BADGES (3D Depth Z: 80px) */}
        {/* ========================================================================= */}
        <div
          className="overflow-hidden py-1 flex items-center justify-center gap-2.5 flex-wrap"
          style={{ transform: 'translateZ(80px)' }}
        >
          <div
            className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full border border-indigo-400/25 bg-indigo-950/40 text-indigo-200 text-[10px] sm:text-xs font-semibold tracking-wider transition-all duration-800 ease-out shadow-lg shadow-black/30 ${
              stage >= 7
                ? 'opacity-100 scale-100 filter-none'
                : 'opacity-0 scale-90 blur-[3px]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>U.P. Board Affiliated</span>
          </div>

          <div
            className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full border border-amber-400/25 bg-amber-400/5 text-amber-300 text-[10px] sm:text-xs font-semibold tracking-widest uppercase transition-all duration-800 ease-out shadow-lg shadow-black/30 ${
              stage >= 7
                ? 'opacity-100 scale-100 filter-none'
                : 'opacity-0 scale-90 blur-[3px]'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)] animate-pulse" />
            <span>Code: 821571</span>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* BOTTOM LINE WITH GLOWING CYAN LASER SPARK (Right -> Center) */}
        {/* ========================================================================= */}
        <div
          className="relative w-full flex items-center justify-center mt-5 sm:mb-6"
          style={{ transform: 'translateZ(45px)' }}
        >
          <div
            className={`relative h-[1.5px] bg-gradient-to-r from-indigo-400 via-cyan-400 to-transparent shadow-[0_0_12px_rgba(56,189,248,0.6)] transition-all duration-1000 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              stage >= 8
                ? 'w-full sm:w-[130%] opacity-0 scale-x-150'
                : stage >= 1
                ? 'w-52 sm:w-88 opacity-100 translate-x-0'
                : 'w-52 sm:w-88 opacity-0 translate-x-full'
            }`}
          >
            {/* Cyan Spark Diamond Tip */}
            <div
              className={`absolute left-0 top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-cyan-300 shadow-[0_0_15px_#67e8f9,0_0_30px_#3b82f6] rotate-45 transition-all duration-500 ${
                stage >= 1 ? 'scale-100 opacity-100' : 'scale-0 opacity-0'
              }`}
            >
              <div className="absolute inset-0 bg-white rounded-full animate-ping opacity-75" />
            </div>
          </div>
        </div>
      </div>

      {/* 6. Minimalist Timeline Progress Bar (Bottom) */}
      <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-slate-900 pointer-events-none z-40">
        <div
          className={`h-full bg-gradient-to-r from-indigo-500 via-blue-400 to-amber-400 transition-all ease-linear ${
            stage >= 1 ? 'w-full duration-[6600ms]' : 'w-0 duration-0'
          }`}
        />
      </div>
    </div>
  );
}
