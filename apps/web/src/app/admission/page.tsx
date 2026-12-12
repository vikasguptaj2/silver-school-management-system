'use client';

import React, { useState, useEffect } from 'react';
import { Navbar } from '../../components/layouts/Navbar';
import { Footer } from '../../components/layouts/Footer';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import { useSiteConfig } from '../../hooks/useSiteConfig';
import {
  SCHOOL_CLASSES,
  ACADEMIC_STREAMS,
  INDIAN_STATES,
  parseAcademicSession,
  type SchoolClass,
  type AcademicStream,
  type AdmissionDocument,
} from '@sdicusasa/shared';
import {
  CheckCircle2,
  AlertCircle,
  UploadCloud,
  FileText,
  Trash2,
  ArrowRight,
  ArrowLeft,
  Copy,
  Check,
  Printer,
  Edit3,
  User,
  Users,
  Home,
  GraduationCap,
  FolderUp,
  FileCheck2,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';

interface DocumentRequirementOption {
  documentType: string;
  displayLabel: string;
  description?: string | null;
  isRequired: boolean;
  maxBytes?: number;
}

interface LookupDocumentItem {
  id: string;
  mediaAssetId: string;
  documentType: string;
  verificationStatus: string;
  reviewerRemarks?: string | null;
  remarks?: string | null;
  currentVersionNumber?: number;
  fileName?: string | null;
}

interface AdmissionLookupResult {
  applicationNumber: string;
  applyingForClass: string;
  studentFirstName: string;
  studentLastName: string;
  status: string;
  adminRemarks?: string | null;
  documents?: LookupDocumentItem[];
  documentRequirements?: DocumentRequirementOption[];
}

interface DraftDocumentItem extends AdmissionDocument {
  assetId?: string;
  uploadToken?: string;
}

interface ServerDraftPointer {
  draftId: string;
  draftToken: string;
  applicationNumber: string;
  academicSession: string;
  expiresAt?: string;
  currentStep?: number;
}

const DRAFT_REF_STORAGE_KEY = 'sdicusasa_admission_draft_ref';
const LEGACY_PII_DRAFT_KEY = 'sdicusasa_admission_draft';

const STEPS = [
  { id: 1, name: 'Student Details', icon: User },
  { id: 2, name: 'Parent / Guardian', icon: Users },
  { id: 3, name: 'Residential Address', icon: Home },
  { id: 4, name: 'Academic Details', icon: GraduationCap },
  { id: 5, name: 'Documents', icon: FolderUp },
  { id: 6, name: 'Review & Submit', icon: FileCheck2 },
];

const DOCUMENT_TYPES = [
  { type: 'birth_certificate', label: 'Birth Certificate *', required: true },
  { type: 'student_photo', label: 'Student Passport Photograph *', required: true },
  { type: 'previous_marksheet', label: 'Previous Class Marksheet', required: false },
  { type: 'transfer_certificate', label: 'Transfer Certificate (TC)', required: false },
  { type: 'aadhaar_card', label: 'Student / Parent Aadhaar Card', required: false },
];

const INITIAL_FORM_DATA = {
  // Step 1: Student Details
  studentFirstName: '',
  studentMiddleName: '',
  studentLastName: '',
  dateOfBirth: '',
  gender: 'male' as 'male' | 'female' | 'other',
  applyingForClass: 'Class 1' as SchoolClass,
  stream: 'General' as AcademicStream,
  nationality: 'Indian',
  bloodGroup: 'B+',
  aadhaarNumber: '',
  academicSession: parseAcademicSession().sessionName,

  // Step 2: Parent / Guardian
  parentName: '',
  parentRelationship: 'Father',
  email: '',
  phone: '',
  alternatePhone: '',
  fatherName: '',
  motherName: '',
  guardianOccupation: '',
  emergencyContact: '',

  // Step 3: Address
  addressLine1: '',
  addressLine2: '',
  city: 'Ballia',
  state: 'Uttar Pradesh',
  pincode: '277124',

  // Step 4: Academic History
  previousSchool: '',
  previousClass: '',
  previousClassMarks: '',
  previousBoard: '',
  transferCertificateNumber: '',
  notes: '',

  // Step 5: Documents
  documents: [] as AdmissionDocument[],
};

export default function AdmissionPage() {
  const siteConfig = useSiteConfig();
  const [currentStep, setCurrentStep] = useState(1);
  const [formData, setFormData] = useState(INITIAL_FORM_DATA);
  const [documentRequirements, setDocumentRequirements] = useState<DocumentRequirementOption[]>(
    DOCUMENT_TYPES.map((d) => ({
      documentType: d.type,
      displayLabel: d.label.replace(/\s*\*$/, ''),
      isRequired: d.required,
    }))
  );
  const [serverDraft, setServerDraft] = useState<ServerDraftPointer | null>(null);
  const [stepErrors, setStepErrors] = useState<Record<string, string>>({});
  const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
  const [isUploading, setIsUploading] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [submittedApp, setSubmittedApp] = useState<{ applicationNumber: string; trackingToken?: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Public Status Lookup & Correction Upload State
  const [showLookup, setShowLookup] = useState(false);
  const [lookupAppNo, setLookupAppNo] = useState('');
  const [lookupToken, setLookupToken] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<AdmissionLookupResult | null>(null);
  const [correctionUploadingType, setCorrectionUploadingType] = useState<string | null>(null);
  const [correctionMessage, setCorrectionMessage] = useState<string | null>(null);

  // Load school-configured document requirements & resume secure server draft (no PII in localStorage)
  useEffect(() => {
    let active = true;
    try {
      localStorage.removeItem(LEGACY_PII_DRAFT_KEY);
    } catch {
      // Ignore storage access errors
    }

    api.admissions
      .getRequirements('admission')
      .then((res) => {
        if (active && Array.isArray(res.data) && res.data.length > 0) {
          setDocumentRequirements(res.data as DocumentRequirementOption[]);
        }
      })
      .catch(() => undefined);

    try {
      const savedPtrRaw = localStorage.getItem(DRAFT_REF_STORAGE_KEY);
      if (savedPtrRaw) {
        const ptr = JSON.parse(savedPtrRaw) as ServerDraftPointer;
        if (ptr?.draftId && ptr?.draftToken) {
          api.admissions
            .getDraft(ptr.draftId, ptr.draftToken)
            .then((res) => {
              if (!active || !res.data) return;
              const d = res.data as {
                draftId: string;
                applicationNumber: string;
                academicSession: string;
                expiresAt?: string;
                currentStep?: number;
                formSnapshot?: Partial<typeof INITIAL_FORM_DATA>;
                documents?: DraftDocumentItem[];
              };
              setServerDraft({
                draftId: d.draftId,
                draftToken: ptr.draftToken,
                applicationNumber: d.applicationNumber,
                academicSession: d.academicSession,
                expiresAt: d.expiresAt,
                currentStep: d.currentStep,
              });
              if (d.formSnapshot && Object.keys(d.formSnapshot).length > 0) {
                setFormData((prev) => ({
                  ...prev,
                  ...d.formSnapshot,
                  academicSession: d.academicSession || prev.academicSession,
                  documents: Array.isArray(d.documents) ? d.documents : prev.documents,
                }));
              } else if (Array.isArray(d.documents) && d.documents.length > 0) {
                setFormData((prev) => ({
                  ...prev,
                  academicSession: d.academicSession || prev.academicSession,
                  documents: d.documents || [],
                }));
              }
              if (d.currentStep && d.currentStep >= 1 && d.currentStep <= 6) {
                setCurrentStep(d.currentStep);
              }
            })
            .catch(() => {
              localStorage.removeItem(DRAFT_REF_STORAGE_KEY);
            });
        }
      }
    } catch {
      localStorage.removeItem(DRAFT_REF_STORAGE_KEY);
    }

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const validNames = (siteConfig.availableAdmissionSessions || []).map((s) => s.name);
    const preferred =
      validNames.includes(formData.academicSession)
        ? formData.academicSession
        : siteConfig.academicSession;
    if (!serverDraft && preferred && preferred !== formData.academicSession && validNames.length > 0) {
      const timer = setTimeout(() => {
        setFormData((prev) => ({ ...prev, academicSession: preferred }));
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [siteConfig.academicSession, siteConfig.availableAdmissionSessions, formData.academicSession, serverDraft]);

  // Persist ONLY minimal non-PII draft reference pointer in localStorage and sync snapshot safely to server
  useEffect(() => {
    if (submittedApp || !serverDraft) return;
    try {
      localStorage.setItem(
        DRAFT_REF_STORAGE_KEY,
        JSON.stringify({
          draftId: serverDraft.draftId,
          draftToken: serverDraft.draftToken,
          applicationNumber: serverDraft.applicationNumber,
          academicSession: serverDraft.academicSession,
          currentStep,
        })
      );
    } catch {
      // Ignore storage quota errors
    }

    const syncTimer = setTimeout(() => {
      const snapshot = {
        ...formData,
        aadhaarNumber: '',
        documents: undefined,
      };
      void api.admissions
        .updateDraft(serverDraft.draftId, serverDraft.draftToken, {
          currentStep,
          formSnapshot: snapshot as unknown as Record<string, unknown>,
        })
        .catch(() => undefined);
    }, 600);

    return () => clearTimeout(syncTimer);
  }, [formData, currentStep, serverDraft, submittedApp]);

  const ensureActiveServerDraft = async (): Promise<ServerDraftPointer> => {
    if (serverDraft?.draftId && serverDraft?.draftToken) {
      return serverDraft;
    }
    const res = await api.admissions.createDraft({
      academicSession: formData.academicSession,
    });
    if (!res.data?.draftId || !res.data?.draftToken) {
      throw new Error('Could not reserve application reference draft on server.');
    }
    const nextPtr: ServerDraftPointer = {
      draftId: res.data.draftId,
      draftToken: res.data.draftToken,
      applicationNumber: res.data.applicationNumber,
      academicSession: res.data.academicSession || formData.academicSession,
      expiresAt: res.data.expiresAt,
      currentStep,
    };
    setServerDraft(nextPtr);
    try {
      localStorage.setItem(DRAFT_REF_STORAGE_KEY, JSON.stringify(nextPtr));
    } catch {
      // Ignore storage errors
    }
    return nextPtr;
  };

  const isSeniorClass = formData.applyingForClass === 'Class 11' || formData.applyingForClass === 'Class 12';

  // Step Validation Logic
  const validateCurrentStep = (step: number) => {
    const errors: Record<string, string> = {};

    if (step === 1) {
      if (!formData.studentFirstName.trim()) errors.studentFirstName = 'First name is required';
      if (!formData.studentLastName.trim()) errors.studentLastName = 'Last name is required';
      if (!formData.dateOfBirth) errors.dateOfBirth = 'Date of birth is required';
      if (formData.aadhaarNumber && !/^\d{12}$/.test(formData.aadhaarNumber)) {
        errors.aadhaarNumber = 'Aadhaar number must be 12 digits';
      }
    }

    if (step === 2) {
      if (!formData.parentName.trim()) errors.parentName = 'Parent/Guardian name is required';
      if (!formData.email.trim() || !/\S+@\S+\.\S+/.test(formData.email)) errors.email = 'Valid email is required';
      const cleanPhone = formData.phone.replace(/\D/g, '');
      if (!cleanPhone || cleanPhone.length < 10) errors.phone = 'Valid 10-digit mobile number is required';
    }

    if (step === 3) {
      if (!formData.addressLine1.trim() || formData.addressLine1.length < 5) {
        errors.addressLine1 = 'Address line 1 is required (min 5 characters)';
      }
      if (!formData.city.trim()) errors.city = 'City is required';
      if (!formData.state.trim()) errors.state = 'State is required';
      if (!formData.pincode.trim() || !/^\d{6}$/.test(formData.pincode)) {
        errors.pincode = 'PIN code must be exactly 6 digits';
      }
    }

    if (step === 5) {
      for (const reqRule of documentRequirements) {
        if (!reqRule.isRequired) continue;
        const present = formData.documents.some((d) => d.documentType === reqRule.documentType);
        if (!present) {
          errors[reqRule.documentType] = `${reqRule.displayLabel} is required for admission verification.`;
        }
      }
    }

    setStepErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleNext = () => {
    if (validateCurrentStep(currentStep)) {
      if (currentStep === 1 && !serverDraft) {
        void ensureActiveServerDraft().catch(() => undefined);
      }
      setCurrentStep((prev) => Math.min(prev + 1, 6));
      window.scrollTo({ top: 150, behavior: 'smooth' });
    }
  };

  const handleBack = () => {
    setCurrentStep((prev) => Math.max(prev - 1, 1));
    window.scrollTo({ top: 150, behavior: 'smooth' });
  };

  const buildCloudinaryFormData = (file: File, signedData: {
    apiKey: string;
    signature: string;
    timestamp: number;
    folder: string;
    publicId: string;
    type?: string;
    uploadType?: string;
    formFields?: Record<string, string>;
  }) => {
    const uploadData = new FormData();
    uploadData.append('file', file);
    if (signedData.formFields && typeof signedData.formFields === 'object') {
      for (const [k, v] of Object.entries(signedData.formFields)) {
        uploadData.append(k, String(v));
      }
    } else {
      uploadData.append('api_key', signedData.apiKey);
      uploadData.append('timestamp', String(signedData.timestamp));
      uploadData.append('signature', signedData.signature);
      uploadData.append('folder', signedData.folder);
      uploadData.append('public_id', signedData.publicId);
      uploadData.append('type', signedData.type || signedData.uploadType || 'authenticated');
    }
    return uploadData;
  };

  // Direct Cloudinary Upload via Server-Bound Draft Signature
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, docType: string) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reqRule = documentRequirements.find((r) => r.documentType === docType);
    const maxBytes = reqRule?.maxBytes ?? 5 * 1024 * 1024;
    if (file.size > maxBytes) {
      setUploadErrors((prev) => ({
        ...prev,
        [docType]: `File size exceeds the ${(maxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')}MB limit.`,
      }));
      return;
    }

    setIsUploading(docType);
    setUploadErrors((prev) => ({ ...prev, [docType]: '' }));

    try {
      const draft = await ensureActiveServerDraft();

      // 1. Request draft-scoped, category-bound signed upload parameters
      const paramsRes = await api.media.signUpload({
        purpose: 'admission_document',
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        bytes: file.size,
        documentType: docType,
        draftId: draft.draftId,
        draftToken: draft.draftToken,
      });
      if (!paramsRes.data) {
        throw new Error('Could not retrieve upload signature from server');
      }
      const { assetId, uploadUrl, uploadToken } = paramsRes.data;

      const uploadData = buildCloudinaryFormData(file, paramsRes.data);

      const uploadRes = await fetch(uploadUrl, {
        method: 'POST',
        body: uploadData,
      });

      const json = await uploadRes.json();
      if (json.secure_url && json.public_id) {
        await api.media.finalize({
          assetId,
          publicId: json.public_id,
          resourceType: json.resource_type || (file.type === 'application/pdf' ? 'raw' : 'image'),
          format: json.format || (file.type === 'application/pdf' ? 'pdf' : file.name.split('.').pop() || 'jpg'),
          bytes: Number(json.bytes || file.size),
          width: json.width,
          height: json.height,
          secureUrl: json.secure_url,
          cloudinaryAssetId: json.asset_id,
          providerVersion: json.version,
          uploadToken,
        });

        const newDoc: DraftDocumentItem = {
          assetId,
          uploadToken,
          documentType: docType,
          fileName: file.name,
          publicId: json.public_id,
          secureUrl: json.secure_url,
          resourceType: json.resource_type || (file.type === 'application/pdf' ? 'raw' : 'image'),
          format: json.format || (file.type === 'application/pdf' ? 'pdf' : undefined),
          size: json.bytes || file.size,
          uploadedAt: new Date().toISOString(),
        };

        setFormData((prev) => ({
          ...prev,
          documents: [...prev.documents.filter((d) => d.documentType !== docType), newDoc],
        }));
        setStepErrors((prev) => {
          const next = { ...prev };
          delete next[docType];
          return next;
        });
      } else {
        throw new Error(json.error?.message || 'Upload failed');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Upload failed. Please try again.';
      setUploadErrors((prev) => ({ ...prev, [docType]: msg }));
    } finally {
      setIsUploading(null);
      e.target.value = '';
    }
  };

  const handlePreviewDraftDoc = async (doc: DraftDocumentItem) => {
    if (!doc.assetId || !serverDraft) return;
    try {
      const res = await api.media.getAccessUrl(doc.assetId, {
        draftId: serverDraft.draftId,
        draftToken: serverDraft.draftToken,
      });
      if (res.data?.url) {
        window.open(res.data.url, '_blank', 'noreferrer');
      }
    } catch (err: unknown) {
      setUploadErrors((prev) => ({
        ...prev,
        [doc.documentType]: err instanceof Error ? err.message : 'Unable to preview uploaded document.',
      }));
    }
  };

  const handleRemoveDoc = (docType: string) => {
    setFormData((prev) => ({
      ...prev,
      documents: prev.documents.filter((d) => d.documentType !== docType),
    }));
  };

  const handleSubmitApplication = async () => {
    setIsSubmitting(true);
    setSubmissionError(null);

    try {
      const draft = await ensureActiveServerDraft();
      const attachedDocs = (formData.documents as DraftDocumentItem[])
        .filter((d) => Boolean(d.assetId && d.uploadToken))
        .map((d) => ({
          mediaAssetId: d.assetId!,
          documentType: d.documentType,
          uploadToken: d.uploadToken!,
        }));

      const payload = {
        ...formData,
        draftId: draft.draftId,
        draftToken: draft.draftToken,
        phone: formData.phone.replace(/\D/g, ''),
        alternatePhone: formData.alternatePhone ? formData.alternatePhone.replace(/\D/g, '') : undefined,
        stream: isSeniorClass ? formData.stream : undefined,
        documents: attachedDocs,
      };

      const res = await api.admissions.submit(payload);
      if (res.success && res.data) {
        setSubmittedApp(res.data);
        setServerDraft(null);
        localStorage.removeItem(DRAFT_REF_STORAGE_KEY);
        localStorage.removeItem(LEGACY_PII_DRAFT_KEY);
        window.scrollTo({ top: 100, behavior: 'smooth' });
      }
    } catch (err: unknown) {
      const apiErr = err as Error & { fields?: Record<string, string | string[]> };
      let msg = apiErr?.message || 'Application submission failed. Please check required fields.';
      if (apiErr?.fields) {
        const fieldDetails = Object.entries(apiErr.fields)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v[0] : v}`)
          .join(' • ');
        msg = `${msg} (${fieldDetails})`;
      }
      setSubmissionError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const copyAppNumber = () => {
    if (!submittedApp) return;
    navigator.clipboard.writeText(submittedApp.applicationNumber);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleLookupStatus = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLookupError(null);
    setCorrectionMessage(null);
    setLookupLoading(true);
    try {
      const res = await api.admissions.lookupStatus({
        applicationNumber: lookupAppNo.trim(),
        trackingToken: lookupToken.trim(),
      });
      setLookupResult((res.data as AdmissionLookupResult) || null);
    } catch (err: unknown) {
      setLookupResult(null);
      setLookupError(err instanceof Error ? err.message : 'Unable to find matching application status.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handlePreviewSubmittedDoc = async (doc: LookupDocumentItem) => {
    if (!lookupResult) return;
    try {
      const res = await api.media.getAccessUrl(doc.mediaAssetId, {
        applicationNumber: lookupResult.applicationNumber,
        trackingToken: lookupToken.trim(),
      });
      if (res.data?.url) {
        window.open(res.data.url, '_blank', 'noreferrer');
      }
    } catch (err: unknown) {
      setLookupError(err instanceof Error ? err.message : 'Unable to open document preview.');
    }
  };

  const handleCorrectionUpload = async (e: React.ChangeEvent<HTMLInputElement>, docType: string) => {
    const file = e.target.files?.[0];
    if (!file || !lookupResult) return;
    setCorrectionUploadingType(docType);
    setLookupError(null);
    setCorrectionMessage(null);

    try {
      const signRes = await api.media.signUpload({
        purpose: 'admission_document',
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        bytes: file.size,
        documentType: docType,
        applicationNumber: lookupResult.applicationNumber,
        trackingToken: lookupToken.trim(),
      });
      if (!signRes.data) {
        throw new Error('Could not authorize replacement document upload.');
      }
      const { assetId, uploadUrl, uploadToken } = signRes.data;
      const uploadData = buildCloudinaryFormData(file, signRes.data);
      const upRes = await fetch(uploadUrl, { method: 'POST', body: uploadData });
      const json = await upRes.json();
      if (!json.secure_url || !json.public_id) {
        throw new Error(json.error?.message || 'Replacement upload failed');
      }

      await api.media.finalize({
        assetId,
        publicId: json.public_id,
        resourceType: json.resource_type || (file.type === 'application/pdf' ? 'raw' : 'image'),
        format: json.format || (file.type === 'application/pdf' ? 'pdf' : file.name.split('.').pop() || 'jpg'),
        bytes: Number(json.bytes || file.size),
        width: json.width,
        height: json.height,
        secureUrl: json.secure_url,
        cloudinaryAssetId: json.asset_id,
        providerVersion: json.version,
        uploadToken,
      });

      await api.admissions.resubmitCorrectionDocs({
        applicationNumber: lookupResult.applicationNumber,
        trackingToken: lookupToken.trim(),
        documents: [{ mediaAssetId: assetId, documentType: docType, uploadToken }],
      });

      setCorrectionMessage(`Uploaded corrected ${docType.replace('_', ' ')} successfully. Status updated for re-verification.`);
      await handleLookupStatus();
    } catch (err: unknown) {
      setLookupError(err instanceof Error ? err.message : 'Failed to upload corrected document.');
    } finally {
      setCorrectionUploadingType(null);
      e.target.value = '';
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      <Navbar />

      <main className="flex-1 py-10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Header */}
          <div className="text-center mb-8 space-y-2">
            <Badge variant="warning">
              Admissions Open ({serverDraft?.academicSession || formData.academicSession || siteConfig.academicSession})
            </Badge>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              Online Admission Application
            </h1>
            <p className="text-slate-600 text-xs sm:text-sm max-w-xl mx-auto">
              Classes 1 through 12 (U.P. Board). Complete the step-by-step registration below.
            </p>
            {serverDraft && !submittedApp && (
              <p className="text-[11px] font-mono text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-full px-3 py-0.5 inline-block">
                Draft Reference: <strong>{serverDraft.applicationNumber}</strong> ({serverDraft.academicSession})
              </p>
            )}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowLookup((v) => !v)}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 underline cursor-pointer"
              >
                {showLookup ? 'Hide Application Status Tracker' : 'Already applied? Track your application status'}
              </button>
            </div>
          </div>

          {showLookup && (
            <Card className="p-5 sm:p-6 bg-white border-indigo-200 max-w-2xl mx-auto mb-8 space-y-4">
              <h3 className="text-sm font-bold text-slate-900">Track Admission Application Status</h3>
              <form onSubmit={handleLookupStatus} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <Input
                  label="Application Number"
                  required
                  placeholder={`e.g. APP-${new Date().getFullYear()}-00001`}
                  value={lookupAppNo}
                  onChange={(e) => setLookupAppNo(e.target.value)}
                />
                <Input
                  label="Tracking Token"
                  required
                  placeholder="Issued on submission"
                  value={lookupToken}
                  onChange={(e) => setLookupToken(e.target.value)}
                />
                <Button type="submit" isLoading={lookupLoading} className="w-full sm:w-auto">
                  Check Status
                </Button>
              </form>
              {lookupError && <p className="text-xs text-rose-600 font-medium">{lookupError}</p>}
              {correctionMessage && <p className="text-xs text-emerald-700 font-semibold">{correctionMessage}</p>}
              {lookupResult && (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong className="text-slate-900">{lookupResult.applicationNumber}</strong> — {lookupResult.applyingForClass} ({lookupResult.studentFirstName} {lookupResult.studentLastName})
                      {lookupResult.adminRemarks && (
                        <p className="text-[11px] text-slate-600 mt-0.5">Desk Remarks: {lookupResult.adminRemarks}</p>
                      )}
                    </div>
                    <Badge variant={lookupResult.status === 'enrolled' ? 'success' : lookupResult.status === 'rejected' ? 'danger' : lookupResult.status === 'correction_requested' ? 'warning' : 'info'}>
                      {String(lookupResult.status).replace('_', ' ').toUpperCase()}
                    </Badge>
                  </div>

                  {lookupResult.documents && lookupResult.documents.length > 0 && (
                    <div className="space-y-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                        Submitted Verification Documents
                      </span>
                      <div className="grid grid-cols-1 gap-2">
                        {lookupResult.documents.map((doc) => {
                          const needsAttention = doc.verificationStatus === 'rejected' || doc.verificationStatus === 'correction_requested';
                          const allowReplace = ['received', 'under_review', 'correction_requested'].includes(lookupResult.status);
                          const uploadingCorrection = correctionUploadingType === doc.documentType;
                          return (
                            <div
                              key={doc.id}
                              className={`p-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                                needsAttention ? 'border-amber-300 bg-amber-50/50' : 'border-slate-200 bg-white'
                              }`}
                            >
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-2">
                                  <strong className="text-slate-900 capitalize">{doc.documentType.replace('_', ' ')}</strong>
                                  <span className="text-[10px] font-mono text-slate-500">v{doc.currentVersionNumber || 1}</span>
                                  <Badge variant={doc.verificationStatus === 'verified' ? 'success' : needsAttention ? 'danger' : 'warning'}>
                                    {doc.verificationStatus.replace('_', ' ')}
                                  </Badge>
                                </div>
                                <p className="text-[11px] text-slate-500">{doc.fileName}</p>
                                {(doc.reviewerRemarks || doc.remarks) && (
                                  <p className="text-[11px] text-rose-700 font-medium">
                                    Remarks: {doc.reviewerRemarks || doc.remarks}
                                  </p>
                                )}
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void handlePreviewSubmittedDoc(doc)}
                                  className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  Preview <ExternalLink className="w-3 h-3" />
                                </button>
                                {allowReplace && (
                                  <label className={`px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer ${uploadingCorrection ? 'opacity-50 pointer-events-none' : ''}`}>
                                    <RefreshCw className="w-3 h-3 text-indigo-600" />
                                    <span>{uploadingCorrection ? 'Uploading...' : 'Replace'}</span>
                                    <input
                                      type="file"
                                      accept="image/*,.pdf"
                                      onChange={(ev) => void handleCorrectionUpload(ev, doc.documentType)}
                                      className="sr-only"
                                      disabled={uploadingCorrection}
                                    />
                                  </label>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </Card>
          )}

          {submittedApp ? (
            /* ========================================================================= */
            /* 7. APPLICATION SUBMITTED SUCCESS SCREEN */
            /* ========================================================================= */
            <Card className="p-8 sm:p-12 text-center bg-white border-emerald-200 shadow-xl max-w-2xl mx-auto space-y-6">
              <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-inner">
                <CheckCircle2 className="w-10 h-10" />
              </div>
              <div className="space-y-2">
                <h2 className="text-2xl font-bold text-slate-900">Application Submitted Successfully!</h2>
                <p className="text-sm text-slate-600">
                  Thank you for applying to <strong>Samudri Devi Inter College, Usasa, Ballia</strong>. An acknowledgment has been generated.
                </p>
              </div>

              {/* Application Number Box */}
              <div className="p-6 rounded-2xl bg-indigo-50/60 border border-indigo-200/80 max-w-md mx-auto space-y-2">
                <span className="text-xs text-indigo-700 font-bold uppercase tracking-wider">Official Application Number</span>
                <div className="flex items-center justify-center gap-3">
                  <span className="text-2xl sm:text-3xl font-mono font-black text-indigo-700 tracking-wide">
                    {submittedApp.applicationNumber}
                  </span>
                  <button
                    onClick={copyAppNumber}
                    title="Copy Application Number"
                    className="p-2 rounded-xl bg-white border border-indigo-200 text-indigo-600 hover:bg-indigo-50 transition-colors shadow-sm cursor-pointer"
                  >
                    {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">Status: <strong className="text-amber-600">Pending Administrative Review</strong></p>
                {submittedApp.trackingToken && (
                  <div className="mt-3 pt-3 border-t border-indigo-200/70 text-left">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-800 block">
                      One-Time Status Tracking Token (Save Now)
                    </span>
                    <code className="block mt-1 px-2.5 py-1.5 rounded-lg bg-white border border-indigo-200 font-mono text-[11px] text-slate-800 break-all">
                      {submittedApp.trackingToken}
                    </code>
                  </div>
                )}
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 text-left space-y-2">
                <p className="font-semibold text-slate-800">Next Steps:</p>
                <ul className="list-disc pl-5 space-y-1 text-slate-600">
                  <li>Our admissions desk will verify your submitted documents within 2 business days.</li>
                  <li>You will receive an SMS and email notification regarding student interaction date.</li>
                  <li>Please retain application number <strong>{submittedApp.applicationNumber}</strong> for all communications.</li>
                </ul>
              </div>

              <div className="flex flex-col sm:flex-row justify-center gap-3 pt-2">
                <Button variant="outline" onClick={() => window.print()} className="gap-2">
                  <Printer className="w-4 h-4" /> Print Application Summary
                </Button>
                <Button onClick={() => { setSubmittedApp(null); setFormData(INITIAL_FORM_DATA); setCurrentStep(1); }}>
                  Submit Another Application
                </Button>
              </div>
            </Card>
          ) : (
            <div className="space-y-4 lg:space-y-0 lg:grid lg:grid-cols-12 lg:gap-8 items-start">
              {/* ========================================================================= */}
              {/* 1. MOBILE COMPACT STEPPER HEADER (< LG) */}
              {/* ========================================================================= */}
              <div className="block lg:hidden bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-black flex items-center justify-center shrink-0 shadow-xs">
                      {currentStep}
                    </span>
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {STEPS[currentStep - 1].name}
                    </span>
                  </div>
                  <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full shrink-0">
                    Step {currentStep} of 6 • {Math.round((currentStep / 6) * 100)}%
                  </span>
                </div>

                {/* Progress Track */}
                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mb-3">
                  <div
                    className="h-full bg-indigo-600 rounded-full transition-all duration-300"
                    style={{ width: `${(currentStep / 6) * 100}%` }}
                  ></div>
                </div>

                {/* Step Quick-Jump Chips */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {STEPS.map((s) => {
                    const isPassed = s.id < currentStep;
                    const isCurrent = s.id === currentStep;

                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          if (s.id < currentStep) setCurrentStep(s.id);
                        }}
                        disabled={s.id > currentStep}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold shrink-0 transition-all ${
                          isCurrent
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : isPassed
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80 cursor-pointer'
                            : 'bg-slate-100 text-slate-400 opacity-60 cursor-not-allowed'
                        }`}
                      >
                        {isPassed ? `✓ ${s.id}. ${s.name.split(' ')[0]}` : `${s.id}. ${s.name.split(' ')[0]}`}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* ========================================================================= */}
              {/* 2. DESKTOP STEP SIDEBAR (LG:BLOCK) */}
              {/* ========================================================================= */}
              <div className="hidden lg:block lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs sticky top-24">
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">Application Progress</h3>
                <div className="space-y-2">
                  {STEPS.map((s) => {
                    const isPassed = s.id < currentStep;
                    const isCurrent = s.id === currentStep;

                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          if (s.id < currentStep) setCurrentStep(s.id);
                        }}
                        disabled={s.id > currentStep}
                        className={`w-full flex items-center gap-3.5 p-3 rounded-xl text-left transition-all ${
                          isCurrent
                            ? 'bg-indigo-600 text-white font-semibold shadow-md shadow-indigo-600/20'
                            : isPassed
                            ? 'text-slate-700 hover:bg-slate-50 cursor-pointer font-medium'
                            : 'text-slate-400 cursor-not-allowed opacity-70'
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 transition-colors ${
                            isCurrent
                              ? 'bg-white text-indigo-600'
                              : isPassed
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          {isPassed ? <Check className="w-4 h-4" /> : s.id}
                        </div>
                        <div className="flex-1">
                          <p className="text-xs leading-tight">{s.name}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-6 pt-4 border-t border-slate-100 text-[11px] text-slate-400 flex items-center justify-between">
                  <span>Step {currentStep} of 6</span>
                  <span className="font-bold text-indigo-600">{Math.round((currentStep / 6) * 100)}% Completed</span>
                </div>
              </div>

              {/* ========================================================================= */}
              {/* 3. MAIN FORM STEP CONTAINER */}
              {/* ========================================================================= */}
              <div className="lg:col-span-8">
                <Card className="p-4 sm:p-6 md:p-8 bg-white border-slate-200 shadow-xs space-y-6">
                  {submissionError && (
                    <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-3 text-xs text-rose-700">
                      <AlertCircle className="w-5 h-5 shrink-0" />
                      <span>{submissionError}</span>
                    </div>
                  )}

                  {/* STEP 1: STUDENT DETAILS */}
                  {currentStep === 1 && (
                    <div className="space-y-5 animate-in fade-in duration-300">
                      <div className="border-b border-slate-100 pb-3">
                        <h2 className="text-lg font-bold text-slate-900">Step 1: Student Information</h2>
                        <p className="text-xs text-slate-500">Enter personal details of the applicant.</p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <Input
                            label="First Name"
                            required
                            placeholder="e.g. Aarav"
                            value={formData.studentFirstName}
                            onChange={(e) => setFormData({ ...formData, studentFirstName: e.target.value })}
                          />
                          {stepErrors.studentFirstName && <p className="text-[11px] text-rose-600 mt-1">{stepErrors.studentFirstName}</p>}
                        </div>
                        <Input
                          label="Middle Name"
                          placeholder="Optional"
                          value={formData.studentMiddleName}
                          onChange={(e) => setFormData({ ...formData, studentMiddleName: e.target.value })}
                        />
                        <div>
                          <Input
                            label="Last Name"
                            required
                            placeholder="e.g. Sharma"
                            value={formData.studentLastName}
                            onChange={(e) => setFormData({ ...formData, studentLastName: e.target.value })}
                          />
                          {stepErrors.studentLastName && <p className="text-[11px] text-rose-600 mt-1">{stepErrors.studentLastName}</p>}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <Input
                            label="Date of Birth"
                            type="date"
                            required
                            value={formData.dateOfBirth}
                            onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
                          />
                          {stepErrors.dateOfBirth && <p className="text-[11px] text-rose-600 mt-1">{stepErrors.dateOfBirth}</p>}
                        </div>
                        <Select
                          label="Gender"
                          required
                          value={formData.gender}
                          onChange={(e) => setFormData({ ...formData, gender: e.target.value as typeof INITIAL_FORM_DATA.gender })}
                          options={[
                            { value: 'male', label: 'Male' },
                            { value: 'female', label: 'Female' },
                            { value: 'other', label: 'Other' },
                          ]}
                        />
                        <Select
                          label="Blood Group"
                          value={formData.bloodGroup}
                          onChange={(e) => setFormData({ ...formData, bloodGroup: e.target.value })}
                          options={[
                            { value: 'A+', label: 'A+' },
                            { value: 'A-', label: 'A-' },
                            { value: 'B+', label: 'B+' },
                            { value: 'B-', label: 'B-' },
                            { value: 'O+', label: 'O+' },
                            { value: 'O-', label: 'O-' },
                            { value: 'AB+', label: 'AB+' },
                            { value: 'AB-', label: 'AB-' },
                          ]}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Select
                          label="Applying For Class"
                          required
                          value={formData.applyingForClass}
                          onChange={(e) => setFormData({ ...formData, applyingForClass: e.target.value as SchoolClass })}
                          options={SCHOOL_CLASSES.map((c) => ({ value: c, label: c }))}
                        />

                        {isSeniorClass ? (
                          <Select
                            label="Academic Stream (Classes 11–12)"
                            required
                            value={formData.stream}
                            onChange={(e) => setFormData({ ...formData, stream: e.target.value as AcademicStream })}
                            options={ACADEMIC_STREAMS.filter((s) => s !== 'General').map((s) => ({ value: s, label: s }))}
                          />
                        ) : siteConfig.availableAdmissionSessions && siteConfig.availableAdmissionSessions.length > 1 ? (
                          <Select
                            label="Academic Session"
                            required
                            value={formData.academicSession}
                            onChange={(e) => setFormData({ ...formData, academicSession: e.target.value })}
                            options={siteConfig.availableAdmissionSessions.map((s) => ({
                              value: s.name,
                              label: `${s.name}${s.isDefault ? ' (Current)' : s.status === 'draft' ? ' (Upcoming)' : ''}`,
                            }))}
                          />
                        ) : (
                          <Input
                            label="Academic Session"
                            disabled
                            value={formData.academicSession}
                            onChange={(e) => setFormData({ ...formData, academicSession: e.target.value })}
                          />
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Input
                          label="Aadhaar / National ID"
                          placeholder="12-digit Aadhaar Number (optional)"
                          maxLength={12}
                          value={formData.aadhaarNumber}
                          onChange={(e) => setFormData({ ...formData, aadhaarNumber: e.target.value })}
                        />
                        <Input
                          label="Nationality"
                          value={formData.nationality}
                          onChange={(e) => setFormData({ ...formData, nationality: e.target.value })}
                        />
                      </div>
                    </div>
                  )}

                  {/* STEP 2: PARENT / GUARDIAN DETAILS */}
                  {currentStep === 2 && (
                    <div className="space-y-5 animate-in fade-in duration-300">
                      <div className="border-b border-slate-100 pb-3">
                        <h2 className="text-lg font-bold text-slate-900">Step 2: Parent / Guardian Details</h2>
                        <p className="text-xs text-slate-500">Contact and identity details of parent or primary guardian.</p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <Input
                            label="Primary Parent / Guardian Name"
                            required
                            placeholder="Full name"
                            value={formData.parentName}
                            onChange={(e) => setFormData({ ...formData, parentName: e.target.value })}
                          />
                          {stepErrors.parentName && <p className="text-[11px] text-rose-600 mt-1">{stepErrors.parentName}</p>}
                        </div>
                        <Select
                          label="Relationship to Applicant"
                          required
                          value={formData.parentRelationship}
                          onChange={(e) => setFormData({ ...formData, parentRelationship: e.target.value })}
                          options={[
                            { value: 'Father', label: 'Father' },
                            { value: 'Mother', label: 'Mother' },
                            { value: 'Guardian', label: 'Guardian' },
                            { value: 'Other', label: 'Other' },
                          ]}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <Input
                            label="Primary Mobile Number"
                            required
                            maxLength={10}
                            placeholder="10-digit Indian Mobile"
                            value={formData.phone}
                            onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                          />
                          {stepErrors.phone && <p className="text-[11px] text-rose-600 mt-1">{stepErrors.phone}</p>}
                        </div>
                        <div>
                          <Input
                            label="Email Address (For Application Updates)"
                            type="email"
                            required
                            placeholder="parent@example.com"
                            value={formData.email}
                            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                          />
                          {stepErrors.email && <p className="text-[11px] text-rose-600 mt-1">{stepErrors.email}</p>}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Input
                          label="Father Name"
                          placeholder="Father's Full Name"
                          value={formData.fatherName}
                          onChange={(e) => setFormData({ ...formData, fatherName: e.target.value })}
                        />
                        <Input
                          label="Mother Name"
                          placeholder="Mother's Full Name"
                          value={formData.motherName}
                          onChange={(e) => setFormData({ ...formData, motherName: e.target.value })}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Input
                          label="Guardian Occupation"
                          placeholder="e.g. Government Service, Business, Doctor"
                          value={formData.guardianOccupation}
                          onChange={(e) => setFormData({ ...formData, guardianOccupation: e.target.value })}
                        />
                        <Input
                          label="Emergency Contact Number"
                          maxLength={10}
                          placeholder="Alternate phone number"
                          value={formData.emergencyContact}
                          onChange={(e) => setFormData({ ...formData, emergencyContact: e.target.value })}
                        />
                      </div>
                    </div>
                  )}

                  {/* STEP 3: RESIDENTIAL ADDRESS */}
                  {currentStep === 3 && (
                    <div className="space-y-5 animate-in fade-in duration-300">
                      <div className="border-b border-slate-100 pb-3">
                        <h2 className="text-lg font-bold text-slate-900">Step 3: Residential Address</h2>
                        <p className="text-xs text-slate-500">Provide official address for postal correspondence.</p>
                      </div>

                      <div>
                        <Input
                          label="Address Line 1"
                          required
                          placeholder="House / Flat No., Street, Colony"
                          value={formData.addressLine1}
                          onChange={(e) => setFormData({ ...formData, addressLine1: e.target.value })}
                        />
                        {stepErrors.addressLine1 && <p className="text-[11px] text-rose-600 mt-1">{stepErrors.addressLine1}</p>}
                      </div>

                      <Input
                        label="Address Line 2 (Optional)"
                        placeholder="Landmark, Area"
                        value={formData.addressLine2}
                        onChange={(e) => setFormData({ ...formData, addressLine2: e.target.value })}
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <Input
                            label="City"
                            required
                            value={formData.city}
                            onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                          />
                          {stepErrors.city && <p className="text-[11px] text-rose-600 mt-1">{stepErrors.city}</p>}
                        </div>
                        <div>
                          <Select
                            label="State"
                            required
                            value={formData.state}
                            onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                            options={INDIAN_STATES.map((st) => ({ value: st, label: st }))}
                          />
                          {stepErrors.state && <p className="text-[11px] text-rose-600 mt-1">{stepErrors.state}</p>}
                        </div>
                        <div>
                          <Input
                            label="PIN Code"
                            required
                            maxLength={6}
                            placeholder="6 digits"
                            value={formData.pincode}
                            onChange={(e) => setFormData({ ...formData, pincode: e.target.value })}
                          />
                          {stepErrors.pincode && <p className="text-[11px] text-rose-600 mt-1">{stepErrors.pincode}</p>}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* STEP 4: ACADEMIC HISTORY */}
                  {currentStep === 4 && (
                    <div className="space-y-5 animate-in fade-in duration-300">
                      <div className="border-b border-slate-100 pb-3">
                        <h2 className="text-lg font-bold text-slate-900">Step 4: Academic Details & Background</h2>
                        <p className="text-xs text-slate-500">Information about previous schooling (skip for Class 1 freshers).</p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Input
                          label="Previous School Attended"
                          placeholder="School name & branch"
                          value={formData.previousSchool}
                          onChange={(e) => setFormData({ ...formData, previousSchool: e.target.value })}
                        />
                        <Input
                          label="Previous Class Passed"
                          placeholder="e.g. Class 5"
                          value={formData.previousClass}
                          onChange={(e) => setFormData({ ...formData, previousClass: e.target.value })}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <Input
                          label="Marks / Grade (%)"
                          placeholder="e.g. 88.5%"
                          value={formData.previousClassMarks}
                          onChange={(e) => setFormData({ ...formData, previousClassMarks: e.target.value })}
                        />
                        <Input
                          label="Previous Board"
                          placeholder="e.g. U.P. Board, CBSE, ICSE"
                          value={formData.previousBoard}
                          onChange={(e) => setFormData({ ...formData, previousBoard: e.target.value })}
                        />
                        <Input
                          label="Transfer Certificate No."
                          placeholder="TC Number if issued"
                          value={formData.transferCertificateNumber}
                          onChange={(e) => setFormData({ ...formData, transferCertificateNumber: e.target.value })}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Special Remarks / Medical Notes (Optional)
                        </label>
                        <textarea
                          rows={3}
                          value={formData.notes}
                          onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                          placeholder="Any specific medical requirements, talents, or achievements..."
                          className="w-full text-xs border border-slate-200 rounded-xl p-3 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                        />
                      </div>
                    </div>
                  )}

                  {/* STEP 5: DOCUMENT UPLOADS */}
                  {currentStep === 5 && (
                    <div className="space-y-5 animate-in fade-in duration-300">
                      <div className="border-b border-slate-100 pb-3">
                        <h2 className="text-lg font-bold text-slate-900">Step 5: Document Uploads</h2>
                        <p className="text-xs text-slate-500">Upload documents (PDF, JPG, PNG under 5MB). Direct cloud storage.</p>
                      </div>

                      <div className="space-y-3">
                        {documentRequirements.map((doc) => {
                          const existing = (formData.documents as DraftDocumentItem[]).find(
                            (d) => d.documentType === doc.documentType
                          );
                          const uploading = isUploading === doc.documentType;
                          const uploadErr = uploadErrors[doc.documentType];
                          const validationErr = stepErrors[doc.documentType];

                          return (
                            <div
                              key={doc.documentType}
                              className={`p-4 rounded-xl border flex flex-col gap-2 transition-all ${
                                uploadErr || validationErr
                                  ? 'border-rose-300 bg-rose-50/40'
                                  : 'border-slate-200 bg-slate-50/60'
                              }`}
                            >
                              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                                <div className="flex items-center gap-3">
                                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${existing ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-500'}`}>
                                    <FileText className="w-5 h-5" />
                                  </div>
                                  <div>
                                    <p className="text-xs font-bold text-slate-800">
                                      {doc.displayLabel}{doc.isRequired ? ' *' : ''}
                                    </p>
                                    {existing ? (
                                      <p className="text-[11px] text-emerald-600 font-medium">Uploaded: {existing.fileName}</p>
                                    ) : (
                                      <p className="text-[11px] text-slate-400">
                                        {doc.description || 'Not uploaded yet'}
                                      </p>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 w-full sm:w-auto">
                                  {existing ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => void handlePreviewDraftDoc(existing)}
                                        className="text-xs text-indigo-600 hover:underline font-semibold px-2 py-1 cursor-pointer"
                                      >
                                        Preview
                                      </button>
                                      <label className={`relative inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
                                        <RefreshCw className="w-3 h-3 text-indigo-600" />
                                        <span>{uploading ? 'Replacing...' : 'Replace'}</span>
                                        <input
                                          type="file"
                                          accept="image/*,.pdf"
                                          onChange={(e) => handleFileUpload(e, doc.documentType)}
                                          className="sr-only"
                                          disabled={uploading}
                                        />
                                      </label>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveDoc(doc.documentType)}
                                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                                        title="Remove file"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </>
                                  ) : (
                                    <label className={`relative inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-sm cursor-pointer ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
                                      <UploadCloud className="w-4 h-4 text-indigo-600" />
                                      <span>{uploading ? 'Uploading...' : 'Choose File'}</span>
                                      <input
                                        type="file"
                                        accept="image/*,.pdf"
                                        onChange={(e) => handleFileUpload(e, doc.documentType)}
                                        className="sr-only"
                                        disabled={uploading}
                                      />
                                    </label>
                                  )}
                                </div>
                              </div>

                              {(uploadErr || validationErr) && (
                                <div className="flex items-center gap-1.5 text-xs text-rose-600 font-medium pt-1.5 border-t border-rose-200/60">
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>{uploadErr || validationErr}</span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* STEP 6: REVIEW & SUBMIT */}
                  {currentStep === 6 && (
                    <div className="space-y-6 animate-in fade-in duration-300">
                      <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
                        <div>
                          <h2 className="text-lg font-bold text-slate-900">Step 6: Review Application Summary</h2>
                          <p className="text-xs text-slate-500">Please verify all information before final submission.</p>
                        </div>
                      </div>

                      {/* Section 1 Review */}
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                        <div className="flex items-center justify-between border-b border-slate-200/60 pb-1.5">
                          <span className="font-bold text-slate-700 uppercase tracking-wider">1. Student Details</span>
                          <button onClick={() => setCurrentStep(1)} className="text-indigo-600 hover:underline flex items-center gap-1 font-semibold cursor-pointer">
                            <Edit3 className="w-3 h-3" /> Edit
                          </button>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-700">
                          <div><span className="text-slate-400 block">Name:</span> <strong>{formData.studentFirstName} {formData.studentLastName}</strong></div>
                          <div><span className="text-slate-400 block">DOB:</span> {formData.dateOfBirth}</div>
                          <div><span className="text-slate-400 block">Gender:</span> {formData.gender}</div>
                          <div><span className="text-slate-400 block">Class:</span> <strong className="text-indigo-600">{formData.applyingForClass} {isSeniorClass && formData.stream ? `(${formData.stream})` : ''}</strong></div>
                        </div>
                      </div>

                      {/* Section 2 Review */}
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                        <div className="flex items-center justify-between border-b border-slate-200/60 pb-1.5">
                          <span className="font-bold text-slate-700 uppercase tracking-wider">2. Parent & Contact</span>
                          <button onClick={() => setCurrentStep(2)} className="text-indigo-600 hover:underline flex items-center gap-1 font-semibold cursor-pointer">
                            <Edit3 className="w-3 h-3" /> Edit
                          </button>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-slate-700">
                          <div><span className="text-slate-400 block">Parent Name:</span> <strong>{formData.parentName} ({formData.parentRelationship})</strong></div>
                          <div><span className="text-slate-400 block">Mobile:</span> {formData.phone}</div>
                          <div><span className="text-slate-400 block">Email:</span> {formData.email}</div>
                        </div>
                      </div>

                      {/* Section 3 Review */}
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                        <div className="flex items-center justify-between border-b border-slate-200/60 pb-1.5">
                          <span className="font-bold text-slate-700 uppercase tracking-wider">3. Residential Address</span>
                          <button onClick={() => setCurrentStep(3)} className="text-indigo-600 hover:underline flex items-center gap-1 font-semibold cursor-pointer">
                            <Edit3 className="w-3 h-3" /> Edit
                          </button>
                        </div>
                        <p className="text-slate-700">
                          {formData.addressLine1}, {formData.addressLine2 ? `${formData.addressLine2}, ` : ''}{formData.city}, {formData.state} - {formData.pincode}
                        </p>
                      </div>

                      {/* Section 4 & 5 Review */}
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                        <div className="flex items-center justify-between border-b border-slate-200/60 pb-1.5">
                          <span className="font-bold text-slate-700 uppercase tracking-wider">4. Academic & Documents</span>
                          <button onClick={() => setCurrentStep(5)} className="text-indigo-600 hover:underline flex items-center gap-1 font-semibold cursor-pointer">
                            <Edit3 className="w-3 h-3" /> Edit
                          </button>
                        </div>
                        <p className="text-slate-700">
                          <strong>Previous School:</strong> {formData.previousSchool || 'N/A'} • <strong>Attached Documents:</strong> {formData.documents.length} files attached
                        </p>
                      </div>

                      <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-800">
                        ⚠️ <strong>Declaration:</strong> I hereby declare that all particulars stated above are true and complete to the best of my knowledge.
                      </div>
                    </div>
                  )}

                  {/* BOTTOM ACTION BUTTONS */}
                  <div className="pt-5 border-t border-slate-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3">
                    {currentStep > 1 ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleBack}
                        className="w-full sm:w-auto justify-center gap-2 h-11 sm:h-10 text-xs font-bold"
                      >
                        <ArrowLeft className="w-4 h-4" /> Previous Step
                      </Button>
                    ) : (
                      <div className="hidden sm:block" />
                    )}

                    {currentStep < 6 ? (
                      <Button
                        type="button"
                        onClick={handleNext}
                        className="w-full sm:w-auto justify-center gap-2 h-11 sm:h-10 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs"
                      >
                        Continue to Next Step <ArrowRight className="w-4 h-4" />
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        onClick={handleSubmitApplication}
                        isLoading={isSubmitting}
                        className="w-full sm:w-auto justify-center gap-2 h-11 sm:h-10 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs"
                      >
                        <CheckCircle2 className="w-4 h-4" /> Submit Admission Application
                      </Button>
                    )}
                  </div>
                </Card>
              </div>
            </div>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
