import {
  BookOpenCheck,
  Check,
  CheckCheck,
  Download,
  Edit3,
  FileCheck2,
  Loader2,
  Lock,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  downloadImprovedDocument,
  fetchDocumentImprovement,
  generateImprovementOnServer,
  logSystemEvent,
  saveDocumentImprovement,
} from '../../lib/officeApi';
import type {
  DocumentImprovementRecord,
  DocumentMistakeRecord,
  ImprovementChangeItem,
  ImprovementMode,
  OfficeDocumentRecord,
} from '../../types';

const MODES: {
  id: ImprovementMode;
  code: string;
  label: string;
  subtitle: string;
}[] = [
  {
    id: 'basic',
    code: 'A',
    label: 'Basic Correction',
    subtitle: 'Fix spelling, grammar, and punctuation cleanly',
  },
  {
    id: 'professional',
    code: 'B',
    label: 'Professional Writing',
    subtitle: 'Elevate ordinary phrasing into corporate language',
  },
  {
    id: 'advanced',
    code: 'C',
    label: 'Advanced Improvement',
    subtitle: 'Upgrade vocabulary, sentence flow, clarity, and structure',
  },
  {
    id: 'complete',
    code: 'D',
    label: 'Complete Enhancement',
    subtitle: 'Full executive rewrite preserving original meaning & data',
  },
];

function applyApprovedChangesToText(
  originalContent: string,
  changes: ImprovementChangeItem[] = [],
  mode: ImprovementMode,
  fullRewrite: string,
): string {
  const safeChanges = Array.isArray(changes) ? changes : [];
  const accepted = safeChanges.filter((c) => c.decision === 'accepted');
  const rejected = safeChanges.filter((c) => c.decision === 'rejected');

  if (mode === 'complete' && rejected.length === 0 && safeChanges.every((c) => !c.manualText?.trim())) {
    return fullRewrite || originalContent || '';
  }

  let output = originalContent || '';
  for (const item of accepted) {
    const target = item.originalSegment?.trim();
    const replacement = (item.manualText?.trim() || item.improvedSegment || '').trim();
    if (!target || !replacement) continue;
    if (output.includes(target)) {
      output = output.replace(target, replacement);
    }
  }
  return output;
}

export function DepartmentImprovementPanel({
  documents,
  activeDocument,
  mistakes,
  onSelectDocument,
  onGoToUpload,
  onGoToAnalysis,
}: {
  documents: OfficeDocumentRecord[];
  activeDocument: OfficeDocumentRecord | null;
  mistakes: DocumentMistakeRecord[];
  onSelectDocument: (id: string) => void;
  onGoToUpload: () => void;
  onGoToAnalysis: () => void;
}) {
  const [mode, setMode] = useState<ImprovementMode>('professional');
  const [record, setRecord] = useState<DocumentImprovementRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<'docx' | 'txt' | null>(null);
  const [editingChangeId, setEditingChangeId] = useState<string | null>(null);
  const [editingAppliedDirect, setEditingAppliedDirect] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!activeDocument) {
      setRecord(null);
      return;
    }

    let cancelled = false;
    setError('');
    setNotice('');
    setEditingChangeId(null);
    setEditingAppliedDirect(false);

    async function loadOrGenerate() {
      if (!activeDocument) return;
      setLoading(true);
      try {
        const cached = await fetchDocumentImprovement(activeDocument.id, mode);
        if (cancelled) return;
        if (cached) {
          setRecord(cached);
          setLoading(false);
          return;
        }

        const generated = await generateImprovementOnServer({
          title: activeDocument.title,
          originalContent: activeDocument.originalContent,
          mode,
          mistakes: mistakes.map((m) => ({
            sentenceText: m.sentenceText,
            incorrectPhrase: m.incorrectPhrase,
            category: m.category,
            suggestedCorrection: m.suggestedCorrection,
          })),
          excelSheets: activeDocument.excelSheets || [],
        });

        if (cancelled) return;

        const initializedChanges: ImprovementChangeItem[] = (generated.changes || []).map((c) => ({
          ...c,
          decision: 'accepted',
          manualText: '',
        }));

        const initialApplied =
          mode === 'complete' && generated.improvedContent
            ? generated.improvedContent
            : applyApprovedChangesToText(
                activeDocument.originalContent,
                initializedChanges,
                mode,
                generated.improvedContent,
              );

        const saved = await saveDocumentImprovement(activeDocument.id, {
          mode,
          userId: activeDocument.userId,
          documentId: activeDocument.id,
          summary: generated.summary,
          improvedContent: generated.improvedContent,
          appliedContent: initialApplied,
          changes: initializedChanges,
          vocabularySuggestions: generated.vocabularySuggestions || [],
          structuralNotes: generated.structuralNotes || [],
        });

        if (cancelled) return;
        setRecord(saved);
        void logSystemEvent({
          action: 'IMPROVEMENT_GENERATED',
          stage: `Mode:${mode}`,
          status: 'success',
          documentId: activeDocument.id,
          message: `Generated ${mode} improvement for "${activeDocument.fileName}" (${initializedChanges.length} suggestions).`,
        });
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load document improvements.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadOrGenerate();
    return () => {
      cancelled = true;
    };
  }, [activeDocument?.id, mode]);

  async function handleRegenerate() {
    if (!activeDocument || loading) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const generated = await generateImprovementOnServer({
        title: activeDocument.title,
        originalContent: activeDocument.originalContent,
        mode,
        mistakes: mistakes.map((m) => ({
          sentenceText: m.sentenceText,
          incorrectPhrase: m.incorrectPhrase,
          category: m.category,
          suggestedCorrection: m.suggestedCorrection,
        })),
        excelSheets: activeDocument.excelSheets || [],
      });

      const initializedChanges: ImprovementChangeItem[] = (generated.changes || []).map((c) => ({
        ...c,
        decision: 'accepted',
        manualText: '',
      }));

      const initialApplied =
        mode === 'complete' && generated.improvedContent
          ? generated.improvedContent
          : applyApprovedChangesToText(
              activeDocument.originalContent,
              initializedChanges,
              mode,
              generated.improvedContent,
            );

      const saved = await saveDocumentImprovement(activeDocument.id, {
        mode,
        userId: activeDocument.userId,
        documentId: activeDocument.id,
        summary: generated.summary,
        improvedContent: generated.improvedContent,
        appliedContent: initialApplied,
        changes: initializedChanges,
        vocabularySuggestions: generated.vocabularySuggestions || [],
        structuralNotes: generated.structuralNotes || [],
      });
      setRecord(saved);
      setNotice('Fresh AI enhancement generated and saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Regeneration failed.');
    } finally {
      setLoading(false);
    }
  }

  async function persistRecord(next: DocumentImprovementRecord, successNote?: string) {
    if (!activeDocument) return;
    setSaving(true);
    setError('');
    try {
      const saved = await saveDocumentImprovement(activeDocument.id, {
        mode: next.mode,
        userId: next.userId,
        documentId: activeDocument.id,
        summary: next.summary,
        improvedContent: next.improvedContent,
        appliedContent: next.appliedContent,
        changes: next.changes,
        vocabularySuggestions: next.vocabularySuggestions,
        structuralNotes: next.structuralNotes,
      });
      setRecord(saved);
      if (successNote) setNotice(successNote);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save changes.');
    } finally {
      setSaving(false);
    }
  }

  function updateChangeItem(id: string, patch: Partial<ImprovementChangeItem>) {
    if (!record) return;
    const nextChanges = record.changes.map((c) => (c.id === id ? { ...c, ...patch } : c));
    setRecord({ ...record, changes: nextChanges });
  }

  async function handleAcceptAllAndApply() {
    if (!record || !activeDocument) return;
    const allAccepted = record.changes.map((c) => ({ ...c, decision: 'accepted' as const }));
    const nextApplied = applyApprovedChangesToText(
      activeDocument.originalContent,
      allAccepted,
      record.mode,
      record.improvedContent,
    );
    await persistRecord(
      { ...record, changes: allAccepted, appliedContent: nextApplied },
      'All approved suggestions applied while preserving original document.',
    );
  }

  async function handleApplySelected() {
    if (!record || !activeDocument) return;
    const nextApplied = applyApprovedChangesToText(
      activeDocument.originalContent,
      record.changes,
      record.mode,
      record.improvedContent,
    );
    await persistRecord(
      { ...record, appliedContent: nextApplied },
      'Approved corrections applied to improved version.',
    );
  }

  async function handleExport(fmt: 'docx' | 'txt') {
    if (!activeDocument || !record) return;
    const exportText = (record.appliedContent || record.improvedContent || activeDocument.originalContent).trim();
    if (!exportText) return;
    setExportingFmt(fmt);
    setError('');
    try {
      await downloadImprovedDocument({
        title: activeDocument.title,
        content: exportText,
        format: fmt,
      });
      void logSystemEvent({
        action: 'DOCUMENT_EXPORTED',
        stage: fmt.toUpperCase(),
        status: 'success',
        documentId: activeDocument.id,
        message: `Exported improved "${activeDocument.fileName}" as .${fmt}.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExportingFmt(null);
    }
  }

  const diffPreview = useMemo(() => {
    if (!activeDocument || !record) return { origLines: [], newLines: [] };
    const origLines = (activeDocument.originalContent || '').split(/\n/);
    const targetText =
      record.appliedContent || record.improvedContent || activeDocument.originalContent || '';
    const newLines = targetText.split(/\n/);
    return { origLines, newLines };
  }, [activeDocument, record]);

  const counts = useMemo(() => {
    const list = Array.isArray(record?.changes) ? record.changes : [];
    return {
      accepted: list.filter((c) => c.decision === 'accepted').length,
      rejected: list.filter((c) => c.decision === 'rejected').length,
      pending: list.filter((c) => c.decision === 'pending').length,
    };
  }, [record]);

  if (!activeDocument) {
    return (
      <div className="obsidian-surface rounded-2xl p-8 text-center">
        <Sparkles className="mx-auto h-10 w-10 text-[#fbd47c]" />
        <h2 className="mt-3 font-editorial text-2xl font-semibold text-[#fffaf0]">
          Department 3 — Document Improvement & Conversion
        </h2>
        <p className="mx-auto mt-2 max-w-md text-[13.5px] text-[#c8d3e3]">
          Upload and analyze a document first so this conversion studio can refine wording, apply
          approved edits, and export your improved file.
        </p>
        <button
          type="button"
          onClick={onGoToUpload}
          className="gold-cta-btn mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold"
        >
          Go to Upload Department
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header + Document Selector */}
      <div className="obsidian-surface rounded-2xl p-5">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <p className="text-[11.5px] font-semibold tracking-[0.14em] text-[#93c5fd] uppercase">
              Department 03 · Improvement &amp; Conversion
            </p>
            <h2 className="mt-1 font-editorial text-2xl font-semibold text-[#fffaf0]">
              {activeDocument.title}
            </h2>
            <p className="mt-1 text-[12.5px] text-[#c8d3e3]">
              Original document remains safely preserved. Choose an improvement level, review every
              change, edit manually, and export.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {documents.length > 1 && (
              <select
                value={activeDocument.id}
                onChange={(e) => onSelectDocument(e.target.value)}
                aria-label="Select document to improve"
                className="rounded-xl border border-[#f5c768]/25 bg-[#081734] px-3 py-2 text-[12.5px] text-[#fffaf0] focus:border-[#fbd47c] focus:outline-none"
              >
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fileName}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={onGoToAnalysis}
              className="rounded-xl border border-[#f5c768]/25 bg-[#0b1d3e] px-3 py-2 text-[12.5px] font-medium text-[#f8f5ee] hover:border-[#fbd47c]/55 whitespace-nowrap shrink-0"
            >
              View Analysis
            </button>

            <button
              type="button"
              onClick={handleRegenerate}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#f5c768]/25 bg-[#0b1d3e] px-3 py-2 text-[12.5px] font-medium text-[#f8f5ee] hover:border-[#fbd47c]/55 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#fbd47c] ${loading ? 'animate-spin' : ''}`} />
              <span>Regenerate</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExport('txt')}
              disabled={!record || exportingFmt !== null}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#f5c768]/25 bg-[#0b1d3e] px-3 py-2 text-[12.5px] font-medium text-[#fffaf0] hover:border-[#fbd47c]/55 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-[#fbd47c]" />
              <span>{exportingFmt === 'txt' ? 'Exporting…' : '.TXT'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExport('docx')}
              disabled={!record || exportingFmt !== null}
              className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold hover:brightness-105 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{exportingFmt === 'docx' ? 'Preparing DOCX…' : 'Download .DOCX'}</span>
            </button>
          </div>
        </div>

        {/* 4 Modes Selector (A, B, C, D) */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {MODES.map((m) => {
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className={`rounded-xl border p-3.5 text-left transition-colors ${
                  active
                    ? 'border-[#fbd47c]/80 bg-[#1a3a7a]/65 shadow-[0_0_24px_-8px_rgba(245,199,104,0.45)]'
                    : 'border-[#f5c768]/18 bg-[#081734]/85 hover:border-[#fbd47c]/45'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex h-6 w-6 items-center justify-center rounded-md text-[11.5px] font-bold ${
                      active ? 'gold-cta-btn' : 'bg-[#0b1d3e] text-[#c8d3e3] border border-[#f5c768]/20'
                    }`}
                  >
                    {m.code}
                  </span>
                  {active && (
                    <span className="text-[11px] font-medium text-[#fbd47c]">Active mode</span>
                  )}
                </div>
                <p className="mt-2 font-heading text-[13.5px] font-semibold text-[#fffaf0]">
                  {m.label}
                </p>
                <p className="mt-1 text-[11.5px] leading-snug text-[#c8d3e3]">{m.subtitle}</p>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-[12.5px] text-rose-200">
            {error}
          </div>
        )}
        {notice && (
          <div className="mt-4 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-[12.5px] text-emerald-200">
            {notice}
          </div>
        )}
      </div>

      {loading ? (
        <div className="obsidian-surface flex flex-col items-center justify-center rounded-2xl p-12 text-center">
          <Loader2 className="h-8 w-8 animate-spin text-[#fbd47c]" />
          <p className="mt-3 font-heading text-[15px] font-medium text-[#fffaf0]">
            Generating {MODES.find((x) => x.id === mode)?.label} transformation…
          </p>
          <p className="mt-1 text-[12.5px] text-[#c8d3e3]">
            Preparing sentence-by-sentence alternatives, vocabulary upgrades, and structured edits.
          </p>
        </div>
      ) : record ? (
        <>
          {/* Summary + Action Controls */}
          <div className="grid gap-5 lg:grid-cols-[1.2fr_0.8fr]">
            <div className="obsidian-soft rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-heading text-[15px] font-semibold text-[#fffaf0]">
                    Enhancement Overview
                  </h3>
                  <p className="mt-1 text-[13px] leading-relaxed text-[#f8f5ee]">
                    {record.summary || 'AI generated a clean improvement pass for this document.'}
                  </p>
                </div>
              </div>

              {(record.structuralNotes?.length || 0) > 0 && (
                <div className="mt-4 border-t border-[#f5c768]/20 pt-3">
                  <p className="text-[11.5px] font-semibold uppercase tracking-wider text-[#fbd47c]">
                    Structural &amp; Flow Recommendations
                  </p>
                  <ul className="mt-2 space-y-1.5 text-[12.5px] text-[#f8f5ee]">
                    {(record.structuralNotes || []).map((note, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#fbd47c]" />
                        <span>{note}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Better Vocabulary Suggestions */}
            <div className="obsidian-soft rounded-2xl p-5">
              <div className="flex items-center gap-2">
                <BookOpenCheck className="h-4 w-4 text-[#fbd47c]" />
                <h3 className="font-heading text-[15px] font-semibold text-[#fffaf0]">
                  Vocabulary Alternatives
                </h3>
              </div>
              {!record.vocabularySuggestions || record.vocabularySuggestions.length === 0 ? (
                <p className="mt-3 text-[12.5px] text-[#c8d3e3]">
                  Vocabulary is concise for this mode.
                </p>
              ) : (
                <div className="mt-3 max-h-[210px] space-y-2.5 overflow-y-auto pr-1">
                  {record.vocabularySuggestions.map((v, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[#f5c768]/18 bg-[#081734]/90 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <span className="font-semibold text-[#fbd47c]">{v.word}</span>
                        <span className="text-[#93c5fd]">
                          {(v.alternatives || []).slice(0, 3).join(' · ')}
                        </span>
                      </div>
                      {v.context && (
                        <p className="mt-1 text-[11.5px] text-[#c8d3e3]">{v.context}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Interactive Suggestion Review List */}
          <div className="obsidian-surface rounded-2xl p-5">
            <div className="flex flex-col justify-between gap-3 border-b border-[#f5c768]/20 pb-4 sm:flex-row sm:items-center">
              <div>
                <h3 className="font-heading text-[15.5px] font-semibold text-[#fffaf0]">
                  Sentence &amp; Phrasing Suggestions ({(record.changes || []).length})
                </h3>
                <p className="mt-0.5 text-[12px] text-[#c8d3e3] tabular-nums">
                  {counts.accepted} accepted · {counts.rejected} rejected · {counts.pending} pending
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleApplySelected()}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#f5c768]/25 bg-[#0b1d3e] px-3.5 py-2 text-[12.5px] font-medium text-[#fffaf0] hover:border-[#fbd47c]/55 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <FileCheck2 className="h-3.5 w-3.5 text-[#fbd47c]" />
                  <span>{saving ? 'Saving…' : 'Apply Approved Corrections'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleAcceptAllAndApply()}
                  disabled={saving}
                  className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-semibold hover:brightness-105 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  <span>Accept &amp; Apply All</span>
                </button>
              </div>
            </div>

            {(record.changes || []).length === 0 ? (
              <p className="py-6 text-center text-[13px] text-[#c8d3e3]">
                No granular line edits listed — inspect the full Side-by-Side comparison below.
              </p>
            ) : (
              <div className="mt-4 max-h-[420px] space-y-3 overflow-y-auto pr-1">
                {(record.changes || []).map((c) => {
                  const isEditing = editingChangeId === c.id;
                  const finalReplacement = c.manualText?.trim() || c.improvedSegment;
                  return (
                    <div
                      key={c.id}
                      className={`rounded-xl border p-4 transition-colors ${
                        c.decision === 'accepted'
                          ? 'border-[#fbd47c]/40 bg-[#0b1d3e]/90'
                          : c.decision === 'rejected'
                            ? 'border-[#f5c768]/12 bg-[#07142b]/65 opacity-65'
                            : 'border-[#60a5fa]/35 bg-[#081734]'
                      }`}
                    >
                      <div className="grid gap-3 lg:grid-cols-2">
                        <div className="rounded-lg border border-rose-400/25 bg-rose-500/[0.08] p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-300">
                            Original
                          </p>
                          <p className="mt-1 text-[13px] leading-relaxed text-rose-100/90 line-through decoration-rose-400/60">
                            {c.originalSegment}
                          </p>
                        </div>

                        <div className="rounded-lg border border-[#34d399]/30 bg-emerald-500/[0.08] p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6ee7b7]">
                            {c.manualText?.trim() ? 'Manually Edited Correction' : 'Improved'}
                          </p>
                          {isEditing ? (
                            <div className="mt-1.5 space-y-2">
                              <textarea
                                value={c.manualText || c.improvedSegment}
                                onChange={(e) =>
                                  updateChangeItem(c.id, {
                                    manualText: e.target.value,
                                    decision: 'accepted',
                                  })
                                }
                                rows={2}
                                className="w-full rounded-lg border border-[#f5c768]/30 bg-[#07142b] px-3 py-2 text-[13px] text-[#fffaf0] focus:border-[#fbd47c] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setEditingChangeId(null)}
                                className="gold-cta-btn rounded-lg px-2.5 py-1 text-[11.5px] font-semibold"
                              >
                                Done editing
                              </button>
                            </div>
                          ) : (
                            <p className="mt-1 text-[13px] leading-relaxed text-emerald-50">
                              {finalReplacement}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-[12px] text-[#c8d3e3]">
                          {c.reason}
                          {c.vocabularyNotes ? ` · Vocabulary: ${c.vocabularyNotes}` : ''}
                        </p>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateChangeItem(c.id, { decision: 'accepted' })}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                              c.decision === 'accepted'
                                ? 'gold-cta-btn font-semibold'
                                : 'border border-[#f5c768]/20 text-[#c8d3e3] hover:bg-[#081734]'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Accept</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => updateChangeItem(c.id, { decision: 'rejected' })}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                              c.decision === 'rejected'
                                ? 'bg-rose-500 text-white'
                                : 'border border-[#f5c768]/20 text-[#c8d3e3] hover:bg-[#081734]'
                            }`}
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>Reject</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingChangeId(isEditing ? null : c.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#f5c768]/20 px-2.5 py-1.5 text-[11.5px] font-medium text-[#c8d3e3] hover:bg-[#081734]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>Edit</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Side-by-Side Before and After Comparison */}
          <div className="obsidian-surface rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f5c768]/20 pb-4">
              <div>
                <h3 className="font-heading text-[16px] font-semibold text-[#fffaf0]">
                  Before &amp; After Side-by-Side Comparison
                </h3>
                <p className="mt-0.5 text-[12px] text-[#c8d3e3]">
                  Original document stays locked on the left; improved version updates on the
                  right and can be edited manually before exporting.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingAppliedDirect((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#f5c768]/25 bg-[#0b1d3e] px-3 py-1.5 text-[12px] font-medium text-[#fffaf0] hover:border-[#fbd47c]/55"
                >
                  <Edit3 className="h-3.5 w-3.5 text-[#fbd47c]" />
                  <span>{editingAppliedDirect ? 'Highlight Diff View' : 'Edit Final Text Manually'}</span>
                </button>
                {editingAppliedDirect && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void persistRecord(record, 'Manual edits saved to improved version.')
                    }
                    className="gold-cta-btn rounded-xl px-3 py-1.5 text-[12px] font-semibold hover:brightness-105 disabled:opacity-50"
                  >
                    Save Manual Edits
                  </button>
                )}
              </div>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              {/* Left: Original Preserved Document */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#f5c768]/20 bg-[#07142b]">
                <div className="flex items-center justify-between border-b border-[#f5c768]/18 bg-[#0b1d3e] px-4 py-2.5 text-[12px]">
                  <span className="flex items-center gap-1.5 font-medium text-[#f8f5ee]">
                    <Lock className="h-3.5 w-3.5 text-[#fbd47c]" />
                    Before · Original Document (Preserved)
                  </span>
                  <span className="font-mono-tabular text-[11px] text-[#c8d3e3]">
                    {diffPreview.origLines.length} lines
                  </span>
                </div>
                <div className="max-h-[480px] space-y-1.5 overflow-y-auto p-4 text-[13.5px] leading-relaxed text-[#c8d3e3]">
                  {diffPreview.origLines.map((line, i) => {
                    const changed =
                      line.trim().length > 0 && diffPreview.newLines[i]?.trim() !== line.trim();
                    return (
                      <p
                        key={i}
                        className={`rounded px-2 py-0.5 whitespace-pre-wrap ${
                          changed ? 'bg-rose-500/12 text-rose-100' : ''
                        }`}
                      >
                        {line || '\u00A0'}
                      </p>
                    );
                  })}
                </div>
              </div>

              {/* Right: Improved Document */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#fbd47c]/40 bg-[#07142b]">
                <div className="flex items-center justify-between border-b border-[#f5c768]/25 bg-[#0e2857] px-4 py-2.5 text-[12px]">
                  <span className="font-medium text-[#fbd47c]">
                    After · Improved Document ({MODES.find((x) => x.id === mode)?.label})
                  </span>
                  <span className="font-mono-tabular text-[11px] text-[#6ee7b7]">
                    Ready for export
                  </span>
                </div>

                {editingAppliedDirect ? (
                  <textarea
                    value={record.appliedContent || record.improvedContent}
                    onChange={(e) => setRecord({ ...record, appliedContent: e.target.value })}
                    rows={18}
                    className="min-h-[420px] w-full resize-y bg-transparent p-4 text-[13.5px] leading-relaxed text-[#fffaf0] focus:outline-none"
                  />
                ) : (
                  <div className="max-h-[480px] space-y-1.5 overflow-y-auto p-4 text-[13.5px] leading-relaxed text-[#fffaf0]">
                    {diffPreview.newLines.map((line, i) => {
                      const changed =
                        line.trim().length > 0 && diffPreview.origLines[i]?.trim() !== line.trim();
                      return (
                        <p
                          key={i}
                          className={`rounded px-2 py-0.5 whitespace-pre-wrap ${
                            changed
                              ? 'border-l-2 border-[#fbd47c] bg-[#f5c768]/10 text-[#fffaf0]'
                              : ''
                          }`}
                        >
                          {line || '\u00A0'}
                        </p>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
