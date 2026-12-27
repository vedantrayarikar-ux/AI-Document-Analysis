import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  CodeFileAnalysis,
  CodeIssueItem,
  CodeStepExplanation,
  DocumentMistakeRecord,
  ExcelSheetRecord,
  ImprovementChangeItem,
  ImprovementMode,
  MistakeCategory,
  VocabularySuggestionItem,
} from '../src/types.ts';

function getClient(): GoogleGenAI {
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

const FAST_MODEL = 'gemini-4-hydrogen';

const VALID_MISTAKE_CATEGORIES = new Set<MistakeCategory>([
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
]);

const OCR_ARTIFACT_PATTERN =
  /\b(ocr|non-sequitur|character strings|fragmented text|garbled|encoding error|corrupted characters)\b/i;

function sampleRepresentativeExcerpt(text: string, maxChars = 16000): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  const part = Math.floor(maxChars / 3);
  const midStart = Math.floor((clean.length - part) / 2);
  return [
    clean.slice(0, part),
    clean.slice(midStart, midStart + part),
    clean.slice(clean.length - part),
  ].join('\n\n[...]\n\n');
}

function splitParagraphBlocks(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
}

function findBestBlockIndex(blocks: string[], sentence: string, phrase: string): number {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const targetSent = norm(sentence);
  const targetPhrase = norm(phrase);

  if (targetSent) {
    const idx = blocks.findIndex((b) => norm(b).includes(targetSent));
    if (idx >= 0) return idx;
  }
  if (targetPhrase) {
    const idx = blocks.findIndex((b) => norm(b).includes(targetPhrase));
    if (idx >= 0) return idx;
  }
  return 0;
}

export interface SentenceMistakeOutput {
  summaryExecutive: string;
  mistakes: Omit<DocumentMistakeRecord, 'id' | 'userId' | 'documentId' | 'createdAt'>[];
}

export async function analyzeDocumentMistakesWithGemini(params: {
  title: string;
  originalContent: string;
  excelSheets?: ExcelSheetRecord[];
}): Promise<SentenceMistakeOutput> {
  const ai = getClient();
  const blocks = splitParagraphBlocks(params.originalContent);
  const excelSheets = params.excelSheets || [];

  let analysisPayload = `Document Title: ${params.title}\n\n`;
  if (excelSheets.length > 0) {
    const cellCatalog: string[] = [];
    for (const sheet of excelSheets) {
      for (const row of sheet.rows) {
        for (const cell of row) {
          if (!cell.isNumeric && !cell.formula && cell.rawValue.trim().length > 1) {
            cellCatalog.push(`[Sheet: ${sheet.name} | Cell: ${cell.ref}] ${cell.rawValue}`);
          }
        }
      }
    }
    analysisPayload +=
      'Spreadsheet Text & Description Cells (numeric values and formulas are protected and omitted from error flags):\n' +
      sampleRepresentativeExcerpt(cellCatalog.join('\n'), 14000);
  } else {
    analysisPayload += `Document Content:\n${sampleRepresentativeExcerpt(params.originalContent, 16000)}`;
  }

  const response = await ai.models.generateContent({
    model: FAST_MODEL,
    contents: analysisPayload,
    config: {
      systemInstruction:
        'You are an executive document proofreader and writing quality analyst.\n' +
        'Analyze ONLY the genuine text supplied in the user prompt. NEVER invent sample mistakes that do not exist verbatim in the document.\n' +
        'CRITICAL EXTRACTION IMMUNITY RULE: Input text comes from document parsers/OCR. NEVER flag line-wrap spacing, PDF column flow, Markdown table pipes, or OCR character glitches. NEVER mention "OCR errors", "fragmented text", or "encoding issues".\n' +
        (excelSheets.length > 0
          ? 'EXCEL RULE: Only evaluate spelling, grammar, wording, headers, and descriptive text cells. NEVER alter or flag numeric numbers or formulas (=SUM, etc.). Include exact sheetName and cellRef for each mistake.\n'
          : '') +
        'Inspect carefully across these exact categories: Spelling, Grammar, Sentence Formation, Punctuation, Word Usage, Repeated Words, Missing Words, Clarity, Vocabulary, Paragraph Structure, Writing Quality.\n' +
        'For EACH real mistake found (up to 32 mistakes): return:\n' +
        '- sentenceText: exact verbatim sentence (or cell value) from the document\n' +
        '- incorrectPhrase: exact verbatim word or short phrase inside sentenceText that is wrong\n' +
        '- category: strictly one of the 11 categories listed above\n' +
        '- severity: high | medium | low\n' +
        '- explanation: 1-2 short sentences in simple English explaining WHY it is wrong (so any learner can understand)\n' +
        '- suggestedCorrection: the corrected version of sentenceText\n' +
        '- sheetName & cellRef: populated for Excel cells, empty string otherwise.\n' +
        'Also return a concise 2-sentence summaryExecutive describing the overall writing quality qualitatively without relying on scores or percentages.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summaryExecutive: { type: Type.STRING },
          mistakes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                sentenceText: { type: Type.STRING },
                incorrectPhrase: { type: Type.STRING },
                category: { type: Type.STRING },
                severity: { type: Type.STRING },
                explanation: { type: Type.STRING },
                suggestedCorrection: { type: Type.STRING },
                sheetName: { type: Type.STRING },
                cellRef: { type: Type.STRING },
              },
            },
          },
        },
      },
    },
  });

  const parsed = JSON.parse((response.text || '{}').trim()) as {
    summaryExecutive?: string;
    mistakes?: Record<string, unknown>[];
  };

  const validSev = new Set(['high', 'medium', 'low']);
  const rawMistakes = Array.isArray(parsed.mistakes) ? parsed.mistakes : [];

  const mistakes = rawMistakes
    .slice(0, 32)
    .map((m) => {
      const rawCat = String(m?.category || 'Grammar').trim() as MistakeCategory;
      const category: MistakeCategory = VALID_MISTAKE_CATEGORIES.has(rawCat)
        ? rawCat
        : 'Grammar';
      const rawSev = String(m?.severity || 'medium').toLowerCase();
      const severity: 'high' | 'medium' | 'low' = validSev.has(rawSev)
        ? (rawSev as 'high' | 'medium' | 'low')
        : 'medium';
      const sentenceText = String(m?.sentenceText || '').trim().slice(0, 1800);
      const incorrectPhrase = String(m?.incorrectPhrase || '').trim().slice(0, 350);
      const explanation = String(m?.explanation || '').trim().slice(0, 1100);
      const suggestedCorrection = String(m?.suggestedCorrection || '').trim().slice(0, 1800);
      const sheetName = String(m?.sheetName || '').trim().slice(0, 110);
      const cellRef = String(m?.cellRef || '').trim().slice(0, 30);

      return {
        sentenceText,
        incorrectPhrase,
        category,
        severity,
        explanation,
        suggestedCorrection,
        blockIndex: findBestBlockIndex(blocks, sentenceText, incorrectPhrase),
        sheetName,
        cellRef,
      };
    })
    .filter((m) => {
      if (!m.sentenceText || !m.incorrectPhrase || !m.explanation || !m.suggestedCorrection) {
        return false;
      }
      if (
        OCR_ARTIFACT_PATTERN.test(m.explanation) ||
        OCR_ARTIFACT_PATTERN.test(m.sentenceText)
      ) {
        return false;
      }
      // Ensure mistake actually exists in the uploaded text (case-insensitive check)
      const haystack = params.originalContent.toLowerCase().replace(/\s+/g, ' ');
      const phraseLower = m.incorrectPhrase.toLowerCase().replace(/\s+/g, ' ');
      return haystack.includes(phraseLower);
    });

  const summaryExecutive =
    String(parsed.summaryExecutive || '').trim().slice(0, 3800) ||
    (mistakes.length > 0
      ? `Sentence-level inspection identified ${mistakes.length} language and clarity improvements across the submitted document while preserving the original text untouched.`
      : 'Sentence-level inspection found clean spelling, grammar, and structural flow across the submitted document.');

  return {
    summaryExecutive,
    mistakes,
  };
}

export interface DocumentImprovementOutput {
  summary: string;
  improvedContent: string;
  changes: ImprovementChangeItem[];
  vocabularySuggestions: VocabularySuggestionItem[];
  structuralNotes: string[];
}

export async function generateDocumentImprovementWithGemini(params: {
  title: string;
  originalContent: string;
  mode: ImprovementMode;
  mistakes: {
    sentenceText: string;
    incorrectPhrase: string;
    category: string;
    suggestedCorrection: string;
  }[];
  excelSheets?: ExcelSheetRecord[];
}): Promise<DocumentImprovementOutput> {
  const ai = getClient();
  const excelSheets = params.excelSheets || [];

  const modeDirectives: Record<ImprovementMode, string> = {
    basic:
      'MODE A — BASIC CORRECTION: Fix spelling, grammar, punctuation, missing words, and repeated words faithfully while preserving the author’s original tone, sentence structure, and exact formatting.',
    professional:
      'MODE B — PROFESSIONAL WRITING: Convert casual, awkward, or plain sentences into crisp, authoritative corporate business language while preserving every original fact, date, and number.',
    advanced:
      'MODE C — ADVANCED IMPROVEMENT: Elevate vocabulary precision, sentence flow, clarity, conciseness, and paragraph organization while retaining full factual fidelity.',
    complete:
      'MODE D — COMPLETE DOCUMENT ENHANCEMENT: Produce a fully polished, executive-ready structured version of the entire document (# Title, ## Sections, clean paragraphs, lists, tables) that fixes all language errors, upgrades prose flow, and preserves 100% of original facts and meaning.',
  };

  const mistakeContext =
    params.mistakes.length > 0
      ? `\nIdentified Language Mistakes to Resolve:\n${params.mistakes
          .slice(0, 20)
          .map(
            (m, i) =>
              `${i + 1}. [${m.category}] "${m.incorrectPhrase}" in "${m.sentenceText}" -> "${m.suggestedCorrection}"`,
          )
          .join('\n')}`
      : '';

  const excelRule =
    excelSheets.length > 0
      ? '\nEXCEL PROTECTION RULE: Preserve all numeric values, metrics, percentages, currency amounts, and spreadsheet formulas verbatim—improve ONLY headers, notes, labels, and descriptive wording.'
      : '';

  const response = await ai.models.generateContent({
    model: FAST_MODEL,
    contents: `Document Title: ${params.title}\n${mistakeContext}\n\nOriginal Document:\n${sampleRepresentativeExcerpt(params.originalContent, 16000)}`,
    config: {
      systemInstruction:
        `${modeDirectives[params.mode]}${excelRule}\n` +
        'Return:\n' +
        '1. summary: crisp 2-sentence overview of improvements made in this mode.\n' +
        '2. improvedContent: the COMPLETE improved document text (not a truncated snippet).\n' +
        '3. changes: up to 24 concrete Before-vs-After sentence/segment diffs ({ originalSegment, improvedSegment, reason, vocabularyNotes }) where originalSegment matches verbatim text in the original document.\n' +
        '4. vocabularySuggestions: up to 10 stronger word alternatives ({ word, alternatives, context }).\n' +
        '5. structuralNotes: up to 6 concise notes on paragraph or document structure enhancements.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          improvedContent: { type: Type.STRING },
          changes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                originalSegment: { type: Type.STRING },
                improvedSegment: { type: Type.STRING },
                reason: { type: Type.STRING },
                vocabularyNotes: { type: Type.STRING },
              },
            },
          },
          vocabularySuggestions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                word: { type: Type.STRING },
                alternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
                context: { type: Type.STRING },
              },
            },
          },
          structuralNotes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      },
    },
  });

  const parsed = JSON.parse((response.text || '{}').trim()) as {
    summary?: string;
    improvedContent?: string;
    changes?: Record<string, unknown>[];
    vocabularySuggestions?: Record<string, unknown>[];
    structuralNotes?: unknown[];
  };

  const changes: ImprovementChangeItem[] = (Array.isArray(parsed.changes) ? parsed.changes : [])
    .slice(0, 24)
    .map((c, idx) => {
      const originalSegment = String(c?.originalSegment || '').trim().slice(0, 1600);
      const improvedSegment = String(c?.improvedSegment || '').trim().slice(0, 1600);
      return {
        id: `chg-${params.mode}-${idx + 1}`,
        originalSegment,
        improvedSegment,
        reason: String(c?.reason || 'Clarity and grammar refinement').trim().slice(0, 400),
        vocabularyNotes: String(c?.vocabularyNotes || '').trim().slice(0, 250),
        decision: 'accepted' as const,
        manualText: improvedSegment,
      };
    })
    .filter((c) => c.originalSegment.length > 0 && c.improvedSegment.length > 0);

  const vocabularySuggestions: VocabularySuggestionItem[] = (
    Array.isArray(parsed.vocabularySuggestions) ? parsed.vocabularySuggestions : []
  )
    .slice(0, 10)
    .map((v) => ({
      word: String(v?.word || '').trim().slice(0, 80),
      alternatives: Array.isArray(v?.alternatives)
        ? v.alternatives.map(String).slice(0, 4)
        : [],
      context: String(v?.context || '').trim().slice(0, 240),
    }))
    .filter((v) => v.word && v.alternatives.length > 0);

  const structuralNotes = (
    Array.isArray(parsed.structuralNotes) ? parsed.structuralNotes : []
  )
    .map((s) => String(s || '').trim().slice(0, 400))
    .filter(Boolean)
    .slice(0, 6);

  return {
    summary:
      String(parsed.summary || '').trim().slice(0, 2800) ||
      `Generated ${params.mode} document enhancement preserving core meaning.`,
    improvedContent:
      String(parsed.improvedContent || '').trim().slice(0, 340000) || params.originalContent,
    changes,
    vocabularySuggestions,
    structuralNotes,
  };
}

export async function analyzeCodeArchiveWithGemini(
  archiveName: string,
  extractedFiles: { path: string; language: string; content: string }[],
): Promise<{
  overallScore: number;
  projectedScore: number;
  breakdown: {
    correctness: number;
    security: number;
    performance: number;
    maintainability: number;
  };
  overview: string;
  issues: CodeIssueItem[];
  steps: CodeStepExplanation[];
  files: CodeFileAnalysis[];
}> {
  const ai = getClient();

  const bundleText = extractedFiles
    .map(
      (f, idx) =>
        `=== FILE ${idx + 1}: ${f.path} (${f.language}) ===\n${f.content}`,
    )
    .join('\n\n');

  const response = await ai.models.generateContent({
    model: FAST_MODEL,
    contents: `ZIP Archive: ${archiveName}\n\n${bundleText}`,
    config: {
      systemInstruction:
        'You are a senior software architect. Fast-analyze every file in this uploaded code ZIP. Score the old code (0-100 overallScore and breakdown: correctness, security, performance, maintainability) and projectedScore after fixes. Identify exact bugs, security vulnerabilities, performance bottlenecks, or anti-patterns in "issues". Provide numbered "steps" explaining clearly how each step transforms the old code into the improved solution (referencing what the old code did and why the improvement is better). For every uploaded file path, return complete, working "improvedCode" in "fileImprovements".',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          overallScore: { type: Type.INTEGER },
          projectedScore: { type: Type.INTEGER },
          correctness: { type: Type.INTEGER },
          security: { type: Type.INTEGER },
          performance: { type: Type.INTEGER },
          maintainability: { type: Type.INTEGER },
          overview: { type: Type.STRING },
          issues: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                file: { type: Type.STRING },
                lineHint: { type: Type.STRING },
                severity: { type: Type.STRING },
                issue: { type: Type.STRING },
                fixSummary: { type: Type.STRING },
              },
            },
          },
          steps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                stepNumber: { type: Type.INTEGER },
                file: { type: Type.STRING },
                title: { type: Type.STRING },
                oldBehavior: { type: Type.STRING },
                improvement: { type: Type.STRING },
                whyBetter: { type: Type.STRING },
              },
            },
          },
          fileImprovements: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                path: { type: Type.STRING },
                qualityBefore: { type: Type.INTEGER },
                qualityAfter: { type: Type.INTEGER },
                summary: { type: Type.STRING },
                improvedCode: { type: Type.STRING },
              },
            },
          },
        },
      },
    },
  });

  const parsed = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
  const clamp = (v: unknown, def = 70) =>
    Math.max(10, Math.min(100, Math.round(Number(v ?? def))));

  const overallScore = clamp(parsed.overallScore, 64);
  const projectedScore = Math.max(overallScore, clamp(parsed.projectedScore, 92));

  const validCodeSev = new Set(['critical', 'warning', 'suggestion']);
  const issues: CodeIssueItem[] = (Array.isArray(parsed.issues) ? parsed.issues : [])
    .slice(0, 12)
    .map((item: Record<string, unknown>) => {
      const sev = String(item?.severity || 'warning').toLowerCase();
      return {
        file: String(item?.file || extractedFiles[0]?.path || 'source'),
        lineHint: String(item?.lineHint || 'General'),
        severity: (validCodeSev.has(sev) ? sev : 'warning') as CodeIssueItem['severity'],
        issue: String(item?.issue || ''),
        fixSummary: String(item?.fixSummary || ''),
      };
    })
    .filter((i) => i.issue.trim().length > 0);

  const steps: CodeStepExplanation[] = (Array.isArray(parsed.steps) ? parsed.steps : [])
    .slice(0, 12)
    .map((item: Record<string, unknown>, idx: number) => ({
      stepNumber: Number(item?.stepNumber || idx + 1),
      file: String(item?.file || extractedFiles[0]?.path || 'source'),
      title: String(item?.title || `Step ${idx + 1}`),
      oldBehavior: String(item?.oldBehavior || ''),
      improvement: String(item?.improvement || ''),
      whyBetter: String(item?.whyBetter || ''),
    }))
    .filter((s) => s.improvement.trim().length > 0);

  const impMap = new Map<string, Record<string, unknown>>();
  if (Array.isArray(parsed.fileImprovements)) {
    for (const fi of parsed.fileImprovements) {
      if (fi && typeof fi.path === 'string') {
        impMap.set(fi.path, fi as Record<string, unknown>);
      }
    }
  }

  const files: CodeFileAnalysis[] = extractedFiles.map((orig) => {
    const match = impMap.get(orig.path);
    const qualityBefore = clamp(match?.qualityBefore, overallScore);
    const qualityAfter = Math.max(qualityBefore, clamp(match?.qualityAfter, projectedScore));
    return {
      path: orig.path,
      language: orig.language,
      oldCode: orig.content,
      improvedCode: String(match?.improvedCode || '').trim() || orig.content,
      qualityBefore,
      qualityAfter,
      summary: String(
        match?.summary || 'Refactored for clarity, safety, and maintainability.',
      ),
    };
  });

  return {
    overallScore,
    projectedScore,
    breakdown: {
      correctness: clamp(parsed.correctness, overallScore),
      security: clamp(parsed.security, overallScore),
      performance: clamp(parsed.performance, overallScore),
      maintainability: clamp(parsed.maintainability, overallScore),
    },
    overview: String(
      parsed.overview || 'Codebase analyzed for correctness, security, and maintainability.',
    ),
    issues,
    steps,
    files,
  };
}

export async function polishWritingDraftWithGemini(
  content: string,
  mode: 'structure' | 'tighten' | 'outline' | 'actions',
): Promise<string> {
  const ai = getClient();
  const modePrompt: Record<typeof mode, string> = {
    structure:
      'Organize these messy thoughts and notes into clean, well-structured sections with crisp headings and flowing paragraphs while preserving every original idea and voice.',
    tighten:
      'Refine and tighten this prose for clarity, flow, and precision without stripping away the author’s meaning or tone.',
    outline:
      'Distill this draft into a clean, hierarchical working outline with main thesis, supporting sections, and open questions.',
    actions:
      'Extract concrete decisions, deliverables, open questions, and next action steps from this draft in a clean Markdown checklist.',
  };

  const response = await ai.models.generateContent({
    model: FAST_MODEL,
    contents: content.slice(0, 14000),
    config: {
      systemInstruction: modePrompt[mode],
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  return (response.text || '').trim();
}
