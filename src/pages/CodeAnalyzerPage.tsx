import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileArchive,
  FileCode2,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  deleteUserCodeReview,
  downloadImprovedCodeZip,
  fetchUserCodeReviews,
  formatBytes,
  formatTimestamp,
  uploadAndSaveCodeReview,
} from '../lib/officeApi';
import {
  SUPPORTED_CODE_EXTENSIONS,
  type CodeReviewRecord,
} from '../types';

type CodeViewMode = 'split' | 'improved' | 'old';

export function CodeAnalyzerPage({ userId }: { userId: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [reviews, setReviews] = useState<CodeReviewRecord[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [loadingList, setLoadingList] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [activeFileIdx, setActiveFileIdx] = useState(0);
  const [codeViewMode, setCodeViewMode] = useState<CodeViewMode>('split');
  const [copiedPath, setCopiedPath] = useState('');

  useEffect(() => {
    if (!userId) return;
    let active = true;
    setLoadingList(true);
    fetchUserCodeReviews(userId)
      .then((items) => {
        if (!active) return;
        setReviews(items);
        if (items.length > 0) {
          setActiveId(items[0].id);
        }
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load code reviews.');
        }
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  const activeReview = reviews.find((r) => r.id === activeId) || reviews[0] || null;
  const activeFile =
    activeReview?.files?.[activeFileIdx] || activeReview?.files?.[0] || null;

  async function handleZipUpload(file: File | undefined) {
    if (!file) return;
    setErrorMsg('');
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext !== 'zip') {
      setErrorMsg('Please upload a .zip archive containing your source code files.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setErrorMsg('Archive exceeds the 15 MB upload limit.');
      return;
    }

    setUploading(true);
    try {
      const created = await uploadAndSaveCodeReview(file);
      setReviews((prev) => [created, ...prev]);
      setActiveId(created.id);
      setActiveFileIdx(0);
      setCodeViewMode('split');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to analyze code archive.',
      );
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteUserCodeReview(id);
      setReviews((prev) => {
        const next = prev.filter((item) => item.id !== id);
        if (activeId === id) {
          setActiveId(next[0]?.id || '');
          setActiveFileIdx(0);
        }
        return next;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete code review.');
    }
  }

  async function handleDownloadZip(review: CodeReviewRecord) {
    setDownloadingZip(true);
    setErrorMsg('');
    try {
      await downloadImprovedCodeZip(review);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not export code ZIP.');
    } finally {
      setDownloadingZip(false);
    }
  }

  async function handleCopyCode(text: string, filePath: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPath(filePath);
      window.setTimeout(() => setCopiedPath(''), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-[12px] font-semibold tracking-[0.14em] text-[#fbd47c] uppercase">
            Code Engineering Wing
          </p>
          <h1 className="mt-1.5 font-editorial text-2xl font-semibold tracking-tight text-[#fffaf0] sm:text-3xl">
            Code ZIP Analyzer &amp; Step-by-Step Refactor
          </h1>
          <p className="mt-2 max-w-2xl text-[13.5px] text-[#c8d3e3]">
            Upload a `.zip` archive of source code. Fast AI inspects every file, scores
            quality percentages, pinpoints bugs or bottlenecks, explains each upgrade step
            from your old code, and packages the improved codebase for download.
          </p>
        </div>

        {activeReview && (
          <button
            type="button"
            disabled={downloadingZip}
            onClick={() => void handleDownloadZip(activeReview)}
            className="gold-cta-btn inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-xl px-4 py-2.5 text-[13px] font-semibold transition-all hover:brightness-105 disabled:opacity-50"
          >
            {downloadingZip ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            <span>{downloadingZip ? 'Packaging ZIP…' : 'Download Improved Code (.zip)'}</span>
          </button>
        )}
      </div>

      {/* Upload Dropzone + Saved Archive History */}
      <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="glass-panel rounded-2xl p-6">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void handleZipUpload(e.dataTransfer.files?.[0]);
            }}
            onClick={() => !uploading && inputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-10 text-center transition-colors ${
              dragActive
                ? 'border-[#fbd47c] bg-[#f5c768]/12'
                : 'border-[#f5c768]/28 bg-[#081734]/85 hover:border-[#fbd47c]/65'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={(e) => void handleZipUpload(e.target.files?.[0])}
            />
            <span className="grid h-12 w-12 place-items-center rounded-2xl border border-[#f5c768]/30 bg-[#f5c768]/15 text-[#fbd47c]">
              {uploading ? (
                <Loader2 className="h-5 w-5 animate-spin text-[#fbd47c]" />
              ) : (
                <FileArchive className="h-5 w-5" />
              )}
            </span>
            <p className="mt-4 font-heading text-[15px] font-medium text-[#fffaf0]">
              {uploading
                ? 'Extracting code files & running fast AI review…'
                : 'Drop a .zip codebase here, or click to browse'}
            </p>
            <p className="mt-1.5 max-w-xl text-[12px] leading-relaxed text-[#c8d3e3] font-mono-tabular">
              Archive format: .zip · Supported code files:{' '}
              {SUPPORTED_CODE_EXTENSIONS.map((e) => `.${e}`).join(', ')} · Max 15 MB
            </p>
            {!uploading && (
              <span className="gold-cta-btn mt-4 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold">
                <Upload className="h-3.5 w-3.5" />
                <span>Select Code .zip</span>
              </span>
            )}
          </div>

          {errorMsg && (
            <div className="mt-4 rounded-xl border border-rose-400/35 bg-rose-500/12 px-4 py-3 text-[13px] text-rose-200">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Saved ZIP Reviews */}
        <div className="glass-soft flex flex-col rounded-2xl p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-heading text-[15px] font-medium text-[#fffaf0]">
              Analyzed code archives
            </h2>
            <span className="font-mono-tabular text-[12px] text-[#fbd47c]">
              {reviews.length} total
            </span>
          </div>

          {loadingList ? (
            <div className="flex items-center gap-2 py-8 text-[13px] text-[#c8d3e3]">
              <Loader2 className="h-4 w-4 animate-spin text-[#fbd47c]" />
              <span>Loading code reviews…</span>
            </div>
          ) : reviews.length === 0 ? (
            <p className="mt-6 text-[13px] leading-relaxed text-[#c8d3e3]">
              No code archives analyzed yet. Upload any project `.zip` on the left to inspect
              quality scores, step-by-step explanations, and refactored code.
            </p>
          ) : (
            <div className="mt-4 max-h-[210px] space-y-2 overflow-y-auto pr-1">
              {reviews.map((rev) => {
                const selected = rev.id === activeReview?.id;
                return (
                  <div
                    key={rev.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                      selected
                        ? 'border-[#fbd47c]/65 bg-[#0b1d3e]'
                        : 'border-[#f5c768]/16 bg-[#081734]/85 hover:border-[#fbd47c]/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveId(rev.id);
                        setActiveFileIdx(0);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-[13px] font-medium text-[#fffaf0]">
                        {rev.archiveName}
                      </p>
                      <p className="mt-0.5 font-mono-tabular text-[11.5px] text-[#9aa9c0]">
                        {rev.overallScore}% → {rev.projectedScore}% · {(rev.files || []).length} files ·{' '}
                        {formatBytes(rev.archiveSize)} · {formatTimestamp(rev.createdAt)}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(rev.id)}
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[#9aa9c0] hover:bg-rose-500/18 hover:text-rose-200"
                      aria-label={`Delete ${rev.archiveName}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Active Code Review Report */}
      {activeReview && (
        <div className="space-y-6">
          {/* Quality Scorecard */}
          <div className="glass-panel rounded-2xl p-6">
            <div className="flex flex-col justify-between gap-4 border-b border-[#f5c768]/20 pb-5 lg:flex-row lg:items-center">
              <div>
                <div className="flex flex-wrap items-center gap-2.5 text-[12px] text-[#c8d3e3] tabular-nums">
                  <FileCode2 className="h-4 w-4 text-[#fbd47c]" />
                  <span className="font-medium text-[#fffaf0]">{activeReview.archiveName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{(activeReview.files || []).length} files inspected</span>
                  <span aria-hidden="true">·</span>
                  <span>{(activeReview.issues || []).length} issues detected</span>
                  <span aria-hidden="true">·</span>
                  <span>{(activeReview.steps || []).length} refactor steps</span>
                </div>
                <p className="mt-2.5 text-[14px] leading-relaxed text-[#f8f5ee]">
                  {activeReview.overview}
                </p>
              </div>

              <div className="flex items-center gap-4 shrink-0 rounded-xl border border-[#f5c768]/25 bg-[#081734]/90 px-5 py-3.5 tabular-nums">
                <div>
                  <p className="text-[11px] text-[#9aa9c0]">Old code score</p>
                  <p className="mt-0.5 font-heading text-2xl font-semibold text-amber-300">
                    {activeReview.overallScore}%
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 text-[#9aa9c0]" />
                <div>
                  <p className="text-[11px] text-[#9aa9c0]">Improved score</p>
                  <p className="mt-0.5 font-heading text-2xl font-semibold text-[#34d399]">
                    {activeReview.projectedScore}%
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { label: 'Correctness', val: activeReview.breakdown?.correctness ?? 0 },
                { label: 'Security', val: activeReview.breakdown?.security ?? 0 },
                { label: 'Performance', val: activeReview.breakdown?.performance ?? 0 },
                { label: 'Maintainability', val: activeReview.breakdown?.maintainability ?? 0 },
              ].map((metric) => (
                <div
                  key={metric.label}
                  className="rounded-xl border border-[#f5c768]/18 bg-[#081734]/90 p-4"
                >
                  <div className="flex items-center justify-between text-[12.5px]">
                    <span className="text-[#c8d3e3]">{metric.label}</span>
                    <span className="font-mono-tabular font-semibold text-[#fffaf0]">
                      {metric.val}%
                    </span>
                  </div>
                  <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#fffaf0]/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#f5c768] to-[#34d399]"
                      style={{ width: `${Math.max(4, Math.min(100, metric.val))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Issues & Step-by-Step Explanation */}
          <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
            {/* Where old code goes wrong */}
            <div className="glass-soft rounded-2xl p-6">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#fbd47c]" />
                <h2 className="font-heading text-[15.5px] font-medium text-[#fffaf0]">
                  Where the old code goes wrong
                </h2>
              </div>
              <p className="mt-1 text-[12px] text-[#9aa9c0]">
                Bugs, security gaps, and structural problems discovered in the uploaded archive.
              </p>

              {(activeReview.issues || []).length === 0 ? (
                <p className="mt-4 text-[13px] text-[#c8d3e3]">
                  No critical defects found in this archive.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {(activeReview.issues || []).map((item, idx) => {
                    const sevText =
                      item.severity === 'critical'
                        ? 'Critical'
                        : item.severity === 'warning'
                          ? 'Warning'
                          : 'Suggestion';
                    const sevColor =
                      item.severity === 'critical'
                        ? 'text-rose-300'
                        : item.severity === 'warning'
                          ? 'text-amber-300'
                          : 'text-[#6ee7b7]';
                    return (
                      <div
                        key={idx}
                        className="rounded-xl border border-[#f5c768]/16 bg-[#081734]/90 p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <span className="font-mono-tabular font-medium text-[#fffaf0]">
                            {item.file}
                            {item.lineHint ? ` · ${item.lineHint}` : ''}
                          </span>
                          <span className={`font-mono-tabular font-medium ${sevColor}`}>
                            {sevText}
                          </span>
                        </div>
                        <p className="mt-2 text-[13px] leading-relaxed text-[#f8f5ee]">
                          {item.issue}
                        </p>
                        {item.fixSummary && (
                          <p className="mt-1.5 text-[12px] text-[#fbd47c]">
                            Fix: {item.fixSummary}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step-by-step explanation from old code to improved solution */}
            <div className="glass-soft rounded-2xl p-6">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#34d399]" />
                <h2 className="font-heading text-[15.5px] font-medium text-[#fffaf0]">
                  Step-by-step upgrade from old code
                </h2>
              </div>
              <p className="mt-1 text-[12px] text-[#9aa9c0]">
                Walkthrough of what your old code was doing, each improvement applied, and why the new solution is stronger.
              </p>

              {(activeReview.steps || []).length === 0 ? (
                <p className="mt-4 text-[13px] text-[#c8d3e3]">
                  No refactor steps generated for this archive.
                </p>
              ) : (
                <ol className="mt-4 space-y-3.5">
                  {(activeReview.steps || []).map((st, idx) => (
                    <li
                      key={idx}
                      className="rounded-xl border border-[#f5c768]/16 bg-[#081734]/90 p-4"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex items-baseline gap-2.5">
                          <span className="font-mono-tabular text-[12px] font-semibold text-[#fbd47c]">
                            Step {String(st.stepNumber || idx + 1).padStart(2, '0')}
                          </span>
                          <h3 className="text-[14px] font-medium text-[#fffaf0]">{st.title}</h3>
                        </div>
                        {st.file && (
                          <span className="font-mono-tabular text-[11.5px] text-[#93c5fd]">
                            {st.file}
                          </span>
                        )}
                      </div>

                      <div className="mt-3 space-y-2 text-[12.5px] leading-relaxed">
                        <p className="text-[#d7e0ed]">
                          <span className="font-medium text-amber-300">Old code: </span>
                          {st.oldBehavior}
                        </p>
                        <p className="text-[#f8f5ee]">
                          <span className="font-medium text-[#34d399]">Improved step: </span>
                          {st.improvement}
                        </p>
                        {st.whyBetter && (
                          <p className="text-[#c8d3e3]">
                            <span className="font-medium text-[#fbd47c]">Why it is better: </span>
                            {st.whyBetter}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>

          {/* File-by-File Old vs Improved Code Viewer */}
          {(activeReview.files || []).length > 0 && activeFile && (
            <div className="glass-panel rounded-2xl p-6">
              <div className="flex flex-col justify-between gap-4 border-b border-[#f5c768]/20 pb-4 lg:flex-row lg:items-center">
                <div>
                  <h2 className="font-heading text-[16px] font-medium text-[#fffaf0]">
                    File-by-file improved solution
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-[#c8d3e3]">
                    Compare the original uploaded source against the refactored solution file by file.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 rounded-xl border border-[#f5c768]/20 bg-[#081734] p-1 text-[12px]">
                    {(
                      [
                        { id: 'split', label: 'Side by side' },
                        { id: 'improved', label: 'Improved only' },
                        { id: 'old', label: 'Old only' },
                      ] as { id: CodeViewMode; label: string }[]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setCodeViewMode(m.id)}
                        className={`rounded-lg px-3 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                          codeViewMode === m.id
                            ? 'gold-cta-btn font-semibold'
                            : 'text-[#c8d3e3] hover:text-[#fffaf0]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      handleCopyCode(activeFile.improvedCode || activeFile.oldCode, activeFile.path)
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#f5c768]/25 bg-[#0b1d3e] px-3 py-2 text-[12px] font-medium text-[#fffaf0] hover:border-[#fbd47c]/55 whitespace-nowrap shrink-0"
                  >
                    {copiedPath === activeFile.path ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#34d399]" />
                        <span>Copied improved</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-[#fbd47c]" />
                        <span>Copy improved code</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* File Tabs */}
              <div className="mt-4 flex flex-wrap gap-2">
                {(activeReview.files || []).map((f, idx) => {
                  const selected = idx === activeFileIdx;
                  return (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => setActiveFileIdx(idx)}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                        selected
                          ? 'border-[#fbd47c]/65 bg-[#0b1d3e] text-[#fffaf0]'
                          : 'border-[#f5c768]/16 bg-[#081734]/85 text-[#c8d3e3] hover:text-[#fffaf0]'
                      }`}
                    >
                      <span className="font-mono-tabular">{f.path}</span>
                      <span className="font-mono-tabular text-[11px] text-[#34d399]">
                        {f.qualityBefore}% → {f.qualityAfter}%
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Active File Summary */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f5c768]/16 bg-[#081734]/90 px-4 py-3 text-[12.5px]">
                <p className="text-[#f8f5ee]">{activeFile.summary}</p>
                <span className="font-mono-tabular text-[12px] text-[#fbd47c]">
                  {(activeFile.language || 'code').toUpperCase()} · {activeFile.qualityBefore}% →{' '}
                  {activeFile.qualityAfter}%
                </span>
              </div>

              {/* Code Diff / Dual Panes */}
              <div
                className={`mt-4 grid gap-4 ${
                  codeViewMode === 'split' ? 'lg:grid-cols-2' : 'grid-cols-1'
                }`}
              >
                {(codeViewMode === 'split' || codeViewMode === 'old') && (
                  <div className="flex flex-col overflow-hidden rounded-xl border border-amber-400/30 bg-[#07142b]">
                    <div className="flex items-center justify-between border-b border-[#f5c768]/18 bg-amber-500/[0.08] px-4 py-2 text-[12px]">
                      <span className="font-medium text-amber-200">
                        Old uploaded code · {activeFile.path}
                      </span>
                      <span className="font-mono-tabular text-amber-300">
                        {activeFile.qualityBefore}%
                      </span>
                    </div>
                    <pre className="max-h-[480px] overflow-auto p-4 font-mono text-[12.5px] leading-relaxed text-[#d7e0ed]">
                      <code>{activeFile.oldCode}</code>
                    </pre>
                  </div>
                )}

                {(codeViewMode === 'split' || codeViewMode === 'improved') && (
                  <div className="flex flex-col overflow-hidden rounded-xl border border-[#fbd47c]/35 bg-[#07142b]">
                    <div className="flex items-center justify-between border-b border-[#f5c768]/20 bg-[#0e2857] px-4 py-2 text-[12px]">
                      <span className="font-medium text-[#fbd47c]">
                        Improved solution · {activeFile.path}
                      </span>
                      <span className="font-mono-tabular text-[#34d399]">
                        {activeFile.qualityAfter}%
                      </span>
                    </div>
                    <pre className="max-h-[480px] overflow-auto p-4 font-mono text-[12.5px] leading-relaxed text-[#f8f5ee]">
                      <code>{activeFile.improvedCode}</code>
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
