'use client';

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  preventClose?: boolean;
  printable?: boolean;
}

export function Modal({
  isOpen,
  onClose,
  title,
  children,
  maxWidth = 'lg',
  preventClose = false,
  printable = false,
}: ModalProps) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !preventClose) onClose();
    };
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      if (printable) {
        document.body.classList.add('printing-modal');
      }
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.body.style.overflow = 'unset';
      if (printable) {
        document.body.classList.remove('printing-modal');
      }
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, preventClose, printable]);

  if (!isOpen) return null;

  const maxWidthStyles = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-xl',
    '2xl': 'max-w-2xl',
  };

  const modalContent = (
    <div
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200',
        printable && 'modal-print-portal'
      )}
    >
      <div
        className={cn(
          'w-full bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden max-h-[90vh] flex flex-col',
          printable && 'modal-print-dialog print:max-h-none print:max-w-none print:shadow-none print:border-0 print:rounded-none print:overflow-visible',
          maxWidthStyles[maxWidth]
        )}
        role="dialog"
      >
        <div
          className={cn(
            'flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/50',
            printable && 'no-print print:hidden'
          )}
        >
          {title && <h3 className="text-lg font-bold text-slate-900">{title}</h3>}
          {!preventClose && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors ml-auto cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
        <div className={cn('p-6 overflow-y-auto', printable && 'print:p-0 print:overflow-visible')}>
          {children}
        </div>
      </div>
    </div>
  );

  if (printable && typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
}
