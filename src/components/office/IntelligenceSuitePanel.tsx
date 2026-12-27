import {
  Bot,
  CheckCircle2,
  Database,
  ExternalLink,
  FileSearch,
  Globe,
  Loader2,
  Scale,
  Search,
  Send,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  analyzeFileDirectly,
  fetchChatMessages,
  fetchDecisionHistory,
  fetchPostgresOverview,
  fetchResearchHistory,
  indexEmbeddingItem,
  pollDeepResearch,
  runDecisionSuite,
  searchSemanticEmbeddings,
  sendChatTurn,
  startDeepResearch,
  syncDocumentToPostgres,
  type DecisionEvaluationResult,
  type DirectFileAnalysisResult,
  type PostgresOverview,
  type ResearchJob,
  type SemanticSearchMatch,
} from '../../lib/aiSuiteApi';
import type { OfficeDocumentRecord } from '../../types';

type SuiteTab = 'chat' | 'analyze' | 'research' | 'search' | 'decide' | 'postgres';

const CHAT_MODELS = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Balanced)' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Interactive Reasoning)' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (Deep Analysis)' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Ultra Fast)' },
];

export function IntelligenceSuitePanel({
  documents,
  activeDocument,
}: {
  documents: OfficeDocumentRecord[];
  activeDocument: OfficeDocumentRecord | null;
}) {
  const [tab, setTab] = useState<SuiteTab>('chat');

  // 1. Chatbot State
  const [chatModel, setChatModel] = useState('gemini-4-hydrogen');
  const [chatRole, setChatRole] = useState(
    'Executive Document & Strategy Advisor. Be clear, grounded, and structured.',
  );
  const [chatSessionId] = useState('hq-copilot-v1');
  const [chatMessages, setChatMessages] = useState<
    { id: string; role: string; content: string; model: string }[]
  >([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');
  const [attachActiveDoc, setAttachActiveDoc] = useState(true);

  // 2. Direct File Analyzer State
  const [directFile, setDirectFile] = useState<File | null>(null);
  const [directQuestion, setDirectQuestion] = useState('');
  const [directBusy, setDirectBusy] = useState(false);
  const [directError, setDirectError] = useState('');
  const [directResult, setDirectResult] = useState<DirectFileAnalysisResult | null>(null);

  // 3. Deep Research State
  const [researchQuery, setResearchQuery] = useState('');
  const [researchBusy, setResearchBusy] = useState(false);
  const [researchError, setResearchError] = useState('');
  const [activeResearch, setActiveResearch] = useState<ResearchJob | null>(null);
  const [researchHistory, setResearchHistory] = useState<ResearchJob[]>([]);
  const pollTimerRef = useRef<number | null>(null);

  // 4. Semantic Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFile, setSearchFile] = useState<{ base64: string; mime: string; name: string } | null>(
    null,
  );
  const [searchBusy, setSearchBusy] = useState(false);
  const [indexBusy, setIndexBusy] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchMatches, setSearchMatches] = useState<SemanticSearchMatch[]>([]);
  const [indexedTotal, setIndexedTotal] = useState<number | null>(null);

  // 5. Decisions State
  const [decisionTitle, setDecisionTitle] = useState('');
  const [decisionInput, setDecisionInput] = useState('');
  const [decisionCriteria, setDecisionCriteria] = useState('');
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [decisionError, setDecisionError] = useState('');
  const [decisionResult, setDecisionResult] = useState<DecisionEvaluationResult | null>(null);
  const [decisionHistory, setDecisionHistory] = useState<
    { id: string; title: string; inputExcerpt: string; answers: DecisionEvaluationResult['answers']; createdAt: string }[]
  >([]);

  // 6. PostgreSQL Explorer State
  const [pgOverview, setPgOverview] = useState<PostgresOverview | null>(null);
  const [pgBusy, setPgBusy] = useState(false);
  const [pgError, setPgError] = useState('');

  useEffect(() => {
    if (activeDocument && !decisionInput) {
      setDecisionTitle(activeDocument.title || activeDocument.fileName);
      setDecisionInput(activeDocument.originalContent.slice(0, 6000));
    }
  }, [activeDocument, decisionInput]);

  useEffect(() => {
    if (tab === 'chat') {
      fetchChatMessages(chatSessionId)
        .then((res) => setChatMessages(res.messages))
        .catch(() => {});
    } else if (tab === 'research') {
      fetchResearchHistory()
        .then((res) => {
          setResearchHistory(res.jobs);
          if (!activeResearch && res.jobs[0]) setActiveResearch(res.jobs[0]);
        })
        .catch(() => {});
    } else if (tab === 'decide') {
      fetchDecisionHistory()
        .then((res) => setDecisionHistory(res.history))
        .catch(() => {});
    } else if (tab === 'postgres') {
      void refreshPostgres();
    }
  }, [tab, chatSessionId]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    };
  }, []);

  async function refreshPostgres() {
    setPgBusy(true);
    setPgError('');
    try {
      const overview = await fetchPostgresOverview();
      setPgOverview(overview);
    } catch (err) {
      setPgError(err instanceof Error ? err.message : 'Could not query PostgreSQL.');
    } finally {
      setPgBusy(false);
    }
  }

  async function handleSyncVaultToPostgres() {
    setPgBusy(true);
    setPgError('');
    try {
      for (const doc of documents.slice(0, 25)) {
        await syncDocumentToPostgres({
          id: doc.id,
          title: doc.title,
          fileName: doc.fileName,
          format: doc.format,
          excerpt: doc.originalContent.slice(0, 3500),
        });
      }
      await refreshPostgres();
    } catch (err) {
      setPgError(err instanceof Error ? err.message : 'Sync failed.');
      setPgBusy(false);
    }
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!chatInput.trim() || chatBusy) return;
    const text = chatInput.trim();
    setChatInput('');
    setChatError('');
    setChatBusy(true);
    setChatMessages((prev) => [
      ...prev,
      { id: `local-${Date.now()}`, role: 'user', content: text, model: chatModel },
    ]);

    try {
      const res = await sendChatTurn({
        sessionId: chatSessionId,
        model: chatModel,
        message: text,
        systemInstruction: chatRole,
        documentContext:
          attachActiveDoc && activeDocument
            ? `Title: ${activeDocument.title}\n${activeDocument.originalContent.slice(0, 10000)}`
            : undefined,
      });
      setChatMessages((prev) => [
        ...prev,
        { id: `ai-${Date.now()}`, role: 'assistant', content: res.reply, model: res.model },
      ]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Message failed.');
    } finally {
      setChatBusy(false);
    }
  }

  async function handleDirectFileAnalyze() {
    if (!directFile || directBusy) return;
    setDirectBusy(true);
    setDirectError('');
    try {
      const res = await analyzeFileDirectly(directFile, directQuestion);
      setDirectResult(res);
    } catch (err) {
      setDirectError(err instanceof Error ? err.message : 'File analysis failed.');
    } finally {
      setDirectBusy(false);
    }
  }

  function scheduleResearchPoll(interactionId: string) {
    if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    pollTimerRef.current = window.setTimeout(async () => {
      try {
        const res = await pollDeepResearch(interactionId);
        setActiveResearch(res);
        if (res.status === 'in_progress' || res.status === 'requires_action') {
          scheduleResearchPoll(interactionId);
        } else {
          setResearchBusy(false);
          fetchResearchHistory()
            .then((h) => setResearchHistory(h.jobs))
            .catch(() => {});
        }
      } catch (err) {
        setResearchError(err instanceof Error ? err.message : 'Polling research failed.');
        setResearchBusy(false);
      }
    }, 3500);
  }

  async function handleStartResearch(e: React.FormEvent) {
    e.preventDefault();
    if (!researchQuery.trim() || researchBusy) return;
    setResearchBusy(true);
    setResearchError('');
    try {
      const started = await startDeepResearch(researchQuery.trim());
      setActiveResearch({
        interactionId: started.interactionId,
        query: researchQuery.trim(),
        status: started.status,
        reportMarkdown: '',
        thoughts: ['Dispatching autonomous deep research agent…'],
        citations: [],
      });
      scheduleResearchPoll(started.interactionId);
    } catch (err) {
      setResearchError(err instanceof Error ? err.message : 'Could not launch deep research.');
      setResearchBusy(false);
    }
  }

  async function handleIndexAllDocs() {
    if (documents.length === 0 || indexBusy) return;
    setIndexBusy(true);
    setSearchError('');
    try {
      for (const doc of documents.slice(0, 20)) {
        await indexEmbeddingItem({
          id: doc.id,
          title: doc.title,
          fileName: doc.fileName,
          format: doc.format,
          textContent: `${doc.summaryExecutive || ''}\n${doc.originalContent.slice(0, 6000)}`,
        });
      }
      setIndexedTotal(documents.slice(0, 20).length);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Indexing failed.');
    } finally {
      setIndexBusy(false);
    }
  }

  async function handleRunSemanticSearch(e: React.FormEvent) {
    e.preventDefault();
    if ((!searchQuery.trim() && !searchFile) || searchBusy) return;
    setSearchBusy(true);
    setSearchError('');
    try {
      const res = await searchSemanticEmbeddings({
        queryText: searchQuery.trim() || undefined,
        base64Data: searchFile?.base64,
        mimeType: searchFile?.mime,
        topK: 8,
      });
      setSearchMatches(res.matches);
      setIndexedTotal(res.indexedCount);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Semantic search failed.');
    } finally {
      setSearchBusy(false);
    }
  }

  function handleSearchMediaUpload(file: File | null) {
    if (!file) {
      setSearchFile(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setSearchFile({
        base64,
        mime: file.type || 'application/octet-stream',
        name: file.name,
      });
    };
    reader.readAsDataURL(file);
  }

  async function handleRunDecision() {
    if (!decisionInput.trim() || decisionBusy) return;
    setDecisionBusy(true);
    setDecisionError('');
    try {
      const res = await runDecisionSuite({
        title: decisionTitle.trim() || 'Document Evaluation',
        inputText: decisionInput.trim(),
        approvalCriteria: decisionCriteria.trim() || undefined,
      });
      setDecisionResult(res);
      fetchDecisionHistory()
        .then((h) => setDecisionHistory(h.history))
        .catch(() => {});
    } catch (err) {
      setDecisionError(err instanceof Error ? err.message : 'Decision evaluation failed.');
    } finally {
      setDecisionBusy(false);
    }
  }

  const tabs: { id: SuiteTab; label: string; icon: typeof Bot }[] = [
    { id: 'chat', label: 'Gemini Chatbot', icon: Bot },
    { id: 'analyze', label: 'Direct File Analyzer', icon: FileSearch },
    { id: 'research', label: 'Deep Research', icon: Globe },
    { id: 'search', label: 'Semantic Search', icon: Search },
    { id: 'decide', label: 'Sort, Score & Decide', icon: Scale },
    { id: 'postgres', label: 'PostgreSQL Vault', icon: Database },
  ];

  return (
    <section className="obsidian-surface rounded-[24px] p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#f5c768]/20 pb-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#fbd47c]">
            Executive Intelligence &amp; Data Suite
          </p>
          <h2 className="mt-1 font-editorial text-2xl font-semibold text-[#fffaf0]">
            AI Command, Research, Semantic Search &amp; System PostgreSQL
          </h2>
        </div>

        <div className="flex flex-wrap gap-1.5" role="tablist">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'gold-cta-btn font-semibold text-[#181004]'
                    : 'border border-[#f5c768]/25 bg-[#0a1834] text-[#dce4f3] hover:border-[#f5c768]/60'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: MULTI-MODEL CHATBOT */}
      {tab === 'chat' && (
        <div className="grid gap-5 lg:grid-cols-[290px_1fr]">
          <aside className="obsidian-soft rounded-2xl p-4 space-y-4">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                Gemini Model
              </label>
              <select
                value={chatModel}
                onChange={(e) => setChatModel(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[12.5px] text-[#fffaf0]"
              >
                {CHAT_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                Assistant Persona / Role
              </label>
              <textarea
                rows={4}
                value={chatRole}
                onChange={(e) => setChatRole(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[12.5px] text-[#fffaf0]"
              />
            </div>

            {activeDocument && (
              <label className="flex items-start gap-2 rounded-xl border border-[#f5c768]/25 bg-[#081327]/80 p-3 text-[12px] text-[#dce4f3] cursor-pointer">
                <input
                  type="checkbox"
                  checked={attachActiveDoc}
                  onChange={(e) => setAttachActiveDoc(e.target.checked)}
                  className="mt-0.5 accent-[#f5c768]"
                />
                <span>
                  Ground answers in active file:{' '}
                  <strong className="text-[#fffaf0]">{activeDocument.fileName}</strong>
                </span>
              </label>
            )}
          </aside>

          <div className="obsidian-soft flex h-[500px] flex-col rounded-2xl p-4">
            <div className="flex-1 space-y-3 overflow-y-auto pr-1">
              {chatMessages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center text-[#b7c5dd]">
                  <Bot className="h-9 w-9 text-[#fbd47c]/75" />
                  <p className="mt-2 font-medium text-[#fffaf0]">
                    Multi-Turn Executive Gemini Chatbot
                  </p>
                  <p className="mt-1 max-w-md text-[12.5px]">
                    Conversations persist to PostgreSQL and maintain turn history across Gemini 4
                    models.
                  </p>
                </div>
              ) : (
                chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-2xl px-4 py-3 text-[13px] leading-relaxed ${
                      msg.role === 'user'
                        ? 'ml-auto max-w-[82%] border border-[#f5c768]/45 bg-[#122b58] text-[#fffaf0]'
                        : 'mr-auto max-w-[88%] border border-white/10 bg-[#081327] text-[#e6ecf6]'
                    }`}
                  >
                    <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                      {msg.role === 'user' ? 'You' : msg.model}
                    </p>
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                  </div>
                ))
              )}
              {chatBusy && (
                <div className="inline-flex items-center gap-2 rounded-xl bg-[#081327] px-3 py-2 text-[12.5px] text-[#fbd47c]">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Thinking…</span>
                </div>
              )}
            </div>

            {chatError && (
              <p className="mt-2 rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-2 text-[12px] text-rose-200">
                {chatError}
              </p>
            )}

            <form onSubmit={(e) => void handleSendChat(e)} className="mt-3 flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask a question, compare clauses, or brainstorm…"
                className="flex-1 rounded-xl border border-[#f5c768]/35 bg-[#081327] px-3.5 py-2.5 text-[13px] text-[#fffaf0] placeholder:text-[#8ea0bd]"
              />
              <button
                type="submit"
                disabled={chatBusy || !chatInput.trim()}
                className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-[13px] font-semibold disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                <span>Send</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 2: DIRECT MULTIMODAL FILE ANALYZER */}
      {tab === 'analyze' && (
        <div className="grid gap-5 lg:grid-cols-[340px_1fr]">
          <div className="obsidian-soft rounded-2xl p-4 space-y-4">
            <h3 className="font-heading text-[15px] font-bold text-[#fffaf0]">
              Direct Multimodal Document &amp; File Upload
            </h3>
            <p className="text-[12.5px] leading-relaxed text-[#cbd6e8]">
              Sends PDF, Word, Excel, PowerPoint, images, audio, or video directly to Gemini 4
              Hydrogen without lossy text stripping.
            </p>

            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-[#f5c768]/50 bg-[#081327]/75 p-5 text-center hover:border-[#fbd47c]">
              <Upload className="h-6 w-6 text-[#fbd47c]" />
              <span className="mt-2 text-[12.5px] font-medium text-[#fffaf0]">
                {directFile ? directFile.name : 'Choose PDF, DOCX, XLSX, PNG, MP3, MP4…'}
              </span>
              <input
                type="file"
                className="hidden"
                onChange={(e) => setDirectFile(e.target.files?.[0] || null)}
              />
            </label>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                Custom Prompt or Grounded Question
              </label>
              <textarea
                rows={3}
                value={directQuestion}
                onChange={(e) => setDirectQuestion(e.target.value)}
                placeholder="Optional: e.g., Extract all invoice totals, due dates, and SLA risks."
                className="mt-1.5 w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[12.5px] text-[#fffaf0]"
              />
            </div>

            <button
              type="button"
              disabled={!directFile || directBusy}
              onClick={() => void handleDirectFileAnalyze()}
              className="gold-cta-btn w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold disabled:opacity-50"
            >
              {directBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              <span>{directBusy ? 'Inspecting File…' : 'Analyze File Directly'}</span>
            </button>

            {directError && (
              <p className="rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-2 text-[12px] text-rose-200">
                {directError}
              </p>
            )}
          </div>

          <div className="obsidian-soft rounded-2xl p-5 space-y-4">
            {!directResult ? (
              <div className="flex h-full min-h-[320px] flex-col items-center justify-center text-center text-[#b7c5dd]">
                <FileSearch className="h-10 w-10 text-[#fbd47c]/75" />
                <p className="mt-2 font-medium text-[#fffaf0]">
                  Upload any file to extract structured data &amp; grounded answers
                </p>
              </div>
            ) : (
              <>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#fbd47c]">
                    {directResult.fileName} · {directResult.mimeType}
                  </p>
                  <h4 className="mt-1 font-heading text-lg font-bold text-[#fffaf0]">
                    Executive Summary
                  </h4>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#e6ecf6]">
                    {directResult.executiveSummary}
                  </p>
                </div>

                {directResult.directAnswer && (
                  <div className="rounded-xl border border-[#f5c768]/30 bg-[#081327] p-4">
                    <h5 className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                      Grounded Answer
                    </h5>
                    <p className="mt-1.5 whitespace-pre-wrap text-[13px] text-[#f5efe3]">
                      {directResult.directAnswer}
                    </p>
                  </div>
                )}

                {directResult.keyTakeaways.length > 0 && (
                  <div>
                    <h5 className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                      Key Takeaways
                    </h5>
                    <ul className="mt-2 space-y-1.5 text-[13px] text-[#dce4f3] list-disc pl-5">
                      {directResult.keyTakeaways.map((k, idx) => (
                        <li key={idx}>{k}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {directResult.extractedEntities.length > 0 && (
                  <div>
                    <h5 className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                      Extracted Fields
                    </h5>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      {directResult.extractedEntities.map((ent, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-white/10 bg-[#081327] px-3 py-2"
                        >
                          <p className="text-[11px] text-[#9fb0cb]">{ent.label}</p>
                          <p className="text-[13px] font-semibold text-[#fffaf0]">{ent.value}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: DEEP RESEARCH */}
      {tab === 'research' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleStartResearch(e)} className="flex flex-wrap gap-2.5">
            <input
              type="text"
              value={researchQuery}
              onChange={(e) => setResearchQuery(e.target.value)}
              placeholder="Enter an autonomous web research topic (e.g., Compare 2026 EU AI Act vs US enterprise compliance rules)…"
              className="flex-1 min-w-[260px] rounded-xl border border-[#f5c768]/35 bg-[#081327] px-4 py-2.5 text-[13px] text-[#fffaf0] placeholder:text-[#8ea0bd]"
            />
            <button
              type="submit"
              disabled={researchBusy || researchQuery.trim().length < 5}
              className="gold-cta-btn inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-[13px] font-semibold disabled:opacity-50"
            >
              {researchBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Globe className="h-4 w-4" />
              )}
              <span>{researchBusy ? 'Researching…' : 'Launch Deep Research'}</span>
            </button>
          </form>

          {researchError && (
            <p className="rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-2 text-[12px] text-rose-200">
              {researchError}
            </p>
          )}

          <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
            <aside className="obsidian-soft rounded-2xl p-4 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                Saved Research Reports
              </p>
              {researchHistory.length === 0 ? (
                <p className="text-[12px] text-[#9eb0cc]">No saved research jobs yet.</p>
              ) : (
                researchHistory.map((job) => (
                  <button
                    key={job.interactionId}
                    type="button"
                    onClick={() => setActiveResearch(job)}
                    className={`w-full rounded-xl border p-2.5 text-left text-[12px] transition-colors ${
                      activeResearch?.interactionId === job.interactionId
                        ? 'border-[#fbd47c] bg-[#122a54] text-[#fffaf0]'
                        : 'border-white/10 bg-[#081327] text-[#cfd9ea] hover:border-[#f5c768]/45'
                    }`}
                  >
                    <p className="line-clamp-2 font-medium">{job.query}</p>
                    <p className="mt-1 text-[10.5px] uppercase tracking-[0.08em] text-[#fbd47c]">
                      {job.status}
                    </p>
                  </button>
                ))
              )}
            </aside>

            <div className="obsidian-soft rounded-2xl p-5 space-y-4">
              {!activeResearch ? (
                <div className="flex min-h-[280px] flex-col items-center justify-center text-center text-[#b7c5dd]">
                  <Globe className="h-10 w-10 text-[#fbd47c]/75" />
                  <p className="mt-2 font-medium text-[#fffaf0]">
                    Autonomous Deep Research Agent
                  </p>
                  <p className="mt-1 max-w-md text-[12.5px]">
                    Decomposes your query, searches multiple sources, synthesizes findings, and
                    saves cited reports directly to PostgreSQL.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.12em] text-[#fbd47c]">
                        Status: {activeResearch.status}
                      </p>
                      <h3 className="font-heading text-[16px] font-bold text-[#fffaf0]">
                        {activeResearch.query}
                      </h3>
                    </div>
                  </div>

                  {activeResearch.thoughts.length > 0 && (
                    <div className="rounded-xl border border-[#f5c768]/25 bg-[#081327] p-3 space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                        Agent Progress Notes
                      </p>
                      {activeResearch.thoughts.map((t, idx) => (
                        <p key={idx} className="text-[12px] text-[#cfd9ea]">
                          • {t}
                        </p>
                      ))}
                    </div>
                  )}

                  {activeResearch.reportMarkdown && (
                    <div className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-[#ece6da]">
                      {activeResearch.reportMarkdown}
                    </div>
                  )}

                  {activeResearch.images && activeResearch.images.length > 0 && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {activeResearch.images.map((src, idx) => (
                        <img
                          key={idx}
                          src={src}
                          alt={`Research visual ${idx + 1}`}
                          className="rounded-xl border border-[#f5c768]/30 bg-white/5"
                        />
                      ))}
                    </div>
                  )}

                  {activeResearch.citations.length > 0 && (
                    <div className="border-t border-white/10 pt-3">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                        Cited Sources ({activeResearch.citations.length})
                      </p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        {activeResearch.citations.map((c, idx) => (
                          <a
                            key={idx}
                            href={c.url}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#081327] px-3 py-2 text-[12px] text-[#dce4f3] hover:border-[#fbd47c]"
                          >
                            <span className="truncate">{c.title}</span>
                            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#fbd47c]" />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SEMANTIC & MULTIMODAL SEARCH (gemini-embedding-2) */}
      {tab === 'search' && (
        <div className="space-y-4">
          <div className="obsidian-soft flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
            <div>
              <h3 className="font-heading text-[15px] font-bold text-[#fffaf0]">
                Multimodal Vector Index (Gemini Embedding 2)
              </h3>
              <p className="text-[12.5px] text-[#c7d3e6]">
                Index corporate vault documents into PostgreSQL vectors and search by concept,
                image, or audio similarity.
              </p>
            </div>
            <button
              type="button"
              disabled={indexBusy || documents.length === 0}
              onClick={() => void handleIndexAllDocs()}
              className="gold-cta-btn inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
            >
              {indexBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
              <span>
                {indexBusy
                  ? 'Indexing…'
                  : `Index Vault Docs (${Math.min(documents.length, 20)})`}
              </span>
            </button>
          </div>

          <form
            onSubmit={(e) => void handleRunSemanticSearch(e)}
            className="obsidian-soft rounded-2xl p-4 flex flex-wrap items-center gap-3"
          >
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by meaning (e.g., penalty clauses, data science coursework, financial forecast)…"
              className="flex-1 min-w-[240px] rounded-xl border border-[#f5c768]/35 bg-[#081327] px-3.5 py-2.5 text-[13px] text-[#fffaf0]"
            />
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#f5c768]/35 bg-[#081327] px-3 py-2.5 text-[12.5px] text-[#e6ecf6] hover:border-[#fbd47c]">
              <Upload className="h-4 w-4 text-[#fbd47c]" />
              <span>{searchFile ? searchFile.name : 'Match Image / Audio'}</span>
              <input
                type="file"
                accept="image/*,audio/*"
                className="hidden"
                onChange={(e) => handleSearchMediaUpload(e.target.files?.[0] || null)}
              />
            </label>
            <button
              type="submit"
              disabled={searchBusy || (!searchQuery.trim() && !searchFile)}
              className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-[13px] font-semibold disabled:opacity-50"
            >
              {searchBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              <span>Search</span>
            </button>
          </form>

          {searchError && (
            <p className="rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-2 text-[12px] text-rose-200">
              {searchError}
            </p>
          )}

          {indexedTotal !== null && (
            <p className="text-[12px] text-[#fbd47c] tabular-nums">
              Vector search scope: {indexedTotal} indexed item(s) in PostgreSQL.
            </p>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            {searchMatches.map((m) => (
              <div
                key={m.id}
                className="obsidian-soft rounded-2xl p-4 flex flex-col justify-between gap-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-heading text-[14.5px] font-bold text-[#fffaf0]">{m.title}</p>
                    <p className="text-[11.5px] text-[#9fb0cb]">
                      {m.fileName} · {m.format.toUpperCase()}
                    </p>
                  </div>
                  <span className="rounded-lg border border-[#f5c768]/45 bg-[#081327] px-2.5 py-1 font-mono-tabular text-[12px] font-semibold text-[#fbd47c]">
                    {(m.similarity * 100).toFixed(1)}% match
                  </span>
                </div>
                <p className="line-clamp-3 text-[12.5px] text-[#d6e0f0]">{m.excerpt}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: DECISIONS API (Sort, Score & Decide) */}
      {tab === 'decide' && (
        <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
          <div className="obsidian-soft rounded-2xl p-4 space-y-3.5">
            <h3 className="font-heading text-[15px] font-bold text-[#fffaf0]">
              Calibrated Document Triage &amp; Rubric Scoring
            </h3>
            <input
              type="text"
              value={decisionTitle}
              onChange={(e) => setDecisionTitle(e.target.value)}
              placeholder="Evaluation Title"
              className="w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[13px] text-[#fffaf0]"
            />
            <textarea
              rows={7}
              value={decisionInput}
              onChange={(e) => setDecisionInput(e.target.value)}
              placeholder="Paste any contract clause, memo, email, or document text to classify, check policy compliance, and score on a 0–4 executive rubric…"
              className="w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[13px] text-[#fffaf0]"
            />
            <input
              type="text"
              value={decisionCriteria}
              onChange={(e) => setDecisionCriteria(e.target.value)}
              placeholder="Optional custom Pass/Fail policy rule…"
              className="w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[12.5px] text-[#fffaf0]"
            />
            <button
              type="button"
              disabled={decisionBusy || !decisionInput.trim()}
              onClick={() => void handleRunDecision()}
              className="gold-cta-btn w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold disabled:opacity-50"
            >
              {decisionBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Scale className="h-4 w-4" />}
              <span>{decisionBusy ? 'Scoring…' : 'Evaluate with Gemini Decision 1'}</span>
            </button>
            {decisionError && (
              <p className="rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-2 text-[12px] text-rose-200">
                {decisionError}
              </p>
            )}
          </div>

          <div className="obsidian-soft rounded-2xl p-4 space-y-4">
            {decisionResult ? (
              <>
                {decisionResult.answers.executive_approval && (
                  <div className="rounded-xl border border-white/10 bg-[#081327] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                        Policy Readiness Gate
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[13px] font-bold">
                        {decisionResult.answers.executive_approval.noul >= 0.5 ? (
                          <>
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                            <span className="text-emerald-300">
                              PASS ({(decisionResult.answers.executive_approval.noul * 100).toFixed(1)}%)
                            </span>
                          </>
                        ) : (
                          <>
                            <XCircle className="h-4 w-4 text-rose-400" />
                            <span className="text-rose-300">
                              HOLD ({(decisionResult.answers.executive_approval.noul * 100).toFixed(1)}%)
                            </span>
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                )}

                {decisionResult.answers.department_route && (
                  <div className="rounded-xl border border-white/10 bg-[#081327] p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                        Best Department Route
                      </span>
                      <span className="font-heading text-[13px] font-bold text-[#fffaf0]">
                        {decisionResult.answers.department_route.choice.replace(/_/g, ' ')} (
                        {(decisionResult.answers.department_route.confidence * 100).toFixed(0)}%)
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {Object.entries(decisionResult.answers.department_route.probabilities).map(
                        ([key, prob]) => (
                          <div key={key} className="space-y-0.5">
                            <div className="flex justify-between text-[11.5px] text-[#cfd9ea]">
                              <span>{key.replace(/_/g, ' ')}</span>
                              <span className="font-mono-tabular">{(prob * 100).toFixed(1)}%</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                              <div
                                className="h-full bg-[#f5c768]"
                                style={{ width: `${Math.round(prob * 100)}%` }}
                              />
                            </div>
                          </div>
                        ),
                      )}
                    </div>
                  </div>
                )}

                {decisionResult.answers.quality_score && (
                  <div className="rounded-xl border border-white/10 bg-[#081327] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                        Rubric Quality Score
                      </span>
                      <span className="font-mono-tabular text-[15px] font-bold text-[#fffaf0]">
                        {decisionResult.answers.quality_score.score} / 4
                      </span>
                    </div>
                    <p className="mt-1 text-[12.5px] text-[#dce4f3]">
                      {decisionResult.answers.quality_score.legend[
                        String(decisionResult.answers.quality_score.score)
                      ] || ''}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <div className="flex min-h-[200px] flex-col items-center justify-center text-center text-[#b7c5dd]">
                <Scale className="h-9 w-9 text-[#fbd47c]/75" />
                <p className="mt-2 font-medium text-[#fffaf0]">
                  Calibrated Pass/Fail, Routing &amp; Rubric Scores
                </p>
              </div>
            )}

            {decisionHistory.length > 0 && (
              <div className="border-t border-white/10 pt-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                  Recent PostgreSQL Decision Audits
                </p>
                <div className="mt-2 space-y-1.5 max-h-40 overflow-y-auto">
                  {decisionHistory.slice(0, 5).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between rounded-lg bg-[#081327] px-3 py-1.5 text-[12px]"
                    >
                      <span className="truncate text-[#fffaf0]">{item.title}</span>
                      <span className="ml-2 shrink-0 font-mono-tabular text-[#fbd47c]">
                        {item.answers.department_route?.choice.replace(/_/g, ' ') || 'Evaluated'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: SYSTEM POSTGRESQL VAULT EXPLORER */}
      {tab === 'postgres' && (
        <div className="space-y-4">
          <div className="obsidian-soft flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
            <div>
              <h3 className="font-heading text-[15px] font-bold text-[#fffaf0]">
                System PostgreSQL Storage Engine
              </h3>
              <p className="text-[12.5px] text-[#c7d3e6]">
                {pgOverview
                  ? `Active Engine: ${pgOverview.engineMode === 'system-postgres' ? 'System PostgreSQL Pool' : 'Local Persistent PostgreSQL (./data/pgdata)'} · ${pgOverview.version.split('(')[0]}`
                  : 'Connects automatically to PGHOST/POSTGRES_URL or built-in persistent PostgreSQL.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pgBusy || documents.length === 0}
                onClick={() => void handleSyncVaultToPostgres()}
                className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
              >
                {pgBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
                <span>Sync Vault Docs to PostgreSQL</span>
              </button>
              <button
                type="button"
                disabled={pgBusy}
                onClick={() => void refreshPostgres()}
                className="rounded-xl border border-[#f5c768]/35 bg-[#081327] px-3.5 py-2 text-[12.5px] text-[#fffaf0] hover:border-[#fbd47c]"
              >
                Refresh
              </button>
            </div>
          </div>

          {pgError && (
            <p className="rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-2 text-[12px] text-rose-200">
              {pgError}
            </p>
          )}

          {pgOverview && (
            <>
              <div className="grid gap-3 sm:grid-cols-4">
                {[
                  { label: 'Indexed Documents', value: pgOverview.counts.indexedDocuments },
                  { label: 'Research Reports', value: pgOverview.counts.researchJobs },
                  { label: 'Chat Turns', value: pgOverview.counts.chatMessages },
                  { label: 'Decisions Evaluated', value: pgOverview.counts.decisionsEvaluated },
                ].map((stat) => (
                  <div key={stat.label} className="obsidian-soft rounded-2xl p-4">
                    <p className="text-[11px] uppercase tracking-[0.1em] text-[#9fb0cb]">
                      {stat.label}
                    </p>
                    <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#fbd47c]">
                      {stat.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="obsidian-soft rounded-2xl p-4">
                <h4 className="font-heading text-[14px] font-bold text-[#fffaf0]">
                  PostgreSQL Indexed Records (`pg_documents_index`)
                </h4>
                {pgOverview.recentDocuments.length === 0 ? (
                  <p className="mt-2 text-[12.5px] text-[#9fb0cb]">
                    No rows synced yet. Click &ldquo;Sync Vault Docs to PostgreSQL&rdquo; above or
                    analyze a file.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-white/10 text-[11px] uppercase tracking-[0.08em] text-[#fbd47c]">
                          <th className="py-2 pr-3">Title</th>
                          <th className="py-2 pr-3">File</th>
                          <th className="py-2 pr-3">Type</th>
                          <th className="py-2 pr-3">Excerpt</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 text-[#dce4f3]">
                        {pgOverview.recentDocuments.map((row) => (
                          <tr key={row.id}>
                            <td className="py-2 pr-3 font-medium text-[#fffaf0]">{row.title}</td>
                            <td className="py-2 pr-3 text-[#b7c5dd]">{row.file_name}</td>
                            <td className="py-2 pr-3 uppercase text-[#fbd47c]">{row.format}</td>
                            <td className="py-2 pr-3 max-w-md truncate">{row.excerpt}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
