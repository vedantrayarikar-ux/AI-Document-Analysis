import 'dotenv/config';
import crypto from 'crypto';
import http from 'http';
import express from 'express';
import JSZip from 'jszip';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  SUPPORTED_DOC_EXTENSIONS,
  type CodeReviewRecord,
  type DocType,
  type ImprovementMode,
} from './src/types.ts';
import { requireVerifiedAuth } from './server/authMiddleware.ts';
import {
  analyzeUploadedFileDirectly,
  evaluateDecisionSuite,
  generateEditableLayers,
  generateVideoFromPrompt,
  getChatHistory,
  indexItemWithEmbedding,
  listDecisionHistory,
  listDeepResearchJobs,
  pollDeepResearchJob,
  runChatTurn,
  semanticSearchInPostgres,
  startDeepResearchJob,
  transcribeAudioFile,
} from './server/aiSuiteService.ts';
import {
  buildDocxBuffer,
  extractCodeFilesFromZip,
  extractDocumentContent,
} from './server/extractor.ts';
import {
  analyzeCodeArchiveWithGemini,
  analyzeDocumentMistakesWithGemini,
  generateDocumentImprovementWithGemini,
  polishWritingDraftWithGemini,
} from './server/geminiService.ts';
import { attachLiveWebSocketServer } from './server/liveBridge.ts';
import { cleanStructuredText } from './server/ocrService.ts';
import {
  getPostgresOverviewForUser,
  upsertPgDocumentIndex,
  upsertPgUser,
} from './server/postgresDb.ts';
import { splitIntoSections } from './server/textMetrics.ts';

const PORT = 3000;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_EXTS = new Set<string>(SUPPORTED_DOC_EXTENSIONS);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES },
});

const uploadLarge = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

function normalizeStoredFormat(ext: string): DocType {
  if (ext === 'csv' || ext === 'tsv' || ext === 'xls') return 'xlsx';
  if (ext === 'doc') return 'docx';
  if (ext === 'md' || ext === 'rtf' || ext === 'html' || ext === 'htm') return 'txt';
  return ext as DocType;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'Document Intelligence Office' });
  });

  // Step 1: Extract file content cleanly (supports preview before submitting to AI)
  app.post(
    '/api/office/extract',
    requireVerifiedAuth,
    upload.single('file'),
    async (req, res) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No document file uploaded.' });
        return;
      }

      const ext = (file.originalname.split('.').pop() || '').toLowerCase();
      if (!ALLOWED_EXTS.has(ext)) {
        res.status(400).json({
          error: `Unsupported file type (.${ext || 'unknown'}). Supported extensions: ${SUPPORTED_DOC_EXTENSIONS.map((e) => `.${e}`).join(', ')}.`,
        });
        return;
      }

      try {
        const format = normalizeStoredFormat(ext);
        const extracted = await extractDocumentContent(file.buffer, ext);
        if (!extracted.text.trim()) {
          res.status(400).json({ error: 'No readable text was found inside this file.' });
          return;
        }
        res.json({
          fileName: file.originalname,
          title:
            file.originalname.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() ||
            file.originalname,
          format,
          sizeBytes: file.size,
          originalContent: extracted.text.slice(0, 340000),
          sections: extracted.sections,
          pageCount: extracted.pageCount,
          extractionMethod: extracted.extractionMethod,
          excelSheets: extracted.excelSheets,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to extract document contents.',
        });
      }
    },
  );

  // Step 2: Run Sentence-Level AI Mistake Analysis on extracted content
  app.post('/api/office/analyze-mistakes', requireVerifiedAuth, async (req, res) => {
    const { title, originalContent, excelSheets } = req.body || {};
    if (typeof originalContent !== 'string' || !originalContent.trim()) {
      res.status(400).json({ error: 'Document content is empty.' });
      return;
    }

    try {
      const cleanTitle =
        typeof title === 'string' && title.trim() ? title.trim() : 'Corporate Document';
      const result = await analyzeDocumentMistakesWithGemini({
        title: cleanTitle,
        originalContent: cleanStructuredText(originalContent),
        excelSheets: Array.isArray(excelSheets) ? excelSheets : [],
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'AI mistake inspection failed.',
      });
    }
  });

  // Combined Upload + Extract + Analyze convenience endpoint
  app.post(
    '/api/office/process-upload',
    requireVerifiedAuth,
    upload.single('file'),
    async (req, res) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No file uploaded.' });
        return;
      }
      const ext = (file.originalname.split('.').pop() || '').toLowerCase();
      if (!ALLOWED_EXTS.has(ext)) {
        res.status(400).json({
          error: `Unsupported file type (.${ext || 'unknown'}).`,
        });
        return;
      }

      try {
        const format = normalizeStoredFormat(ext);
        const title =
          file.originalname.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() ||
          file.originalname;
        const extracted = await extractDocumentContent(file.buffer, ext);
        if (!extracted.text.trim()) {
          res.status(400).json({ error: 'No readable text could be extracted.' });
          return;
        }
        const analysis = await analyzeDocumentMistakesWithGemini({
          title,
          originalContent: extracted.text,
          excelSheets: extracted.excelSheets,
        });

        res.json({
          title,
          fileName: file.originalname,
          format,
          sizeBytes: file.size,
          originalContent: extracted.text.slice(0, 340000),
          sections: extracted.sections,
          pageCount: extracted.pageCount,
          extractionMethod: extracted.extractionMethod,
          excelSheets: extracted.excelSheets,
          summaryExecutive: analysis.summaryExecutive,
          mistakes: analysis.mistakes,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Document processing failed.',
        });
      }
    },
  );

  // Analyze raw pasted / Writing Studio text cleanly
  app.post('/api/office/analyze-text', requireVerifiedAuth, async (req, res) => {
    const { title, content } = req.body || {};
    if (typeof content !== 'string' || content.trim().length < 15) {
      res.status(400).json({ error: 'Provide at least 15 characters to inspect.' });
      return;
    }

    try {
      const cleanTitle =
        typeof title === 'string' && title.trim() ? title.trim() : 'Studio Draft';
      const cleanText = cleanStructuredText(content);
      const sections = splitIntoSections(cleanText).slice(0, 50);
      const analysis = await analyzeDocumentMistakesWithGemini({
        title: cleanTitle,
        originalContent: cleanText,
      });

      res.json({
        title: cleanTitle,
        fileName: `${cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.txt`,
        format: 'draft',
        sizeBytes: Buffer.byteLength(cleanText, 'utf-8'),
        originalContent: cleanText.slice(0, 340000),
        sections,
        pageCount: sections.length,
        extractionMethod: 'Studio Text Submission',
        excelSheets: [],
        summaryExecutive: analysis.summaryExecutive,
        mistakes: analysis.mistakes,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Text analysis failed.',
      });
    }
  });

  // Department 3: Generate 4-mode improvement plan
  app.post('/api/office/improve', requireVerifiedAuth, async (req, res) => {
    const { title, originalContent, mode, mistakes, excelSheets } = req.body || {};
    if (typeof originalContent !== 'string' || !originalContent.trim()) {
      res.status(400).json({ error: 'Original document content is required.' });
      return;
    }

    const validModes = new Set<ImprovementMode>([
      'basic',
      'professional',
      'advanced',
      'complete',
    ]);
    const chosenMode: ImprovementMode = validModes.has(mode) ? mode : 'professional';

    try {
      const output = await generateDocumentImprovementWithGemini({
        title: typeof title === 'string' && title.trim() ? title.trim() : 'Document',
        originalContent,
        mode: chosenMode,
        mistakes: Array.isArray(mistakes) ? mistakes : [],
        excelSheets: Array.isArray(excelSheets) ? excelSheets : [],
      });
      res.json({ mode: chosenMode, ...output });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not generate document improvement.',
      });
    }
  });

  // Export Improved Document (.docx or .txt) directly from client's approved text
  app.post('/api/office/export', requireVerifiedAuth, async (req, res) => {
    const { title, content, format } = req.body || {};
    const bodyText = typeof content === 'string' ? content.trim() : '';
    if (!bodyText) {
      res.status(400).json({ error: 'Improved document content is empty.' });
      return;
    }

    const cleanTitle =
      typeof title === 'string' && title.trim() ? title.trim() : 'Improved Document';
    const slug = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'document';
    const fmt = String(format || 'docx').toLowerCase();

    if (fmt === 'txt' || fmt === 'md') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${slug}_improved.${fmt}"`,
      );
      res.send(bodyText);
      return;
    }

    const docxBuffer = await buildDocxBuffer(`${cleanTitle} (Improved)`, bodyText);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${slug}_improved.docx"`);
    res.send(docxBuffer);
  });

  // Bonus Room 1: Writing Studio AI Polish
  app.post('/api/write/polish', requireVerifiedAuth, async (req, res) => {
    const { content, mode } = req.body || {};
    if (typeof content !== 'string' || !content.trim()) {
      res.status(400).json({ error: 'Write some text before transforming it.' });
      return;
    }
    const validMode =
      mode === 'structure' || mode === 'tighten' || mode === 'outline' || mode === 'actions'
        ? mode
        : 'structure';
    try {
      const transformed = await polishWritingDraftWithGemini(content, validMode);
      res.json({ content: transformed });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not refine draft.',
      });
    }
  });

  // Bonus Room 2: Code ZIP Analyzer & Download
  app.post(
    '/api/code-reviews/analyze-zip',
    requireVerifiedAuth,
    upload.single('file'),
    async (req, res) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No ZIP archive uploaded.' });
        return;
      }
      const ext = (file.originalname.split('.').pop() || '').toLowerCase();
      if (ext !== 'zip') {
        res.status(400).json({
          error: 'Please upload a .zip archive containing your source code files.',
        });
        return;
      }

      try {
        const codeFiles = await extractCodeFilesFromZip(file.buffer);
        const analysis = await analyzeCodeArchiveWithGemini(file.originalname, codeFiles);
        res.status(200).json({
          archiveName: file.originalname,
          archiveSize: file.size,
          ...analysis,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Code ZIP analysis failed.',
        });
      }
    },
  );

  app.post('/api/code-reviews/download-zip', requireVerifiedAuth, async (req, res) => {
    const review = req.body as CodeReviewRecord | undefined;
    if (!review || !Array.isArray(review.files)) {
      res.status(400).json({ error: 'Code review payload is missing.' });
      return;
    }

    const zip = new JSZip();
    for (const f of review.files) {
      zip.file(f.path, f.improvedCode);
    }

    const guideLines = [
      `# Improved Code Guide — ${review.archiveName}`,
      '',
      `Before Score: ${review.overallScore}% -> Improved Score: ${review.projectedScore}%`,
      '',
      '## Overview',
      review.overview || '',
      '',
      '## Step-by-Step Improvements from Original Code',
      ...(review.steps || []).flatMap((s) => [
        `### Step ${s.stepNumber}: ${s.title} (${s.file})`,
        `- **Old Code Behavior:** ${s.oldBehavior}`,
        `- **Improvement Applied:** ${s.improvement}`,
        `- **Why It Is Better:** ${s.whyBetter}`,
        '',
      ]),
    ];
    zip.file('IMPROVEMENT_GUIDE.md', guideLines.join('\n'));

    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    const slug = (review.archiveName || 'codebase')
      .replace(/\.zip$/i, '')
      .replace(/[^a-z0-9_-]+/gi, '_');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}_improved.zip"`);
    res.send(buf);
  });

  // -------------------------------------------------------------------------
  // System PostgreSQL & Executive AI Suite Routes (All Verified Auth Scoped)
  // -------------------------------------------------------------------------
  app.get('/api/postgres/overview', requireVerifiedAuth, async (req, res) => {
    try {
      const user = req.authUser!;
      await upsertPgUser(user.uid, user.email);
      const overview = await getPostgresOverviewForUser(user.uid);
      res.json(overview);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect PostgreSQL database.',
      });
    }
  });

  app.post('/api/postgres/sync-document', requireVerifiedAuth, async (req, res) => {
    const { id, title, fileName, format, excerpt } = req.body || {};
    if (typeof excerpt !== 'string' || !excerpt.trim()) {
      res.status(400).json({ error: 'Document content is required to sync to PostgreSQL.' });
      return;
    }
    try {
      const user = req.authUser!;
      await upsertPgUser(user.uid, user.email);
      await upsertPgDocumentIndex({
        id: typeof id === 'string' && id.trim() ? id.trim() : `doc-${crypto.randomUUID()}`,
        userId: user.uid,
        title: typeof title === 'string' && title.trim() ? title.trim() : 'Corporate Document',
        fileName: typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'document.txt',
        format: typeof format === 'string' && format.trim() ? format.trim() : 'txt',
        excerpt,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not sync document to PostgreSQL.',
      });
    }
  });

  // 1. Deep Research
  app.get('/api/ai/research', requireVerifiedAuth, async (req, res) => {
    try {
      const jobs = await listDeepResearchJobs(req.authUser!.uid);
      res.json({ jobs });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not load research history.',
      });
    }
  });

  app.post('/api/ai/research', requireVerifiedAuth, async (req, res) => {
    const { query } = req.body || {};
    if (typeof query !== 'string' || query.trim().length < 5) {
      res.status(400).json({ error: 'Enter a research topic or question (at least 5 characters).' });
      return;
    }
    try {
      const result = await startDeepResearchJob({
        userId: req.authUser!.uid,
        userEmail: req.authUser!.email,
        query: query.trim(),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to start deep research.',
      });
    }
  });

  app.get('/api/ai/research/:id', requireVerifiedAuth, async (req, res) => {
    try {
      const idParam = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const status = await pollDeepResearchJob({
        userId: req.authUser!.uid,
        interactionId: idParam,
      });
      res.json(status);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to retrieve research progress.',
      });
    }
  });

  // 2. Direct Multimodal File & Document Analysis
  app.post(
    '/api/ai/analyze-file',
    requireVerifiedAuth,
    uploadLarge.single('file'),
    async (req, res) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Upload a file to analyze.' });
        return;
      }
      try {
        const question = typeof req.body?.question === 'string' ? req.body.question : undefined;
        const result = await analyzeUploadedFileDirectly({
          userId: req.authUser!.uid,
          userEmail: req.authUser!.email,
          fileName: file.originalname,
          mimeType: file.mimetype || 'application/octet-stream',
          buffer: file.buffer,
          question,
        });
        res.json(result);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Direct multimodal file analysis failed.',
        });
      }
    },
  );

  // 3. Semantic & Multimodal Embeddings (gemini-embedding-2)
  app.post('/api/ai/embeddings/index', requireVerifiedAuth, async (req, res) => {
    const { id, title, fileName, format, textContent, base64Data, mimeType } = req.body || {};
    try {
      const indexed = await indexItemWithEmbedding({
        userId: req.authUser!.uid,
        userEmail: req.authUser!.email,
        id: typeof id === 'string' ? id : undefined,
        title: typeof title === 'string' && title.trim() ? title.trim() : 'Indexed Item',
        fileName: typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'item.txt',
        format: typeof format === 'string' && format.trim() ? format.trim() : 'txt',
        textContent: typeof textContent === 'string' ? textContent : '',
        base64Data: typeof base64Data === 'string' ? base64Data : undefined,
        mimeType: typeof mimeType === 'string' ? mimeType : undefined,
      });
      res.json(indexed);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to compute embedding index.',
      });
    }
  });

  app.post('/api/ai/embeddings/search', requireVerifiedAuth, async (req, res) => {
    const { queryText, base64Data, mimeType, topK } = req.body || {};
    try {
      const result = await semanticSearchInPostgres({
        userId: req.authUser!.uid,
        queryText: typeof queryText === 'string' ? queryText : undefined,
        base64Data: typeof base64Data === 'string' ? base64Data : undefined,
        mimeType: typeof mimeType === 'string' ? mimeType : undefined,
        topK: typeof topK === 'number' ? topK : 8,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Semantic similarity search failed.',
      });
    }
  });

  // 4. Multi-Turn Gemini Chatbot
  app.get('/api/ai/chat/:sessionId', requireVerifiedAuth, async (req, res) => {
    try {
      const sessionId = Array.isArray(req.params.sessionId)
        ? req.params.sessionId[0]
        : req.params.sessionId;
      const messages = await getChatHistory(req.authUser!.uid, sessionId);
      res.json({ messages });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not load chat history.',
      });
    }
  });

  app.post('/api/ai/chat', requireVerifiedAuth, async (req, res) => {
    const { sessionId, model, message, systemInstruction, documentContext } = req.body || {};
    if (typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ error: 'Enter a message to send.' });
      return;
    }
    try {
      const result = await runChatTurn({
        userId: req.authUser!.uid,
        userEmail: req.authUser!.email,
        sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'default',
        model: typeof model === 'string' ? model : 'gemini-4-hydrogen',
        message: message.trim(),
        systemInstruction: typeof systemInstruction === 'string' ? systemInstruction : undefined,
        documentContext: typeof documentContext === 'string' ? documentContext : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Chat response failed.',
      });
    }
  });

  // 5. Decisions API (Sort, Score & Decide)
  app.get('/api/ai/decide', requireVerifiedAuth, async (req, res) => {
    try {
      const history = await listDecisionHistory(req.authUser!.uid);
      res.json({ history });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load decision history.',
      });
    }
  });

  app.post('/api/ai/decide', requireVerifiedAuth, async (req, res) => {
    const { title, inputText, approvalCriteria, routingChoices, rubricLevels } = req.body || {};
    if (typeof inputText !== 'string' || !inputText.trim()) {
      res.status(400).json({ error: 'Provide document or message text to evaluate.' });
      return;
    }
    try {
      const result = await evaluateDecisionSuite({
        userId: req.authUser!.uid,
        userEmail: req.authUser!.email,
        title: typeof title === 'string' && title.trim() ? title.trim() : 'Document Triage',
        inputText: inputText.trim(),
        approvalCriteria: typeof approvalCriteria === 'string' ? approvalCriteria : undefined,
        routingChoices:
          routingChoices && typeof routingChoices === 'object' ? routingChoices : undefined,
        rubricLevels: Array.isArray(rubricLevels) ? rubricLevels : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Decision evaluation failed.',
      });
    }
  });

  // 6. Audio Transcription (Upload)
  app.post(
    '/api/ai/transcribe',
    requireVerifiedAuth,
    uploadLarge.single('audio'),
    async (req, res) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Upload an audio file to transcribe.' });
        return;
      }
      try {
        const result = await transcribeAudioFile({
          userId: req.authUser!.uid,
          userEmail: req.authUser!.email,
          buffer: file.buffer,
          mimeType: file.mimetype || 'audio/mp3',
          prompt: typeof req.body?.prompt === 'string' ? req.body.prompt : undefined,
        });
        res.json(result);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Audio transcription failed.',
        });
      }
    },
  );

  // 7. Video Generation (gemini-omni-1.2-flash)
  app.post('/api/ai/video', requireVerifiedAuth, async (req, res) => {
    const { prompt, aspectRatio, duration, resolution } = req.body || {};
    if (typeof prompt !== 'string' || prompt.trim().length < 4) {
      res.status(400).json({ error: 'Describe the video scene you want to generate.' });
      return;
    }
    try {
      const result = await generateVideoFromPrompt({
        userId: req.authUser!.uid,
        userEmail: req.authUser!.email,
        prompt: prompt.trim(),
        aspectRatio: aspectRatio === '9:16' ? '9:16' : '16:9',
        duration: typeof duration === 'string' ? duration : undefined,
        resolution:
          resolution === '480p' || resolution === '1080p' || resolution === '720p'
            ? resolution
            : '720p',
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Video generation failed.',
      });
    }
  });

  // 8. Editable Layered SVG & Image Generation (gemini-nano-banana-3)
  app.post('/api/ai/layers', requireVerifiedAuth, async (req, res) => {
    const { prompt, aspectRatio, mode } = req.body || {};
    if (typeof prompt !== 'string' || prompt.trim().length < 4) {
      res.status(400).json({ error: 'Describe the graphic or layered illustration to generate.' });
      return;
    }
    try {
      const result = await generateEditableLayers({
        userId: req.authUser!.uid,
        userEmail: req.authUser!.email,
        prompt: prompt.trim(),
        aspectRatio: typeof aspectRatio === 'string' ? aspectRatio : undefined,
        mode: mode === 'image' ? 'image' : 'svg_layering',
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Layer generation failed.',
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*path}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  attachLiveWebSocketServer(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Document Intelligence Office server listening on http://localhost:${PORT}`);
  });
}

startServer();
