import {
  ArrowRight,
  Check,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzeTextDocumentOnServer,
  deleteUserDraft,
  fetchUserDrafts,
  polishDraftTextOnServer,
  saveAnalyzedOfficeDocument,
  saveUserDraft,
} from '../lib/officeApi';
import type { OfficeDocumentRecord, WritingDraft } from '../types';

function countSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  const trimmed = clean
    .replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '')
    .replace(/^y/, '');
  const matches = trimmed.match(/[aeiouy]{1,2}/g);
  return matches ? Math.max(1, matches.length) : 1;
}

function formatGradeEstimate(grade: number): string {
  if (grade <= 5) return 'Elementary';
  if (grade <= 8) return `Grade ${grade} · Plain`;
  if (grade <= 12) return `Grade ${grade} · High School`;
  if (grade <= 15) return `Grade ${grade} · College`;
  return `Grade ${grade}+ · Academic`;
}

function computeClientWritingStats(text: string) {
  const clean = (text || '').trim();
  if (!clean) {
    return {
      words: 0,
      chars: 0,
      sentences: 0,
      readMinutes: 0,
      fleschEase: null as number | null,
      gradeEstimate: '',
    };
  }
  const wordMatches = clean.match(/\b[A-Za-z0-9'-]+\b/g) || [];
  const words = wordMatches.length;
  const sentences = Math.max(
    1,
    clean.split(/(?<=[.!?])\s+|\n{2,}/).filter((s) => s.trim().length > 0).length,
  );
  const readMinutes = Math.max(1, Math.ceil(words / 225));

  if (words < 10) {
    return {
      words,
      chars: clean.length,
      sentences,
      readMinutes,
      fleschEase: null as number | null,
      gradeEstimate: '',
    };
  }

  let syllables = 0;
  for (const w of wordMatches) {
    syllables += countSyllables(w);
  }
  const avgSentenceLen = words / sentences;
  const avgSyllables = syllables / words;
  const fleschEase = Math.max(
    0,
    Math.min(100, Math.round(206.835 - 1.015 * avgSentenceLen - 84.6 * avgSyllables)),
  );
  const rawGrade = 0.39 * avgSentenceLen + 11.8 * avgSyllables - 15.59;
  const grade = Math.max(1, Math.min(18, Math.round(rawGrade)));

  return {
    words,
    chars: clean.length,
    sentences,
    readMinutes,
    fleschEase,
    gradeEstimate: formatGradeEstimate(grade),
  };
}

export function WriteStudioPage({
  userId,
  zenMode,
  onToggleZen,
  initialDoc,
  onAnalyzedIntoOffice,
}: {
  userId: string;
  zenMode: boolean;
  onToggleZen: (val: boolean) => void;
  initialDoc?: OfficeDocumentRecord | null;
  onAnalyzedIntoOffice: (doc: OfficeDocumentRecord) => void;
}) {
  const [drafts, setDrafts] = useState<WritingDraft[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [fontMode, setFontMode] = useState<'sans' | 'serif' | 'mono'>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('documind_studio_prefs') || '{}');
      return saved.fontMode || 'serif';
    } catch {
      return 'serif';
    }
  });
  const [widthMode, setWidthMode] = useState<'narrow' | 'comfortable' | 'wide'>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('documind_studio_prefs') || '{}');
      return saved.widthMode || 'comfortable';
    } catch {
      return 'comfortable';
    }
  });
  const [surfaceTheme, setSurfaceTheme] = useState<'dark' | 'paper'>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('documind_studio_prefs') || '{}');
      return saved.surfaceTheme || 'dark';
    } catch {
      return 'dark';
    }
  });
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'idle'>('idle');
  const [polishing, setPolishing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState('');
  const [showFlowMenu, setShowFlowMenu] = useState(false);
  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(
        'documind_studio_prefs',
        JSON.stringify({ fontMode, widthMode, surfaceTheme }),
      );
    } catch {
      // ignore storage quota
    }
  }, [fontMode, widthMode, surfaceTheme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && zenMode) {
        onToggleZen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zenMode, onToggleZen]);

  useEffect(() => {
    if (!userId) return;
    fetchUserDrafts(userId)
      .then(async (items) => {
        setDrafts(items);
        if (initialDoc) {
          const existingLinked = items.find((d) => d.linkedDocumentId === initialDoc.id);
          if (existingLinked) {
            setActiveId(existingLinked.id);
            setTitle(existingLinked.title || '');
            setContent(existingLinked.content || '');
            setFontMode(existingLinked.fontMode || 'serif');
            return;
          }
          try {
            const created = await saveUserDraft({
              title: `${initialDoc.title} — Draft`,
              content: initialDoc.originalContent || '',
              fontMode,
              linkedDocumentId: initialDoc.id,
            });
            setDrafts((prev) => [created, ...prev]);
            setActiveId(created.id);
            setTitle(created.title || '');
            setContent(created.content || '');
            return;
          } catch {
            // Fall through
          }
        }
        if (items.length > 0) {
          setActiveId(items[0].id);
          setTitle(items[0].title || '');
          setContent(items[0].content || '');
          setFontMode(items[0].fontMode || 'serif');
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Could not load drafts.');
      });
  }, [userId, initialDoc?.id]);

  function scheduleAutosave(nextTitle: string, nextContent: string, nextFont: 'sans' | 'serif' | 'mono') {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    setSaveState('saving');
    saveTimerRef.current = window.setTimeout(async () => {
      try {
        const saved = await saveUserDraft({
          id: activeId || undefined,
          title: nextTitle || 'Untitled draft',
          content: nextContent,
          fontMode: nextFont,
        });
        setActiveId(saved.id);
        setDrafts((prev) => {
          const exists = prev.some((d) => d.id === saved.id);
          return exists
            ? prev.map((d) => (d.id === saved.id ? saved : d))
            : [saved, ...prev];
        });
        setSaveState('saved');
      } catch {
        setSaveState('idle');
      }
    }, 550);
  }

  function handleSelectDraft(d: WritingDraft) {
    setActiveId(d.id);
    setTitle(d.title || '');
    setContent(d.content || '');
    setFontMode(d.fontMode || 'serif');
    setSaveState('saved');
    setError('');
  }

  async function handleNewDraft() {
    setError('');
    try {
      const created = await saveUserDraft({
        title: 'Untitled note',
        content: '',
        fontMode,
      });
      setDrafts((prev) => [created, ...prev]);
      setActiveId(created.id);
      setTitle(created.title);
      setContent('');
      setSaveState('saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create draft.');
    }
  }

  async function handleDeleteDraft(id: string) {
    try {
      await deleteUserDraft(id);
      const remaining = drafts.filter((d) => d.id !== id);
      setDrafts(remaining);
      if (activeId === id) {
        if (remaining[0]) {
          handleSelectDraft(remaining[0]);
        } else {
          setActiveId(null);
          setTitle('');
          setContent('');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete draft.');
    }
  }

  async function handlePolish(mode: 'structure' | 'tighten' | 'outline' | 'actions') {
    if (!content.trim() || polishing) return;
    setShowFlowMenu(false);
    setPolishing(true);
    setError('');
    try {
      const refined = await polishDraftTextOnServer(content, mode);
      if (refined) {
        setContent(refined);
        scheduleAutosave(title, refined, fontMode);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refine draft.');
    } finally {
      setPolishing(false);
    }
  }

  async function handleAnalyzeInDocumind() {
    if (content.trim().length < 20) {
      setError('Write at least 20 characters before sending to AI Analysis.');
      return;
    }
    setAnalyzing(true);
    setError('');
    try {
      const analyzed = await analyzeTextDocumentOnServer({
        title: title.trim() || 'Studio Draft',
        content,
      });
      const savedDoc = await saveAnalyzedOfficeDocument({
        preview: analyzed,
        summaryExecutive: analyzed.summaryExecutive,
        mistakes: analyzed.mistakes,
      });
      onToggleZen(false);
      onAnalyzedIntoOffice(savedDoc);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start analysis.');
    } finally {
      setAnalyzing(false);
    }
  }

  function handleExportMarkdown() {
    const body = `# ${title || 'Untitled Draft'}\n\n${content}`;
    const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'draft').toLowerCase().replace(/[^a-z0-9]+/g, '_')}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const stats = useMemo(() => computeClientWritingStats(content), [content]);

  const widthClass =
    widthMode === 'narrow'
      ? 'max-w-[58ch]'
      : widthMode === 'wide'
        ? 'max-w-[82ch]'
        : 'max-w-[68ch]';

  const fontClass =
    fontMode === 'serif'
      ? 'font-serif-writing text-[18px] leading-[1.85]'
      : fontMode === 'mono'
        ? 'font-mono-tabular text-[14.5px] leading-[1.75]'
        : 'text-[16.5px] leading-[1.8]';

  const isPaper = surfaceTheme === 'paper';

  return (
    <div
      className={
        zenMode
          ? `min-h-screen px-4 py-8 transition-colors duration-200 sm:px-8 ${
              isPaper ? 'bg-[#f8f5ee] text-[#141a29]' : 'bg-[#07142b] text-[#f8f5ee]'
            }`
          : 'space-y-5'
      }
    >
      {/* Top quiet utility bar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 ${
          zenMode ? `mx-auto mb-10 ${widthClass}` : ''
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          {!zenMode && (
            <button
              type="button"
              onClick={handleNewDraft}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#f5c768]/28 bg-[#0b1d3e] px-3 py-1.5 text-[12.5px] font-medium text-[#fffaf0] transition-colors hover:border-[#fbd47c]/60 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5 text-[#fbd47c]" />
              <span>New draft</span>
            </button>
          )}

          {/* Font segmented control */}
          <div
            className={`flex items-center gap-0.5 rounded-xl p-1 text-[12px] ${
              isPaper && zenMode ? 'bg-black/[0.06]' : 'bg-[#081734] border border-[#f5c768]/20'
            }`}
          >
            {(['serif', 'sans', 'mono'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setFontMode(f);
                  scheduleAutosave(title, content, f);
                }}
                className={`rounded-lg px-2.5 py-1 capitalize transition-colors ${
                  fontMode === f
                    ? isPaper && zenMode
                      ? 'bg-white text-[#141a29] shadow-sm'
                      : 'gold-cta-btn font-semibold'
                    : isPaper && zenMode
                      ? 'text-[#5b606e] hover:text-[#141a29]'
                      : 'text-[#c8d3e3] hover:text-[#fffaf0]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          {/* Width segmented control */}
          <div
            className={`hidden items-center gap-0.5 rounded-xl p-1 text-[12px] sm:flex ${
              isPaper && zenMode ? 'bg-black/[0.06]' : 'bg-[#081734] border border-[#f5c768]/20'
            }`}
          >
            {(['narrow', 'comfortable', 'wide'] as const).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWidthMode(w)}
                className={`rounded-lg px-2.5 py-1 capitalize transition-colors ${
                  widthMode === w
                    ? isPaper && zenMode
                      ? 'bg-white text-[#141a29] shadow-sm'
                      : 'bg-[#17366e] text-[#fbd47c] font-semibold'
                    : isPaper && zenMode
                      ? 'text-[#5b606e] hover:text-[#141a29]'
                      : 'text-[#c8d3e3] hover:text-[#fffaf0]'
                }`}
              >
                {w}
              </button>
            ))}
          </div>

          {/* Surface theme toggle */}
          <button
            type="button"
            onClick={() => setSurfaceTheme((s) => (s === 'dark' ? 'paper' : 'dark'))}
            className={`rounded-xl border px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              isPaper && zenMode
                ? 'border-black/15 text-[#141a29] hover:bg-black/5'
                : 'border-[#f5c768]/22 bg-[#081734] text-[#c8d3e3] hover:text-[#fffaf0]'
            }`}
          >
            {isPaper ? 'Pearl Paper tone' : 'Sapphire tone'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            title={
              stats.fleschEase !== null
                ? `Flesch Reading Ease: ${stats.fleschEase}/100 (${stats.gradeEstimate})`
                : 'Type at least 10 words to estimate readability'
            }
            className={`mr-1 flex items-center gap-1.5 text-[12px] tabular-nums whitespace-nowrap shrink-0 ${
              isPaper && zenMode ? 'text-[#5b606e]' : 'text-[#c8d3e3]'
            }`}
          >
            <span>Readability</span>
            <span
              className={`font-mono-tabular font-medium ${
                isPaper && zenMode ? 'text-[#141a29]' : 'text-[#fbd47c]'
              }`}
            >
              {stats.fleschEase !== null ? `${stats.fleschEase}/100` : '—'}
            </span>
            {stats.gradeEstimate && (
              <>
                <span aria-hidden="true">·</span>
                <span>{stats.gradeEstimate}</span>
              </>
            )}
          </div>

          {/* AI Flow Polish dropdown */}
          <div className="relative">
            <button
              type="button"
              disabled={polishing || !content.trim()}
              onClick={() => setShowFlowMenu((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                isPaper && zenMode
                  ? 'border-black/15 bg-black/[0.03] text-[#141a29] hover:bg-black/[0.07]'
                  : 'border-[#f5c768]/25 bg-[#0b1d3e] text-[#fffaf0] hover:border-[#fbd47c]/55'
              }`}
            >
              {polishing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#fbd47c]" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-[#fbd47c]" />
              )}
              <span>Refine flow</span>
            </button>

            {showFlowMenu && (
              <div className="absolute right-0 z-30 mt-2 w-52 rounded-xl border border-[#f5c768]/35 bg-[#081734] p-1.5 shadow-2xl">
                {[
                  { id: 'structure', label: 'Organize messy thoughts' },
                  { id: 'tighten', label: 'Clarify & tighten prose' },
                  { id: 'outline', label: 'Distill into outline' },
                  { id: 'actions', label: 'Extract action checklist' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      handlePolish(opt.id as 'structure' | 'tighten' | 'outline' | 'actions')
                    }
                    className="block w-full rounded-lg px-3 py-2 text-left text-[12.5px] text-[#f8f5ee] transition-colors hover:bg-[#f5c768]/18 hover:text-[#fbd47c]"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleExportMarkdown}
            disabled={!content.trim()}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12.5px] transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
              isPaper && zenMode
                ? 'border-black/15 text-[#141a29] hover:bg-black/5'
                : 'border-[#f5c768]/22 bg-[#081734] text-[#c8d3e3] hover:text-[#fffaf0]'
            }`}
            title="Download Markdown"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Export</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleZen(!zenMode)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              zenMode
                ? isPaper
                  ? 'border-black/15 bg-black/5 text-[#141a29]'
                  : 'border-[#f5c768]/35 bg-[#0b1d3e] text-[#fffaf0]'
                : 'border-[#f5c768]/22 bg-[#081734] text-[#f8f5ee] hover:border-[#fbd47c]/50'
            }`}
          >
            {zenMode ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span>Exit Focus</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5 text-[#fbd47c]" />
                <span>Focus Mode</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={analyzing || content.trim().length < 20}
            onClick={handleAnalyzeInDocumind}
            className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[12.5px] font-semibold transition-all hover:brightness-105 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {analyzing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ArrowRight className="h-3.5 w-3.5" />
            )}
            <span>Analyze Draft</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          className={`rounded-xl border border-rose-400/35 bg-rose-500/12 px-4 py-2.5 text-[12.5px] text-rose-200 ${
            zenMode ? `mx-auto ${widthClass}` : ''
          }`}
        >
          {error}
        </div>
      )}

      <div
        className={
          zenMode
            ? ''
            : 'grid gap-6 lg:grid-cols-[240px_1fr]'
        }
      >
        {/* Draft list sidebar (hidden in Zen Focus Mode) */}
        {!zenMode && (
          <aside className="space-y-2">
            <p className="px-2 text-[11.5px] font-semibold uppercase tracking-wider text-[#fbd47c]">
              Saved drafts
            </p>
            {drafts.length === 0 ? (
              <p className="px-2 py-4 text-[12.5px] text-[#9aa9c0]">
                No saved drafts yet. Start typing to auto-save.
              </p>
            ) : (
              <div className="space-y-1">
                {drafts.map((d) => {
                  const selected = d.id === activeId;
                  return (
                    <div
                      key={d.id}
                      className={`group flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-[13px] transition-colors ${
                        selected
                          ? 'border border-[#fbd47c]/50 bg-[#0b1d3e] text-[#fffaf0]'
                          : 'text-[#c8d3e3] hover:bg-[#081734] hover:text-[#fffaf0]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectDraft(d)}
                        className="min-w-0 flex-1 truncate text-left"
                      >
                        {d.title || 'Untitled note'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDraft(d.id)}
                        className="opacity-0 transition-opacity hover:text-rose-300 group-hover:opacity-100"
                        aria-label={`Delete ${d.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        )}

        {/* Minimalist Distraction-Free Canvas */}
        <div
          className={`mx-auto w-full rounded-2xl transition-colors duration-200 ${widthClass} ${
            zenMode
              ? 'py-4'
              : isPaper
                ? 'border border-[#e6b24c]/40 bg-[#f8f5ee] px-6 py-10 text-[#141a29] sm:px-12'
                : 'glass-panel px-6 py-10 sm:px-12'
          }`}
        >
          <input
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              scheduleAutosave(e.target.value, content, fontMode);
            }}
            placeholder="Untitled document…"
            aria-label="Document title"
            className={`w-full border-0 bg-transparent font-editorial text-2xl font-semibold tracking-tight focus:outline-none sm:text-3xl ${
              isPaper
                ? 'text-[#141a29] placeholder:text-[#8b92a3]'
                : 'text-[#fffaf0] placeholder:text-[#7c92b0]'
            }`}
          />

          <div
            className={`mt-3 flex flex-wrap items-center gap-2 text-[12px] tabular-nums ${
              isPaper ? 'text-[#5b6273]' : 'text-[#9aa9c0]'
            }`}
          >
            <span>{stats.words} words</span>
            <span aria-hidden="true">·</span>
            <span>{stats.chars} characters</span>
            <span aria-hidden="true">·</span>
            <span>{stats.readMinutes} min read</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              {saveState === 'saving' ? (
                'Saving…'
              ) : saveState === 'saved' ? (
                <>
                  <Check className="h-3 w-3 text-[#34d399]" />
                  Saved
                </>
              ) : (
                'Auto-save ready'
              )}
            </span>
          </div>

          <textarea
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              scheduleAutosave(title, e.target.value, fontMode);
            }}
            placeholder="Write freely without distractions. Pour out raw thoughts, meeting notes, essays, or research — refine or analyze whenever you're ready…"
            aria-label="Distraction-free writing area"
            rows={18}
            className={`mt-8 min-h-[58vh] w-full resize-none border-0 bg-transparent focus:outline-none ${fontClass} ${
              isPaper
                ? 'text-[#1c2335] placeholder:text-[#8b92a3]'
                : 'text-[#f8f5ee] placeholder:text-[#7c92b0]'
            }`}
          />
        </div>
      </div>
    </div>
  );
}
