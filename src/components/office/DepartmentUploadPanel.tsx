import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  FolderUp,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzeExtractedDocumentOnServer,
  deleteOfficeDocument,
  extractDocumentPreviewOnServer,
  formatBytes,
  formatTimestamp,
  logSystemEvent,
  saveAnalyzedOfficeDocument,
  type ExtractedFilePreview,
} from '../../lib/officeApi';
import {
  SUPPORTED_DOC_EXTENSIONS,
  type OfficeDocumentRecord,
} from '../../types';

type QueueItemStatus =
  | 'queued'
  | 'extracting'
  | 'ready'
  | 'analyzing'
  | 'saving'
  | 'completed'
  | 'error';

interface QueuedUploadItem {
  id: string;
  file: File;
  status: QueueItemStatus;
  progressPct: number;
  preview?: ExtractedFilePreview;
  savedDoc?: OfficeDocumentRecord;
  errorMsg?: string;
}

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_EXT_SET = new Set<string>(SUPPORTED_DOC_EXTENSIONS);

function makeQueueId(): string {
  return `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function DepartmentUploadPanel({
  documents,
  activeDocId,
  onSelectDocument,
  onDocumentSaved,
  onDocumentDeleted,
  onEnterAnalysis,
}: {
  documents: OfficeDocumentRecord[];
  activeDocId: string;
  onSelectDocument: (id: string) => void;
  onDocumentSaved: (doc: OfficeDocumentRecord) => void;
  onDocumentDeleted: (id: string) => void;
  onEnterAnalysis: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const [queue, setQueue] = useState<QueuedUploadItem[]>([]);
  const [selectedQueueId, setSelectedQueueId] = useState<string | null>(null);
  const [autoAnalyzeOnUpload, setAutoAnalyzeOnUpload] = useState(false);
  const [batchAnalyzing, setBatchAnalyzing] = useState(false);
  const [vaultQuery, setVaultQuery] = useState('');

  const queueRef = useRef<QueuedUploadItem[]>(queue);
  queueRef.current = queue;
  const autoAnalyzeRef = useRef<boolean>(autoAnalyzeOnUpload);
  autoAnalyzeRef.current = autoAnalyzeOnUpload;
  const activeExtractionsRef = useRef<Set<string>>(new Set());
  const activeAnalysesRef = useRef<Set<string>>(new Set());

  function updateQueueItem(id: string, patch: Partial<QueuedUploadItem>) {
    setQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }

  async function extractSingleItem(itemId: string, file: File) {
    if (activeExtractionsRef.current.has(itemId)) return;
    activeExtractionsRef.current.add(itemId);

    updateQueueItem(itemId, {
      status: 'extracting',
      progressPct: 35,
      errorMsg: undefined,
    });

    try {
      const extracted = await extractDocumentPreviewOnServer(file);
      updateQueueItem(itemId, {
        preview: extracted,
        status: 'ready',
        progressPct: 60,
        errorMsg: undefined,
      });
      await logSystemEvent({
        action: 'DOCUMENT_EXTRACTED',
        stage: extracted.extractionMethod,
        status: 'info',
        message: `Extracted "${extracted.fileName}" (${formatBytes(extracted.sizeBytes)}).`,
      });

      if (autoAnalyzeRef.current) {
        void analyzeSingleItem(itemId, extracted, false);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Extraction failed.';
      updateQueueItem(itemId, {
        status: 'error',
        progressPct: 0,
        errorMsg: msg,
      });
      await logSystemEvent({
        action: 'EXTRACTION_FAILED',
        stage: 'Department 1 Upload',
        status: 'error',
        message: `${file.name}: ${msg}`,
      });
    } finally {
      activeExtractionsRef.current.delete(itemId);
    }
  }

  async function analyzeSingleItem(
    itemId: string,
    explicitPreview?: ExtractedFilePreview,
    openWhenDone = false,
  ): Promise<OfficeDocumentRecord | null> {
    if (activeAnalysesRef.current.has(itemId)) return null;
    const currentItem = queueRef.current.find((q) => q.id === itemId);
    const preview = explicitPreview || currentItem?.preview;
    if (!preview) return null;

    activeAnalysesRef.current.add(itemId);
    updateQueueItem(itemId, {
      status: 'analyzing',
      progressPct: 80,
      errorMsg: undefined,
    });

    try {
      const analysis = await analyzeExtractedDocumentOnServer({
        title: preview.title,
        originalContent: preview.originalContent,
        excelSheets: preview.excelSheets,
      });

      updateQueueItem(itemId, {
        status: 'saving',
        progressPct: 95,
      });

      const savedDoc = await saveAnalyzedOfficeDocument({
        preview,
        summaryExecutive: analysis.summaryExecutive,
        mistakes: analysis.mistakes,
      });

      updateQueueItem(itemId, {
        status: 'completed',
        progressPct: 100,
        savedDoc,
        errorMsg: undefined,
      });

      onDocumentSaved(savedDoc);
      onSelectDocument(savedDoc.id);

      if (openWhenDone) {
        onEnterAnalysis();
      }
      return savedDoc;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI analysis failed.';
      updateQueueItem(itemId, {
        status: 'error',
        progressPct: 60,
        errorMsg: msg,
      });
      await logSystemEvent({
        action: 'ANALYSIS_FAILED',
        stage: 'Department 1 -> 2 Handoff',
        status: 'error',
        message: `${preview.fileName}: ${msg}`,
      });
      return null;
    } finally {
      activeAnalysesRef.current.delete(itemId);
    }
  }

  // Pump queued extractions up to 2 concurrently
  useEffect(() => {
    const queuedItems = queue.filter((q) => q.status === 'queued');
    if (queuedItems.length === 0) return;

    const availableSlots = Math.max(0, 2 - activeExtractionsRef.current.size);
    if (availableSlots === 0) return;

    queuedItems.slice(0, availableSlots).forEach((item) => {
      void extractSingleItem(item.id, item.file);
    });
  }, [queue]);

  function handleFilesAdded(fileList: FileList | File[] | null | undefined) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const nextEntries: QueuedUploadItem[] = files.map((file) => {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!ALLOWED_EXT_SET.has(ext)) {
        return {
          id: makeQueueId(),
          file,
          status: 'error',
          progressPct: 0,
          errorMsg: `Unsupported format (.${ext || 'unknown'}).`,
        };
      }
      if (file.size > MAX_FILE_BYTES) {
        return {
          id: makeQueueId(),
          file,
          status: 'error',
          progressPct: 0,
          errorMsg: 'Exceeds the 15 MB per-file upload limit.',
        };
      }
      if (file.size === 0) {
        return {
          id: makeQueueId(),
          file,
          status: 'error',
          progressPct: 0,
          errorMsg: 'File is empty (0 bytes).',
        };
      }
      return {
        id: makeQueueId(),
        file,
        status: 'queued',
        progressPct: 12,
      };
    });

    setQueue((prev) => [...nextEntries, ...prev]);
    if (nextEntries[0]) {
      setSelectedQueueId(nextEntries[0].id);
    }
  }

  function handleReplaceFile(file: File | undefined) {
    if (!file || !replaceTargetId) return;
    const targetId = replaceTargetId;
    setReplaceTargetId(null);

    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!ALLOWED_EXT_SET.has(ext)) {
      updateQueueItem(targetId, {
        file,
        preview: undefined,
        savedDoc: undefined,
        status: 'error',
        progressPct: 0,
        errorMsg: `Unsupported format (.${ext || 'unknown'}).`,
      });
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      updateQueueItem(targetId, {
        file,
        preview: undefined,
        savedDoc: undefined,
        status: 'error',
        progressPct: 0,
        errorMsg: 'Exceeds the 15 MB per-file upload limit.',
      });
      return;
    }

    updateQueueItem(targetId, {
      file,
      preview: undefined,
      savedDoc: undefined,
      status: 'queued',
      progressPct: 12,
      errorMsg: undefined,
    });
    setSelectedQueueId(targetId);
  }

  function handleRemoveQueueItem(id: string) {
    setQueue((prev) => {
      const remaining = prev.filter((q) => q.id !== id);
      if (selectedQueueId === id) {
        setSelectedQueueId(remaining[0]?.id || null);
      }
      return remaining;
    });
  }

  function handleClearCompleted() {
    setQueue((prev) => {
      const remaining = prev.filter((q) => q.status !== 'completed');
      if (selectedQueueId && !remaining.some((r) => r.id === selectedQueueId)) {
        setSelectedQueueId(remaining[0]?.id || null);
      }
      return remaining;
    });
  }

  async function handleRetryItem(item: QueuedUploadItem) {
    if (item.preview) {
      await analyzeSingleItem(item.id, item.preview, false);
    } else {
      updateQueueItem(item.id, { status: 'queued', progressPct: 12, errorMsg: undefined });
    }
  }

  async function handleAnalyzeAllReady() {
    const targets = queueRef.current.filter((q) => q.status === 'ready' && q.preview);
    if (targets.length === 0 || batchAnalyzing) return;

    setBatchAnalyzing(true);
    try {
      const concurrency = 2;
      let cursor = 0;

      const worker = async () => {
        while (cursor < targets.length) {
          const idx = cursor;
          cursor += 1;
          const item = targets[idx];
          if (item) {
            await analyzeSingleItem(item.id, item.preview, false);
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()),
      );
    } finally {
      setBatchAnalyzing(false);
    }
  }

  const selectedItem = useMemo(
    () => queue.find((q) => q.id === selectedQueueId) || queue[0] || null,
    [queue, selectedQueueId],
  );

  const readyCount = useMemo(
    () => queue.filter((q) => q.status === 'ready').length,
    [queue],
  );
  const completedCount = useMemo(
    () => queue.filter((q) => q.status === 'completed').length,
    [queue],
  );
  const inProgressCount = useMemo(
    () =>
      queue.filter(
        (q) => q.status === 'queued' || q.status === 'extracting' || q.status === 'analyzing' || q.status === 'saving',
      ).length,
    [queue],
  );

  const overallProgress = useMemo(() => {
    if (queue.length === 0) return 0;
    const sum = queue.reduce((acc, q) => acc + q.progressPct, 0);
    return Math.round(sum / queue.length);
  }, [queue]);

  const filteredVaultDocs = useMemo(() => {
    const q = vaultQuery.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter(
      (d) =>
        (d.fileName || '').toLowerCase().includes(q) ||
        (d.title || '').toLowerCase().includes(q) ||
        (d.format || '').toLowerCase().includes(q),
    );
  }, [documents, vaultQuery]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 border-b border-[#f5c768]/20 pb-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#5eead4]">
            Department 01 · Document Submission Intake
          </p>
          <h2 className="mt-1 font-editorial text-2xl font-semibold text-[#fffaf0] sm:text-[26px]">
            Upload &amp; Batch-Analyze Corporate Documents
          </h2>
          <p className="mt-1 max-w-2xl text-[13px] text-[#c8d3e3]">
            Upload one or as many documents as you need — PDF, Word (.docx/.doc), Excel
            (.xlsx/.xls/.csv), PowerPoint, RTF, Text, ZIP bundles, or scanned images. Preview
            files or analyze your entire queue together.
          </p>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#f5c768]/22 bg-[#081734] px-3.5 py-2 text-[12px] text-[#f8f5ee] hover:border-[#fbd47c]/55 shrink-0 whitespace-nowrap">
          <input
            type="checkbox"
            checked={autoAnalyzeOnUpload}
            onChange={(e) => setAutoAnalyzeOnUpload(e.target.checked)}
            className="h-3.5 w-3.5 accent-[#f5c768]"
          />
          <span>Auto-analyze uploaded files</span>
        </label>
      </div>

      {/* Hidden inputs for multi-select & single-item replace */}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={SUPPORTED_DOC_EXTENSIONS.map((e) => `.${e}`).join(',')}
        className="hidden"
        onChange={(e) => {
          handleFilesAdded(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept={SUPPORTED_DOC_EXTENSIONS.map((e) => `.${e}`).join(',')}
        className="hidden"
        onChange={(e) => {
          handleReplaceFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        {/* Left: Always-Visible Multi-File Dropzone + Active Batch Queue + Document Preview */}
        <div className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handleFilesAdded(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed text-center transition-colors ${
              queue.length === 0 ? 'px-6 py-11' : 'px-5 py-5'
            } ${
              dragActive
                ? 'border-[#fbd47c] bg-[#10b981]/14'
                : 'border-[#f5c768]/30 bg-[#081734]/90 hover:border-[#fbd47c]/70'
            }`}
          >
            <div className="flex flex-col items-center">
              <span
                className={`grid place-items-center rounded-2xl border border-[#34d399]/35 bg-[#10b981]/18 text-[#5eead4] ${
                  queue.length === 0 ? 'h-13 w-13' : 'h-10 w-10'
                }`}
              >
                {queue.length === 0 ? (
                  <FolderUp className="h-6 w-6" />
                ) : (
                  <Plus className="h-5 w-5" />
                )}
              </span>

              <p className="mt-3 font-heading text-[15px] font-medium text-[#fffaf0]">
                {queue.length === 0
                  ? 'Drop multiple documents here, or click to browse'
                  : 'Drop more documents here to add to your analysis queue'}
              </p>
              <p className="mt-1 max-w-xl text-[12px] text-[#c8d3e3]">
                Formats: <span className="text-[#fbd47c]">.pdf, .docx, .doc, .xlsx, .xls, .csv, .txt, .rtf</span>{' '}
                · Also .pptx, .html, .zip &amp; OCR images (.png, .jpg, .webp) · 15 MB per file · Unlimited files
              </p>

              <span className="gold-cta-btn mt-4 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[12.5px] font-semibold whitespace-nowrap shrink-0">
                <Upload className="h-3.5 w-3.5" />
                <span>{queue.length === 0 ? 'Select Documents' : 'Add More Documents'}</span>
              </span>
            </div>
          </div>

          {/* Multi-Document Queue */}
          {queue.length > 0 && (
            <div className="obsidian-soft rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f5c768]/20 pb-3.5">
                <div>
                  <h3 className="font-heading text-[15px] font-semibold text-[#fffaf0]">
                    Document Intake Queue
                  </h3>
                  <p className="mt-0.5 font-mono-tabular text-[11.5px] text-[#c8d3e3]">
                    {queue.length} total · {readyCount} ready · {inProgressCount} processing ·{' '}
                    {completedCount} analyzed
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {completedCount > 0 && (
                    <button
                      type="button"
                      onClick={handleClearCompleted}
                      className="rounded-xl border border-[#f5c768]/22 bg-[#0b1d3e] px-3 py-1.5 text-[12px] text-[#d7e0ed] hover:border-[#fbd47c]/55 hover:text-[#fffaf0] whitespace-nowrap shrink-0"
                    >
                      Clear Completed
                    </button>
                  )}

                  {readyCount > 0 && (
                    <button
                      type="button"
                      disabled={batchAnalyzing}
                      onClick={() => void handleAnalyzeAllReady()}
                      className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold hover:brightness-105 disabled:opacity-55 whitespace-nowrap shrink-0"
                    >
                      {batchAnalyzing ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Analyzing Queue…</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>
                            Analyze {readyCount === 1 ? 'Document' : `All Ready (${readyCount})`}
                          </span>
                        </>
                      )}
                    </button>
                  )}

                  {completedCount > 0 && (
                    <button
                      type="button"
                      onClick={onEnterAnalysis}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#34d399]/35 bg-[#10b981]/18 px-3.5 py-2 text-[12px] font-medium text-[#6ee7b7] hover:bg-[#10b981]/28 whitespace-nowrap shrink-0"
                    >
                      <span>Open Analysis Room</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Overall Queue Progress Bar */}
              <div className="rounded-xl border border-[#f5c768]/20 bg-[#081734] px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="text-[#f8f5ee]">
                    {batchAnalyzing || inProgressCount > 0
                      ? 'Processing uploaded documents through Extraction & AI Inspection…'
                      : readyCount > 0
                        ? 'Documents extracted — inspect previews or click Analyze'
                        : 'All queued documents processed'}
                  </span>
                  <span className="font-mono-tabular text-[#fbd47c]">{overallProgress}%</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#fffaf0]/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#f5c768] to-[#34d399] transition-all duration-300"
                    style={{ width: `${overallProgress}%` }}
                  />
                </div>
              </div>

              {/* Queue Rows */}
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {queue.map((item) => {
                  const isSelected = selectedItem?.id === item.id;
                  const isBusy =
                    item.status === 'queued' ||
                    item.status === 'extracting' ||
                    item.status === 'analyzing' ||
                    item.status === 'saving';
                  const extLabel = (item.file.name.split('.').pop() || 'doc').toUpperCase();

                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border px-3.5 py-2.5 transition-colors ${
                        isSelected
                          ? 'border-[#fbd47c]/70 bg-[#0e2857]/80'
                          : 'border-[#f5c768]/16 bg-[#081734]/90 hover:border-[#fbd47c]/40'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <button
                          type="button"
                          onClick={() => setSelectedQueueId(item.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-2">
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#fbd47c]" />
                            ) : item.status === 'completed' ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#34d399]" />
                            ) : item.status === 'error' ? (
                              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                            ) : (
                              <FileText className="h-3.5 w-3.5 shrink-0 text-[#5eead4]" />
                            )}
                            <p className="truncate text-[13px] font-medium text-[#fffaf0]">
                              {item.file.name}
                            </p>
                          </div>

                          <p className="mt-0.5 font-mono-tabular text-[11px] text-[#9aa9c0]">
                            {extLabel} · {formatBytes(item.file.size)}
                            {item.preview
                              ? ` · ${item.preview.pageCount || 1} ${(item.preview.excelSheets?.length || 0) > 0 ? 'sheets' : 'pages'} · ${item.preview.extractionMethod}`
                              : ''}
                            {' · '}
                            <span
                              className={
                                item.status === 'completed'
                                  ? 'text-[#6ee7b7]'
                                  : item.status === 'error'
                                    ? 'text-rose-300'
                                    : 'text-[#fbd47c]'
                              }
                            >
                              {item.status === 'queued' && 'Queued'}
                              {item.status === 'extracting' && 'Extracting…'}
                              {item.status === 'ready' && 'Ready to Analyze'}
                              {item.status === 'analyzing' && 'AI Analyzing…'}
                              {item.status === 'saving' && 'Saving to Vault…'}
                              {item.status === 'completed' &&
                                `Analyzed (${item.savedDoc?.mistakeCount ?? 0} notes)`}
                              {item.status === 'error' && 'Needs Attention'}
                            </span>
                          </p>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.status === 'ready' && (
                            <button
                              type="button"
                              onClick={() => void analyzeSingleItem(item.id, item.preview, false)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#f5c768]/35 bg-[#f5c768]/15 px-2.5 py-1 text-[11.5px] font-medium text-[#fbd47c] hover:bg-[#f5c768]/25 whitespace-nowrap"
                            >
                              <span>Analyze</span>
                            </button>
                          )}

                          {item.status === 'completed' && item.savedDoc && (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectDocument(item.savedDoc!.id);
                                onEnterAnalysis();
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#34d399]/35 bg-[#10b981]/18 px-2.5 py-1 text-[11.5px] font-medium text-[#6ee7b7] hover:bg-[#10b981]/28 whitespace-nowrap"
                            >
                              <span>Inspect</span>
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          )}

                          {item.status === 'error' && (
                            <button
                              type="button"
                              onClick={() => void handleRetryItem(item)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#f5c768]/30 bg-[#0b1d3e] px-2.5 py-1 text-[11.5px] text-[#fbd47c] hover:border-[#fbd47c]/60 whitespace-nowrap"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Retry</span>
                            </button>
                          )}

                          {!isBusy && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setReplaceTargetId(item.id);
                                  replaceInputRef.current?.click();
                                }}
                                title="Replace file"
                                aria-label={`Replace ${item.file.name}`}
                                className="grid h-7 w-7 place-items-center rounded-lg text-[#c8d3e3] hover:bg-[#0b1d3e] hover:text-[#fbd47c]"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveQueueItem(item.id)}
                                title="Remove from queue"
                                aria-label={`Remove ${item.file.name}`}
                                className="grid h-7 w-7 place-items-center rounded-lg text-[#9aa9c0] hover:bg-rose-500/18 hover:text-rose-200"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {item.errorMsg && (
                        <p className="mt-2 rounded-lg border border-rose-400/25 bg-rose-500/10 px-2.5 py-1.5 text-[11.5px] text-rose-200">
                          {item.errorMsg}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Selected Queue Document Preview */}
          {selectedItem?.preview && (
            <div className="obsidian-soft rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f5c768]/20 pb-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#34d399]/35 bg-[#10b981]/18 text-[#5eead4]">
                    {(selectedItem.preview.excelSheets?.length || 0) > 0 ? (
                      <FileSpreadsheet className="h-4.5 w-4.5" />
                    ) : (
                      <FileText className="h-4.5 w-4.5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold text-[#fffaf0]">
                      Preview: {selectedItem.preview.fileName}
                    </p>
                    <p className="font-mono-tabular text-[11px] text-[#c8d3e3]">
                      {(selectedItem.preview.format || 'txt').toUpperCase()} ·{' '}
                      {formatBytes(selectedItem.preview.sizeBytes)} ·{' '}
                      {selectedItem.preview.pageCount || 1}{' '}
                      {(selectedItem.preview.excelSheets?.length || 0) > 0 ? 'sheets' : 'pages'} ·{' '}
                      {selectedItem.preview.extractionMethod || 'Extractor'}
                    </p>
                  </div>
                </div>

                {selectedItem.status === 'ready' && (
                  <button
                    type="button"
                    onClick={() => void analyzeSingleItem(selectedItem.id, selectedItem.preview, true)}
                    className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12px] font-semibold hover:brightness-105 whitespace-nowrap shrink-0"
                  >
                    <span>Analyze &amp; Open</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="mt-3.5 max-h-60 overflow-auto rounded-xl border border-[#f5c768]/20 bg-[#07142b] p-4">
                {(selectedItem.preview.excelSheets?.length || 0) > 0 ? (
                  <div className="space-y-4">
                    {(selectedItem.preview.excelSheets || []).slice(0, 2).map((sheet) => (
                      <div key={sheet.name}>
                        <p className="mb-2 font-mono-tabular text-[11.5px] font-semibold text-[#fbd47c]">
                          Sheet: {sheet.name}
                        </p>
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-left text-[12px]">
                            <tbody>
                              {(sheet.rows || []).slice(0, 8).map((row, rIdx) => (
                                <tr key={rIdx} className="border-b border-[#f5c768]/12">
                                  {(row || []).map((cell) => (
                                    <td
                                      key={cell.ref}
                                      className={`px-2.5 py-1.5 ${
                                        cell.formula
                                          ? 'font-mono-tabular text-[#5eead4]'
                                          : cell.isNumeric
                                            ? 'font-mono-tabular text-[#c8d3e3]'
                                            : 'text-[#fffaf0]'
                                      }`}
                                      title={cell.formula ? `Formula: ${cell.formula}` : cell.ref}
                                    >
                                      {cell.rawValue || cell.formula}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <pre className="whitespace-pre-wrap font-serif-writing text-[13.5px] leading-relaxed text-[#f8f5ee]">
                    {(selectedItem.preview.originalContent || '').slice(0, 2600)}
                    {(selectedItem.preview.originalContent || '').length > 2600 ? '\n\n…' : ''}
                  </pre>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: User's Isolated Document Vault */}
        <div className="obsidian-soft flex flex-col rounded-2xl p-5">
          <div className="flex items-center justify-between border-b border-[#f5c768]/20 pb-3">
            <div>
              <h3 className="font-heading text-[15px] font-semibold text-[#fffaf0]">
                Your Corporate Document Vault
              </h3>
              <p className="text-[11.5px] text-[#c8d3e3]">
                Private per-user records synced to Firestore
              </p>
            </div>
            <span className="font-mono-tabular text-[12px] font-medium text-[#fbd47c]">
              {documents.length} {documents.length === 1 ? 'file' : 'files'}
            </span>
          </div>

          {documents.length > 4 && (
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#9aa9c0]" />
              <input
                type="text"
                value={vaultQuery}
                onChange={(e) => setVaultQuery(e.target.value)}
                placeholder="Filter uploaded documents…"
                className="w-full rounded-xl border border-[#f5c768]/20 bg-[#081734] py-2 pr-3 pl-8 text-[12.5px] text-[#fffaf0] placeholder-[#8fa2bf] focus:border-[#fbd47c] focus:outline-none"
              />
            </div>
          )}

          {documents.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
              <p className="text-[13px] text-[#c8d3e3]">
                No documents uploaded to your office vault yet.
              </p>
            </div>
          ) : filteredVaultDocs.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
              <p className="text-[13px] text-[#c8d3e3]">
                No vault documents match &ldquo;{vaultQuery}&rdquo;.
              </p>
            </div>
          ) : (
            <div className="mt-3 max-h-[440px] space-y-2 overflow-y-auto pr-1">
              {filteredVaultDocs.map((docItem) => {
                const selected = docItem.id === activeDocId;
                return (
                  <div
                    key={docItem.id}
                    className={`flex items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 transition-colors ${
                      selected
                        ? 'border-[#fbd47c]/70 bg-[#10b981]/18'
                        : 'border-[#f5c768]/15 bg-[#081734]/90 hover:border-[#fbd47c]/45'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectDocument(docItem.id);
                        onEnterAnalysis();
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#34d399]" />
                        <p className="truncate text-[13px] font-medium text-[#fffaf0]">
                          {docItem.fileName}
                        </p>
                      </div>
                      <p className="mt-0.5 font-mono-tabular text-[11px] text-[#9aa9c0]">
                        {(docItem.format || 'txt').toUpperCase()} · {formatBytes(docItem.sizeBytes)} ·{' '}
                        {docItem.mistakeCount} language notes · {formatTimestamp(docItem.createdAt)}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteOfficeDocument(docItem);
                        onDocumentDeleted(docItem.id);
                      }}
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[#9aa9c0] hover:bg-rose-500/18 hover:text-rose-200"
                      aria-label={`Delete ${docItem.fileName}`}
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
    </div>
  );
}
