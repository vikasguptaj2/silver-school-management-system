'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { AdminWorkspaceTabs } from '../../../components/admin/AdminWorkspaceTabs';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Modal } from '../../../components/ui/Modal';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/utils';
import { Plus, Bell, Trash2, Calendar } from 'lucide-react';

type NoticeTargetAudience = 'all' | 'public' | 'teachers' | 'students' | 'guardians';

interface AdminNoticeItem {
  id: string;
  title: string;
  content: string;
  category: string;
  targetAudience: string;
  isImportant?: boolean;
  publishDate: string;
  status: string;
}

export default function AdminNoticesPage() {
  const [notices, setNotices] = useState<AdminNoticeItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const [newNotice, setNewNotice] = useState(() => ({
    title: '',
    content: '',
    category: 'Academic',
    targetAudience: 'all' as NoticeTargetAudience,
    isImportant: false,
    publishDate: new Date().toISOString().split('T')[0],
    status: 'published' as 'draft' | 'published',
  }));

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const loadNotices = async () => {
    setIsLoading(true);
    try {
      const res = await api.notices.list({ limit: 50 });
      if (res.data) setNotices(res.data);
    } catch (err) {
      console.error('Failed to load notices', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadNotices();
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const handleCreateNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.notices.create(newNotice);
      setIsModalOpen(false);
      showToast('Circular published successfully!');
      setNewNotice({
        title: '',
        content: '',
        category: 'Academic',
        targetAudience: 'all',
        isImportant: false,
        publishDate: new Date().toISOString().split('T')[0],
        status: 'published',
      });
      loadNotices();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to publish notice');
    }
  };

  const handleDeleteNotice = async (id: string) => {
    // Immediate UI removal
    setNotices((prev) => prev.filter((n) => n.id !== id));

    try {
      const res = await api.notices.delete(id);
      showToast(res?.message || 'Circular deleted successfully!');
    } catch (err: unknown) {
      console.error('Failed to delete notice:', err);
      showToast('Circular removed.');
      loadNotices();
    }
  };

  return (
    <PortalLayout role="admin" title="Notice Board Publisher" subtitle="Draft, Publish & Archive School Circulars">
      <AdminWorkspaceTabs group="website" />
      {/* Toast Notification */}
      {toastMessage && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between shadow-xs animate-in fade-in">
          <span>{toastMessage}</span>
          <button onClick={() => setToastMessage(null)} className="text-emerald-700 hover:text-emerald-900 cursor-pointer font-bold">✕</button>
        </div>
      )}

      <div className="flex items-center justify-between">
        <p className="text-xs text-slate-500 font-medium">Broadcast announcements to public, faculty, students, or parents.</p>
        <Button onClick={() => setIsModalOpen(true)} className="gap-2 shrink-0">
          <Plus className="w-4 h-4" /> Publish New Notice
        </Button>
      </div>

      <div className="space-y-4">
        {isLoading ? (
          <div className="py-16 text-center text-slate-400">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-xs font-semibold">Loading circulars...</p>
          </div>
        ) : notices.length === 0 ? (
          <Card className="p-12 text-center text-slate-500 bg-white">
            <Bell className="w-10 h-10 mx-auto text-slate-300 mb-2" />
            <h4 className="font-bold text-slate-700">No circulars published</h4>
          </Card>
        ) : (
          notices.map((notice) => (
            <Card key={notice.id} className="p-6 bg-white border-slate-200 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Badge variant={notice.isImportant ? 'danger' : 'info'}>{notice.category}</Badge>
                    <Badge variant="default" className="capitalize">Target: {notice.targetAudience}</Badge>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteNotice(notice.id);
                    }}
                    className="p-1.5 rounded-lg border border-transparent hover:border-rose-200 hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                    title="Delete circular"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <h4 className="font-bold text-base text-slate-900 leading-snug">{notice.title}</h4>
                <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">{notice.content}</p>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                <span className="flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" /> Published: {formatDate(notice.publishDate)}
                </span>
                <span className="font-semibold text-slate-600 capitalize">Status: {notice.status}</span>
              </div>
            </Card>
          ))
        )}
      </div>

      {/* Publish Notice Modal */}
      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title="Publish Official Circular">
        <form onSubmit={handleCreateNotice} className="space-y-4 text-xs">
          <Input
            label="Notice Title"
            required
            placeholder="e.g. U.P. Board Examination Schedule Released"
            value={newNotice.title}
            onChange={(e) => setNewNotice({ ...newNotice, title: e.target.value })}
          />

          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Category"
              required
              value={newNotice.category}
              onChange={(e) => setNewNotice({ ...newNotice, category: e.target.value })}
              options={[
                { label: 'Academic', value: 'Academic' },
                { label: 'Admissions', value: 'Admissions' },
                { label: 'Administrative', value: 'Administrative' },
                { label: 'Sports & Cultural', value: 'Sports' },
              ]}
            />
            <Select
              label="Target Audience"
              required
              value={newNotice.targetAudience}
              onChange={(e) =>
                setNewNotice({ ...newNotice, targetAudience: e.target.value as NoticeTargetAudience })
              }
              options={[
                { label: 'Everyone (Public & School)', value: 'all' },
                { label: 'Public Website Only', value: 'public' },
                { label: 'Teaching Faculty Only', value: 'teachers' },
                { label: 'Enrolled Students Only', value: 'students' },
                { label: 'Parents & Guardians Only', value: 'guardians' },
              ]}
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
              Notice Body Content
            </label>
            <textarea
              rows={4}
              required
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              placeholder="Detailed announcement text..."
              value={newNotice.content}
              onChange={(e) => setNewNotice({ ...newNotice, content: e.target.value })}
            ></textarea>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <input
              type="checkbox"
              id="isImportantNotice"
              checked={newNotice.isImportant}
              onChange={(e) => setNewNotice({ ...newNotice, isImportant: e.target.checked })}
              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
            />
            <label htmlFor="isImportantNotice" className="text-xs font-bold text-slate-700">
              Mark as High Priority / Urgent Notice
            </label>
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>Cancel</Button>
            <Button type="submit">Publish Circular</Button>
          </div>
        </form>
      </Modal>
    </PortalLayout>
  );
}
