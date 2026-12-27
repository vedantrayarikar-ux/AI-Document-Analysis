import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { getPostgresExecutor, upsertPgDocumentIndex, upsertPgUser } from './postgresDb.ts';

function getApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
    );
  }
  return apiKey;
}

const DEFAULT_HEADERS = { 'User-Agent': 'aistudio-build' };

let aiDefault: GoogleGenAI | null = null;
let aiDecisions: GoogleGenAI | null = null;
let aiImageBeta: GoogleGenAI | null = null;
let aiMediaBeta: GoogleGenAI | null = null;
let aiAudioBeta: GoogleGenAI | null = null;

function getDefaultAi(): GoogleGenAI {
  if (!aiDefault) {
    aiDefault = new GoogleGenAI({
      apiKey: getApiKey(),
      httpOptions: { headers: DEFAULT_HEADERS },
    });
  }
  return aiDefault;
}

function getDecisionsAi(): GoogleGenAI {
  if (!aiDecisions) {
    aiDecisions = new GoogleGenAI({
      apiKey: getApiKey(),
      apiVersion: 'v1beta',
      httpOptions: { headers: DEFAULT_HEADERS },
    });
  }
  return aiDecisions;
}

function getImageBetaAi(): GoogleGenAI {
  if (!aiImageBeta) {
    aiImageBeta = new GoogleGenAI({
      apiKey: getApiKey(),
      apiVersion: 'v1beta',
      httpOptions: { timeout: 300_000, headers: DEFAULT_HEADERS },
    });
  }
  return aiImageBeta;
}

function getMediaBetaAi(): GoogleGenAI {
  if (!aiMediaBeta) {
    aiMediaBeta = new GoogleGenAI({
      apiKey: getApiKey(),
      apiVersion: 'v1beta',
      httpOptions: { timeout: 300_000, headers: DEFAULT_HEADERS },
    });
  }
  return aiMediaBeta;
}

function getAudioBetaAi(): GoogleGenAI {
  if (!aiAudioBeta) {
    aiAudioBeta = new GoogleGenAI({
      apiKey: getApiKey(),
      apiVersion: 'v1beta',
      httpOptions: { headers: DEFAULT_HEADERS },
    });
  }
  return aiAudioBeta;
}

function extractInteractionText(outputs: unknown): string {
  if (!Array.isArray(outputs)) return '';
  return outputs
    .filter((o): o is { type?: string; text?: string } => Boolean(o && typeof o === 'object'))
    .filter((o) => o.type === 'text' && typeof o.text === 'string')
    .map((o) => o.text!)
    .join('\n')
    .trim();
}

function extractThoughts(outputs: unknown): string[] {
  if (!Array.isArray(outputs)) return [];
  const thoughts: string[] = [];
  for (const o of outputs) {
    if (!o || typeof o !== 'object') continue;
    const item = o as Record<string, unknown>;
    if (item.type === 'thought') {
      if (typeof item.summary === 'string' && item.summary.trim()) {
        thoughts.push(item.summary.trim());
      } else if (Array.isArray(item.summary)) {
        for (const s of item.summary) {
          if (s && typeof s === 'object' && typeof (s as { text?: unknown }).text === 'string') {
            thoughts.push(String((s as { text: string }).text).trim());
          }
        }
      } else if (typeof item.text === 'string' && item.text.trim()) {
        thoughts.push(item.text.trim());
      }
    }
  }
  return thoughts.slice(-12);
}

function extractUrlCitations(outputs: unknown): { title: string; url: string }[] {
  if (!Array.isArray(outputs)) return [];
  const seen = new Set<string>();
  const citations: { title: string; url: string }[] = [];
  for (const o of outputs) {
    if (!o || typeof o !== 'object') continue;
    const annotations = (o as { annotations?: unknown }).annotations;
    if (!Array.isArray(annotations)) continue;
    for (const ann of annotations) {
      if (!ann || typeof ann !== 'object') continue;
      const rec = ann as Record<string, unknown>;
      const url = typeof rec.url === 'string' ? rec.url.trim() : '';
      if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      citations.push({
        title: typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : url,
        url,
      });
    }
  }
  return citations.slice(0, 24);
}

// ---------------------------------------------------------------------------
// 1. Deep Research (deep-research-preview-04-2026)
// ---------------------------------------------------------------------------
export async function startDeepResearchJob(params: {
  userId: string;
  userEmail: string;
  query: string;
}): Promise<{ interactionId: string; status: string }> {
  const ai = getDefaultAi();
  await upsertPgUser(params.userId, params.userEmail);

  const interaction = await ai.interactions.create({
    input: params.query.slice(0, 12000),
    agent: 'deep-research-preview-04-2026',
    background: true,
    agent_config: {
      type: 'deep-research',
      thinking_summaries: 'auto',
      visualization: 'auto',
    },
  });

  const interactionId = interaction.id || `res-${crypto.randomUUID()}`;
  const status = interaction.status || 'in_progress';
  const exec = await getPostgresExecutor();
  await exec.query(
    `INSERT INTO pg_research_jobs (interaction_id, user_id, query, status, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (interaction_id) DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()`,
    [interactionId, params.userId, params.query.slice(0, 2000), status],
  );

  return { interactionId, status };
}

export async function pollDeepResearchJob(params: {
  userId: string;
  interactionId: string;
}) {
  const exec = await getPostgresExecutor();
  const ownership = await exec.query<{ user_id: string; query: string }>(
    `SELECT user_id, query FROM pg_research_jobs WHERE interaction_id = $1`,
    [params.interactionId],
  );
  if (ownership.rows.length === 0 || ownership.rows[0].user_id !== params.userId) {
    throw new Error('Research job not found for your account.');
  }

  const ai = getDefaultAi();
  const interaction = await ai.interactions.get(params.interactionId);
  const status = interaction.status || 'in_progress';
  const outputs = (interaction as { outputs?: unknown }).outputs;
  const reportMarkdown = extractInteractionText(outputs);
  const thoughts = extractThoughts(outputs);
  const citations = extractUrlCitations(outputs);

  // Also capture any visualization images generated during deep research
  const images: string[] = [];
  if (Array.isArray(outputs)) {
    for (const o of outputs) {
      if (
        o &&
        typeof o === 'object' &&
        (o as { type?: string }).type === 'image' &&
        typeof (o as { data?: string }).data === 'string'
      ) {
        const mime = (o as { mime_type?: string }).mime_type || 'image/png';
        images.push(`data:${mime};base64,${(o as { data: string }).data}`);
      }
    }
  }

  await exec.query(
    `UPDATE pg_research_jobs
     SET status = $1, report_markdown = $2, thoughts_json = $3, citations_json = $4, updated_at = NOW()
     WHERE interaction_id = $5 AND user_id = $6`,
    [
      status,
      reportMarkdown,
      JSON.stringify(thoughts),
      JSON.stringify(citations),
      params.interactionId,
      params.userId,
    ],
  );

  return {
    interactionId: params.interactionId,
    query: ownership.rows[0].query,
    status,
    reportMarkdown,
    thoughts,
    citations,
    images: images.slice(0, 4),
  };
}

export async function listDeepResearchJobs(userId: string) {
  const exec = await getPostgresExecutor();
  const res = await exec.query<{
    interaction_id: string;
    query: string;
    status: string;
    report_markdown: string;
    thoughts_json: string;
    citations_json: string;
    updated_at: string;
  }>(
    `SELECT interaction_id, query, status, report_markdown, thoughts_json, citations_json, updated_at::text
     FROM pg_research_jobs
     WHERE user_id = $1
     ORDER BY updated_at DESC
     LIMIT 12`,
    [userId],
  );
  return res.rows.map((r) => ({
    interactionId: r.interaction_id,
    query: r.query,
    status: r.status,
    reportMarkdown: r.report_markdown,
    thoughts: JSON.parse(r.thoughts_json || '[]') as string[],
    citations: JSON.parse(r.citations_json || '[]') as { title: string; url: string }[],
    updatedAt: r.updated_at,
  }));
}

// ---------------------------------------------------------------------------
// 2. Direct Multimodal File & Document Analyzer (gemini-4-hydrogen)
// ---------------------------------------------------------------------------
export async function analyzeUploadedFileDirectly(params: {
  userId: string;
  userEmail: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  question?: string;
}) {
  const ai = getDefaultAi();
  await upsertPgUser(params.userId, params.userEmail);

  const safePrompt =
    params.question?.trim() ||
    'Provide a thorough executive summary, extract key facts/dates/amounts/entities, identify risks or action items, and answer any questions strictly grounded in this file.';

  const isLarge = params.buffer.length > 8 * 1024 * 1024;
  let mediaPart: Record<string, unknown>;
  let tmpFilePath: string | null = null;
  let uploadedFileName: string | null = null;

  try {
    if (isLarge) {
      const ext = path.extname(params.fileName) || '.bin';
      tmpFilePath = path.join(os.tmpdir(), `documind-${crypto.randomUUID()}${ext}`);
      fs.writeFileSync(tmpFilePath, params.buffer);
      const uploaded = await ai.files.upload({
        file: tmpFilePath,
        config: { mimeType: params.mimeType, displayName: params.fileName },
      });
      uploadedFileName = uploaded.name || null;
      const blockType = params.mimeType.startsWith('image/')
        ? 'image'
        : params.mimeType.startsWith('audio/')
          ? 'audio'
          : params.mimeType.startsWith('video/')
            ? 'video'
            : 'document';
      mediaPart = {
        type: blockType,
        uri: uploaded.uri,
        mime_type: params.mimeType,
      };
    } else {
      const b64 = params.buffer.toString('base64');
      const blockType = params.mimeType.startsWith('image/')
        ? 'image'
        : params.mimeType.startsWith('audio/')
          ? 'audio'
          : params.mimeType.startsWith('video/')
            ? 'video'
            : 'document';
      mediaPart = {
        type: blockType,
        data: b64,
        mime_type: params.mimeType,
      };
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      store: false,
      system_instruction:
        'You are an executive multimodal document analyst. Extract exact grounded facts, figures, dates, key takeaways, and structured fields from the attached file.',
      input: [
        mediaPart as never,
        {
          type: 'text',
          text: `Filename: ${params.fileName}\nRequest: ${safePrompt}`,
        },
      ],
      response_format: {
        type: 'object',
        properties: {
          executiveSummary: { type: 'string' },
          keyTakeaways: { type: 'array', items: { type: 'string' } },
          extractedEntities: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                value: { type: 'string' },
              },
            },
          },
          directAnswer: { type: 'string' },
        },
      },
    });

    const rawText = extractInteractionText((interaction as { outputs?: unknown }).outputs);
    let structured: {
      executiveSummary?: string;
      keyTakeaways?: string[];
      extractedEntities?: { label: string; value: string }[];
      directAnswer?: string;
    } = {};
    try {
      structured = JSON.parse(rawText || '{}');
    } catch {
      structured = { executiveSummary: rawText, keyTakeaways: [], extractedEntities: [], directAnswer: rawText };
    }

    // Index analysis summary into PostgreSQL for fast SQL & semantic lookup
    const summaryText = structured.executiveSummary || rawText;
    await upsertPgDocumentIndex({
      id: `direct-${crypto.randomUUID()}`,
      userId: params.userId,
      title: params.fileName.replace(/\.[^.]+$/, ''),
      fileName: params.fileName,
      format: (params.fileName.split('.').pop() || 'file').toLowerCase(),
      excerpt: summaryText,
      mediaType: params.mimeType,
      metadata: {
        keyTakeaways: structured.keyTakeaways || [],
        extractedEntities: structured.extractedEntities || [],
      },
    });

    return {
      fileName: params.fileName,
      mimeType: params.mimeType,
      executiveSummary: structured.executiveSummary || rawText,
      keyTakeaways: Array.isArray(structured.keyTakeaways) ? structured.keyTakeaways : [],
      extractedEntities: Array.isArray(structured.extractedEntities)
        ? structured.extractedEntities
        : [],
      directAnswer: structured.directAnswer || structured.executiveSummary || rawText,
    };
  } finally {
    if (tmpFilePath && fs.existsSync(tmpFilePath)) {
      fs.unlinkSync(tmpFilePath);
    }
    if (uploadedFileName) {
      ai.files.delete({ name: uploadedFileName }).catch(() => {});
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Semantic & Multimodal Embeddings Search (gemini-embedding-2)
// ---------------------------------------------------------------------------
function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

export async function generateEmbeddingVector(params: {
  text?: string;
  base64Data?: string;
  mimeType?: string;
}): Promise<number[]> {
  const ai = getDefaultAi();
  const parts: Record<string, unknown>[] = [];
  if (params.text?.trim()) {
    parts.push({ text: params.text.trim().slice(0, 12000) });
  }
  if (params.base64Data && params.mimeType) {
    parts.push({
      inlineData: {
        data: params.base64Data,
        mimeType: params.mimeType,
      },
    });
  }
  if (parts.length === 0) {
    throw new Error('Provide text or media content to compute embeddings.');
  }

  const res = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: parts as never,
    config: { outputDimensionality: 768 },
  });

  const values = res.embeddings?.[0]?.values;
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('Embedding service returned an empty vector.');
  }
  return values;
}

export async function indexItemWithEmbedding(params: {
  userId: string;
  userEmail: string;
  id?: string;
  title: string;
  fileName: string;
  format: string;
  textContent: string;
  base64Data?: string;
  mimeType?: string;
}) {
  await upsertPgUser(params.userId, params.userEmail);
  const vector = await generateEmbeddingVector({
    text: `${params.title}\n${params.textContent}`,
    base64Data: params.base64Data,
    mimeType: params.mimeType,
  });

  const itemId = params.id || `emb-${crypto.randomUUID()}`;
  await upsertPgDocumentIndex({
    id: itemId,
    userId: params.userId,
    title: params.title,
    fileName: params.fileName,
    format: params.format,
    excerpt: params.textContent || `[Media: ${params.fileName}]`,
    mediaType: params.mimeType || 'text/plain',
    embedding: vector,
  });

  return { id: itemId, dimensions: vector.length };
}

export async function semanticSearchInPostgres(params: {
  userId: string;
  queryText?: string;
  base64Data?: string;
  mimeType?: string;
  topK?: number;
}) {
  const queryVector = await generateEmbeddingVector({
    text: params.queryText,
    base64Data: params.base64Data,
    mimeType: params.mimeType,
  });

  const exec = await getPostgresExecutor();
  const res = await exec.query<{
    id: string;
    title: string;
    file_name: string;
    format: string;
    media_type: string;
    excerpt: string;
    embedding_json: string;
    created_at: string;
  }>(
    `SELECT id, title, file_name, format, media_type, excerpt, embedding_json, created_at::text
     FROM pg_documents_index
     WHERE user_id = $1 AND embedding_json <> '[]'
     ORDER BY created_at DESC
     LIMIT 200`,
    [params.userId],
  );

  const scored = res.rows
    .map((row) => {
      let vec: number[] = [];
      try {
        vec = JSON.parse(row.embedding_json) as number[];
      } catch {
        vec = [];
      }
      const similarity = cosineSimilarity(queryVector, vec);
      return {
        id: row.id,
        title: row.title,
        fileName: row.file_name,
        format: row.format,
        mediaType: row.media_type,
        excerpt: row.excerpt,
        similarity: Number(similarity.toFixed(4)),
        createdAt: row.created_at,
      };
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, params.topK || 8);

  return { matches: scored, indexedCount: res.rows.length };
}

// ---------------------------------------------------------------------------
// 4. Multi-Turn Gemini Chatbot (Interactions API + Postgres History)
// ---------------------------------------------------------------------------
const ALLOWED_CHAT_MODELS = new Set([
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-3.5-flash-lite',
]);

export async function runChatTurn(params: {
  userId: string;
  userEmail: string;
  sessionId: string;
  model: string;
  message: string;
  systemInstruction?: string;
  documentContext?: string;
}) {
  const ai = getDefaultAi();
  await upsertPgUser(params.userId, params.userEmail);
  const exec = await getPostgresExecutor();

  const chosenModel = ALLOWED_CHAT_MODELS.has(params.model)
    ? params.model
    : 'gemini-4-hydrogen';

  const prevRes = await exec.query<{ interaction_id: string }>(
    `SELECT interaction_id
     FROM pg_chat_messages
     WHERE user_id = $1 AND session_id = $2 AND interaction_id <> ''
     ORDER BY created_at DESC
     LIMIT 1`,
    [params.userId, params.sessionId],
  );
  const prevInteractionId = prevRes.rows[0]?.interaction_id || undefined;

  const historyRes = await exec.query<{ role: string; content: string }>(
    `SELECT role, content
     FROM pg_chat_messages
     WHERE user_id = $1 AND session_id = $2
     ORDER BY created_at ASC
     LIMIT 24`,
    [params.userId, params.sessionId],
  );

  const systemText = [
    params.systemInstruction?.trim() ||
      'You are the DocuMind Executive AI Copilot. Give accurate, clear, well-structured answers.',
    params.documentContext?.trim()
      ? `\nActive Workspace Document Context:\n${params.documentContext.slice(0, 12000)}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const inputPayload = prevInteractionId
    ? params.message
    : historyRes.rows.length > 0
      ? [
          ...historyRes.rows.map((h) => ({
            role: h.role === 'assistant' ? ('model' as const) : ('user' as const),
            content: h.content,
          })),
          { role: 'user' as const, content: params.message },
        ]
      : params.message;

  const interaction = await ai.interactions.create({
    model: chosenModel,
    system_instruction: systemText,
    ...(prevInteractionId ? { previous_interaction_id: prevInteractionId } : {}),
    input: inputPayload as never,
    generation_config: {
      thinking_level: chosenModel === 'gemini-4-carbon' ? 'high' : 'medium',
    },
  });

  const reply = extractInteractionText((interaction as { outputs?: unknown }).outputs);
  const newInteractionId = interaction.id || '';

  await exec.query(
    `INSERT INTO pg_chat_messages (id, session_id, user_id, model, role, content, interaction_id)
     VALUES ($1, $2, $3, $4, 'user', $5, '')`,
    [`msg-${crypto.randomUUID()}`, params.sessionId, params.userId, chosenModel, params.message],
  );
  await exec.query(
    `INSERT INTO pg_chat_messages (id, session_id, user_id, model, role, content, interaction_id)
     VALUES ($1, $2, $3, $4, 'assistant', $5, $6)`,
    [
      `msg-${crypto.randomUUID()}`,
      params.sessionId,
      params.userId,
      chosenModel,
      reply,
      newInteractionId,
    ],
  );

  return {
    sessionId: params.sessionId,
    model: chosenModel,
    reply,
    interactionId: newInteractionId,
  };
}

export async function getChatHistory(userId: string, sessionId: string) {
  const exec = await getPostgresExecutor();
  const res = await exec.query<{
    id: string;
    role: string;
    content: string;
    model: string;
    created_at: string;
  }>(
    `SELECT id, role, content, model, created_at::text
     FROM pg_chat_messages
     WHERE user_id = $1 AND session_id = $2
     ORDER BY created_at ASC
     LIMIT 80`,
    [userId, sessionId],
  );
  return res.rows;
}

// ---------------------------------------------------------------------------
// 5. Decisions API (Sort, Score & Decide — gemini-decision-1)
// ---------------------------------------------------------------------------
export async function evaluateDecisionSuite(params: {
  userId: string;
  userEmail: string;
  title: string;
  inputText: string;
  approvalCriteria?: string;
  routingChoices?: Record<string, string>;
  rubricLevels?: string[];
}) {
  const decisionsAi = getDecisionsAi();
  await upsertPgUser(params.userId, params.userEmail);

  const routingCriteria =
    params.routingChoices && Object.keys(params.routingChoices).length >= 2
      ? params.routingChoices
      : {
          legal_compliance: 'Contracts, compliance policies, NDA, SLA, or regulatory notices',
          finance_audit: 'Invoices, budgets, forecasts, tax records, or expense reports',
          technical_engineering: 'Architecture specs, API docs, code reviews, or bug reports',
          executive_strategy: 'Board memos, research briefs, HR announcements, or general business',
        };

  const rubric =
    Array.isArray(params.rubricLevels) && params.rubricLevels.length >= 2
      ? params.rubricLevels
      : [
          'Critical defects, missing facts, or unacceptable risk — requires full rewrite',
          'Substandard clarity or incomplete structure — needs substantial revision',
          'Acceptable draft with minor errors or gaps — needs light editing',
          'Strong corporate quality — accurate, clear, and well-structured',
          'Executive ready — authoritative, error-free, complete, and publication quality',
        ];

  const response = await decisionsAi.decisions.create({
    model: 'gemini-decision-1',
    input: params.inputText.slice(0, 14000),
    questions: {
      executive_approval: {
        type: 'noul',
        instructions:
          params.approvalCriteria?.trim() ||
          'Evaluate whether this text is coherent, professional, and ready to share without major rework or compliance risk.',
        criteria: {
          true_description: 'Coherent, factual, clear, and appropriate for corporate distribution.',
          false_description: 'Unfinished, unclear, risky, or contains significant defects.',
        },
      },
      department_route: {
        type: 'choice',
        instructions: 'Route this document to the single best-matching corporate department.',
        criteria: routingCriteria,
      },
      quality_score: {
        type: 'score',
        instructions: 'Rate overall clarity, completeness, and professional readiness.',
        criteria: rubric,
      },
    },
  });

  const answers = response.answers || {};
  const exec = await getPostgresExecutor();
  await exec.query(
    `INSERT INTO pg_decisions (id, user_id, title, input_excerpt, answers_json)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      `dec-${crypto.randomUUID()}`,
      params.userId,
      params.title.slice(0, 200),
      params.inputText.slice(0, 500),
      JSON.stringify(answers),
    ],
  );

  return { answers, usage: response.usage };
}

export async function listDecisionHistory(userId: string) {
  const exec = await getPostgresExecutor();
  const res = await exec.query<{
    id: string;
    title: string;
    input_excerpt: string;
    answers_json: string;
    created_at: string;
  }>(
    `SELECT id, title, input_excerpt, answers_json, created_at::text
     FROM pg_decisions
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT 15`,
    [userId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    title: r.title,
    inputExcerpt: r.input_excerpt,
    answers: JSON.parse(r.answers_json || '{}'),
    createdAt: r.created_at,
  }));
}

// ---------------------------------------------------------------------------
// 6. Pre-Recorded Audio Transcription (gemini-3.5-transcribe)
// ---------------------------------------------------------------------------
export async function transcribeAudioFile(params: {
  userId: string;
  userEmail: string;
  buffer: Buffer;
  mimeType: string;
  prompt?: string;
}) {
  const audioAi = getAudioBetaAi();
  await upsertPgUser(params.userId, params.userEmail);

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    store: false,
    input: [
      {
        type: 'text',
        text:
          params.prompt?.trim() ||
          'Transcribe this audio accurately with proper punctuation and speaker turn markers if multiple speakers appear.',
      },
      {
        type: 'audio',
        data: params.buffer.toString('base64'),
        mime_type: params.mimeType as never,
      },
    ],
  });

  const transcript = extractInteractionText((interaction as { outputs?: unknown }).outputs);
  return { transcript };
}

// ---------------------------------------------------------------------------
// 7. Video Generation from Text (gemini-omni-1.2-flash)
// ---------------------------------------------------------------------------
export async function generateVideoFromPrompt(params: {
  userId: string;
  userEmail: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration?: string;
  resolution?: '480p' | '720p' | '1080p';
}) {
  const mediaAi = getMediaBetaAi();
  await upsertPgUser(params.userId, params.userEmail);

  const interaction = await mediaAi.interactions.create({
    model: 'gemini-omni-1.2-flash',
    store: false,
    input: params.prompt.slice(0, 4000),
    response_format: {
      type: 'video',
      aspect_ratio: params.aspectRatio,
      ...(params.duration ? { duration: params.duration } : {}),
      ...(params.resolution ? { resolution: params.resolution } : {}),
    } as never,
  });

  const outputs = ((interaction as { outputs?: unknown[] }).outputs || []) as Record<
    string,
    unknown
  >[];
  const videoPart = outputs.find((o) => o && o.type === 'video');
  if (!videoPart) {
    throw new Error('Video generation completed without a video output.');
  }

  let dataUrl = '';
  let mimeType = typeof videoPart.mime_type === 'string' ? videoPart.mime_type : 'video/mp4';

  if (typeof videoPart.data === 'string' && videoPart.data.length > 0) {
    dataUrl = `data:${mimeType};base64,${videoPart.data}`;
  } else if (typeof videoPart.uri === 'string' && videoPart.uri.length > 0) {
    const parsedUrl = new URL(videoPart.uri);
    if (
      parsedUrl.protocol !== 'https:' ||
      parsedUrl.hostname !== 'generativelanguage.googleapis.com'
    ) {
      throw new Error('Refused untrusted video URI host.');
    }
    const resp = await fetch(parsedUrl.toString(), {
      headers: { 'x-goog-api-key': getApiKey() },
    });
    if (!resp.ok) {
      throw new Error(`Could not download generated video (${resp.status}).`);
    }
    mimeType = resp.headers.get('content-type') || mimeType;
    const arr = Buffer.from(await resp.arrayBuffer());
    dataUrl = `data:${mimeType};base64,${arr.toString('base64')}`;
  }

  if (!dataUrl) {
    throw new Error('Generated video payload was empty.');
  }

  const exec = await getPostgresExecutor();
  await exec.query(
    `INSERT INTO pg_media_assets (id, user_id, kind, prompt, mime_type, summary)
     VALUES ($1, $2, 'video', $3, $4, $5)`,
    [
      `vid-${crypto.randomUUID()}`,
      params.userId,
      params.prompt.slice(0, 500),
      mimeType,
      `${params.aspectRatio} ${params.resolution || '720p'}`,
    ],
  );

  return { dataUrl, mimeType, aspectRatio: params.aspectRatio };
}

// ---------------------------------------------------------------------------
// 8. Editable Layered SVG & Image Generation (gemini-nano-banana-3)
// ---------------------------------------------------------------------------
export async function generateEditableLayers(params: {
  userId: string;
  userEmail: string;
  prompt: string;
  aspectRatio?: string;
  mode: 'svg_layering' | 'image';
}) {
  const imageAi = getImageBetaAi();
  await upsertPgUser(params.userId, params.userEmail);

  const isSvg = params.mode === 'svg_layering';
  const interaction = await imageAi.interactions.create({
    model: 'gemini-nano-banana-3',
    store: false,
    input: params.prompt.slice(0, 4000),
    generation_config: {
      thinking_level: 'medium',
      image_config: isSvg
        ? {
            task: 'svg_layering',
            ...(params.aspectRatio ? { aspect_ratio: params.aspectRatio } : {}),
          }
        : {
            ...(params.aspectRatio ? { aspect_ratio: params.aspectRatio } : {}),
          },
    } as never,
  });

  const outputs = ((interaction as { outputs?: unknown[] }).outputs || []) as Record<
    string,
    unknown
  >[];

  let svgMarkup = '';
  let previewDataUrl = '';

  for (const out of outputs) {
    if (!out || out.type !== 'image') continue;
    const mime = String(out.mime_type || '');
    const data = typeof out.data === 'string' ? out.data : '';
    if (!data) continue;
    if (mime === 'image/svg+xml') {
      svgMarkup = Buffer.from(data, 'base64').toString('utf-8');
    } else if (!previewDataUrl) {
      previewDataUrl = `data:${mime || 'image/png'};base64,${data}`;
    }
  }

  // Fallback if model returned SVG inside text output
  if (isSvg && !svgMarkup) {
    const rawText = extractInteractionText(outputs);
    const svgMatch = rawText.match(/<svg[\s\S]*<\/svg>/i);
    if (svgMatch) svgMarkup = svgMatch[0];
  }

  if (!svgMarkup && !previewDataUrl) {
    throw new Error('Nano Banana 3 did not return an image or SVG layer output.');
  }

  const exec = await getPostgresExecutor();
  await exec.query(
    `INSERT INTO pg_media_assets (id, user_id, kind, prompt, mime_type, summary)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      `lay-${crypto.randomUUID()}`,
      params.userId,
      isSvg ? 'svg_layering' : 'image',
      params.prompt.slice(0, 500),
      svgMarkup ? 'image/svg+xml' : 'image/png',
      params.aspectRatio || '1:1',
    ],
  );

  return {
    svgMarkup,
    previewDataUrl,
  };
}
