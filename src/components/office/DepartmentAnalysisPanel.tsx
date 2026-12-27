import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  MessageSquareText,
  Sparkles,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type {
  DocumentMistakeRecord,
  MistakeCategory,
  OfficeDocumentRecord,
} from '../../types';

const CATEGORY_LIST: ('All' | MistakeCategory)[] = [
  'All',
  'Spelling',
  'Grammar',
  'Sentence Formation',
  'Punctuation',
  'Word Usage',
  'Repeated Words',
  'Missing Words',
  'Clarity',
  'Vocabulary',
  'Paragraph Structure',
  'Writing Quality',
];

function getPhraseAnnotationClass(category: MistakeCategory, isActive: boolean): string {
  const activeRing = isActive ? 'mistake-circle-active' : '';
  if (category === 'Spelling') {
    return `mistake-spelling ${isActive ? 'ring-2 ring-rose-400' : ''}`;
  }
  if (category === 'Grammar' || category === 'Punctuation' || category === 'Sentence Formation') {
    return `mistake-circle ${activeRing}`;
  }
  return `mistake-circle ${activeRing}`;
}

export function DepartmentAnalysisPanel({
  documents,
  activeDocument,
  mistakes,
  loadingMistakes,
  onSelectDocument,
  onGoToUpload,
  onGoToImprovement,
}: {
  documents: OfficeDocumentRecord[];
  activeDocument: OfficeDocumentRecord | null;
  mistakes: DocumentMistakeRecord[];
  loadingMistakes: boolean;
  onSelectDocument: (id: string) => void;
  onGoToUpload: () => void;
  onGoToImprovement: () => void;
}) {
  const [categoryFilter, setCategoryFilter] = useState<'All' | MistakeCategory>('All');
  const [selectedMistakeId, setSelectedMistakeId] = useState<string>('');

  const filteredMistakes = useMemo(() => {
    if (categoryFilter === 'All') return mistakes;
    return mistakes.filter((m) => m.category === categoryFilter);
  }, [mistakes, categoryFilter]);

  const activeMistake =
    filteredMistakes.find((m) => m.id === selectedMistakeId) ||
    filteredMistakes[0] ||
    null;

  const paragraphs = useMemo(() => {
    if (!activeDocument?.originalContent) return [];
    return activeDocument.originalContent
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
  }, [activeDocument?.originalContent]);

  function renderAnnotatedParagraph(paragraphText: string, pIdx: number): ReactNode {
    const paraMistakes = filteredMistakes.filter((m) => {
      if (m.blockIndex === pIdx) return true;
      const phrase = (m.incorrectPhrase || '').toLowerCase();
      return phrase ? paragraphText.toLowerCase().includes(phrase) : false;
    });

    if (paraMistakes.length === 0) {
      return <span>{paragraphText}</span>;
    }

    // Build non-overlapping highlight spans inside paragraphText
    const spans: {
      start: number;
      end: number;
      mistake: DocumentMistakeRecord;
    }[] = [];

    const lowerPara = paragraphText.toLowerCase();
    for (const m of paraMistakes) {
      const target = (m.incorrectPhrase || '').trim();
      if (!target) continue;
      const idx = lowerPara.indexOf(target.toLowerCase());
      if (idx >= 0) {
        const overlaps = spans.some(
          (s) => Math.max(s.start, idx) < Math.min(s.end, idx + target.length),
        );
        if (!overlaps) {
          spans.push({ start: idx, end: idx + target.length, mistake: m });
        }
      }
    }

    spans.sort((a, b) => a.start - b.start);
    if (spans.length === 0) {
      return <span className="mistake-sentence-highlight">{paragraphText}</span>;
    }

    const parts: ReactNode[] = [];
    let cursor = 0;
    spans.forEach((sp, i) => {
      if (sp.start > cursor) {
        parts.push(<span key={`t-${i}`}>{paragraphText.slice(cursor, sp.start)}</span>);
      }
      const isSelected = activeMistake?.id === sp.mistake.id;
      parts.push(
        <button
          key={`m-${sp.mistake.id}-${i}`}
          type="button"
          onClick={() => setSelectedMistakeId(sp.mistake.id)}
          className={getPhraseAnnotationClass(sp.mistake.category, isSelected)}
          title={`${sp.mistake.category}: Click to inspect correction`}
        >
          {paragraphText.slice(sp.start, sp.end)}
        </button>,
      );
      cursor = sp.end;
    });
    if (cursor < paragraphText.length) {
      parts.push(<span key="tail">{paragraphText.slice(cursor)}</span>);
    }

    return <span className="mistake-sentence-highlight">{parts}</span>;
  }

  if (!activeDocument) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <AlertCircle className="h-9 w-9 text-[#fb7185]" />
        <h2 className="mt-4 font-editorial text-2xl font-semibold text-[#fffaf0]">
          No Document Active for Analysis
        </h2>
        <p className="mt-2 max-w-md text-[13.5px] text-[#c8d3e3]">
          Submit a PDF, Word, Excel, or Text file in Department 1 to launch visual sentence-level
          mistake detection.
        </p>
        <button
          type="button"
          onClick={onGoToUpload}
          className="gold-cta-btn mt-5 rounded-xl px-5 py-2.5 text-[13px] font-semibold hover:brightness-105"
        >
          Go to Department 01 · Upload
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header + Document Switcher */}
      <div className="flex flex-col justify-between gap-4 border-b border-[#f5c768]/20 pb-4 lg:flex-row lg:items-end">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#fb7185]">
            Department 02 · Sentence-Level Visual Diagnostics
          </p>
          <h2 className="mt-1 font-editorial text-2xl font-semibold text-[#fffaf0] sm:text-[26px]">
            {activeDocument.title}
          </h2>
          <p className="mt-1 text-[12.5px] text-[#c8d3e3]">
            {activeDocument.summaryExecutive}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {documents.length > 1 && (
            <select
              value={activeDocument.id}
              onChange={(e) => {
                setSelectedMistakeId('');
                onSelectDocument(e.target.value);
              }}
              aria-label="Select analyzed document"
              className="rounded-xl border border-[#f5c768]/25 bg-[#081734] px-3 py-2 text-[12.5px] text-[#fffaf0] focus:border-[#fbd47c] focus:outline-none"
            >
              {documents.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.fileName} ({d.mistakeCount} annotations)
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={onGoToImprovement}
            className="gold-cta-btn inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[12.5px] font-semibold hover:brightness-105 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Open in Dept 03 · Improve Document</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Category Filter Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {CATEGORY_LIST.map((cat) => {
          const count =
            cat === 'All'
              ? mistakes.length
              : mistakes.filter((m) => m.category === cat).length;
          if (cat !== 'All' && count === 0) return null;
          const active = categoryFilter === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors tabular-nums ${
                active
                  ? 'border-[#fbd47c] bg-[#f5c768]/20 text-[#fffaf0]'
                  : 'border-[#f5c768]/18 bg-[#081734] text-[#c8d3e3] hover:text-[#fffaf0]'
              }`}
            >
              {cat} ({count})
            </button>
          );
        })}
      </div>

      {/* Main Split: Annotated Original Document Canvas + Selected Explanation Card */}
      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.75fr]">
        {/* Left: Intact Original Document with Visual Circles, Underlines, Highlights & Margin Comments */}
        <div className="obsidian-soft rounded-2xl p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#f5c768]/20 pb-3 text-[11.5px] text-[#9aa9c0]">
            <span className="font-medium text-[#fffaf0]">
              Original Document Inspector (Read-Only · Unmodified)
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-3 w-5 rounded-full border-2 border-rose-500 bg-rose-500/15" />
                Circled Mistake
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 border-b-2 border-rose-400" />
                Spelling Underline
              </span>
            </div>
          </div>

          {loadingMistakes ? (
            <p className="py-10 text-center text-[13px] text-[#c8d3e3]">
              Loading sentence-level annotations…
            </p>
          ) : activeDocument.excelSheets && activeDocument.excelSheets.length > 0 ? (
            /* Excel Spreadsheet Formula-Safe Grid View */
            <div className="max-h-[460px] space-y-5 overflow-auto pr-1">
              {activeDocument.excelSheets.map((sheet) => (
                <div key={sheet.name} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#fbd47c]">
                      <FileSpreadsheet className="h-4 w-4" />
                      <span>{sheet.name}</span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#5eead4]">
                      <Lock className="h-3 w-3" />
                      Numbers &amp; formulas protected
                    </span>
                  </div>
                  <div className="overflow-x-auto rounded-xl border border-[#f5c768]/20 bg-[#07142b]">
                    <table className="w-full border-collapse text-left text-[12.5px]">
                      <tbody>
                        {(sheet.rows || []).map((row, rIdx) => (
                          <tr key={rIdx} className="border-b border-[#f5c768]/10">
                            {(row || []).map((cell) => {
                              const cellMistake = filteredMistakes.find(
                                (m) =>
                                  (m.cellRef && m.cellRef.toUpperCase() === (cell.ref || '').toUpperCase()) ||
                                  (!cell.isNumeric &&
                                    !cell.formula &&
                                    Boolean(m.incorrectPhrase) &&
                                    (cell.rawValue || '').toLowerCase().includes((m.incorrectPhrase || '').toLowerCase())),
                              );
                              return (
                                <td
                                  key={cell.ref}
                                  className="border-r border-white/[0.05] px-3 py-2 align-top"
                                >
                                  <span className="mr-1.5 font-mono-tabular text-[10px] text-[#64748b]">
                                    {cell.ref}
                                  </span>
                                  {cell.formula ? (
                                    <span
                                      title={`Formula protected: ${cell.formula}`}
                                      className="font-mono-tabular text-emerald-300"
                                    >
                                      {cell.rawValue || cell.formula} ({cell.formula})
                                    </span>
                                  ) : cell.isNumeric ? (
                                    <span className="font-mono-tabular text-[#cbd5e1]">
                                      {cell.rawValue}
                                    </span>
                                  ) : cellMistake ? (
                                    <button
                                      type="button"
                                      onClick={() => setSelectedMistakeId(cellMistake.id)}
                                      className={getPhraseAnnotationClass(
                                        cellMistake.category,
                                        activeMistake?.id === cellMistake.id,
                                      )}
                                    >
                                      {cell.rawValue}
                                    </button>
                                  ) : (
                                    <span className="text-[#f1f5f9]">{cell.rawValue}</span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* Prose Document View with Inline Circles + Margin Comments */
            <div className="max-h-[460px] space-y-4 overflow-y-auto pr-2">
              {paragraphs.map((para, pIdx) => {
                const marginNotes = filteredMistakes.filter(
                  (m) =>
                    m.blockIndex === pIdx ||
                    (Boolean(m.incorrectPhrase) &&
                      para.toLowerCase().includes((m.incorrectPhrase || '').toLowerCase())),
                );
                return (
                  <div
                    key={pIdx}
                    className="grid gap-3 rounded-xl border border-[#f5c768]/15 bg-[#07142b] p-4 sm:grid-cols-[1fr_210px]"
                  >
                    <p className="font-serif-writing text-[15.5px] leading-[1.8] text-[#f8f5ee]">
                      {renderAnnotatedParagraph(para, pIdx)}
                    </p>

                    {/* Margin Comment Column */}
                    <div className="space-y-1.5 border-t border-[#f5c768]/15 pt-2 sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0">
                      {marginNotes.length === 0 ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300/90">
                          <CheckCircle2 className="h-3 w-3" />
                          Clean passage
                        </span>
                      ) : (
                        marginNotes.slice(0, 3).map((note) => {
                          const isSelected = activeMistake?.id === note.id;
                          return (
                            <button
                              key={note.id}
                              type="button"
                              onClick={() => setSelectedMistakeId(note.id)}
                              className={`block w-full rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                                isSelected
                                  ? 'border-rose-400 bg-rose-500/22 text-[#fffaf0]'
                                  : 'border-[#f5c768]/15 bg-[#0b1d3e]/75 text-[#c8d3e3] hover:border-rose-400/55'
                              }`}
                            >
                              <span className="font-semibold text-rose-300">{note.category}: </span>
                              <span className="line-clamp-2">{note.incorrectPhrase}</span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: 5-Field Explanation Card + Sentence-by-Sentence Audit List */}
        <div className="space-y-4">
          {activeMistake ? (
            <div className="obsidian-surface rounded-2xl p-5">
              <div className="flex items-center justify-between border-b border-[#f5c768]/20 pb-3">
                <div className="flex items-center gap-2">
                  <MessageSquareText className="h-4 w-4 text-[#fb7185]" />
                  <h3 className="font-heading text-[14.5px] font-semibold text-[#fffaf0]">
                    Mistake Explanation Card
                  </h3>
                </div>
                <span className="font-mono-tabular text-[11px] font-semibold uppercase text-rose-300">
                  {activeMistake.category}
                </span>
              </div>

              <dl className="mt-4 space-y-3 text-[13px]">
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-[#c8d3e3]">
                    1. Original Sentence
                  </dt>
                  <dd className="mt-1 rounded-lg border border-[#f5c768]/18 bg-[#07142b] p-2.5 font-serif-writing text-[#f8f5ee]">
                    &ldquo;{activeMistake.sentenceText}&rdquo;
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-[#c8d3e3]">
                    2. Incorrect Word or Phrase
                  </dt>
                  <dd className="mt-1">
                    <span className="mistake-circle">{activeMistake.incorrectPhrase}</span>
                    {activeMistake.cellRef && (
                      <span className="ml-2 font-mono-tabular text-[11.5px] text-[#fbd47c]">
                        {activeMistake.sheetName} · Cell {activeMistake.cellRef}
                      </span>
                    )}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-[#c8d3e3]">
                    3. Type of Mistake
                  </dt>
                  <dd className="mt-0.5 font-medium text-[#fbd47c]">
                    {activeMistake.category} ({activeMistake.severity} priority)
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-[#c8d3e3]">
                    4. Simple Explanation
                  </dt>
                  <dd className="mt-0.5 leading-relaxed text-[#f8f5ee]">
                    {activeMistake.explanation}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-[#5eead4]">
                    5. Suggested Correction
                  </dt>
                  <dd className="mt-1 rounded-lg border border-emerald-400/35 bg-emerald-500/12 p-2.5 font-medium text-emerald-100">
                    &ldquo;{activeMistake.suggestedCorrection}&rdquo;
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="obsidian-soft rounded-2xl p-6 text-center">
              <CheckCircle2 className="mx-auto h-7 w-7 text-[#fbd47c]" />
              <p className="mt-2 font-heading text-[15px] font-medium text-[#fffaf0]">
                No Errors in This Category
              </p>
              <p className="mt-1 text-[12.5px] text-[#c8d3e3]">
                Click All above or inspect the clean text directly.
              </p>
            </div>
          )}

          {/* Scrollable Sentence-by-Sentence Index */}
          {filteredMistakes.length > 0 && (
            <div className="obsidian-soft rounded-2xl p-4">
              <p className="mb-2.5 text-[11.5px] font-semibold uppercase tracking-wider text-[#fbd47c]">
                Sentence-by-Sentence Audit ({filteredMistakes.length})
              </p>
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {filteredMistakes.map((m, idx) => {
                  const selected = activeMistake?.id === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedMistakeId(m.id)}
                      className={`flex w-full items-start justify-between gap-2 rounded-xl border px-3 py-2 text-left text-[12px] transition-colors ${
                        selected
                          ? 'border-[#fbd47c] bg-[#f5c768]/16 text-[#fffaf0]'
                          : 'border-[#f5c768]/14 bg-[#07142b] text-[#c8d3e3] hover:border-[#fbd47c]/40'
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        <span className="mr-1.5 font-mono-tabular text-[#9aa9c0]">
                          #{idx + 1}
                        </span>
                        <span className="text-rose-300">{m.incorrectPhrase}</span> →{' '}
                        <span className="text-emerald-300">{m.suggestedCorrection}</span>
                      </span>
                      <span className="shrink-0 font-mono-tabular text-[10.5px] text-[#9aa9c0]">
                        {m.category}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
