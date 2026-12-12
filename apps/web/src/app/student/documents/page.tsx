'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { useAuth } from '../../../hooks/useAuth';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import {
  FileText,
  ExternalLink,
  Download,
  AlertCircle,
  ArrowLeft,
  Users,
  ShieldCheck,
} from 'lucide-react';

interface StudentVaultItem {
  id: string;
  studentId: string;
  academicSessionId?: string | null;
  sessionName?: string | null;
  sourceApplicationNumber?: string | null;
  mediaAssetId: string;
  documentType: string;
  title: string;
  versionNumber: number;
  verificationStatus: string;
  createdAt: string;
  resourceType?: string;
  format?: string | null;
  bytes?: number | null;
  fileName?: string | null;
}

export default function StudentDocumentVaultPage() {
  const { user } = useAuth();
  const isParent = user?.role === 'parent' || user?.activeRole === 'guardian';
  const [children, setChildren] = useState<{ studentId: string; firstName: string; lastName: string; admissionNumber?: string }[]>([]);
  const [targetStudentId, setTargetStudentId] = useState('');
  const [documents, setDocuments] = useState<StudentVaultItem[]>([]);
  const [selectedSession, setSelectedSession] = useState('all');
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    async function init() {
      setIsLoading(true);
      try {
        const queryStudentId =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('studentId') || ''
            : '';

        if (isParent) {
          const res = await api.guardians.myChildren(controller.signal);
          const list = (res.data || []) as { studentId: string; firstName: string; lastName: string; admissionNumber?: string }[];
          setChildren(list);
          const resolved =
            (queryStudentId && list.find((c) => c.studentId === queryStudentId)?.studentId) ||
            list[0]?.studentId ||
            '';
          if (!resolved) {
            setErrorMsg('No linked child profile found.');
            setIsLoading(false);
            return;
          }
          setTargetStudentId(resolved);
        } else {
          const meRes = await api.auth.me(controller.signal);
          const resolved = meRes.data?.profile?.studentId || meRes.data?.user?.studentId || '';
          if (!resolved) {
            setErrorMsg('No linked student profile found.');
            setIsLoading(false);
            return;
          }
          setTargetStudentId(resolved);
        }
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to resolve student profile.');
          setIsLoading(false);
        }
      }
    }
    void init();
    return () => controller.abort();
  }, [user, isParent]);

  useEffect(() => {
    if (!targetStudentId) return;
    const controller = new AbortController();
    async function loadVault() {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.students.getDocuments(targetStudentId, undefined, controller.signal);
        setDocuments(Array.isArray(res.data) ? (res.data as StudentVaultItem[]) : []);
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load permanent student document vault.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void loadVault();
    return () => controller.abort();
  }, [targetStudentId]);

  const handleOpenDoc = async (doc: StudentVaultItem, download = false) => {
    try {
      const res = await api.media.getAccessUrl(doc.mediaAssetId, { download });
      if (res.data?.url) {
        window.open(res.data.url, '_blank', 'noreferrer');
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate temporary secure document link.');
    }
  };

  const sessionOptions = Array.from(
    new Set(documents.map((d) => d.sessionName || 'Permanent / General'))
  );
  const filteredDocs = documents.filter(
    (d) => selectedSession === 'all' || (d.sessionName || 'Permanent / General') === selectedSession
  );

  return (
    <PortalLayout
      role={isParent ? 'parent' : 'student'}
      title="Permanent Document Vault"
      subtitle="Verified admission records, academic certificates, report cards & permanent documents across sessions"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={isParent ? '/parent' : '/student'}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Dashboard
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {isParent && children.length > 0 && (
            <div className="flex items-center gap-2 text-xs text-slate-600 font-semibold">
              <Users className="w-4 h-4 text-indigo-600" />
              <select
                value={targetStudentId}
                onChange={(e) => setTargetStudentId(e.target.value)}
                aria-label="Select Child"
                className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-white text-slate-800"
              >
                {children.map((c) => (
                  <option key={c.studentId} value={c.studentId}>
                    {c.firstName} {c.lastName} ({c.admissionNumber || ''})
                  </option>
                ))}
              </select>
            </div>
          )}

          {sessionOptions.length > 0 && (
            <select
              value={selectedSession}
              onChange={(e) => setSelectedSession(e.target.value)}
              aria-label="Filter by Academic Session"
              className="text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-white text-slate-800"
            >
              <option value="all">All Academic Sessions</option>
              {sessionOptions.map((sess) => (
                <option key={sess} value={sess}>
                  {sess}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <Card className="p-6 bg-white border-slate-200 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-600" />
            <h2 className="text-base font-bold text-slate-900">
              Verified Student Records ({filteredDocs.length})
            </h2>
          </div>
          <span className="text-[11px] text-slate-400">Short-lived encrypted links</span>
        </div>

        {isLoading ? (
          <div className="py-12 text-center text-xs text-slate-400">Loading document vault...</div>
        ) : filteredDocs.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-400">
            No visible permanent documents found for this filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredDocs.map((doc) => (
              <div
                key={doc.id}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                    <strong className="text-xs text-slate-900 truncate">{doc.title}</strong>
                    <span className="text-[10px] font-mono bg-white border border-slate-200 px-1.5 py-0.5 rounded">
                      v{doc.versionNumber}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span>{doc.sessionName || 'Permanent'}</span>
                    {doc.sourceApplicationNumber && (
                      <span>• Ref {doc.sourceApplicationNumber}</span>
                    )}
                    <span>• {formatDate(doc.createdAt)}</span>
                  </div>
                  <Badge variant={doc.verificationStatus === 'verified' ? 'success' : 'warning'} className="text-[10px]">
                    {doc.verificationStatus}
                  </Badge>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleOpenDoc(doc, false)}
                    className="px-2.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100 inline-flex items-center gap-1 cursor-pointer"
                  >
                    View <ExternalLink className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenDoc(doc, true)}
                    className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                    title="Download Document"
                  >
                    <Download className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </PortalLayout>
  );
}
