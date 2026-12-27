import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { DocumentSection } from '../src/types.ts';

const execFileAsync = promisify(execFile);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add your Gemini API key in Settings > Secrets.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function cleanStructuredText(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/\r\n/g, '\n')
    .replace(/\uFFFD/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/([A-Za-z])-\n([a-z])/g, '$1$2')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function assessPdfExtractionQuality(
  rawText: string,
  pageCount: number,
): { ok: boolean; reason?: string } {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length < Math.max(30, pageCount * 25)) {
    return { ok: false, reason: 'sparse_or_scanned_pdf' };
  }

  const replacementCount = (trimmed.match(/\uFFFD/g) || []).length;
  if (replacementCount / trimmed.length > 0.005) {
    return { ok: false, reason: 'corrupted_font_encoding' };
  }

  const weirdChars = (
    trimmed.match(/[^\w\s.,;:!?'"()\[\]{}%$€£¥@#&*/\\+\-–—=_|<>~`]/g) || []
  ).length;
  if (weirdChars / trimmed.length > 0.08) {
    return { ok: false, reason: 'high_symbol_noise' };
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length >= 25) {
    const singleCharTokens = tokens.filter(
      (t) => t.length === 1 && !/^[aAiI0-9&\-+*]$/.test(t),
    ).length;
    if (singleCharTokens / tokens.length > 0.14) {
      return { ok: false, reason: 'fragmented_character_spacing' };
    }
  }

  const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 20) {
    const shortBrokenLines = lines.filter(
      (l) => l.length > 0 && l.length < 28 && !/[.!?:]$/.test(l) && !/^[-*•#\d]/.test(l),
    ).length;
    if (shortBrokenLines / lines.length > 0.65) {
      return { ok: false, reason: 'fragmented_multicolumn_lines' };
    }
  }

  return { ok: true };
}

async function renderPdfPagesToPngBuffers(
  pdfBuffer: Buffer,
  maxPages = 12,
): Promise<Buffer[]> {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'documind-ocr-'));
  const pdfPath = path.join(tmpDir, 'input.pdf');
  const outPattern = path.join(tmpDir, 'page-%03d.png');

  try {
    await fs.promises.writeFile(pdfPath, pdfBuffer);
    await execFileAsync(
      'gs',
      [
        '-dNOPAUSE',
        '-dBATCH',
        '-dSAFER',
        '-sDEVICE=png16m',
        '-r150',
        `-dLastPage=${maxPages}`,
        `-sOutputFile=${outPattern}`,
        pdfPath,
      ],
      { timeout: 30000 },
    );

    const files = (await fs.promises.readdir(tmpDir))
      .filter((f) => /^page-\d+\.png$/i.test(f))
      .sort();

    const buffers: Buffer[] = [];
    for (const f of files) {
      buffers.push(await fs.promises.readFile(path.join(tmpDir, f)));
    }
    return buffers;
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

function resolvePaddleEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

async function runPaddleOcrVlEndpoint(
  images: { buffer: Buffer; mimeType: string }[],
): Promise<string[]> {
  const endpoint = resolvePaddleEndpoint(process.env.PADDLEOCR_VL_URL || '');
  if (!endpoint) {
    throw new Error('PADDLEOCR_VL_URL is not configured.');
  }
  const modelName = (process.env.PADDLEOCR_VL_MODEL || 'PaddlePaddle/PaddleOCR-VL').trim();
  const pageTexts: string[] = [];

  for (const img of images) {
    const b64 = img.buffer.toString('base64');
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        model: modelName,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: { url: `data:${img.mimeType};base64,${b64}` },
              },
              {
                type: 'text',
                text: 'OCR: Extract all visible text faithfully into clean structured text preserving headings, paragraphs, lists, and tables.',
              },
            ],
          },
        ],
        max_tokens: 4096,
      }),
    });

    if (!res.ok) {
      throw new Error(`PaddleOCR-VL server returned HTTP ${res.status}`);
    }
    const payload = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = payload.choices?.[0]?.message?.content?.trim() || '';
    if (content) pageTexts.push(cleanStructuredText(content));
  }

  return pageTexts;
}

async function runLayoutVisionOcrWithGemini(
  buffer: Buffer,
  mimeType: string,
): Promise<{
  text: string;
  sections: DocumentSection[];
  pageCount: number;
  extractionMethod: string;
}> {
  const ai = getGeminiClient();

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: buffer.toString('base64'),
          },
        },
        {
          text:
            'Perform high-accuracy layout-preserving OCR on this document. Output clean structured text preserving exact wording and grammar errors verbatim (do NOT silently fix the author’s spelling or grammar mistakes):\n' +
            '- Use # for document title, ## for major sections, ### for subsections.\n' +
            '- Reconstruct multi-column reading order into clean paragraphs without broken mid-line wraps.\n' +
            '- Preserve bullet/numbered lists and Markdown tables.\n' +
            '- Separate distinct pages with `<!-- PAGE_BREAK -->`.\n' +
            '- Do NOT summarize, skip sections, or add commentary.',
        },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const raw = cleanStructuredText(response.text || '');
  if (!raw) {
    throw new Error('OCR could not detect readable text inside this file.');
  }

  const rawPages = raw
    .split(/<!--\s*PAGE_BREAK\s*-->/i)
    .map((p) => p.trim())
    .filter(Boolean);

  const sections: DocumentSection[] =
    rawPages.length > 0
      ? rawPages.map((text, idx) => ({ page: idx + 1, text }))
      : [{ page: 1, text: raw }];

  const fullText = sections.map((s) => s.text).join('\n\n').trim();
  return {
    text: fullText,
    sections,
    pageCount: sections.length,
    extractionMethod: 'Vision Layout OCR',
  };
}

export async function extractWithLayoutOcr(params: {
  buffer: Buffer;
  mimeType: string;
}): Promise<{
  text: string;
  sections: DocumentSection[];
  pageCount: number;
  extractionMethod: string;
}> {
  const paddleUrl = (process.env.PADDLEOCR_VL_URL || '').trim();

  if (paddleUrl) {
    try {
      const images: { buffer: Buffer; mimeType: string }[] =
        params.mimeType === 'application/pdf'
          ? (await renderPdfPagesToPngBuffers(params.buffer)).map((buf) => ({
              buffer: buf,
              mimeType: 'image/png',
            }))
          : [{ buffer: params.buffer, mimeType: params.mimeType }];

      if (images.length > 0) {
        const pageTexts = await runPaddleOcrVlEndpoint(images);
        if (pageTexts.length > 0) {
          const sections = pageTexts.map((text, idx) => ({ page: idx + 1, text }));
          return {
            text: sections.map((s) => s.text).join('\n\n'),
            sections,
            pageCount: sections.length,
            extractionMethod: 'PaddleOCR-VL',
          };
        }
      }
    } catch (err) {
      console.warn(
        'PaddleOCR-VL endpoint unavailable, falling back to layout-aware Vision OCR:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  return runLayoutVisionOcrWithGemini(params.buffer, params.mimeType);
}
