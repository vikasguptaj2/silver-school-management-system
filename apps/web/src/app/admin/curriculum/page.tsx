'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { AdminWorkspaceTabs } from '../../../components/admin/AdminWorkspaceTabs';
import { Card } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Badge } from '../../../components/ui/Badge';
import { Modal } from '../../../components/ui/Modal';
import {
  defaultCurriculumSections,
  CurriculumSection,
  CurriculumColumn,
} from '../../../config/site';
import { api } from '../../../lib/api';
import {
  Layers,
  Plus,
  Trash2,
  RotateCcw,
  Save,
  CheckCircle2,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  MoveUp,
  MoveDown,
  BookOpen,
  Info,
} from 'lucide-react';

export default function AdminCurriculumPage() {
  const [sections, setSections] = useState<CurriculumSection[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Modals
  const [isAddWingModalOpen, setIsAddWingModalOpen] = useState(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [sectionToDelete, setSectionToDelete] = useState<string | null>(null);

  // New Wing Form State
  const [newWingForm, setNewWingForm] = useState({
    title: '',
    stageBadge: '',
    ageBadge: '',
    badgeVariant: 'default' as 'default' | 'warning' | 'success' | 'info',
    description: '',
  });

  // Expanded sections state
  const [expandedSectionIds, setExpandedSectionIds] = useState<Record<string, boolean>>({});

  // Load curriculum from PostgreSQL backend or fallback defaults
  useEffect(() => {
    const controller = new AbortController();
    api.schoolSettings
      .get(controller.signal)
      .then((res) => {
        const rawCurr = (res.data as { curriculum?: CurriculumSection[] })?.curriculum;
        const active =
          Array.isArray(rawCurr) && rawCurr.length > 0 && rawCurr[0]?.columns
            ? rawCurr
            : JSON.parse(JSON.stringify(defaultCurriculumSections));
        setSections(active);
        const exp: Record<string, boolean> = {};
        active.forEach((s: CurriculumSection) => {
          exp[s.id] = true;
        });
        setExpandedSectionIds(exp);
        setIsLoaded(true);
      })
      .catch(() => {
        const fallback = JSON.parse(JSON.stringify(defaultCurriculumSections));
        setSections(fallback);
        const exp: Record<string, boolean> = {};
        fallback.forEach((s: CurriculumSection) => {
          exp[s.id] = true;
        });
        setExpandedSectionIds(exp);
        setIsLoaded(true);
      });

    return () => controller.abort();
  }, []);

  const toggleSectionExpand = (id: string) => {
    setExpandedSectionIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  // Save to PostgreSQL and fire sync event
  const handleSave = async () => {
    setIsSaving(true);
    try {
      await api.schoolSettings.update({ curriculum: sections });
      window.dispatchEvent(new Event('site-config-updated'));
      setHasChanges(false);
      setSuccessMessage('Academic curriculum saved to database! Live website reflects all changes.');
      setTimeout(() => setSuccessMessage(null), 4000);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to save curriculum changes.');
    } finally {
      setIsSaving(false);
    }
  };

  // Reset to foundation structure
  const handleResetToFoundation = async () => {
    const defaults = JSON.parse(JSON.stringify(defaultCurriculumSections));
    setIsSaving(true);
    try {
      await api.schoolSettings.update({ curriculum: defaults });
      setSections(defaults);
      window.dispatchEvent(new Event('site-config-updated'));
      setHasChanges(false);
      setIsResetModalOpen(false);
      setSuccessMessage('Reset to foundation curriculum structure successfully.');
      setTimeout(() => setSuccessMessage(null), 4000);
    } catch {
      alert('Failed to reset curriculum.');
    } finally {
      setIsSaving(false);
    }
  };

  // Move wing up/down
  const moveSection = (idx: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= sections.length) return;

    const copy = [...sections];
    const item = copy.splice(idx, 1)[0];
    copy.splice(targetIdx, 0, item);
    setSections(copy);
    setHasChanges(true);
  };

  // Update Section meta
  const updateSectionField = <K extends keyof CurriculumSection>(
    sectionId: string,
    field: K,
    value: CurriculumSection[K]
  ) => {
    setSections((prev) =>
      prev.map((sec) => (sec.id === sectionId ? { ...sec, [field]: value } : sec))
    );
    setHasChanges(true);
  };

  // Remove Section
  const handleConfirmDeleteSection = () => {
    if (!sectionToDelete) return;
    setSections((prev) => prev.filter((sec) => sec.id !== sectionToDelete));
    setSectionToDelete(null);
    setHasChanges(true);
  };

  // Add Column to a Section
  const addColumnToSection = (sectionId: string) => {
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const newCol: CurriculumColumn = {
          title: 'New Subject Group',
          items: ['First subject or topic'],
        };
        return {
          ...sec,
          columns: [...sec.columns, newCol],
        };
      })
    );
    setHasChanges(true);
  };

  // Update Column Title
  const updateColumnTitle = (sectionId: string, colIdx: number, title: string) => {
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const updatedCols = [...sec.columns];
        updatedCols[colIdx] = { ...updatedCols[colIdx], title };
        return { ...sec, columns: updatedCols };
      })
    );
    setHasChanges(true);
  };

  // Remove Column
  const removeColumn = (sectionId: string, colIdx: number) => {
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const updatedCols = sec.columns.filter((_, idx) => idx !== colIdx);
        return { ...sec, columns: updatedCols };
      })
    );
    setHasChanges(true);
  };

  // Add Item to a Column
  const addItemToColumn = (sectionId: string, colIdx: number) => {
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const updatedCols = [...sec.columns];
        const currentItems = updatedCols[colIdx].items || [];
        updatedCols[colIdx] = {
          ...updatedCols[colIdx],
          items: [...currentItems, 'New curriculum item'],
        };
        return { ...sec, columns: updatedCols };
      })
    );
    setHasChanges(true);
  };

  // Update Item in Column
  const updateItemInColumn = (
    sectionId: string,
    colIdx: number,
    itemIdx: number,
    val: string
  ) => {
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const updatedCols = [...sec.columns];
        const newItems = [...updatedCols[colIdx].items];
        newItems[itemIdx] = val;
        updatedCols[colIdx] = { ...updatedCols[colIdx], items: newItems };
        return { ...sec, columns: updatedCols };
      })
    );
    setHasChanges(true);
  };

  // Remove Item from Column
  const removeItemFromColumn = (
    sectionId: string,
    colIdx: number,
    itemIdx: number
  ) => {
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const updatedCols = [...sec.columns];
        const newItems = updatedCols[colIdx].items.filter((_, i) => i !== itemIdx);
        updatedCols[colIdx] = { ...updatedCols[colIdx], items: newItems };
        return { ...sec, columns: updatedCols };
      })
    );
    setHasChanges(true);
  };

  // Add New Wing Submit
  const handleAddNewWing = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWingForm.title.trim()) return;

    const newId =
      'wing-' +
      newWingForm.title
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 20) +
      '-' +
      Date.now().toString().slice(-4);

    const newSection: CurriculumSection = {
      id: newId,
      title: newWingForm.title.trim(),
      stageBadge: newWingForm.stageBadge.trim() || 'Academic Stage',
      ageBadge: newWingForm.ageBadge.trim() || 'All Grades',
      badgeVariant: newWingForm.badgeVariant,
      description: newWingForm.description.trim() || undefined,
      columns: [
        {
          title: 'Core Subjects',
          items: ['Subject 1', 'Subject 2'],
        },
        {
          title: 'Practicals & Activities',
          items: ['Practical Work 1', 'Co-curricular 2'],
        },
      ],
    };

    setSections((prev) => [...prev, newSection]);
    setExpandedSectionIds((prev) => ({ ...prev, [newId]: true }));
    setHasChanges(true);
    setIsAddWingModalOpen(false);
    setNewWingForm({
      title: '',
      stageBadge: '',
      ageBadge: '',
      badgeVariant: 'default',
      description: '',
    });
  };

  return (
    <PortalLayout
      role="admin"
      title="Academic Curriculum Management"
      subtitle="Customize wings, stages, subjects, and curriculum details displayed on the public website"
    >
      <AdminWorkspaceTabs group="website" />
      <div className="p-6 max-w-7xl mx-auto space-y-8">
        {/* Top Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-6">
          <div>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-700">
                <Layers className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                  Academic Curriculum Management
                </h1>
                <p className="text-sm text-slate-500 mt-0.5">
                  Update, add, or remove curriculum wings, stages, and subject offerings without altering foundational code.
                </p>
              </div>
            </div>
          </div>

          {/* Action Bar */}
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/academics"
              target="_blank"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 transition-colors shadow-xs"
            >
              <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
              Preview Public Page
            </Link>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsResetModalOpen(true)}
              className="text-xs text-rose-600 border-rose-200 hover:bg-rose-50"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
              Restore Foundation
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsAddWingModalOpen(true)}
              className="text-xs border-indigo-200 text-indigo-700 hover:bg-indigo-50"
            >
              <Plus className="w-3.5 h-3.5 mr-1.5" />
              Add Wing
            </Button>

            <Button
              variant="primary"
              size="sm"
              onClick={handleSave}
              disabled={isSaving}
              className={`text-xs px-4 ${
                hasChanges ? 'ring-2 ring-indigo-500 ring-offset-2 animate-pulse' : ''
              }`}
            >
              <Save className="w-3.5 h-3.5 mr-1.5" />
              {isSaving ? 'Saving...' : hasChanges ? 'Save Changes *' : 'Save Changes'}
            </Button>
          </div>
        </div>

        {/* Success Alert */}
        {successMessage && (
          <div className="flex items-center gap-3 p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-sm animate-in fade-in duration-200">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <p className="font-medium">{successMessage}</p>
          </div>
        )}

        {/* Changes Pending Banner */}
        {hasChanges && (
          <div className="flex items-center justify-between gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs sm:text-sm">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>You have unsaved changes in the curriculum. Click <strong>Save Changes</strong> to apply them live.</span>
            </div>
            <Button size="sm" variant="primary" onClick={handleSave} className="text-xs">
              Save Now
            </Button>
          </div>
        )}

        {/* Curriculum Wings List */}
        {!isLoaded ? (
          <div className="py-12 text-center text-slate-400">Loading curriculum data...</div>
        ) : sections.length === 0 ? (
          <Card className="p-12 text-center space-y-4">
            <BookOpen className="w-12 h-12 text-slate-300 mx-auto" />
            <h3 className="text-lg font-bold text-slate-700">No Curriculum Wings Available</h3>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              You can add custom academic wings or restore the foundational defaults.
            </p>
            <div className="flex justify-center gap-3 pt-2">
              <Button onClick={() => setIsAddWingModalOpen(true)}>Add New Wing</Button>
              <Button variant="outline" onClick={handleResetToFoundation}>
                Restore Foundation
              </Button>
            </div>
          </Card>
        ) : (
          <div className="space-y-6">
            {sections.map((section, sIdx) => {
              const isExpanded = expandedSectionIds[section.id] !== false;

              return (
                <div
                  key={section.id}
                  className="bg-white rounded-2xl border border-slate-200 shadow-xs hover:border-slate-300 transition-all overflow-hidden"
                >
                  {/* Wing Header Bar */}
                  <div className="p-5 bg-slate-50/80 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-800 font-bold text-xs flex items-center justify-center shrink-0">
                        {sIdx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-indigo-600 uppercase tracking-wider">
                            {section.stageBadge || 'Stage'}
                          </span>
                          <Badge variant={section.badgeVariant || 'default'} className="text-[10px] px-2 py-0.5">
                            {section.ageBadge || 'Age / Board'}
                          </Badge>
                        </div>
                        <h2 className="text-lg font-bold text-slate-900 truncate mt-0.5">
                          {section.title}
                        </h2>
                      </div>
                    </div>

                    {/* Wing Actions */}
                    <div className="flex items-center gap-1.5 shrink-0 self-end md:self-auto">
                      <button
                        title="Move Up"
                        disabled={sIdx === 0}
                        onClick={() => moveSection(sIdx, 'up')}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                      >
                        <MoveUp className="w-4 h-4" />
                      </button>
                      <button
                        title="Move Down"
                        disabled={sIdx === sections.length - 1}
                        onClick={() => moveSection(sIdx, 'down')}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                      >
                        <MoveDown className="w-4 h-4" />
                      </button>
                      <button
                        title="Delete Wing"
                        onClick={() => setSectionToDelete(section.id)}
                        className="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => toggleSectionExpand(section.id)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/60 transition-colors ml-2"
                      >
                        {isExpanded ? (
                          <>
                            <span>Collapse</span>
                            <ChevronUp className="w-4 h-4" />
                          </>
                        ) : (
                          <>
                            <span>Edit Details</span>
                            <ChevronDown className="w-4 h-4" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Collapsible Wing Content */}
                  {isExpanded && (
                    <div className="p-6 space-y-6">
                      {/* Wing Meta Form */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50/60 border border-slate-100">
                        <div className="space-y-1.5 md:col-span-2">
                          <label className="text-xs font-bold text-slate-700">
                            Wing Title
                          </label>
                          <Input
                            value={section.title}
                            onChange={(e) =>
                              updateSectionField(section.id, 'title', e.target.value)
                            }
                            placeholder="e.g. Primary Wing (Classes I to V)"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-bold text-slate-700">
                            Stage Badge Label
                          </label>
                          <Input
                            value={section.stageBadge}
                            onChange={(e) =>
                              updateSectionField(section.id, 'stageBadge', e.target.value)
                            }
                            placeholder="e.g. Foundational Wing"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-bold text-slate-700">
                            Age / Exam Badge Text
                          </label>
                          <Input
                            value={section.ageBadge}
                            onChange={(e) =>
                              updateSectionField(section.id, 'ageBadge', e.target.value)
                            }
                            placeholder="e.g. Ages 6 to 10 Years"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-bold text-slate-700">
                            Badge Color Theme
                          </label>
                          <select
                            value={section.badgeVariant || 'default'}
                            onChange={(e) =>
                              updateSectionField(
                                section.id,
                                'badgeVariant',
                                e.target.value as 'default' | 'warning' | 'success' | 'info'
                              )
                            }
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          >
                            <option value="default">Indigo / Navy (Default)</option>
                            <option value="warning">Amber / Gold (Warning)</option>
                            <option value="success">Emerald / Green (Success)</option>
                            <option value="info">Sky / Blue (Info)</option>
                          </select>
                        </div>

                        <div className="space-y-1.5 md:col-span-3">
                          <label className="text-xs font-bold text-slate-700">
                            Overview / Description (Optional)
                          </label>
                          <textarea
                            rows={2}
                            value={section.description || ''}
                            onChange={(e) =>
                              updateSectionField(section.id, 'description', e.target.value)
                            }
                            placeholder="Provide descriptive background or educational objectives for this wing..."
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 leading-relaxed resize-y"
                          />
                        </div>
                      </div>

                      {/* Columns Section */}
                      <div className="space-y-4">
                        <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-bold text-slate-800">
                              Curriculum Columns & Subject Groups
                            </h3>
                            <span className="text-xs text-slate-400">
                              ({section.columns.length} columns)
                            </span>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => addColumnToSection(section.id)}
                            className="text-xs text-indigo-600 border-indigo-200 hover:bg-indigo-50"
                          >
                            <Plus className="w-3.5 h-3.5 mr-1" />
                            Add Column
                          </Button>
                        </div>

                        {/* Grid of Columns */}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                          {section.columns.map((column, cIdx) => (
                            <div
                              key={cIdx}
                              className="p-4 rounded-xl border border-slate-200 bg-white shadow-xs space-y-3 flex flex-col justify-between"
                            >
                              <div className="space-y-3">
                                {/* Column Header */}
                                <div className="flex items-center justify-between gap-2">
                                  <input
                                    type="text"
                                    value={column.title}
                                    onChange={(e) =>
                                      updateColumnTitle(section.id, cIdx, e.target.value)
                                    }
                                    placeholder="Column Title"
                                    className="font-bold text-xs sm:text-sm text-slate-900 border-b border-transparent hover:border-slate-300 focus:border-indigo-500 focus:outline-none w-full pb-0.5"
                                  />
                                  <button
                                    title="Delete Column"
                                    onClick={() => removeColumn(section.id, cIdx)}
                                    className="text-slate-400 hover:text-rose-600 p-1 rounded-md transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>

                                {/* Items List */}
                                <div className="space-y-2">
                                  <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                                    Subjects / Offerings
                                  </span>
                                  <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                                    {column.items.map((item, iIdx) => (
                                      <div
                                        key={iIdx}
                                        className="flex items-center gap-1.5 group"
                                      >
                                        <span className="text-slate-400 text-xs">•</span>
                                        <input
                                          type="text"
                                          value={item}
                                          onChange={(e) =>
                                            updateItemInColumn(
                                              section.id,
                                              cIdx,
                                              iIdx,
                                              e.target.value
                                            )
                                          }
                                          className="text-xs text-slate-700 bg-slate-50 group-hover:bg-slate-100/80 px-2 py-1.5 rounded-lg w-full border border-slate-200/60 focus:bg-white focus:border-indigo-500 focus:outline-none"
                                        />
                                        <button
                                          title="Remove Item"
                                          onClick={() =>
                                            removeItemFromColumn(section.id, cIdx, iIdx)
                                          }
                                          className="text-slate-300 hover:text-rose-500 p-1 rounded-sm opacity-0 group-hover:opacity-100 transition-opacity"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </div>

                              {/* Add Subject Item Button */}
                              <button
                                onClick={() => addItemToColumn(section.id, cIdx)}
                                className="w-full mt-2 py-1.5 border border-dashed border-slate-300 rounded-lg text-xs font-semibold text-indigo-600 hover:bg-indigo-50 hover:border-indigo-300 transition-colors flex items-center justify-center gap-1"
                              >
                                <Plus className="w-3 h-3" />
                                Add Subject / Item
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add New Wing Modal */}
      <Modal
        isOpen={isAddWingModalOpen}
        onClose={() => setIsAddWingModalOpen(false)}
        title="Add New Academic Curriculum Wing"
        maxWidth="lg"
      >
        <form onSubmit={handleAddNewWing} className="p-6 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700">
              Wing Title *
            </label>
            <Input
              required
              placeholder="e.g. Vocational & Skill Training Wing"
              value={newWingForm.title}
              onChange={(e) =>
                setNewWingForm({ ...newWingForm, title: e.target.value })
              }
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">
                Stage Badge
              </label>
              <Input
                placeholder="e.g. Skill Stage"
                value={newWingForm.stageBadge}
                onChange={(e) =>
                  setNewWingForm({ ...newWingForm, stageBadge: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">
                Age / Board Badge
              </label>
              <Input
                placeholder="e.g. Classes VI to XII"
                value={newWingForm.ageBadge}
                onChange={(e) =>
                  setNewWingForm({ ...newWingForm, ageBadge: e.target.value })
                }
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700">
              Badge Color Style
            </label>
            <select
              value={newWingForm.badgeVariant}
              onChange={(e) =>
                setNewWingForm({
                  ...newWingForm,
                  badgeVariant: e.target.value as 'default' | 'warning' | 'success' | 'info',
                })
              }
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white focus:ring-2 focus:ring-indigo-500"
            >
              <option value="default">Indigo / Slate (Default)</option>
              <option value="warning">Amber (Warning)</option>
              <option value="success">Green (Success)</option>
              <option value="info">Sky Blue (Info)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700">
              Description (Optional)
            </label>
            <textarea
              rows={3}
              placeholder="Summary of this academic wing's educational objectives and features..."
              value={newWingForm.description}
              onChange={(e) =>
                setNewWingForm({ ...newWingForm, description: e.target.value })
              }
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsAddWingModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create Wing
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirm Delete Section Modal */}
      <Modal
        isOpen={Boolean(sectionToDelete)}
        onClose={() => setSectionToDelete(null)}
        title="Confirm Curriculum Wing Removal"
        maxWidth="sm"
      >
        <div className="p-6 space-y-4">
          <p className="text-sm text-slate-600">
            Are you sure you want to remove this academic wing? This will remove all its subject groups and details from the curriculum.
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSectionToDelete(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={handleConfirmDeleteSection}
            >
              Remove Wing
            </Button>
          </div>
        </div>
      </Modal>

      {/* Confirm Reset to Foundation Modal */}
      <Modal
        isOpen={isResetModalOpen}
        onClose={() => setIsResetModalOpen(false)}
        title="Restore Foundation Curriculum Structure"
        maxWidth="sm"
      >
        <div className="p-6 space-y-4">
          <div className="flex items-start gap-3 text-amber-800 bg-amber-50 p-3 rounded-xl border border-amber-200">
            <Info className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <p className="text-xs leading-relaxed">
              This will reset all curriculum wings, subjects, and streams back to the official built-in institutional structure (Primary Wing, Middle School, Secondary Wing, and Senior Secondary Streams).
            </p>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsResetModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handleResetToFoundation}
              className="bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              Restore Foundation
            </Button>
          </div>
        </div>
      </Modal>
    </PortalLayout>
  );
}
