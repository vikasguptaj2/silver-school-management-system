'use client';

import { useAcademicContext } from '../contexts/AcademicContext';

export function useAcademicSession() {
  return useAcademicContext();
}
