'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { StatCard } from '../../../components/ui/StatCard';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Modal } from '../../../components/ui/Modal';
import { api } from '../../../lib/api';
import { formatCurrency, formatDate } from '../../../lib/utils';
import {
  CreditCard,
  CheckCircle,
  AlertCircle,
  Plus,
  Search,
  DollarSign,
  TrendingUp,
  Receipt,
  Eye,
  Layers,
  BarChart3,
  Calendar,
  RotateCcw,
  Check,
  Edit2,
} from 'lucide-react';
import {
  ACADEMIC_MONTHS,
  getAcademicMonthsForSession,
  getCalendarYearForAcademicMonth,
  formatAcademicMonth,
  cleanMonthName,
} from '@sdicusasa/shared';

export default function AdminFeesPage() {
  const [activeTab, setActiveTab] = useState<'monthly' | 'matrix' | 'tariffs' | 'classes'>('monthly');

  // Stats State (Live from DB)
  const [stats, setStats] = useState({
    academicSessionName: '2026-27',
    currentMonth: 'August',
    currentMonthLabel: 'August 2026',
    currentYear: 2026,
    expectedCollection: 0,
    totalPaid: 0,
    totalDue: 0,
    collectionRate: 0,
    paidCount: 0,
    dueCount: 0,
  });

  // Dynamic 12 Academic Months for Current Academic Session
  const sessionMonths = useMemo(() => {
    return getAcademicMonthsForSession(stats.academicSessionName);
  }, [stats.academicSessionName]);

  // Global Filter State (Initialized to resolved month with year)
  const [selectedMonth, setSelectedMonth] = useState('August 2026');
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Keep selectedMonth synchronized whenever academic session changes
  useEffect(() => {
    if (sessionMonths.length > 0) {
      const clean = cleanMonthName(selectedMonth);
      const matching = sessionMonths.find(
        (m) => m.label === selectedMonth || (clean && m.month === clean)
      );
      if (matching && matching.label !== selectedMonth) {
        setSelectedMonth(matching.label);
      } else if (!matching) {
        setSelectedMonth(sessionMonths[4]?.label || sessionMonths[0]?.label);
      }
    }
  }, [sessionMonths]);

  // Data States
  const [classesList, setClassesList] = useState<any[]>([]);
  const [monthlyFeesData, setMonthlyFeesData] = useState<{ items: any[]; total: number; page: number; limit: number }>({
    items: [],
    total: 0,
    page: 1,
    limit: 50,
  });
  const [matrixData, setMatrixData] = useState<any[]>([]);
  const [classSummary, setClassSummary] = useState<any[]>([]);
  const [structures, setStructures] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);

  // Loading States
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Dialog State: Mark Monthly Fee as Paid
  const [isMarkPaidModalOpen, setIsMarkPaidModalOpen] = useState(false);
  const [targetFeeItem, setTargetFeeItem] = useState<any | null>(null);
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentMode, setPaymentMode] = useState<'cash' | 'upi'>('cash');
  const [paymentRef, setPaymentRef] = useState('');
  const [paymentRemarks, setPaymentRemarks] = useState('');

  // Dialog State: View Paid Details / Reversal
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [detailFeeItem, setDetailFeeItem] = useState<any | null>(null);

  // Dialog State: Edit Class Fee Tariff
  const [isEditTariffModalOpen, setIsEditTariffModalOpen] = useState(false);
  const [editTariffItem, setEditTariffItem] = useState<any | null>(null);
  const [editTariffAmount, setEditTariffAmount] = useState('');
  const [editTariffDueDate, setEditTariffDueDate] = useState('');

  // Toast State
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  // 1. Load Initial Classes & Structures
  const loadMetadata = async () => {
    try {
      const [clsRes, catRes, structRes] = await Promise.all([
        api.classes.list(),
        api.fees.getCategories(),
        api.fees.getStructures(),
      ]);
      if (clsRes.data) setClassesList(clsRes.data);
      if (catRes.data) setCategories(catRes.data);
      if (structRes.data) setStructures(structRes.data);
    } catch (err) {
      console.error('Failed to load fee metadata', err);
    }
  };

  // 2. Load Stats
  const loadStats = async () => {
    try {
      const res = await api.fees.getStats(selectedMonth, selectedClass || undefined);
      if (res.data) setStats(res.data);
    } catch (err) {
      console.error('Failed to load fee stats', err);
    }
  };

  // 3. Load Main Working Data (Monthly Fees)
  const loadMonthlyFees = async () => {
    setIsLoading(true);
    try {
      const res = await api.fees.getMonthlyFees({
        month: selectedMonth,
        classId: selectedClass || undefined,
        status: selectedStatus !== 'all' ? (selectedStatus as any) : undefined,
        search: searchQuery.trim() || undefined,
        limit: 100,
      });
      if (res.data) setMonthlyFeesData(res.data);
    } catch (err) {
      console.error('Failed to load monthly fees', err);
    } finally {
      setIsLoading(false);
    }
  };

  // 4. Load Secondary Tabs Data on-demand
  const loadMatrixData = async () => {
    try {
      const res = await api.fees.getMonthlyMatrix({
        classId: selectedClass || undefined,
        search: searchQuery.trim() || undefined,
      });
      if (res.data) setMatrixData(res.data);
    } catch (err) {
      console.error('Failed to load matrix', err);
    }
  };

  const loadClassSummary = async () => {
    try {
      const res = await api.fees.getClassSummary(selectedMonth);
      if (res.data) setClassSummary(res.data);
    } catch (err) {
      console.error('Failed to load class summary', err);
    }
  };

  useEffect(() => {
    loadMetadata();
  }, []);

  useEffect(() => {
    loadStats();
    if (activeTab === 'monthly') loadMonthlyFees();
    if (activeTab === 'matrix') loadMatrixData();
    if (activeTab === 'classes') loadClassSummary();
  }, [selectedMonth, selectedClass, selectedStatus, searchQuery, activeTab]);

  // Action: Open Mark as Paid Dialog
  const handleOpenMarkPaid = (item: any) => {
    setTargetFeeItem(item);
    setPaymentDate(new Date().toISOString().split('T')[0]);
    setPaymentMode('cash');
    setPaymentRef('');
    setPaymentRemarks('');
    setIsMarkPaidModalOpen(true);
  };

  // Action: Submit Mark as Paid (Direct Admin Authority)
  const handleSubmitMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetFeeItem) return;

    setIsSubmitting(true);
    try {
      const res = await api.fees.markPaid({
        studentFeeId: targetFeeItem.id,
        paymentDate: paymentDate || new Date().toISOString().split('T')[0],
        paymentMode,
      });

      showToast(res?.message || 'Payment recorded successfully as Paid.');
      setIsMarkPaidModalOpen(false);
      // Immediately refresh stats and lists
      await Promise.all([loadStats(), loadMonthlyFees()]);
    } catch (err: any) {
      console.error('Mark paid failed:', err);
      alert(err?.message || 'Failed to mark fee as paid. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Action: Open Paid Detail Dialog
  const handleOpenDetail = (item: any) => {
    setDetailFeeItem(item);
    setIsDetailModalOpen(true);
  };

  // Action: Revert / Correct Payment
  const handleRevertPayment = async () => {
    if (!detailFeeItem) return;
    const reason = prompt('Please enter the reason for reverting this payment back to Due:');
    if (reason === null) return;

    setIsSubmitting(true);
    try {
      const res = await api.fees.revertPayment(detailFeeItem.id, reason);
      showToast(res.message || 'Payment reverted to Due.');
      setIsDetailModalOpen(false);
      loadStats();
      loadMonthlyFees();
    } catch (err: any) {
      alert(err?.message || 'Failed to revert payment');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Action: Edit Class Fee Tariff
  const handleOpenEditTariff = (st: any) => {
    setEditTariffItem(st);
    setEditTariffAmount(st.amount);
    setEditTariffDueDate(st.dueDate);
    setIsEditTariffModalOpen(true);
  };

  const handleSaveTariff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTariffItem) return;

    setIsSubmitting(true);
    try {
      await api.fees.updateStructure(editTariffItem.id, {
        amount: parseFloat(editTariffAmount),
        dueDate: editTariffDueDate,
      });
      showToast('Class fee tariff updated successfully.');
      setIsEditTariffModalOpen(false);
      loadMetadata();
    } catch (err: any) {
      alert(err?.message || 'Failed to update tariff');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PortalLayout
      role="admin"
      title="Fee Management & Monthly Accounts"
      subtitle="Samudri Devi Inter College — Direct Collection & Dues Tracking (Classes 1–12)"
    >
      {/* Toast Notification */}
      {toastMessage && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between shadow-xs animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{toastMessage}</span>
          </div>
          <button onClick={() => setToastMessage(null)} className="text-emerald-700 hover:text-emerald-900 cursor-pointer font-bold">✕</button>
        </div>
      )}

      {/* TOP CONTROLS & LIVE 4 METRIC CARDS */}
      <div className="space-y-4">
        {/* Academic Session & Month Filter Bar */}
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full lg:w-auto">
            {/* Session Indicator */}
            <div className="flex items-center gap-2 px-3 py-2 bg-indigo-50/80 border border-indigo-100/80 rounded-xl text-xs font-bold text-indigo-900 justify-center sm:justify-start">
              <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="truncate">Session: {stats.academicSessionName}</span>
            </div>

            {/* Month Selector */}
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 shadow-2xs cursor-pointer"
            >
              {sessionMonths.map((m) => (
                <option key={m.label} value={m.label}>
                  Month: {m.label}
                </option>
              ))}
            </select>

            {/* Class Selector */}
            <select
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 shadow-2xs cursor-pointer"
            >
              <option value="">All Classes (1 to 12)</option>
              {classesList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 self-start sm:self-auto">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            <span>Target: <strong className="text-slate-900">{stats.currentMonthLabel || selectedMonth} Monthly Dues</strong></span>
          </div>
        </div>

        {/* 4 Concise Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
          <StatCard
            title="Expected Collection"
            value={formatCurrency(stats.expectedCollection)}
            description={`${selectedMonth} Total Obligation`}
            icon={<DollarSign className="w-5 h-5" />}
            color="indigo"
          />
          <StatCard
            title="Total Fees Paid"
            value={formatCurrency(stats.totalPaid)}
            description={`${stats.paidCount} students cleared`}
            icon={<CheckCircle className="w-5 h-5" />}
            color="emerald"
          />
          <StatCard
            title="Total Outstanding Due"
            value={formatCurrency(stats.totalDue)}
            description={`${stats.dueCount} students pending`}
            icon={<AlertCircle className="w-5 h-5" />}
            color={stats.totalDue > 0 ? 'rose' : 'emerald'}
          />
          <StatCard
            title="Collection Rate"
            value={`${stats.collectionRate}%`}
            description="Monthly Collection Ratio"
            icon={<TrendingUp className="w-5 h-5" />}
            color="sky"
          />
        </div>
      </div>

      {/* MAIN SYSTEMATIC CONTAINER */}
      <Card className="p-0 border-slate-200 shadow-xs overflow-hidden">
        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-3 sm:px-6 pt-3 gap-2 sm:gap-6 overflow-x-auto no-scrollbar">
          <button
            onClick={() => setActiveTab('monthly')}
            className={`pb-3 px-1 text-xs font-bold transition-all cursor-pointer border-b-2 flex items-center gap-2 shrink-0 ${
              activeTab === 'monthly'
                ? 'border-indigo-600 text-indigo-700 font-extrabold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>Monthly Dues ({selectedMonth})</span>
          </button>

          <button
            onClick={() => setActiveTab('matrix')}
            className={`pb-3 px-1 text-xs font-bold transition-all cursor-pointer border-b-2 flex items-center gap-2 shrink-0 ${
              activeTab === 'matrix'
                ? 'border-indigo-600 text-indigo-700 font-extrabold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>12-Month Annual Matrix</span>
          </button>

          <button
            onClick={() => setActiveTab('tariffs')}
            className={`pb-3 px-1 text-xs font-bold transition-all cursor-pointer border-b-2 flex items-center gap-2 shrink-0 ${
              activeTab === 'tariffs'
                ? 'border-indigo-600 text-indigo-700 font-extrabold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>Class Fee Tariffs (1–12)</span>
          </button>

          <button
            onClick={() => setActiveTab('classes')}
            className={`pb-3 px-1 text-xs font-bold transition-all cursor-pointer border-b-2 flex items-center gap-2 shrink-0 ${
              activeTab === 'classes'
                ? 'border-indigo-600 text-indigo-700 font-extrabold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>Class Summary</span>
          </button>
        </div>

        {/* ========================================================================= */}
        {/* TAB 1: MONTHLY FEES (PRIMARY WORKING SCREEN) */}
        {/* ========================================================================= */}
        {activeTab === 'monthly' && (
          <div className="p-4 sm:p-6 space-y-4">
            {/* Filter Controls & Search */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
                <div className="w-full sm:w-64">
                  <Input
                    placeholder="Search student name or Adm No..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  className="w-full sm:w-auto px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 cursor-pointer"
                >
                  <option value="all">All Payment Statuses</option>
                  <option value="due">○ Due Only</option>
                  <option value="paid">✓ Paid Only</option>
                </select>
              </div>

              <div className="text-xs font-semibold text-slate-500 self-start sm:self-auto">
                Showing <span className="font-bold text-slate-900">{monthlyFeesData.items.length}</span> students for <span className="font-bold text-indigo-700">{selectedMonth}</span>
              </div>
            </div>

            {/* Main Monthly Fees Table */}
            {isLoading ? (
              <div className="py-16 text-center text-slate-400">
                <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                <p className="text-xs font-semibold">Loading fee records...</p>
              </div>
            ) : monthlyFeesData.items.length === 0 ? (
              <div className="py-16 text-center text-slate-500 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                <AlertCircle className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <h4 className="font-bold text-sm text-slate-800">No fee records found</h4>
                <p className="text-xs text-slate-400 mt-1">Try adjusting the month or class filters.</p>
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-slate-600 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200">
                    <tr>
                      <th className="py-3.5 px-4">Student</th>
                      <th className="py-3.5 px-4">Admission No</th>
                      <th className="py-3.5 px-4">Class</th>
                      <th className="py-3.5 px-4 text-right">Required Fee</th>
                      <th className="py-3.5 px-4">Payment Date</th>
                      <th className="py-3.5 px-4 text-center">Status</th>
                      <th className="py-3.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {monthlyFeesData.items.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/75 transition-colors">
                        <td className="py-3.5 px-4 font-bold text-slate-900">
                          {row.studentName}
                        </td>
                        <td className="py-3.5 px-4 font-mono font-bold text-indigo-600">
                          {row.admissionNumber}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-slate-700">
                          {row.className}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-900">
                          {formatCurrency(row.requiredFee)}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600">
                          {row.paymentDate ? formatDate(row.paymentDate) : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          {row.status === 'paid' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[10px]">
                              ✓ Paid
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[10px]">
                              ○ Due
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          {row.status === 'due' ? (
                            <Button
                              size="sm"
                              onClick={() => handleOpenMarkPaid(row)}
                              className="text-xs py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5 cursor-pointer shrink-0 shadow-2xs"
                            >
                              <Check className="w-3.5 h-3.5" /> Collect Fee
                            </Button>
                          ) : (
                            <div className="flex items-center justify-end">
                              <button
                                type="button"
                                onClick={() => handleOpenDetail(row)}
                                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 border border-slate-200 text-indigo-700 font-bold text-xs flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" /> Receipt
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 2: ANNUAL MATRIX (12 MONTHS PER STUDENT) */}
        {/* ========================================================================= */}
        {activeTab === 'matrix' && (
          <div className="p-6 space-y-4">
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 text-slate-600 font-bold uppercase tracking-wider text-[10px] sticky top-0">
                  <tr>
                    <th className="py-3 px-3.5 sticky left-0 bg-slate-100 z-10 min-w-[180px]">Student / Adm No</th>
                    <th className="py-3 px-3 text-center min-w-[70px]">Class</th>
                    {sessionMonths.map((m) => (
                      <th key={m.label} className="py-3 px-2 text-center min-w-[65px]" title={m.label}>
                        {m.month.slice(0, 3)}
                      </th>
                    ))}
                    <th className="py-3 px-3 text-right min-w-[85px]">Total Due</th>
                    <th className="py-3 px-3 text-right min-w-[85px]">Paid</th>
                    <th className="py-3 px-3 text-right min-w-[85px]">Outstanding</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matrixData.map((row) => (
                    <tr key={row.student.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-3.5 sticky left-0 bg-white hover:bg-slate-50 z-10 border-r border-slate-100">
                        <strong className="text-slate-900 block font-bold text-xs">
                          {row.student.firstName} {row.student.lastName}
                        </strong>
                        <span className="font-mono text-[10px] text-indigo-600 font-bold">
                          {row.student.admissionNumber}
                        </span>
                      </td>

                      <td className="py-3 px-3 text-center font-semibold text-slate-700">
                        {row.student.className}
                      </td>

                      {row.months.map((m: any, idx: number) => (
                        <td key={idx} className="py-2 px-1 text-center">
                          {m.status === 'paid' ? (
                            <span
                              title={`Paid: ${formatCurrency(m.requiredFee)} (Rec: ${m.receiptNumber || 'N/A'})`}
                              className="inline-block w-full py-1 text-[10px] font-bold rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700"
                            >
                              ✓ Paid
                            </span>
                          ) : (
                            <span
                              title={`Due: ${formatCurrency(m.requiredFee)}`}
                              className="inline-block w-full py-1 text-[10px] font-bold rounded-md bg-slate-50 border border-slate-200 text-slate-500"
                            >
                              ○ Due
                            </span>
                          )}
                        </td>
                      ))}

                      <td className="py-3 px-3 text-right font-mono font-bold text-slate-800">
                        {formatCurrency(row.totalDue)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-emerald-700">
                        {formatCurrency(row.totalPaid)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-rose-700">
                        {formatCurrency(row.outstanding)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 3: CLASS FEE TARIFFS */}
        {/* ========================================================================= */}
        {activeTab === 'tariffs' && (
          <div className="p-6 space-y-5">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Official Class Monthly Fee Tariffs (Classes 1 to 12)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Authoritative monthly tuition amounts applicable to students in each academic grade.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {structures.map((st) => (
                <Card key={st.id} className="p-5 border-slate-200 hover:shadow-md transition-shadow space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">{st.class?.name}</h4>
                      <p className="text-[11px] text-slate-500 font-semibold">{st.category?.name || 'Tuition Fee'}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleOpenEditTariff(st)}
                      className="text-xs py-1 px-2 gap-1"
                    >
                      <Edit2 className="w-3 h-3" /> Edit
                    </Button>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-baseline justify-between">
                    <span className="text-xs text-slate-500 font-medium">Monthly Fee:</span>
                    <span className="text-base font-black text-indigo-700 font-mono">
                      {formatCurrency(parseFloat(st.amount))}
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-400">
                    Standard Due Date: {formatDate(st.dueDate)} • Session: {st.academicSession?.name || stats.academicSessionName}
                  </p>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 5: CLASS COLLECTION SUMMARY */}
        {/* ========================================================================= */}
        {activeTab === 'classes' && (
          <div className="p-6 space-y-4">
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 text-slate-600 font-bold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="py-3.5 px-4">Academic Class</th>
                    <th className="py-3.5 px-4 text-right">Expected (₹)</th>
                    <th className="py-3.5 px-4 text-right">Collected (₹)</th>
                    <th className="py-3.5 px-4 text-right">Outstanding (₹)</th>
                    <th className="py-3.5 px-4 text-center">Paid Count</th>
                    <th className="py-3.5 px-4 text-center">Due Count</th>
                    <th className="py-3.5 px-4 text-right">Collection Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {classSummary.map((c) => (
                    <tr key={c.classId} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-4 font-bold text-slate-900">{c.className}</td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-900">
                        {formatCurrency(c.expected)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-emerald-700">
                        {formatCurrency(c.paid)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-rose-700">
                        {formatCurrency(c.due)}
                      </td>
                      <td className="py-3.5 px-4 text-center font-bold text-emerald-700">{c.paidCount}</td>
                      <td className="py-3.5 px-4 text-center font-bold text-rose-700">{c.dueCount}</td>
                      <td className="py-3.5 px-4 text-right font-bold text-indigo-700">{c.collectionRate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>

      {/* ========================================================================= */}
      {/* 1. MARK AS PAID CONFIRMATION DIALOG */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isMarkPaidModalOpen}
        onClose={() => setIsMarkPaidModalOpen(false)}
        title="Mark Monthly Fee as Paid"
        maxWidth="md"
      >
        {targetFeeItem && (
          <form onSubmit={handleSubmitMarkPaid} className="space-y-4 text-xs">
            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">Student:</span>
                <strong className="text-slate-900 font-bold">{targetFeeItem.studentName}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Admission No:</span>
                <span className="font-mono font-bold text-indigo-600">{targetFeeItem.admissionNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Class:</span>
                <span className="font-semibold text-slate-800">{targetFeeItem.className}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Month:</span>
                <strong className="text-slate-900 font-bold">{targetFeeItem.monthLabel || formatAcademicMonth(stats.academicSessionName, targetFeeItem.month)}</strong>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200">
                <span className="text-slate-500 font-bold">Required Monthly Fee:</span>
                <span className="font-mono font-black text-emerald-700 text-sm">{formatCurrency(targetFeeItem.requiredFee)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Payment Date</label>
                <Input
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                />
              </div>

              <Select
                label="Payment Method"
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as any)}
                options={[
                  { value: 'cash', label: 'Cash' },
                  { value: 'upi', label: 'UPI Scan' },
                ]}
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={() => setIsMarkPaidModalOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                isLoading={isSubmitting}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                Confirm Payment (Mark Paid)
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* ========================================================================= */}
      {/* 2. PAID PAYMENT DETAILS & REVERSAL DIALOG */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        title="Payment Confirmation Details"
        maxWidth="md"
      >
        {detailFeeItem && (
          <div className="space-y-4 text-xs">
            <div className="p-4 bg-emerald-50/60 rounded-2xl border border-emerald-100 space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">Student:</span>
                <strong className="text-slate-900 font-bold">{detailFeeItem.studentName}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Admission No:</span>
                <span className="font-mono font-bold text-indigo-600">{detailFeeItem.admissionNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Class:</span>
                <span className="font-semibold text-slate-800">{detailFeeItem.className}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Month:</span>
                <strong className="text-slate-900 font-bold">{detailFeeItem.monthLabel || formatAcademicMonth(stats.academicSessionName, detailFeeItem.month)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Amount Paid:</span>
                <span className="font-mono font-bold text-emerald-800">{formatCurrency(detailFeeItem.requiredFee)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Payment Date:</span>
                <span className="text-slate-700">{formatDate(detailFeeItem.paymentDate || new Date())}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Payment Method:</span>
                <span className="font-semibold uppercase text-slate-800">{detailFeeItem.paymentMode || 'CASH'}</span>
              </div>
              {detailFeeItem.receiptNumber && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Official Receipt No:</span>
                  <span className="font-mono font-bold text-indigo-700">{detailFeeItem.receiptNumber}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-emerald-200">
                <span className="text-slate-500">Recorded By:</span>
                <span className="font-semibold text-slate-800">{detailFeeItem.recordedBy}</span>
              </div>
            </div>

            <div className="flex justify-between items-center pt-2 border-t border-slate-100">
              <Button
                variant="outline"
                onClick={handleRevertPayment}
                disabled={isSubmitting}
                className="text-rose-600 hover:bg-rose-50 border-rose-200 text-xs gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Revert to Due
              </Button>
              <Button variant="outline" onClick={() => setIsDetailModalOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* ========================================================================= */}
      {/* 3. EDIT CLASS FEE TARIFF MODAL */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isEditTariffModalOpen}
        onClose={() => setIsEditTariffModalOpen(false)}
        title={`Edit Monthly Tariff — ${editTariffItem?.class?.name}`}
        maxWidth="sm"
      >
        {editTariffItem && (
          <form onSubmit={handleSaveTariff} className="space-y-4 text-xs">
            <Input
              label="Monthly Fee Amount (₹)"
              type="number"
              required
              value={editTariffAmount}
              onChange={(e) => setEditTariffAmount(e.target.value)}
              className="font-mono font-bold"
            />

            <Input
              label="Standard Due Date"
              type="date"
              required
              value={editTariffDueDate}
              onChange={(e) => setEditTariffDueDate(e.target.value)}
            />

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={() => setIsEditTariffModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={isSubmitting} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                Save Tariff
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </PortalLayout>
  );
}
