'use client';

import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { Search, ChevronLeft, ChevronRight, CheckCircle2 } from 'lucide-react';

export interface PickedStudentOption {
  id: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  class?: { name?: string } | null;
}

interface Props {
  label?: string;
  value: string;
  onChange: (studentId: string, student?: PickedStudentOption) => void;
  academicSessionId?: string;
  placeholder?: string;
  required?: boolean;
}

export function SearchableStudentPicker({
  label = 'Select Student',
  value,
  onChange,
  academicSessionId,
  placeholder = 'Search by name or admission number...',
  required = false,
}: Props) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [items, setItems] = useState<PickedStudentOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsLoading(true);
      try {
        const res = await api.students.list(
          {
            academicSessionId: academicSessionId || undefined,
            search: search.trim() || undefined,
            page,
            limit: 15,
          },
          controller.signal
        );
        if (controller.signal.aborted) return;
        const rows = (Array.isArray(res.data) ? res.data : []) as PickedStudentOption[];
        setItems(rows);
        const pag = res.pagination as { total?: number; totalPages?: number } | undefined;
        setTotal(pag?.total ?? rows.length);
        setTotalPages(Math.max(1, pag?.totalPages ?? 1));
      } catch {
        // Ignore transient cancellation
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, page, academicSessionId]);

  const selectedObj = items.find((s) => s.id === value);

  return (
    <div className="space-y-2 text-xs">
      {label && (
        <label className="block font-bold text-slate-700">
          {label} {required && <span className="text-rose-500">*</span>}
        </label>
      )}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={placeholder}
          className="w-full pl-8 pr-3 py-2 border border-slate-200 rounded-xl bg-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
        />
      </div>

      <div className="border border-slate-200 rounded-xl bg-slate-50/70 max-h-44 overflow-y-auto divide-y divide-slate-100">
        {isLoading ? (
          <div className="p-3 text-center text-slate-400">Searching students...</div>
        ) : items.length === 0 ? (
          <div className="p-3 text-center text-slate-400">No matching students found.</div>
        ) : (
          items.map((stu) => {
            const isSelected = stu.id === value;
            return (
              <button
                key={stu.id}
                type="button"
                onClick={() => onChange(stu.id, stu)}
                className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  isSelected ? 'bg-indigo-600 text-white' : 'hover:bg-white text-slate-800'
                }`}
              >
                <div className="min-w-0">
                  <span className="font-bold block truncate">
                    {stu.firstName} {stu.lastName}
                  </span>
                  <span className={`font-mono text-[10px] ${isSelected ? 'text-indigo-100' : 'text-slate-500'}`}>
                    {stu.admissionNumber}
                    {stu.class?.name ? ` • ${stu.class.name}` : ''}
                  </span>
                </div>
                {isSelected && <CheckCircle2 className="w-4 h-4 shrink-0 text-white" />}
              </button>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between text-[11px] text-slate-500">
        <span>
          {selectedObj
            ? `Selected: ${selectedObj.firstName} ${selectedObj.lastName} (${selectedObj.admissionNumber})`
            : value
              ? 'Student selected'
              : `${total} student(s) matching`}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="p-1 rounded border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"
            aria-label="Previous student page"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span>
            {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="p-1 rounded border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"
            aria-label="Next student page"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
