// Indian School Standard Classes: Class 1 to Class 12
export const SCHOOL_CLASSES = [
  'Class 1',
  'Class 2',
  'Class 3',
  'Class 4',
  'Class 5',
  'Class 6',
  'Class 7',
  'Class 8',
  'Class 9',
  'Class 10',
  'Class 11',
  'Class 12',
] as const;

export type SchoolClass = (typeof SCHOOL_CLASSES)[number];

// Standard Class Sections
export const CLASS_SECTIONS = ['A', 'B', 'C', 'D'] as const;
export type ClassSection = (typeof CLASS_SECTIONS)[number];

// Higher Secondary Streams (Classes 11 & 12)
export const ACADEMIC_STREAMS = [
  'General',
  'Science (PCM)',
  'Science (PCB)',
  'Commerce',
  'Arts / Humanities',
] as const;
export type AcademicStream = (typeof ACADEMIC_STREAMS)[number];

// Standard Academic Sessions
export const DEFAULT_ACADEMIC_SESSIONS = [
  '2024-25',
  '2025-26',
  '2026-27',
  '2027-28',
] as const;
export type AcademicSessionName = (typeof DEFAULT_ACADEMIC_SESSIONS)[number];

// Examination Types
export const EXAM_TYPES = [
  'Unit Test 1',
  'Mid Term / Half Yearly',
  'Unit Test 2',
  'Pre-Board',
  'Annual / Final',
] as const;
export type ExamType = (typeof EXAM_TYPES)[number];

// Indian States and Union Territories
export const INDIAN_STATES = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Delhi (NCT)',
  'Chandigarh',
  'Jammu & Kashmir',
  'Ladakh',
  'Puducherry',
] as const;
export type IndianState = (typeof INDIAN_STATES)[number];
