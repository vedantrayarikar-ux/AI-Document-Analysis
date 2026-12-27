import { auth } from './firebase';

export async function getAuthToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');
  return user.getIdToken();
}

async function apiJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = await getAuthToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(url, { ...init, headers });
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

export interface PostgresOverview {
  engineMode: 'system-postgres' | 'embedded-postgres';
  version: string;
  counts: {
    indexedDocuments: number;
    researchJobs: number;
    chatMessages: number;
    decisionsEvaluated: number;
  };
  recentDocuments: {
    id: string;
    title: string;
    file_name: string;
    format: string;
    media_type: string;
    excerpt: string;
    created_at: string;
  }[];
}

export interface ResearchJob {
  interactionId: string;
  query: string;
  status: string;
  reportMarkdown: string;
  thoughts: string[];
  citations: { title: string; url: string }[];
  images?: string[];
  updatedAt?: string;
}

export interface DirectFileAnalysisResult {
  fileName: string;
  mimeType: string;
  executiveSummary: string;
  keyTakeaways: string[];
  extractedEntities: { label: string; value: string }[];
  directAnswer: string;
}

export interface SemanticSearchMatch {
  id: string;
  title: string;
  fileName: string;
  format: string;
  mediaType: string;
  excerpt: string;
  similarity: number;
  createdAt: string;
}

export interface DecisionEvaluationResult {
  answers: {
    executive_approval?: { type: 'noul'; noul: number; confidence: number };
    department_route?: {
      type: 'choice';
      choice: string;
      confidence: number;
      probabilities: Record<string, number>;
    };
    quality_score?: {
      type: 'score';
      score: number;
      confidence: number;
      legend: Record<string, string>;
      probabilities: Record<string, number>;
    };
  };
}

export const fetchPostgresOverview = () => apiJson<PostgresOverview>('/api/postgres/overview');

export const syncDocumentToPostgres = (payload: {
  id: string;
  title: string;
  fileName: string;
  format: string;
  excerpt: string;
}) =>
  apiJson<{ ok: boolean }>('/api/postgres/sync-document', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const fetchResearchHistory = () =>
  apiJson<{ jobs: ResearchJob[] }>('/api/ai/research');

export const startDeepResearch = (query: string) =>
  apiJson<{ interactionId: string; status: string }>('/api/ai/research', {
    method: 'POST',
    body: JSON.stringify({ query }),
  });

export const pollDeepResearch = (interactionId: string) =>
  apiJson<ResearchJob>(`/api/ai/research/${encodeURIComponent(interactionId)}`);

export async function analyzeFileDirectly(
  file: File,
  question?: string,
): Promise<DirectFileAnalysisResult> {
  const form = new FormData();
  form.append('file', file);
  if (question?.trim()) form.append('question', question.trim());
  return apiJson<DirectFileAnalysisResult>('/api/ai/analyze-file', {
    method: 'POST',
    body: form,
  });
}

export const indexEmbeddingItem = (payload: {
  id?: string;
  title: string;
  fileName: string;
  format: string;
  textContent: string;
  base64Data?: string;
  mimeType?: string;
}) =>
  apiJson<{ id: string; dimensions: number }>('/api/ai/embeddings/index', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const searchSemanticEmbeddings = (payload: {
  queryText?: string;
  base64Data?: string;
  mimeType?: string;
  topK?: number;
}) =>
  apiJson<{ matches: SemanticSearchMatch[]; indexedCount: number }>(
    '/api/ai/embeddings/search',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );

export const fetchChatMessages = (sessionId: string) =>
  apiJson<{
    messages: { id: string; role: string; content: string; model: string; created_at: string }[];
  }>(`/api/ai/chat/${encodeURIComponent(sessionId)}`);

export const sendChatTurn = (payload: {
  sessionId: string;
  model: string;
  message: string;
  systemInstruction?: string;
  documentContext?: string;
}) =>
  apiJson<{ sessionId: string; model: string; reply: string; interactionId: string }>(
    '/api/ai/chat',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );

export const fetchDecisionHistory = () =>
  apiJson<{
    history: {
      id: string;
      title: string;
      inputExcerpt: string;
      answers: DecisionEvaluationResult['answers'];
      createdAt: string;
    }[];
  }>('/api/ai/decide');

export const runDecisionSuite = (payload: {
  title: string;
  inputText: string;
  approvalCriteria?: string;
}) =>
  apiJson<DecisionEvaluationResult>('/api/ai/decide', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export async function transcribeUploadedAudio(
  file: File,
  prompt?: string,
): Promise<{ transcript: string }> {
  const form = new FormData();
  form.append('audio', file);
  if (prompt?.trim()) form.append('prompt', prompt.trim());
  return apiJson<{ transcript: string }>('/api/ai/transcribe', {
    method: 'POST',
    body: form,
  });
}

export const generateOmniVideo = (payload: {
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration?: string;
  resolution?: '480p' | '720p' | '1080p';
}) =>
  apiJson<{ dataUrl: string; mimeType: string; aspectRatio: string }>('/api/ai/video', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const generateNanoLayers = (payload: {
  prompt: string;
  aspectRatio?: string;
  mode: 'svg_layering' | 'image';
}) =>
  apiJson<{ svgMarkup: string; previewDataUrl: string }>('/api/ai/layers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
