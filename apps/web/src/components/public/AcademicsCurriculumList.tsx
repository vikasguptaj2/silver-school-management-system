'use client';

import React from 'react';
import { Badge } from '../ui/Badge';
import { useSiteConfig } from '../../hooks/useSiteConfig';
import {
  BookOpen,
  Atom,
  Palette,
  Calculator,
  GraduationCap,
  Sparkles,
} from 'lucide-react';

export function AcademicsCurriculumList() {
  const config = useSiteConfig();
  const curriculumSections = config.curriculum || [];

  return (
    <section className="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
      {curriculumSections.map((section, idx) => {
        const isLastWing = idx === curriculumSections.length - 1;

        return (
          <div
            key={section.id || idx}
            className={`bg-white rounded-3xl p-6 sm:p-8 border shadow-sm space-y-6 transition-all ${
              isLastWing
                ? 'border-indigo-200 border-2 shadow-md'
                : 'border-slate-200 hover:border-indigo-200'
            }`}
          >
            {/* Header / Wing Info */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-100">
              <div>
                <span className="text-xs font-bold text-indigo-700 uppercase tracking-wider block">
                  {section.stageBadge}
                </span>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 mt-1">
                  {section.title}
                </h2>
              </div>
              <Badge
                variant={
                  section.badgeVariant ||
                  (idx === 0
                    ? 'default'
                    : idx === 1
                    ? 'warning'
                    : idx === 2
                    ? 'success'
                    : 'info')
                }
                className="self-start sm:self-auto text-xs px-3 py-1 font-semibold"
              >
                {section.ageBadge}
              </Badge>
            </div>

            {/* Optional Description */}
            {section.description && (
              <p className="text-xs sm:text-sm text-slate-600 max-w-3xl leading-relaxed">
                {section.description}
              </p>
            )}

            {/* Grid of Columns (e.g. Core Subjects, Labs, Streams, etc.) */}
            <div
              className={`grid grid-cols-1 gap-6 pt-2 ${
                section.columns.length === 1
                  ? 'md:grid-cols-1 max-w-xl mx-auto'
                  : section.columns.length === 2
                  ? 'md:grid-cols-2'
                  : section.columns.length === 4
                  ? 'md:grid-cols-2 lg:grid-cols-4'
                  : 'md:grid-cols-3'
              }`}
            >
              {section.columns.map((col, cIdx) => (
                <div
                  key={cIdx}
                  className={`p-5 rounded-2xl border space-y-3 flex flex-col justify-between transition-colors ${
                    isLastWing
                      ? cIdx === 0
                        ? 'bg-gradient-to-br from-indigo-50/70 to-white border-indigo-200'
                        : cIdx === 1
                        ? 'bg-gradient-to-br from-amber-50/70 to-white border-amber-200'
                        : 'bg-gradient-to-br from-emerald-50/70 to-white border-emerald-200'
                      : 'bg-slate-50 border-slate-200/80 hover:bg-white hover:border-indigo-200'
                  }`}
                >
                  <div className="space-y-2">
                    {isLastWing && (
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center text-white font-bold shadow-xs ${
                          cIdx === 0
                            ? 'bg-indigo-600'
                            : cIdx === 1
                            ? 'bg-amber-600'
                            : 'bg-emerald-600'
                        }`}
                      >
                        {cIdx === 0 ? (
                          <Atom className="w-5 h-5" />
                        ) : cIdx === 1 ? (
                          <Palette className="w-5 h-5" />
                        ) : (
                          <Calculator className="w-5 h-5" />
                        )}
                      </div>
                    )}
                    <h3 className="font-bold text-sm sm:text-base text-slate-900">
                      {col.title}
                    </h3>
                    <ul className="text-xs text-slate-600 space-y-1.5 pt-2 border-t border-slate-200/70">
                      {col.items.map((item, iIdx) => (
                        <li key={iIdx} className="leading-relaxed">
                          • {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}
