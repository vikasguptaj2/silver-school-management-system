'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { useAuth } from '../../../hooks/useAuth';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { Bell, Calendar, Download, AlertCircle } from 'lucide-react';

interface StudentNoticeItem {
  id: string;
  title: string;
  content: string;
  category: string;
  isImportant?: boolean;
  publishDate: string;
  attachmentAssetId?: string | null;
  attachmentUrl?: string | null;
}

export default function StudentNoticesPage() {
  const { user } = useAuth();
  const isParent = user?.role === 'parent' || user?.activeRole === 'guardian';
  const [notices, setNotices] = useState<StudentNoticeItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadNotices() {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.notices.list(undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (res.data) setNotices(res.data as StudentNoticeItem[]);
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load circulars.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void loadNotices();
    return () => controller.abort();
  }, [user?.userId, user?.activeRole]);

  const handleOpenAttachment = async (notice: StudentNoticeItem) => {
    try {
      if (notice.attachmentAssetId) {
        const res = await api.media.getAccessUrl(notice.attachmentAssetId, { download: true });
        if (res.data?.url) {
          window.open(res.data.url, '_blank', 'noreferrer');
        }
      } else if (notice.attachmentUrl) {
        window.open(notice.attachmentUrl, '_blank', 'noreferrer');
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to open notice attachment.');
    }
  };

  return (
    <PortalLayout
      role={isParent ? 'parent' : 'student'}
      title={isParent ? 'Parent & Family Circulars' : 'Student Circulars & Notices'}
      subtitle="Academic Schedules, Examination Notifications & Activities"
    >
      <div className="space-y-4">
        {errorMsg && (
          <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {isLoading ? (
          <div className="py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading circulars...</p>
          </div>
        ) : notices.length === 0 ? (
          <Card className="p-12 text-center text-slate-500 bg-white">
            <Bell className="w-10 h-10 mx-auto text-slate-300 mb-2" />
            <h4 className="font-bold text-slate-700">No circulars posted</h4>
          </Card>
        ) : (
          notices.map((n) => (
            <Card key={n.id} className="p-6 bg-white border-slate-200 hover:border-indigo-200 transition-all space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Badge variant={n.isImportant ? 'danger' : 'info'}>{n.category}</Badge>
                  {n.isImportant && <Badge variant="warning">Urgent</Badge>}
                </div>
                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" /> {formatDate(n.publishDate)}
                </span>
              </div>
              <h4 className="font-bold text-base text-slate-900 leading-snug">{n.title}</h4>
              <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">{n.content}</p>

              {(n.attachmentAssetId || n.attachmentUrl) && (
                <div className="pt-3 border-t border-slate-100 flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleOpenAttachment(n)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:underline cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Open Attachment
                  </button>
                </div>
              )}
            </Card>
          ))
        )}
      </div>
    </PortalLayout>
  );
}
