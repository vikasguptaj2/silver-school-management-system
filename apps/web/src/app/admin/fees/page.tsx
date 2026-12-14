'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card } from '../../../components/ui/Card';
import { StatCard } from '../../../components/ui/StatCard';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Modal } from '../../../components/ui/Modal';
import { OfficialReceiptModal, type OfficialReceiptData } from '../../../components/finance/OfficialReceiptModal';
import { SearchableStudentPicker, type PickedStudentOption } from '../../../components/admin/SearchableStudentPicker';
import { api } from '../../../lib/api';
import { formatCurrency, formatDate } from '../../../lib/utils';
import { useAcademicSession } from '../../../hooks/useAcademicSession';
import { useSiteConfig } from '../../../hooks/useSiteConfig';
import {
  CreditCard,
  CheckCircle,
  AlertCircle,
  Plus,
  DollarSign,
  TrendingUp,
  Receipt,
  Eye,
  Layers,
  Calendar,
  RotateCcw,
  Check,
  Edit2,
  Wallet,
  ArrowRight,
  Printer,
  RefreshCw,
  Clock,
} from 'lucide-react';
import {
  getAcademicMonthsForSession,
  getDefaultAcademicMonth,
  formatAcademicMonth,
  parseAcademicSession,
  cleanMonthName,
} from '@sdicusasa/shared';

interface ClassOption {
  id: string;
  offeringId?: string | null;
  name: string;
  displayName?: string;
  stream?: string;
}

interface MonthlyFeeItem {
  id: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  className: string;
  requiredFee: number;
  balancePaise?: number;
  amountPaise?: number;
  discountPaise?: number;
  paidPaise?: number;
  paymentDate?: string | null;
  status: string;
  monthLabel?: string;
  month?: string;
  latestPaymentId?: string;
  receiptNumber?: string;
  paymentMode?: string;
  recordedBy?: string;
}

interface StudentStatementCharge {
  id: string;
  academic_session_id: string;
  session_name: string;
  category_name: string;
  period_key: string;
  month_label?: string | null;
  description_snapshot: string;
  amountPaise: number;
  discountPaise: number;
  paidPaise: number;
  balancePaise: number;
  status: string;
  due_date: string;
}

interface StudentStatementData {
  studentId: string;
  summary: {
    totalDuePaise: number;
    totalPaidPaise: number;
    totalOutstandingPaise: number;
  };
  charges: StudentStatementCharge[];
  payments: {
    id: string;
    method: string;
    amountPaise: number;
    status: string;
    collection_date: string;
    receipt_number?: string | null;
  }[];
}

interface ClassSummaryRow {
  classId: string;
  classOfferingId?: string;
  className: string;
  expected: number;
  paid: number;
  due: number;
  paidCount: number;
  dueCount: number;
  collectionRate: number;
}

interface FeeStructureItem {
  id: string;
  amount: string;
  amountPaise?: number;
  dueDate: string;
  class?: { name?: string };
  category?: { name?: string };
  academicSession?: { name?: string };
}

interface CashClosingItem {
  id: string;
  closingDate: string;
  systemCashPaise: number;
  declaredCashPaise: number;
  variancePaise: number;
  notes?: string | null;
}

interface CashClosingData {
  targetDate?: string;
  cashCollectedPaise?: number;
  cashRefundedPaise?: number;
  liveSystemCashPaise?: number;
  closings?: CashClosingItem[];
}

interface ReconciliationExceptionItem {
  id: string;
  environment?: string;
  providerPaymentId: string;
  providerOrderId?: string | null;
  expectedAmountPaise?: number | null;
  capturedAmountPaise?: number | null;
  issueType: string;
  state: string;
  resolutionNote?: string | null;
  createdAt: string;
}

interface ReconciliationIntentItem {
  id: string;
  studentId: string;
  admissionNumber: string;
  studentName: string;
  amountPaise: number;
  environment?: string;
  status: string;
  providerOrderId?: string | null;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
  createdAt: string;
}

interface ReconciliationRefundItem {
  id: string;
  paymentId: string;
  method: string;
  environment?: string;
  amountPaise: number;
  status: string;
  providerRefundId?: string | null;
  providerPaymentId?: string | null;
  providerStatus?: string | null;
  failureReason?: string | null;
  reason: string;
  studentName: string;
  admissionNumber: string;
  receiptNumber?: string | null;
  requestedAt: string;
}

interface ReconciliationPaymentItem {
  id: string;
  receiptNumber?: string | null;
  studentName: string;
  admissionNumber: string;
  method: string;
  environment?: string;
  amountPaise: number;
  gatewayFeePaise?: number;
  gatewayTaxPaise?: number;
  estimatedNetProceedsPaise?: number | null;
  netSettlementPaise?: number | null;
  providerPaymentId?: string | null;
  utrNumber?: string | null;
  status: string;
  collectionDate: string;
}

interface ReconciliationData {
  reconciliations?: ReconciliationExceptionItem[];
  pendingIntents?: ReconciliationIntentItem[];
  recentPayments?: ReconciliationPaymentItem[];
  refunds?: ReconciliationRefundItem[];
  upiSummary?: {
    grossPaise: number;
    gatewayFeePaise: number;
    gatewayTaxPaise: number;
    estimatedNetProceedsBeforeRefundsPaise?: number;
    estimatedNetProceedsAfterRefundsPaise?: number;
    estimatedNetProceedsPaise?: number;
    netSettlementPaise: number;
    isProviderBankSettlementVerified?: boolean;
    count: number;
    refundedConfirmedPaise: number;
    refundedPendingPaise: number;
  };
}

function getTodayIstDate(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

export default function AdminFeesPage() {
  const siteConfig = useSiteConfig();
  const { sessions, selectedSessionId, selectedSession, isReadOnlySession } = useAcademicSession();
  const [activeTab, setActiveTab] = useState<'collect' | 'dues' | 'tariffs' | 'receipts' | 'closing' | 'reconciliation'>('dues');
  const [onlinePaymentActivated, setOnlinePaymentActivated] = useState(false);
  const [razorpayConfigured, setRazorpayConfigured] = useState(false);
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null);

  const initialSessionInfo = useMemo(
    () => parseAcademicSession(selectedSession),
    [selectedSession]
  );
  const initialDefaultMonth = useMemo(() => getDefaultAcademicMonth(initialSessionInfo), [initialSessionInfo]);

  // Stats State (Live from DB)
  const [stats, setStats] = useState({
    academicSessionName: initialSessionInfo.sessionName,
    currentMonth: initialDefaultMonth.month,
    currentMonthLabel: initialDefaultMonth.label,
    currentYear: initialDefaultMonth.year,
    expectedCollection: 0,
    totalPaid: 0,
    totalDue: 0,
    collectionRate: 0,
    paidCount: 0,
    dueCount: 0,
  });

  // Dynamic 12 Academic Months for Selected Academic Session
  const sessionMonths = useMemo(() => {
    return getAcademicMonthsForSession(selectedSession?.name || stats.academicSessionName);
  }, [selectedSession?.name, stats.academicSessionName]);

  // Global Filter State ('all' shows complete session obligations across months by default)
  const [selectedMonth, setSelectedMonth] = useState('all');
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Keep selectedMonth derived whenever academic session changes
  const effectiveMonth = useMemo(() => {
    if (selectedMonth === 'all') return 'all';
    if (sessionMonths.length === 0) return selectedMonth;
    const clean = cleanMonthName(selectedMonth);
    const matching = sessionMonths.find(
      (m) => m.label === selectedMonth || (clean && m.month === clean)
    );
    if (matching) return matching.label;
    return 'all';
  }, [sessionMonths, selectedMonth]);

  // Data States
  const [classesList, setClassesList] = useState<ClassOption[]>([]);
  const [monthlyFeesData, setMonthlyFeesData] = useState<{ items: MonthlyFeeItem[]; total: number; page: number; limit: number }>({
    items: [],
    total: 0,
    page: 1,
    limit: 50,
  });
  const [receiptsData, setReceiptsData] = useState<MonthlyFeeItem[]>([]);
  const [classSummary, setClassSummary] = useState<ClassSummaryRow[]>([]);
  const [structures, setStructures] = useState<FeeStructureItem[]>([]);

  // Counter Collect Fees Tab State
  const [counterStudentId, setCounterStudentId] = useState('');
  const [counterStudentInfo, setCounterStudentInfo] = useState<PickedStudentOption | null>(null);
  const [counterStatement, setCounterStatement] = useState<StudentStatementData | null>(null);
  const [counterLoadingStatement, setCounterLoadingStatement] = useState(false);
  const [selectedChargeIds, setSelectedChargeIds] = useState<string[]>([]);
  const [counterCollectionDate, setCounterCollectionDate] = useState(getTodayIstDate);
  const [counterRemarks, setCounterRemarks] = useState('');

  // Loading States
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Dialog State: Mark Monthly Fee as Paid / Counter Cash
  const [isMarkPaidModalOpen, setIsMarkPaidModalOpen] = useState(false);
  const [targetFeeItem, setTargetFeeItem] = useState<MonthlyFeeItem | null>(null);
  const [paymentDate, setPaymentDate] = useState(getTodayIstDate);
  const [paymentAmountRupees, setPaymentAmountRupees] = useState('');
  const [paymentMode, setPaymentMode] = useState<'cash'>('cash');
  const [paymentRemarks, setPaymentRemarks] = useState('');

  // Dialog State: View Paid Details / Non-Destructive Reversal
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [detailFeeItem, setDetailFeeItem] = useState<MonthlyFeeItem | null>(null);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<OfficialReceiptData | null>(null);

  const handleOpenOfficialReceipt = async (lookupId: string) => {
    setIsReceiptOpen(true);
    setReceiptLoading(true);
    setReceiptError(null);
    setActiveReceipt(null);
    try {
      const res = await api.receipts.get(lookupId);
      setActiveReceipt(res.data as OfficialReceiptData);
    } catch (err: unknown) {
      setReceiptError(err instanceof Error ? err.message : 'Unable to load official receipt.');
    } finally {
      setReceiptLoading(false);
    }
  };

  // Dialog State: Edit Class Fee Tariff
  const [isEditTariffModalOpen, setIsEditTariffModalOpen] = useState(false);
  const [editTariffItem, setEditTariffItem] = useState<FeeStructureItem | null>(null);
  const [editTariffAmount, setEditTariffAmount] = useState('');
  const [editTariffDueDate, setEditTariffDueDate] = useState('');

  // Dialog State: Generate Monthly Charges & Adjustment
  const [isGenerateModalOpen, setIsGenerateModalOpen] = useState(false);
  const [genForm, setGenForm] = useState({ academicSessionId: '', periodKey: '', monthLabel: '', dueDate: '' });
  const [adjustItem, setAdjustItem] = useState<MonthlyFeeItem | null>(null);
  const [adjustForm, setAdjustForm] = useState({ adjustmentType: 'discount' as 'discount' | 'waiver' | 'late_fee', amountRupees: '', reason: '' });

  // Cash Closing & Reconciliation State
  const [closingData, setClosingData] = useState<CashClosingData | null>(null);
  const [closingDeclaredRupees, setClosingDeclaredRupees] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const [reconData, setReconData] = useState<ReconciliationData | null>(null);

  // Toast State
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const selectedClassObj = useMemo(
    () => classesList.find((c) => (c.offeringId || c.id) === selectedClass || c.id === selectedClass),
    [classesList, selectedClass]
  );
  const selectedClassOfferingFilter = selectedClassObj?.offeringId || undefined;
  const selectedClassIdFilter =
    selectedClassObj && !selectedClassObj.offeringId ? selectedClassObj.id : undefined;

  useEffect(() => {
    if (!selectedSessionId) return;
    const timer = setTimeout(() => {
      setGenForm((prev) => (prev.academicSessionId === selectedSessionId ? prev : { ...prev, academicSessionId: selectedSessionId }));
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedSessionId]);

  // 1. Load Initial Classes & Structures for active/selected session
  const loadMetadata = useCallback(async () => {
    try {
      const [clsRes, structRes] = await Promise.all([
        api.classes.list(selectedSessionId || undefined),
        api.fees.getStructures(selectedSessionId || undefined),
      ]);
      if (clsRes.data) setClassesList(clsRes.data);
      if (structRes.data) setStructures(structRes.data);
    } catch (err) {
      console.error('Failed to load fee metadata', err);
    }
  }, [selectedSessionId]);

  const loadClosing = useCallback(async () => {
    try {
      const res = await api.fees.getCashClosings();
      if (res.data) {
        setClosingData(res.data);
        setClosingDeclaredRupees(String((res.data.liveSystemCashPaise || 0) / 100));
      }
    } catch (err) {
      console.error('Failed to load cash closings', err);
    }
  }, []);

  const loadReconciliation = useCallback(async () => {
    try {
      const res = await api.fees.getReconciliations();
      if (res.data) setReconData(res.data);
    } catch (err) {
      console.error('Failed to load reconciliations', err);
    }
  }, []);

  // 2. Load Stats
  const loadStats = useCallback(async () => {
    try {
      const res = await api.fees.getStats({
        academicSessionId: selectedSessionId || undefined,
        month: effectiveMonth !== 'all' ? effectiveMonth : undefined,
        classId: selectedClassIdFilter,
        classOfferingId: selectedClassOfferingFilter,
      });
      if (res.data) setStats(res.data);
    } catch (err) {
      console.error('Failed to load fee stats', err);
    }
  }, [selectedSessionId, effectiveMonth, selectedClassIdFilter, selectedClassOfferingFilter]);

  // 3. Load Main Working Data (Monthly Fees)
  const loadMonthlyFees = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await api.fees.getMonthlyFees({
        academicSessionId: selectedSessionId || undefined,
        month: effectiveMonth !== 'all' ? effectiveMonth : undefined,
        classId: selectedClassIdFilter,
        classOfferingId: selectedClassOfferingFilter,
        status: selectedStatus !== 'all' ? selectedStatus : undefined,
        search: searchQuery.trim() || undefined,
        limit: 100,
      });
      if (res.data) setMonthlyFeesData(res.data);
    } catch (err) {
      console.error('Failed to load monthly fees', err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedSessionId, effectiveMonth, selectedClassIdFilter, selectedClassOfferingFilter, selectedStatus, searchQuery]);

  // 4. Load Secondary Tabs Data on-demand
  const loadReceiptsData = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await api.fees.getMonthlyFees({
        academicSessionId: selectedSessionId || undefined,
        month: effectiveMonth !== 'all' ? effectiveMonth : undefined,
        classId: selectedClassIdFilter,
        classOfferingId: selectedClassOfferingFilter,
        status: 'paid',
        search: searchQuery.trim() || undefined,
        limit: 100,
      });
      if (res.data) setReceiptsData(res.data.items || []);
    } catch (err) {
      console.error('Failed to load fee receipts', err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedSessionId, effectiveMonth, selectedClassIdFilter, selectedClassOfferingFilter, searchQuery]);

  const loadCounterStatement = useCallback(async (studentId: string) => {
    if (!studentId) {
      setCounterStatement(null);
      setSelectedChargeIds([]);
      return;
    }
    setCounterLoadingStatement(true);
    try {
      const res = await api.fees.getStudentStatement(studentId, selectedSessionId || undefined);
      const data = res.data as StudentStatementData | undefined;
      setCounterStatement(data || null);
      const pending = (data?.charges || []).filter((c) => c.balancePaise > 0).map((c) => c.id);
      setSelectedChargeIds(pending);
    } catch (err) {
      console.error('Failed to load student statement', err);
      setCounterStatement(null);
    } finally {
      setCounterLoadingStatement(false);
    }
  }, [selectedSessionId]);

  const loadClassSummary = useCallback(async () => {
    try {
      const res = await api.fees.getClassSummary({
        academicSessionId: selectedSessionId || undefined,
        month: effectiveMonth !== 'all' ? effectiveMonth : undefined,
      });
      if (res.data) setClassSummary(res.data);
    } catch (err) {
      console.error('Failed to load class summary', err);
    }
  }, [selectedSessionId, effectiveMonth]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const paramTab = sp.get('tab');
    const paramStudentId = sp.get('studentId');
    const validTabs = new Set(['collect', 'dues', 'tariffs', 'receipts', 'closing', 'reconciliation']);
    let aborted = false;

    const timer = setTimeout(() => {
      if (paramStudentId) {
        setCounterStudentId(paramStudentId);
        setActiveTab(
          paramTab && validTabs.has(paramTab)
            ? (paramTab as 'collect' | 'dues' | 'tariffs' | 'receipts' | 'closing' | 'reconciliation')
            : 'collect'
        );
        api.students
          .getHistory(paramStudentId)
          .then((res) => {
            if (aborted || !res.data?.student) return;
            const stu = res.data.student as {
              id: string;
              admissionNumber?: string;
              firstName?: string;
              lastName?: string;
            };
            const enr = (res.data.enrollments?.[0] || null) as {
              className?: string;
              sectionName?: string;
            } | null;
            setCounterStudentInfo({
              id: stu.id,
              admissionNumber: stu.admissionNumber || '',
              firstName: stu.firstName || '',
              lastName: stu.lastName || '',
              class: enr?.className
                ? { name: enr.sectionName ? `${enr.className} - ${enr.sectionName}` : enr.className }
                : null,
            });
          })
          .catch(() => undefined);
      } else if (paramTab && validTabs.has(paramTab)) {
        setActiveTab(paramTab as 'collect' | 'dues' | 'tariffs' | 'receipts' | 'closing' | 'reconciliation');
      }
    }, 0);

    return () => {
      aborted = true;
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/health', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (body?.data?.integrations?.onlinePaymentActivated === true) {
          setOnlinePaymentActivated(true);
        }
        if (body?.data?.integrations?.razorpayConfigured === true) {
          setRazorpayConfigured(true);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadMetadata();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadMetadata]);

  useEffect(() => {
    if (!counterStudentId) return;
    const timer = setTimeout(() => {
      void loadCounterStatement(counterStudentId);
    }, 0);
    return () => clearTimeout(timer);
  }, [counterStudentId, loadCounterStatement]);

  const showOnlineReconciliationTab =
    onlinePaymentActivated ||
    razorpayConfigured ||
    Boolean((reconData?.reconciliations?.length ?? 0) > 0 || (reconData?.refunds?.length ?? 0) > 0 || (reconData?.upiSummary?.count ?? 0) > 0);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadStats();
      if (activeTab === 'dues') void loadMonthlyFees();
      if (activeTab === 'receipts') void loadReceiptsData();
      if (activeTab === 'closing') {
        void loadClosing();
        void loadClassSummary();
      }
      if (activeTab === 'reconciliation' || onlinePaymentActivated || razorpayConfigured) {
        void loadReconciliation();
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [
    activeTab,
    onlinePaymentActivated,
    razorpayConfigured,
    loadStats,
    loadMonthlyFees,
    loadReceiptsData,
    loadClassSummary,
    loadClosing,
    loadReconciliation,
  ]);

  // Action: Open Counter Cash Collection Dialog
  const handleOpenMarkPaid = (item: MonthlyFeeItem) => {
    const remainingPaise =
      item.balancePaise ??
      Math.max(0, (item.amountPaise || 0) - (item.discountPaise || 0) - (item.paidPaise || 0));
    setTargetFeeItem(item);
    setPaymentDate(getTodayIstDate());
    setPaymentAmountRupees((remainingPaise / 100).toFixed(2));
    setPaymentMode('cash');
    setPaymentRemarks('');
    setIsMarkPaidModalOpen(true);
  };

  // Action: Submit Counter Cash Payment (Integer Paise + Idempotency-Key)
  const handleSubmitMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetFeeItem) return;

    const amountPaise = Math.round(Number(paymentAmountRupees) * 100);
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
      alert('Enter a valid positive INR collection amount.');
      return;
    }

    setIsSubmitting(true);
    try {
      const idempotencyKey = `cash-${targetFeeItem.id}-${amountPaise}-${Date.now()}`;
      const res = await api.fees.markPaid(
        {
          studentId: targetFeeItem.studentId,
          studentFeeId: targetFeeItem.id,
          amountPaise,
          paymentDate: paymentDate || getTodayIstDate(),
          remarks: paymentRemarks.trim() || undefined,
        },
        idempotencyKey
      );

      showToast(
        res.data?.receiptNumber
          ? `Cash payment posted cleanly! Official Receipt: ${res.data.receiptNumber}`
          : 'Cash payment recorded successfully.'
      );
      setIsMarkPaidModalOpen(false);
      await Promise.all([loadStats(), loadMonthlyFees()]);
    } catch (err: unknown) {
      console.error('Cash payment failed:', err);
      alert(err instanceof Error ? err.message : 'Failed to record cash payment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Action: Open Paid Detail Dialog
  const handleOpenDetail = (item: MonthlyFeeItem) => {
    setDetailFeeItem(item);
    setIsDetailModalOpen(true);
  };

  // Action: Non-Destructive Refund / Payment Reversal (PAY-13)
  const formatRefundFeedback = (resData: { status?: string; paymentStatus?: string; providerRefundId?: string | null }) => {
    if (resData?.status === 'pending') {
      return `UPI refund initiated with Razorpay (${resData.providerRefundId || 'pending'}). Fee balance reverses only once bank settlement confirms.`;
    }
    if (resData?.status === 'uncertain') {
      return 'UPI refund outcome is uncertain after gateway timeout. Use Refresh Status before retrying.';
    }
    return `Refund/reversal confirmed (${resData?.paymentStatus || 'confirmed'}).`;
  };

  const handleRevertPayment = async () => {
    if (!detailFeeItem) return;
    if (!detailFeeItem.latestPaymentId) {
      alert('No posted payment found to reverse on this fee item.');
      return;
    }
    const reason = prompt('Mandatory reason for financial reversal/refund (minimum 5 characters):');
    if (!reason || reason.trim().length < 5) return;

    setIsSubmitting(true);
    try {
      const refundPaise = detailFeeItem.paidPaise || Math.round((detailFeeItem.requiredFee || 0) * 100);
      const idempotencyKey = `rev-${detailFeeItem.latestPaymentId}-${Date.now()}`;
      const res = await api.fees.refundPayment(
        detailFeeItem.latestPaymentId,
        { amountPaise: refundPaise, reason: reason.trim() },
        idempotencyKey
      );
      showToast(formatRefundFeedback((res.data || {}) as { status?: string; paymentStatus?: string; providerRefundId?: string | null }));
      setIsDetailModalOpen(false);
      await Promise.all([loadStats(), loadMonthlyFees(), loadReconciliation()]);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to reverse payment');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRefundPaymentRow = async (payment: ReconciliationPaymentItem) => {
    const maxRupees = (payment.amountPaise / 100).toFixed(2);
    const amountStr = prompt(
      `Enter refund amount in INR (max ₹${maxRupees}) for receipt ${payment.receiptNumber || payment.id}:`,
      maxRupees
    );
    if (!amountStr) return;
    const amountPaise = Math.round(Number(amountStr) * 100);
    if (!Number.isFinite(amountPaise) || amountPaise <= 0 || amountPaise > payment.amountPaise) {
      alert(`Enter a valid amount between ₹0.01 and ₹${maxRupees}.`);
      return;
    }
    const reason = prompt('Mandatory reason for refund (minimum 5 characters):');
    if (!reason || reason.trim().length < 5) return;

    setIsSubmitting(true);
    try {
      const idempotencyKey = `admin-ref-${payment.id}-${amountPaise}-${Date.now()}`;
      const res = await api.fees.refundPayment(
        payment.id,
        { amountPaise, reason: reason.trim() },
        idempotencyKey
      );
      showToast(formatRefundFeedback((res.data || {}) as { status?: string; paymentStatus?: string; providerRefundId?: string | null }));
      await Promise.all([loadStats(), loadMonthlyFees(), loadReconciliation()]);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Refund initiation failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRefreshGatewayStatus = async (key: string, payload: { intentId?: string; refundId?: string }) => {
    setRefreshingKey(key);
    try {
      const res = await api.fees.refreshUpiStatus(payload);
      const data = res.data as { status?: string; receiptNumber?: string | null; providerRefundId?: string | null };
      showToast(
        data?.receiptNumber
          ? `Recovered UPI payment cleanly! Receipt: ${data.receiptNumber}`
          : `Gateway status refreshed: ${data?.status || 'checked'}${data?.providerRefundId ? ` (${data.providerRefundId})` : ''}.`
      );
      await Promise.all([loadStats(), loadMonthlyFees(), loadReconciliation()]);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Unable to refresh gateway status');
    } finally {
      setRefreshingKey(null);
    }
  };

  const handleResolveReconciliation = async (reconId: string, state: 'resolved' | 'ignored') => {
    const note = prompt(`Enter audit note to mark this item ${state} (minimum 3 characters):`);
    if (!note || note.trim().length < 3) return;
    setIsSubmitting(true);
    try {
      await api.fees.resolveReconciliation({
        reconciliationId: reconId,
        state,
        resolutionNote: note.trim(),
      });
      showToast(`Reconciliation item marked ${state}.`);
      await loadReconciliation();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to update reconciliation item');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Action: Edit Class Fee Tariff (Integer Paise + Versioned)
  const handleOpenEditTariff = (st: FeeStructureItem) => {
    setEditTariffItem(st);
    setEditTariffAmount(String(st.amount ?? (st.amountPaise ? st.amountPaise / 100 : '')));
    setEditTariffDueDate(st.dueDate);
    setIsEditTariffModalOpen(true);
  };

  const handleSaveTariff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTariffItem) return;

    const amountPaise = Math.round(parseFloat(editTariffAmount) * 100);
    if (!Number.isFinite(amountPaise) || amountPaise < 0) {
      alert('Enter a valid non-negative INR tariff amount.');
      return;
    }

    setIsSubmitting(true);
    try {
      await api.fees.updateStructure(editTariffItem.id, {
        amountPaise,
        dueDate: editTariffDueDate,
      });
      showToast('Fee tariff updated (versioned without altering previously billed ledger items).');
      setIsEditTariffModalOpen(false);
      loadMetadata();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to update tariff');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGenerateFees = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!genForm.academicSessionId || !genForm.periodKey.trim()) return;
    setIsSubmitting(true);
    try {
      const res = await api.fees.generate({
        academicSessionId: genForm.academicSessionId,
        classOfferingId: undefined,
        periodKey: genForm.periodKey.trim(),
        monthLabel: genForm.monthLabel.trim() || undefined,
        dueDate: genForm.dueDate || undefined,
      });
      setIsGenerateModalOpen(false);
      showToast(
        `Generated ${res.data?.generatedCount ?? 0} fee charges cleanly (skipped ${res.data?.skippedCount ?? 0} existing).`
      );
      await Promise.all([loadStats(), loadMonthlyFees()]);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Fee generation failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustItem) return;
    const amountPaise = Math.round(Number(adjustForm.amountRupees) * 100);
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
      alert('Enter a valid positive INR adjustment amount.');
      return;
    }
    setIsSubmitting(true);
    try {
      await api.fees.applyAdjustment({
        studentFeeId: adjustItem.id,
        adjustmentType: adjustForm.adjustmentType,
        amountPaise,
        reason: adjustForm.reason.trim(),
      });
      setAdjustItem(null);
      setAdjustForm({ adjustmentType: 'discount', amountRupees: '', reason: '' });
      showToast('Fee adjustment applied and audited!');
      await Promise.all([loadStats(), loadMonthlyFees()]);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Adjustment failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRecordCashClosing = async (e: React.FormEvent) => {
    e.preventDefault();
    const declaredCashPaise = Math.round(Number(closingDeclaredRupees) * 100);
    if (!Number.isFinite(declaredCashPaise) || declaredCashPaise < 0) return;
    setIsSubmitting(true);
    try {
      await api.fees.recordCashClosing({
        closingDate: closingData?.targetDate || getTodayIstDate(),
        declaredCashPaise,
        notes: closingNotes.trim() || undefined,
      });
      setClosingNotes('');
      showToast('Daily cash drawer closing recorded cleanly!');
      loadClosing();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Cash closing failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRunUpiReconciliation = async () => {
    setIsSubmitting(true);
    try {
      const res = await api.fees.runReconciliation();
      showToast(
        `Reconciliation run: checked ${res.data?.checked ?? 0}, recovered ${res.data?.postedRecovered ?? 0}, refunds confirmed ${res.data?.refundsConfirmed ?? 0}, expired ${res.data?.expiredReleased ?? 0}.`
      );
      await Promise.all([loadStats(), loadMonthlyFees(), loadReconciliation()]);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Reconciliation failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitCounterCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!counterStudentId || !counterStatement) return;
    const chosen = counterStatement.charges.filter(
      (c) => selectedChargeIds.includes(c.id) && c.balancePaise > 0
    );
    if (chosen.length === 0) {
      alert('Select at least one pending fee charge to collect.');
      return;
    }

    setIsSubmitting(true);
    try {
      const idempotencyKey = `counter-${counterStudentId.slice(0, 8)}-${Date.now()}`;
      const res = await api.fees.collectCash(
        {
          studentId: counterStudentId,
          allocations: chosen.map((c) => ({
            studentFeeId: c.id,
            amountPaise: c.balancePaise,
          })),
          collectionDate: counterCollectionDate || new Date().toISOString().split('T')[0],
          remarks: counterRemarks.trim() || undefined,
        },
        idempotencyKey
      );
      const rcptNo = res.data?.receiptNumber as string | undefined;
      showToast(
        rcptNo
          ? `Cash collected cleanly! Official Receipt: ${rcptNo}`
          : 'Counter cash payment recorded successfully.'
      );
      setCounterRemarks('');
      await Promise.all([loadStats(), loadCounterStatement(counterStudentId), loadMonthlyFees()]);
      if (rcptNo) {
        void handleOpenOfficialReceipt(rcptNo);
      }
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to record counter cash payment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PortalLayout
      role="admin"
      title="Fee Management & Counter Accounts"
      subtitle={`${siteConfig.shortName || siteConfig.name} — Direct Cash Collection, Receipts & Fee Structure (Classes 1–12)`}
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
              value={effectiveMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 shadow-2xs cursor-pointer"
            >
              <option value="all">All Session Dues</option>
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
                <option key={c.offeringId || c.id} value={c.offeringId || c.id}>
                  {c.displayName || c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 self-start sm:self-auto">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            <span>Target: <strong className="text-slate-900">{effectiveMonth === 'all' ? `${stats.academicSessionName} Full Session` : `${effectiveMonth} Dues`}</strong></span>
          </div>
        </div>

        {/* 4 Concise Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
          <StatCard
            title="Expected Collection"
            value={formatCurrency(stats.expectedCollection)}
            description={`${effectiveMonth === 'all' ? `${stats.academicSessionName} Session` : effectiveMonth} Total Obligation`}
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
        {/* Navigation Tabs (5 Core Workspaces) */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-3 sm:px-6 pt-3 gap-2 sm:gap-6 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('collect')}
            className={`pb-3 px-1 text-xs font-bold transition-all cursor-pointer border-b-2 flex items-center gap-2 shrink-0 ${
              activeTab === 'collect'
                ? 'border-indigo-600 text-indigo-700 font-extrabold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Wallet className="w-4 h-4" />
            <span>Collect Fees</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('dues')}
            className={`pb-3 px-1 text-xs font-bold transition-all cursor-pointer border-b-2 flex items-center gap-2 shrink-0 ${
              activeTab === 'dues'
                ? 'border-indigo-600 text-indigo-700 font-extrabold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>{effectiveMonth === 'all' ? 'Outstanding Dues' : `Outstanding Dues (${effectiveMonth})`}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('tariffs')}
            className={`pb-3 px-1 text-xs font-bold transition-all cursor-pointer border-b-2 flex items-center gap-2 shrink-0 ${
              activeTab === 'tariffs'
                ? 'border-indigo-600 text-indigo-700 font-extrabold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>Fee Structure</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('receipts')}
            className={`pb-3 px-1 text-xs font-bold transition-all cursor-pointer border-b-2 flex items-center gap-2 shrink-0 ${
              activeTab === 'receipts'
                ? 'border-indigo-600 text-indigo-700 font-extrabold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Printer className="w-4 h-4" />
            <span>Receipts</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('closing')}
            className={`pb-3 px-1 text-xs font-bold transition-all cursor-pointer border-b-2 flex items-center gap-2 shrink-0 ${
              activeTab === 'closing'
                ? 'border-indigo-600 text-indigo-700 font-extrabold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <DollarSign className="w-4 h-4" />
            <span>Daily Collection</span>
          </button>

          {showOnlineReconciliationTab && (
            <button
              type="button"
              onClick={() => setActiveTab('reconciliation')}
              className={`pb-3 px-1 text-xs font-bold transition-all cursor-pointer border-b-2 flex items-center gap-2 shrink-0 ${
                activeTab === 'reconciliation'
                  ? 'border-indigo-600 text-indigo-700 font-extrabold'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <CheckCircle className="w-4 h-4" />
              <span>UPI &amp; Reconciliation</span>
            </button>
          )}
        </div>

        {/* ========================================================================= */}
        {/* TAB 1: COLLECT FEES (COUNTER MULTI-ITEM CASH WORKSPACE) */}
        {/* ========================================================================= */}
        {activeTab === 'collect' && (
          <div className="p-4 sm:p-6 space-y-5 text-xs">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 space-y-3">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">1. Find Student</h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Search by name or admission number in {stats.academicSessionName}.
                    </p>
                  </div>
                  <SearchableStudentPicker
                    label=""
                    value={counterStudentId}
                    academicSessionId={selectedSessionId || undefined}
                    onChange={(id, stu) => {
                      setCounterStudentId(id);
                      setCounterStudentInfo(stu || null);
                    }}
                  />
                </div>
              </div>

              <div className="lg:col-span-7 space-y-4">
                {!counterStudentId ? (
                  <div className="p-10 rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 text-center space-y-2">
                    <Wallet className="w-9 h-9 text-slate-300 mx-auto" />
                    <h4 className="font-bold text-sm text-slate-800">Select a Student to Collect Fees</h4>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Pick a student on the left to inspect all unpaid fee obligations, select one or more charges, post a counter cash receipt, and print the official receipt immediately.
                    </p>
                  </div>
                ) : counterLoadingStatement ? (
                  <div className="py-12 text-center text-slate-400 font-semibold">
                    Loading fee ledger for {counterStudentInfo ? `${counterStudentInfo.firstName} ${counterStudentInfo.lastName}` : 'student'}...
                  </div>
                ) : (
                  <form onSubmit={handleSubmitCounterCollection} className="space-y-4">
                    <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-100 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-bold text-sm text-slate-900">
                          {counterStudentInfo
                            ? `${counterStudentInfo.firstName} ${counterStudentInfo.lastName}`
                            : 'Selected Student'}
                        </p>
                        <p className="text-[11px] text-indigo-700 font-mono font-semibold">
                          {counterStudentInfo?.admissionNumber}
                          {counterStudentInfo?.class?.name ? ` • ${counterStudentInfo.class.name}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-4 text-right">
                        <div>
                          <span className="text-[10px] text-slate-500 uppercase font-bold block">Total Paid</span>
                          <span className="font-mono font-bold text-emerald-700">
                            {formatCurrency((counterStatement?.summary?.totalPaidPaise || 0) / 100)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-500 uppercase font-bold block">Outstanding</span>
                          <span className="font-mono font-black text-rose-700 text-sm">
                            {formatCurrency((counterStatement?.summary?.totalOutstandingPaise || 0) / 100)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {(() => {
                      const dueCharges = (counterStatement?.charges || []).filter((c) => c.balancePaise > 0);
                      const selectedTotalPaise = dueCharges
                        .filter((c) => selectedChargeIds.includes(c.id))
                        .reduce((sum, c) => sum + c.balancePaise, 0);

                      if (dueCharges.length === 0) {
                        return (
                          <div className="p-6 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-center font-semibold">
                            All fee dues for this student in {stats.academicSessionName} are cleared!
                          </div>
                        );
                      }

                      return (
                        <>
                          <div className="border border-slate-200 rounded-2xl overflow-hidden">
                            <table className="w-full text-left border-collapse">
                              <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px]">
                                <tr>
                                  <th className="py-2.5 px-3 w-8">Pay</th>
                                  <th className="py-2.5 px-3">Fee Head / Period</th>
                                  <th className="py-2.5 px-3">Due Date</th>
                                  <th className="py-2.5 px-3 text-right">Balance</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {dueCharges.map((ch) => {
                                  const checked = selectedChargeIds.includes(ch.id);
                                  return (
                                    <tr key={ch.id} className="hover:bg-slate-50">
                                      <td className="py-2.5 px-3">
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={(e) => {
                                            setSelectedChargeIds((prev) =>
                                              e.target.checked
                                                ? [...prev, ch.id]
                                                : prev.filter((id) => id !== ch.id)
                                            );
                                          }}
                                          className="rounded border-slate-300 text-indigo-600 cursor-pointer"
                                        />
                                      </td>
                                      <td className="py-2.5 px-3">
                                        <strong className="text-slate-900 block">
                                          {ch.description_snapshot || ch.category_name}
                                        </strong>
                                        <span className="text-[11px] text-slate-500">
                                          {ch.month_label || ch.period_key} • {ch.category_name}
                                        </span>
                                      </td>
                                      <td className="py-2.5 px-3 text-slate-600">{formatDate(ch.due_date)}</td>
                                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                                        {formatCurrency(ch.balancePaise / 100)}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <Input
                              label="Receipt Collection Date"
                              type="date"
                              required
                              value={counterCollectionDate}
                              onChange={(e) => setCounterCollectionDate(e.target.value)}
                            />
                            <Input
                              label="Counter Remarks (Optional)"
                              placeholder="Paid by parent at office desk"
                              value={counterRemarks}
                              onChange={(e) => setCounterRemarks(e.target.value)}
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-slate-900 text-white">
                            <div>
                              <span className="text-[11px] text-slate-300 block">Selected Total (Cash)</span>
                              <span className="text-lg font-black font-mono">
                                {formatCurrency(selectedTotalPaise / 100)}
                              </span>
                            </div>
                            <Button
                              type="submit"
                              isLoading={isSubmitting}
                              disabled={selectedTotalPaise <= 0 || isReadOnlySession}
                              className="bg-emerald-500 hover:bg-emerald-600 text-white font-bold gap-2 cursor-pointer"
                            >
                              <Check className="w-4 h-4" /> Collect Cash &amp; Issue Receipt
                            </Button>
                          </div>
                        </>
                      );
                    })()}
                  </form>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 2: OUTSTANDING DUES (SESSION / MONTH / CLASS FEE LEDGER) */}
        {/* ========================================================================= */}
        {activeTab === 'dues' && (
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

              <div className="flex items-center gap-3 self-start sm:self-auto">
                <span className="text-xs font-semibold text-slate-500">
                  Showing <span className="font-bold text-slate-900">{monthlyFeesData.items.length}</span> fee items
                </span>
                {!isReadOnlySession && (
                  <Button size="sm" variant="outline" onClick={() => setIsGenerateModalOpen(true)} className="text-xs gap-1.5">
                    <Plus className="w-3.5 h-3.5" /> Generate Dues
                  </Button>
                )}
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
                          ) : row.status === 'partial' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-50 border border-sky-200 text-sky-800 font-bold text-[10px]">
                              ◐ Partial
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[10px]">
                              ○ Due
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {row.status !== 'paid' && row.status !== 'waived' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAdjustItem(row);
                                    setAdjustForm({ adjustmentType: 'discount', amountRupees: '', reason: '' });
                                  }}
                                  className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 text-[11px] font-semibold cursor-pointer"
                                >
                                  Adjust
                                </button>
                                <Button
                                  size="sm"
                                  onClick={() => handleOpenMarkPaid(row)}
                                  className="text-xs py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5 cursor-pointer shrink-0 shadow-2xs"
                                >
                                  <Check className="w-3.5 h-3.5" /> Collect Cash
                                </Button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleOpenDetail(row)}
                                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 border border-slate-200 text-indigo-700 font-bold text-xs flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" /> Receipt
                              </button>
                            )}
                          </div>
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
        {/* TAB 3: FEE STRUCTURE (CLASS FEE TARIFFS 1–12) */}
        {/* ========================================================================= */}
        {activeTab === 'tariffs' && (
          <div className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Official Class Fee Structure (Classes 1 to 12)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Authoritative tuition amounts applicable to students in each academic grade.
                </p>
              </div>
              <Link
                href="/admin/setup"
                className="text-xs font-bold text-indigo-700 hover:underline flex items-center gap-1"
              >
                Add Tariffs in School Setup <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {structures.map((st) => (
                <Card key={st.id} className="p-5 border-slate-200 hover:shadow-md transition-shadow space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">{st.class?.name}</h4>
                      <p className="text-[11px] text-slate-500 font-semibold">{st.category?.name || 'Tuition Fee'}</p>
                    </div>
                    {!isReadOnlySession && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleOpenEditTariff(st)}
                        className="text-xs py-1 px-2 gap-1"
                      >
                        <Edit2 className="w-3 h-3" /> Edit
                      </Button>
                    )}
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
        {/* TAB 4: RECEIPTS & COMPLETED PAYMENTS */}
        {/* ========================================================================= */}
        {activeTab === 'receipts' && (
          <div className="p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="w-full sm:w-72">
                <Input
                  placeholder="Search receipts by student or Adm No..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <Link
                href="/admin/reports?report=fees_collection"
                className="text-xs font-bold text-indigo-700 hover:underline flex items-center gap-1"
              >
                Export Fee Collection Ledger in Reports <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {isLoading ? (
              <div className="py-16 text-center text-slate-400 text-xs font-semibold">Loading official receipts...</div>
            ) : receiptsData.length === 0 ? (
              <div className="py-16 text-center text-slate-500 bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-xs">
                No completed payment receipts matched the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-slate-600 font-bold uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="py-3.5 px-4">Receipt No</th>
                      <th className="py-3.5 px-4">Student</th>
                      <th className="py-3.5 px-4">Class</th>
                      <th className="py-3.5 px-4">Period</th>
                      <th className="py-3.5 px-4">Date</th>
                      <th className="py-3.5 px-4 text-right">Amount</th>
                      <th className="py-3.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {receiptsData.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 font-mono font-bold text-indigo-700">
                          {row.receiptNumber || '—'}
                        </td>
                        <td className="py-3 px-4">
                          <strong className="text-slate-900 block">{row.studentName}</strong>
                          <span className="font-mono text-[10px] text-slate-500">{row.admissionNumber}</span>
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-700">{row.className}</td>
                        <td className="py-3 px-4 text-slate-600">{row.monthLabel || row.month || 'Fee Charge'}</td>
                        <td className="py-3 px-4 text-slate-600">
                          {row.paymentDate ? formatDate(row.paymentDate) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">
                          {formatCurrency(row.requiredFee)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {(row.receiptNumber || row.latestPaymentId) && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  const lookup = row.receiptNumber || row.latestPaymentId;
                                  if (lookup) void handleOpenOfficialReceipt(lookup);
                                }}
                                className="text-xs gap-1 cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" /> View Receipt
                              </Button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(row)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" /> Details
                            </button>
                          </div>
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
        {/* TAB 5: DAILY COLLECTION (CASH CLOSING & CLASS SUMMARY) */}
        {/* ========================================================================= */}
        {activeTab === 'closing' && (
          <div className="p-6 space-y-6 text-xs">
            <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                <div>
                  <p className="font-bold text-slate-900">12-Month Fee Matrix &amp; Financial Statements</p>
                  <p className="text-[11px] text-slate-600">
                    Detailed annual student-by-month fee matrices and formula-safe CSV exports live in Reports.
                  </p>
                </div>
              </div>
              <Link
                href="/admin/reports?report=fee_matrix"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs"
              >
                Open Fee Matrix Report <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h4 className="text-sm font-bold text-slate-900">Physical Counter Cash Drawer Reconciliation ({closingData?.targetDate})</h4>
                <p className="text-slate-500 mt-0.5">
                  Cash Collected: <strong>{formatCurrency((closingData?.cashCollectedPaise || 0) / 100)}</strong> • Cash Refunds:{' '}
                  <strong>{formatCurrency((closingData?.cashRefundedPaise || 0) / 100)}</strong> • Net Expected Counter Cash:{' '}
                  <strong className="text-indigo-700">{formatCurrency((closingData?.liveSystemCashPaise || 0) / 100)}</strong>
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Online Razorpay UPI collections and refunds settle electronically to bank and are strictly excluded from physical cash variance.
                </p>
              </div>
            </div>

            <form onSubmit={handleRecordCashClosing} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end p-4 rounded-xl border border-indigo-100 bg-indigo-50/40">
              <Input
                label="Physical Cash Counted (₹)"
                type="number"
                step="0.01"
                required
                value={closingDeclaredRupees}
                onChange={(e) => setClosingDeclaredRupees(e.target.value)}
              />
              <Input
                label="Closing Remarks"
                placeholder="Drawer notes / deposit slip ref..."
                value={closingNotes}
                onChange={(e) => setClosingNotes(e.target.value)}
              />
              <Button type="submit" isLoading={isSubmitting}>Record Daily Closing</Button>
            </form>

            <div className="space-y-2">
              <h4 className="text-sm font-bold text-slate-900">Recent Daily Cash Closings</h4>
              <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px]">
                    <tr>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4 text-right">System Expected</th>
                      <th className="py-3 px-4 text-right">Physical Declared</th>
                      <th className="py-3 px-4 text-right">Variance</th>
                      <th className="py-3 px-4">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(closingData?.closings || []).map((c) => (
                      <tr key={c.id}>
                        <td className="py-3 px-4 font-bold">{c.closingDate}</td>
                        <td className="py-3 px-4 text-right font-mono">{formatCurrency(c.systemCashPaise / 100)}</td>
                        <td className="py-3 px-4 text-right font-mono">{formatCurrency(c.declaredCashPaise / 100)}</td>
                        <td className={`py-3 px-4 text-right font-mono font-bold ${c.variancePaise === 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {formatCurrency(c.variancePaise / 100)}
                        </td>
                        <td className="py-3 px-4 text-slate-600">{c.notes || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-sm font-bold text-slate-900">Class-wise Collection Breakdown ({stats.academicSessionName})</h4>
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
                      <tr key={c.classOfferingId || c.classId} className="hover:bg-slate-50/80 transition-colors">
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
          </div>
        )}

        {showOnlineReconciliationTab && activeTab === 'reconciliation' && (
          <div className="p-6 space-y-6 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">Razorpay UPI Settlements, Refunds &amp; Exceptions</h4>
                <p className="text-slate-500">
                  Online UPI totals are tracked separately from physical cash closings. Fees/GST reflect gateway deductions reported by Razorpay.
                </p>
              </div>
              <Button size="sm" onClick={handleRunUpiReconciliation} isLoading={isSubmitting} className="gap-1.5">
                <RefreshCw className="w-3.5 h-3.5" /> Run UPI Reconciliation Now
              </Button>
            </div>

            {reconData?.upiSummary && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-100">
                  <span className="text-[10px] uppercase font-bold text-indigo-700 block">Online UPI Gross ({reconData.upiSummary.count})</span>
                  <strong className="text-base font-black font-mono text-slate-900">
                    {formatCurrency(reconData.upiSummary.grossPaise / 100)}
                  </strong>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">Gateway Fee (Incl. GST)</span>
                  <strong className="text-base font-black font-mono text-slate-900">
                    {formatCurrency(reconData.upiSummary.gatewayFeePaise / 100)}
                  </strong>
                  <span className="block text-[10px] text-slate-500">
                    GST component: {formatCurrency(reconData.upiSummary.gatewayTaxPaise / 100)}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <span className="text-[10px] uppercase font-bold text-emerald-700 block">
                    Estimated Net Proceeds (After Confirmed Refunds)
                  </span>
                  <strong className="text-base font-black font-mono text-emerald-800">
                    {formatCurrency(
                      (reconData.upiSummary.estimatedNetProceedsAfterRefundsPaise ??
                        reconData.upiSummary.netSettlementPaise - reconData.upiSummary.refundedConfirmedPaise) /
                        100
                    )}
                  </strong>
                  <span className="text-[10px] text-emerald-700/90 block mt-0.5">
                    Gross − Fee − Confirmed Refunds · Bank payouts verified separately in Razorpay Settlements
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200">
                  <span className="text-[10px] uppercase font-bold text-amber-800 block">UPI Refunds (Settled / Pending)</span>
                  <strong className="text-sm font-black font-mono text-slate-900 block">
                    {formatCurrency(reconData.upiSummary.refundedConfirmedPaise / 100)} /{' '}
                    <span className="text-amber-700">{formatCurrency(reconData.upiSummary.refundedPendingPaise / 100)}</span>
                  </strong>
                </div>
              </div>
            )}

            {/* Open Exception Queue */}
            {(reconData?.reconciliations?.length ?? 0) > 0 && (
              <div className="space-y-2">
                <h5 className="text-xs font-bold uppercase tracking-wider text-rose-700 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5" /> Reconciliation Exception Queue ({reconData?.reconciliations?.length})
                </h5>
                <div className="overflow-x-auto border border-rose-200 rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-rose-50 text-rose-800 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="py-2.5 px-3">Issue</th>
                        <th className="py-2.5 px-3">Gateway Ref</th>
                        <th className="py-2.5 px-3 text-right">Expected / Captured</th>
                        <th className="py-2.5 px-3">State</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rose-100">
                      {reconData!.reconciliations!.map((rec) => (
                        <tr key={rec.id}>
                          <td className="py-2.5 px-3 font-bold text-slate-900">
                            {rec.issueType}
                            {rec.environment && (
                              <span className="ml-1.5 text-[10px] font-mono uppercase text-slate-500">({rec.environment})</span>
                            )}
                            {rec.resolutionNote && <span className="block text-[10px] font-normal text-slate-500">{rec.resolutionNote}</span>}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                            {rec.providerPaymentId}
                            {rec.providerOrderId && <span className="block text-slate-400">{rec.providerOrderId}</span>}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            {rec.expectedAmountPaise !== null && rec.expectedAmountPaise !== undefined
                              ? formatCurrency(rec.expectedAmountPaise / 100)
                              : '—'}{' '}
                            /{' '}
                            {rec.capturedAmountPaise !== null && rec.capturedAmountPaise !== undefined
                              ? formatCurrency(rec.capturedAmountPaise / 100)
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            <Badge variant={rec.state === 'open' ? 'warning' : 'success'}>{rec.state}</Badge>
                          </td>
                          <td className="py-2.5 px-3 text-right space-x-1.5">
                            {rec.state === 'open' && (
                              <>
                                <Button size="sm" variant="outline" onClick={() => void handleResolveReconciliation(rec.id, 'resolved')}>
                                  Resolve
                                </Button>
                                <Button size="sm" variant="outline" onClick={() => void handleResolveReconciliation(rec.id, 'ignored')}>
                                  Ignore
                                </Button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Pending / Uncertain Intents */}
            {(reconData?.pendingIntents?.length ?? 0) > 0 && (
              <div className="space-y-2">
                <h5 className="text-xs font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" /> Unresolved / Interrupted UPI Checkout Intents ({reconData?.pendingIntents?.length})
                </h5>
                <div className="overflow-x-auto border border-amber-200 rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-amber-50 text-amber-900 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="py-2.5 px-3">Student</th>
                        <th className="py-2.5 px-3">Razorpay Order</th>
                        <th className="py-2.5 px-3 text-right">Amount</th>
                        <th className="py-2.5 px-3">Status &amp; Diagnostics</th>
                        <th className="py-2.5 px-3 text-right">Recovery</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100">
                      {reconData!.pendingIntents!.map((intent) => (
                        <tr key={intent.id}>
                          <td className="py-2.5 px-3 font-semibold text-slate-900">
                            {intent.studentName} ({intent.admissionNumber})
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                            {intent.providerOrderId || 'Pending order ref'}
                            {intent.environment && <span className="ml-1 text-slate-400">[{intent.environment}]</span>}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold">{formatCurrency(intent.amountPaise / 100)}</td>
                          <td className="py-2.5 px-3">
                            <Badge variant={intent.status === 'failed' || intent.status === 'expired' ? 'danger' : 'warning'}>
                              {intent.status}
                            </Badge>
                            {intent.lastErrorMessage && (
                              <span className="block text-[10px] text-slate-500 mt-0.5">{intent.lastErrorMessage}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              isLoading={refreshingKey === `intent-${intent.id}`}
                              onClick={() => void handleRefreshGatewayStatus(`intent-${intent.id}`, { intentId: intent.id })}
                            >
                              <RefreshCw className="w-3 h-3 mr-1" /> Refresh
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Refunds Queue */}
            {(reconData?.refunds?.length ?? 0) > 0 && (
              <div className="space-y-2">
                <h5 className="text-xs font-bold uppercase tracking-wider text-slate-700">Recent Refunds &amp; Pending Gateway Settlements</h5>
                <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="py-2.5 px-3">Student / Receipt</th>
                        <th className="py-2.5 px-3">Method &amp; Refund Ref</th>
                        <th className="py-2.5 px-3 text-right">Refund Amount</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Check</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reconData!.refunds!.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2.5 px-3 font-semibold text-slate-900">
                            {r.studentName} ({r.admissionNumber})
                            <span className="block text-[10px] font-mono text-indigo-700">{r.receiptNumber || r.paymentId}</span>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px]">
                            <strong className="uppercase">{r.method}</strong> {r.environment ? `(${r.environment})` : ''}
                            {r.providerRefundId && <span className="block text-slate-500">{r.providerRefundId}</span>}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold">{formatCurrency(r.amountPaise / 100)}</td>
                          <td className="py-2.5 px-3">
                            <Badge
                              variant={
                                r.status === 'confirmed'
                                  ? 'success'
                                  : r.status === 'failed'
                                    ? 'danger'
                                    : 'warning'
                              }
                            >
                              {r.status}
                            </Badge>
                            {r.failureReason && <span className="block text-[10px] text-rose-700 mt-0.5">{r.failureReason}</span>}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {r.method === 'upi' && ['requested', 'pending', 'uncertain'].includes(r.status) && (
                              <Button
                                size="sm"
                                variant="outline"
                                isLoading={refreshingKey === `refund-${r.id}`}
                                onClick={() => void handleRefreshGatewayStatus(`refund-${r.id}`, { refundId: r.id })}
                              >
                                <RefreshCw className="w-3 h-3 mr-1" /> Refresh
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Recent Verified Payments Ledger */}
            <div className="space-y-2">
              <h5 className="text-xs font-bold uppercase tracking-wider text-slate-700">Recent Collections &amp; Settlement Breakdown</h5>
              <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px]">
                    <tr>
                      <th className="py-3 px-4">Receipt &amp; Date</th>
                      <th className="py-3 px-4">Student</th>
                      <th className="py-3 px-4">Method / Gateway Ref</th>
                      <th className="py-3 px-4 text-right">Gross (₹)</th>
                      <th className="py-3 px-4 text-right">Fee / Est. Proceeds (₹)</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(reconData?.recentPayments || []).map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 px-4">
                          <span className="font-mono font-bold text-indigo-700 block">{p.receiptNumber || '—'}</span>
                          <span className="text-[10px] text-slate-500">{p.collectionDate}</span>
                        </td>
                        <td className="py-3 px-4 font-semibold">{p.studentName} ({p.admissionNumber})</td>
                        <td className="py-3 px-4">
                          <span className="uppercase font-bold text-slate-800">
                            {p.method}
                            {p.method === 'upi' && p.environment ? ` (${p.environment})` : ''}
                          </span>
                          {p.providerPaymentId && <span className="block font-mono text-[10px] text-slate-500">{p.providerPaymentId}</span>}
                          {p.utrNumber && <span className="block font-mono text-[10px] text-emerald-700">UTR: {p.utrNumber}</span>}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold">{formatCurrency(p.amountPaise / 100)}</td>
                        <td className="py-3 px-4 text-right font-mono text-[11px]">
                          {p.method === 'upi' ? (
                            <>
                              <span className="text-slate-500 block">Fee: {formatCurrency((p.gatewayFeePaise ?? 0) / 100)}</span>
                              <strong className="text-emerald-700">
                                Est. Proceeds: {formatCurrency((p.estimatedNetProceedsPaise ?? p.netSettlementPaise ?? p.amountPaise - (p.gatewayFeePaise ?? 0)) / 100)}
                              </strong>
                            </>
                          ) : (
                            <span className="text-slate-400">Counter Cash</span>
                          )}
                        </td>
                        <td className="py-3 px-4"><Badge variant={p.status === 'posted' ? 'success' : 'warning'}>{p.status}</Badge></td>
                        <td className="py-3 px-4 text-right space-x-1.5">
                          {(p.receiptNumber || p.id) && (
                            <Button size="sm" variant="outline" onClick={() => void handleOpenOfficialReceipt(p.receiptNumber || p.id)}>
                              Receipt
                            </Button>
                          )}
                          {(p.status === 'posted' || p.status === 'partially_refunded') && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleRefundPaymentRow(p)}
                              className="text-rose-700 border-rose-200 hover:bg-rose-50"
                            >
                              Refund
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
                <strong className="text-slate-900 font-bold">
                  {targetFeeItem.monthLabel ||
                    (targetFeeItem.month
                      ? formatAcademicMonth(stats.academicSessionName, targetFeeItem.month)
                      : effectiveMonth)}
                </strong>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200">
                <span className="text-slate-500 font-bold">Required Monthly Fee:</span>
                <span className="font-mono font-black text-emerald-700 text-sm">{formatCurrency(targetFeeItem.requiredFee)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Amount Collecting (₹)</label>
                <Input
                  type="number"
                  step="0.01"
                  required
                  value={paymentAmountRupees}
                  onChange={(e) => setPaymentAmountRupees(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Collection Date</label>
                <Input
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                />
              </div>
            </div>

            <Input
              label="Counter Cash Remarks (Optional)"
              placeholder="e.g. Received by cashier at school desk"
              value={paymentRemarks}
              onChange={(e) => setPaymentRemarks(e.target.value)}
            />

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={() => setIsMarkPaidModalOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                isLoading={isSubmitting}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                Post Counter Cash Payment ({paymentMode.toUpperCase()})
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
                <strong className="text-slate-900 font-bold">
                  {detailFeeItem.monthLabel ||
                    (detailFeeItem.month
                      ? formatAcademicMonth(stats.academicSessionName, detailFeeItem.month)
                      : effectiveMonth)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Amount Paid:</span>
                <span className="font-mono font-bold text-emerald-800">{formatCurrency(detailFeeItem.requiredFee)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Payment Date:</span>
                <span className="text-slate-700">{formatDate(detailFeeItem.paymentDate || new Date().toISOString())}</span>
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

            <div className="flex justify-between items-center gap-2 pt-2 border-t border-slate-100">
              <Button
                variant="outline"
                onClick={handleRevertPayment}
                disabled={isSubmitting}
                className="text-rose-600 hover:bg-rose-50 border-rose-200 text-xs gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Revert to Due
              </Button>
              <div className="flex items-center gap-2">
                {(detailFeeItem.receiptNumber || detailFeeItem.latestPaymentId) && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      const lookupId = detailFeeItem.receiptNumber || detailFeeItem.latestPaymentId;
                      if (lookupId) void handleOpenOfficialReceipt(lookupId);
                    }}
                    className="text-indigo-700 border-indigo-200 hover:bg-indigo-50 text-xs gap-1"
                  >
                    <Receipt className="w-3.5 h-3.5" /> Print Official Receipt
                  </Button>
                )}
                <Button variant="outline" onClick={() => setIsDetailModalOpen(false)}>
                  Close
                </Button>
              </div>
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
      <Modal
        isOpen={isGenerateModalOpen}
        onClose={() => setIsGenerateModalOpen(false)}
        title="Generate Student Fee Dues from Active Structures"
        maxWidth="md"
      >
        <form onSubmit={handleGenerateFees} className="space-y-4 text-xs">
          <Select
            label="Academic Session"
            required
            value={genForm.academicSessionId}
            onChange={(e) => setGenForm({ ...genForm, academicSessionId: e.target.value })}
            options={sessions.map((s) => ({ value: s.id, label: s.name }))}
          />
          <Input
            label="Billing Period Key (Idempotent)"
            required
            placeholder={`e.g. ${initialDefaultMonth.year}-${String(initialDefaultMonth.monthIndex).padStart(2, '0')} or TERM-2`}
            value={genForm.periodKey}
            onChange={(e) => setGenForm({ ...genForm, periodKey: e.target.value })}
          />
          <Input
            label="Display Month / Label"
            placeholder={`e.g. ${initialDefaultMonth.label}`}
            value={genForm.monthLabel}
            onChange={(e) => setGenForm({ ...genForm, monthLabel: e.target.value })}
          />
          <Input
            label="Due Date Override (Optional)"
            type="date"
            value={genForm.dueDate}
            onChange={(e) => setGenForm({ ...genForm, dueDate: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setIsGenerateModalOpen(false)}>Cancel</Button>
            <Button type="submit" isLoading={isSubmitting}>Generate Ledger Dues</Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(adjustItem)}
        onClose={() => setAdjustItem(null)}
        title={`Apply Fee Adjustment — ${adjustItem?.studentName || ''}`}
        maxWidth="sm"
      >
        <form onSubmit={handleSaveAdjustment} className="space-y-4 text-xs">
          <Select
            label="Adjustment Type"
            value={adjustForm.adjustmentType}
            onChange={(e) =>
              setAdjustForm({
                ...adjustForm,
                adjustmentType: e.target.value as 'discount' | 'waiver' | 'late_fee',
              })
            }
            options={[
              { value: 'discount', label: 'Fee Discount / Concession' },
              { value: 'waiver', label: 'Full Remaining Waiver' },
              { value: 'late_fee', label: 'Add Late Fee Fine' },
            ]}
          />
          <Input
            label="Amount (₹)"
            type="number"
            step="0.01"
            required
            value={adjustForm.amountRupees}
            onChange={(e) => setAdjustForm({ ...adjustForm, amountRupees: e.target.value })}
          />
          <Input
            label="Audit Reason"
            required
            placeholder="e.g. Sibling concession approved by principal"
            value={adjustForm.reason}
            onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setAdjustItem(null)}>Cancel</Button>
            <Button type="submit" isLoading={isSubmitting}>Apply Adjustment</Button>
          </div>
        </form>
      </Modal>
      <OfficialReceiptModal
        isOpen={isReceiptOpen}
        isLoading={receiptLoading}
        error={receiptError}
        receipt={activeReceipt}
        onClose={() => setIsReceiptOpen(false)}
      />
    </PortalLayout>
  );
}
