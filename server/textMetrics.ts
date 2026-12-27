import type {
  DocumentIntelligenceScore,
  DocumentReadability,
  DocumentSection,
  KeywordItem,
} from '../src/types.ts';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were',
  'will', 'have', 'has', 'had', 'not', 'but', 'all', 'can', 'their', 'there',
  'which', 'when', 'where', 'what', 'who', 'how', 'more', 'other', 'some',
  'such', 'into', 'than', 'then', 'them', 'these', 'those', 'they', 'been',
  'being', 'each', 'only', 'also', 'over', 'most', 'very', 'just', 'about',
  'could', 'would', 'should', 'between', 'through', 'during', 'before', 'after',
  'above', 'below', 'under', 'within', 'without', 'while', 'because', 'since',
  'both', 'many', 'much', 'any', 'same', 'well', 'used', 'using', 'based',
  'across', 'per', 'via', 'may', 'might', 'must', 'shall', 'our', 'your',
  'its', 'one', 'two', 'three', 'first', 'new', 'data', 'document', 'system',
]);

function countSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const matches = trimmed.match(/[aeiouy]{1,2}/g);
  return matches ? Math.max(1, matches.length) : 1;
}

export function computeReadability(text: string): DocumentReadability {
  const clean = text.trim();
  if (!clean) {
    return {
      fleschEase: 0,
      gradeLabel: 'No content',
      wordCount: 0,
      charCount: 0,
      sentenceCount: 0,
      paragraphCount: 0,
      avgSentenceLength: 0,
      readingTimeMinutes: 0,
    };
  }

  const words = clean.match(/\b[A-Za-z0-9'-]+\b/g) || [];
  const wordCount = words.length;
  const charCount = clean.length;
  const sentences = clean
    .split(/(?<=[.!?])\s+|\n{2,}/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const sentenceCount = Math.max(1, sentences.length);
  const paragraphs = clean
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const paragraphCount = Math.max(1, paragraphs.length);

  let totalSyllables = 0;
  for (const w of words) {
    totalSyllables += countSyllables(w);
  }

  const avgSentenceLength = Number((wordCount / sentenceCount).toFixed(1));
  const avgSyllablesPerWord = wordCount > 0 ? totalSyllables / wordCount : 1.5;

  const rawFlesch =
    206.835 - 1.015 * avgSentenceLength - 84.6 * avgSyllablesPerWord;
  const fleschEase = Math.max(0, Math.min(100, Math.round(rawFlesch)));

  let gradeLabel = 'Standard';
  if (fleschEase >= 80) gradeLabel = 'Very Easy';
  else if (fleschEase >= 65) gradeLabel = 'Plain & Clear';
  else if (fleschEase >= 50) gradeLabel = 'Professional';
  else if (fleschEase >= 30) gradeLabel = 'Academic / Technical';
  else gradeLabel = 'Dense / Specialist';

  const readingTimeMinutes = Math.max(1, Math.ceil(wordCount / 225));

  return {
    fleschEase,
    gradeLabel,
    wordCount,
    charCount,
    sentenceCount,
    paragraphCount,
    avgSentenceLength,
    readingTimeMinutes,
  };
}

export function extractTopKeywords(text: string, limit = 14): KeywordItem[] {
  const tokens = (text.toLowerCase().match(/\b[a-z][a-z0-9-]{2,}\b/g) || []).filter(
    (token) => !STOP_WORDS.has(token) && !/^\d+$/.test(token),
  );
  if (tokens.length === 0) return [];

  const freq = new Map<string, number>();
  for (const t of tokens) {
    freq.set(t, (freq.get(t) || 0) + 1);
  }

  const sorted = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);

  const maxCount = sorted[0]?.[1] || 1;
  return sorted.map(([term, count]) => ({
    term,
    count,
    weight: Number((count / maxCount).toFixed(2)),
  }));
}

export function computeIntelligenceScore(
  readability: DocumentReadability,
  keywords: KeywordItem[],
  entityCount: number,
): DocumentIntelligenceScore {
  // Readability contribution (0-25): optimal band around 40-75 for analytical docs
  const readabilityPts = Math.round(
    Math.min(25, Math.max(8, (readability.fleschEase / 100) * 22 + 5)),
  );

  // Structure contribution (0-25): paragraph balance & sentence structure
  const idealSentenceRatio =
    readability.avgSentenceLength >= 10 && readability.avgSentenceLength <= 26 ? 1 : 0.72;
  const structurePts = Math.round(
    Math.min(25, (Math.min(readability.paragraphCount, 12) / 12) * 15 + 10 * idealSentenceRatio),
  );

  // Information density (0-25): unique key terms + entity richness
  const densityPts = Math.round(
    Math.min(25, keywords.length * 1.15 + Math.min(entityCount, 12) * 0.8),
  );

  // Length / depth contribution (0-25)
  const lengthPts = Math.round(
    Math.min(25, Math.max(4, Math.log10(Math.max(10, readability.wordCount)) * 7.2)),
  );

  const total = Math.max(10, Math.min(100, readabilityPts + structurePts + densityPts + lengthPts));

  return {
    total,
    readability: readabilityPts,
    structure: structurePts,
    density: densityPts,
    length: lengthPts,
  };
}

export function splitIntoSections(text: string, charsPerPage = 1800): DocumentSection[] {
  const clean = text.trim();
  if (!clean) return [{ page: 1, text: '' }];

  const paragraphs = clean.split(/\n\s*\n/).filter(Boolean);
  const sections: DocumentSection[] = [];
  let current = '';
  let page = 1;

  for (const para of paragraphs) {
    if (current.length + para.length > charsPerPage && current.length > 0) {
      sections.push({ page, text: current.trim() });
      page += 1;
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }

  if (current.trim()) {
    sections.push({ page, text: current.trim() });
  }

  return sections.length > 0 ? sections : [{ page: 1, text: clean }];
}

export function cosineSimilarityKeywords(
  keywordsA: KeywordItem[],
  keywordsB: KeywordItem[],
): number {
  const mapA = new Map(keywordsA.map((k) => [k.term.toLowerCase(), k.count]));
  const mapB = new Map(keywordsB.map((k) => [k.term.toLowerCase(), k.count]));
  const allTerms = new Set([...mapA.keys(), ...mapB.keys()]);

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (const term of allTerms) {
    const a = mapA.get(term) || 0;
    const b = mapB.get(term) || 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }

  if (normA === 0 || normB === 0) return 0;
  return Math.round((dot / (Math.sqrt(normA) * Math.sqrt(normB))) * 100);
}
