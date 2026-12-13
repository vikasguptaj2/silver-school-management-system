'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { AdminWorkspaceTabs } from '../../../components/admin/AdminWorkspaceTabs';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { Mail, Phone, AlertCircle } from 'lucide-react';

interface InquiryRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  subject: string;
  message: string;
  status: 'new' | 'in_progress' | 'resolved' | 'archived';
  created_at: string;
}

export default function AdminContactInboxPage() {
  const [inquiries, setInquiries] = useState<InquiryRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.contact.list();
      setInquiries((res.data || []) as InquiryRow[]);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load contact inquiries.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const handleStatusChange = async (id: string, status: InquiryRow['status']) => {
    try {
      await api.contact.updateStatus(id, status);
      setInquiries((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
    } catch {
      alert('Failed to update status.');
    }
  };

  return (
    <PortalLayout role="admin" title="Contact & Inquiry Inbox" subtitle="Website Messages Submitted Through Public Contact Form">
      <AdminWorkspaceTabs group="website" />
      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <Card className="p-0 overflow-hidden border-slate-200">
        <CardHeader className="px-6 py-4 border-b border-slate-100">
          <CardTitle className="text-sm font-bold text-slate-800">Submitted Website Inquiries</CardTitle>
        </CardHeader>

        {isLoading ? (
          <div className="py-12 text-center text-xs text-slate-400">Loading inquiries...</div>
        ) : inquiries.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">No contact inquiries submitted yet.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {inquiries.map((item) => (
              <div key={item.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <strong className="text-sm text-slate-900">{item.subject}</strong>
                    <Badge variant={item.status === 'resolved' ? 'success' : item.status === 'new' ? 'warning' : 'info'}>
                      {item.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-600">{item.message}</p>
                  <div className="flex flex-wrap gap-4 text-[11px] text-slate-500 pt-1">
                    <span className="font-semibold text-slate-700">{item.name}</span>
                    <span className="flex items-center gap-1"><Mail className="w-3 h-3" /> {item.email}</span>
                    {item.phone && <span className="flex items-center gap-1"><Phone className="w-3 h-3" /> {item.phone}</span>}
                    <span>{formatDate(item.created_at)}</span>
                  </div>
                </div>
                <div>
                  <select
                    value={item.status}
                    onChange={(e) => void handleStatusChange(item.id, e.target.value as InquiryRow['status'])}
                    className="text-xs font-semibold border border-slate-200 rounded-xl px-3 py-1.5 bg-white"
                  >
                    <option value="new">New</option>
                    <option value="in_progress">In Progress</option>
                    <option value="resolved">Resolved</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </PortalLayout>
  );
}
