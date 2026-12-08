'use client';

import React, { useEffect, useState } from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { Card, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { api } from '../../../lib/api';
import { Award, Printer, Download, CheckCircle2 } from 'lucide-react';
import { siteConfig } from '../../../config/site';

export default function StudentResultsPage() {
  const [reportCard, setReportCard] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function loadReportCard() {
      try {
        const meRes = await api.auth.me();
        if (meRes.data?.profile) {
          const res = await api.results.getReportCard({ studentId: meRes.data.profile.id });
          if (res.data) setReportCard(res.data);
        }
      } catch (err) {
        console.error('Failed to load report card', err);
      } finally {
        setIsLoading(false);
      }
    }
    loadReportCard();
  }, []);

  return (
    <PortalLayout role="student" title="Academic Report Card" subtitle="Term-wise Subject Marks, Grades & Evaluation Summary">
      {/* Action Toolbar (Hidden during Print) */}
      <div className="flex justify-end mb-2 no-print print:hidden">
        <Button size="sm" variant="outline" onClick={() => window.print()} className="gap-1.5 text-xs bg-white shadow-xs hover:bg-slate-50 cursor-pointer">
          <Printer className="w-3.5 h-3.5 text-indigo-600" /> Print / Save Report Card
        </Button>
      </div>

      {isLoading ? (
        <div className="py-16 text-center text-slate-400">
          <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
          <p className="text-xs font-semibold">Generating student report card...</p>
        </div>
      ) : !reportCard ? (
        <div className="py-16 text-center text-slate-500 bg-white rounded-xl border border-slate-200">
          <Award className="w-10 h-10 mx-auto text-slate-300 mb-2" />
          <h4 className="font-bold text-slate-700">No examination results published yet</h4>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Printable Report Card Sheet */}
          <Card className="printable-card p-8 bg-white border-slate-300 shadow-sm space-y-6 print:border-2 print:border-slate-800 print:p-6 print:shadow-none print:rounded-none">
            {/* Header */}
            <div className="text-center border-b border-slate-200 pb-5 space-y-1">
              <h2 className="text-xl font-black text-slate-900 uppercase tracking-tight">{siteConfig.name}</h2>
              <p className="text-xs text-slate-600 font-semibold">{siteConfig.affiliation} • School Code: 821571</p>
              <p className="text-xs text-slate-500">{siteConfig.address}</p>
              <div className="inline-block mt-2 px-3 py-1 bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-bold rounded-md print:bg-slate-100 print:text-slate-900 print:border-slate-400">
                OFFICIAL U.P. BOARD ACADEMIC PERFORMANCE REPORT
              </div>
            </div>

            {/* Student Meta Details */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 bg-slate-50 rounded-xl border border-slate-200 text-xs print:bg-slate-50 print:border-slate-300">
              <div>
                <span className="text-slate-500 block font-semibold text-[11px] uppercase">Student Name:</span>
                <span className="font-bold text-slate-900 text-sm">{reportCard.student?.firstName} {reportCard.student?.lastName}</span>
              </div>
              <div>
                <span className="text-slate-500 block font-semibold text-[11px] uppercase">Admission Number:</span>
                <span className="font-mono font-bold text-slate-900 text-sm">{reportCard.student?.admissionNumber}</span>
              </div>
              <div>
                <span className="text-slate-500 block font-semibold text-[11px] uppercase">Class:</span>
                <span className="font-bold text-slate-900 text-sm">{reportCard.student?.class?.name || 'Class 1'}</span>
              </div>
              <div>
                <span className="text-slate-500 block font-semibold text-[11px] uppercase">Academic Session:</span>
                <span className="font-bold text-slate-900 text-sm">{reportCard.student?.academicSession?.name || '2026–27'}</span>
              </div>
            </div>

            {/* Marks Breakdown Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border border-slate-300 rounded-lg">
                <thead className="bg-slate-100 text-slate-800 font-bold uppercase tracking-wider border-b border-slate-300">
                  <tr>
                    <th className="p-3">Subject Name</th>
                    <th className="p-3">Code</th>
                    <th className="p-3 text-center">Max Marks</th>
                    <th className="p-3 text-center">Pass Marks</th>
                    <th className="p-3 text-center">Marks Obtained</th>
                    <th className="p-3 text-center">Grade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {reportCard.subjects?.map((sub: any, idx: number) => (
                    <tr key={idx} className="hover:bg-slate-50/60">
                      <td className="p-3 font-bold text-slate-900">{sub.subjectName}</td>
                      <td className="p-3 font-mono text-slate-500">{sub.subjectCode}</td>
                      <td className="p-3 text-center font-mono">{sub.maxMarks}</td>
                      <td className="p-3 text-center font-mono">{sub.passMarks}</td>
                      <td className="p-3 text-center font-mono font-bold text-indigo-700 print:text-slate-900">{sub.marksObtained}</td>
                      <td className="p-3 text-center font-mono font-bold">
                        <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 print:bg-slate-100 print:text-slate-900 print:border-slate-400">
                          {sub.grade}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Evaluation Summary Footer */}
            <div className="p-4 bg-slate-900 text-white rounded-xl flex flex-col sm:flex-row items-center justify-between gap-4 text-xs print:bg-slate-100 print:text-slate-900 print:border print:border-slate-400">
              <div>
                <span className="text-slate-400 print:text-slate-600 block">Total Marks: {reportCard.summary?.totalObtained} / {reportCard.summary?.totalMaxMarks}</span>
                <span className="font-bold text-base text-white print:text-slate-900 mt-0.5 block">Overall Percentage: {reportCard.summary?.percentage}%</span>
              </div>
              <div className="flex items-center gap-4">
                <div className="text-right">
                  <span className="text-slate-400 print:text-slate-600 block">Final Assessment</span>
                  <span className="font-extrabold text-emerald-400 print:text-emerald-700 text-sm">{reportCard.summary?.result}</span>
                </div>
                <div className="px-4 py-2 bg-indigo-600 print:bg-slate-800 text-white rounded-lg font-black text-base">
                  {reportCard.summary?.overallGrade}
                </div>
              </div>
            </div>

            {/* Official Stamp & Signatures (Printed on physical/PDF report card) */}
            <div className="pt-8 border-t border-slate-200 grid grid-cols-3 gap-4 text-center text-xs text-slate-600 print:pt-12">
              <div className="space-y-8">
                <div className="h-8"></div>
                <div className="border-t border-slate-400 pt-1 font-semibold">Class Teacher</div>
              </div>
              <div className="space-y-8">
                <div className="h-8"></div>
                <div className="border-t border-slate-400 pt-1 font-semibold">Examination Controller</div>
              </div>
              <div className="space-y-8">
                <div className="h-8"></div>
                <div className="border-t border-slate-400 pt-1 font-semibold">Principal (SDIC USASA)</div>
              </div>
            </div>
          </Card>
        </div>
      )}
    </PortalLayout>
  );
}
