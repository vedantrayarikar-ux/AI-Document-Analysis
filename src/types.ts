export const SUPPORTED_DOC_EXTENSIONS = [
  'pdf',
  'docx',
  'docm',
  'doc',
  'xlsx',
  'xlsm',
  'xls',
  'csv',
  'tsv',
  'pptx',
  'pptm',
  'rtf',
  'html',
  'htm',
  'zip',
  'txt',
  'md',
  'png',
  'jpg',
  'jpeg',
  'webp',
] as const;

export const SUPPORTED_CODE_EXTENSIONS = [
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'java',
  'go',
  'rs',
  'cpp',
  'cc',
  'c',
  'h',
  'cs',
  'php',
  'rb',
  'swift',
  'kt',
  'html',
  'css',
  'scss',
  'sql',
  'sh',
  'json',
  'yaml',
  'yml',
] as const;

export const ADMIN_EMAIL = 'vedantrayarikar@gmail.com';

export type OfficeRoomId =
  | 'lobby'
  | 'corridor'
  | 'upload'
  | 'analysis'
  | 'improvement'
  | 'write'
  | 'code'
  | 'intelligence'
  | 'media'
  | 'admin';

export type DocStatus = 'queued' | 'extracting' | 'analyzing' | 'ready' | 'failed';
export type DocType =
  | 'pdf'
  | 'docx'
  | 'docm'
  | 'xlsx'
  | 'xlsm'
  | 'pptx'
  | 'pptm'
  | 'zip'
  | 'txt'
  | 'md'
  | 'png'
  | 'jpg'
  | 'jpeg'
  | 'webp'
  | 'draft';

export type DocCategory =
  | 'Academic'
  | 'Business'
  | 'Legal'
  | 'Financial'
  | 'Technical'
  | 'Research'
  | 'General';

export type MistakeCategory =
  | 'Spelling'
  | 'Grammar'
  | 'Sentence Formation'
  | 'Punctuation'
  | 'Word Usage'
  | 'Repeated Words'
  | 'Missing Words'
  | 'Clarity'
  | 'Vocabulary'
  | 'Paragraph Structure'
  | 'Writing Quality';

export type ImprovementMode = 'basic' | 'professional' | 'advanced' | 'complete';

export interface DocumentSection {
  page: number;
  text: string;
}

export interface ExcelCellRecord {
  ref: string;
  row: number;
  col: number;
  rawValue: string;
  formula: string;
  isNumeric: boolean;
}

export interface ExcelSheetRecord {
  name: string;
  rows: ExcelCellRecord[][];
}

export interface DocumentMistakeRecord {
  id: string;
  userId: string;
  documentId: string;
  sentenceText: string;
  incorrectPhrase: string;
  category: MistakeCategory;
  severity: 'high' | 'medium' | 'low';
  explanation: string;
  suggestedCorrection: string;
  blockIndex: number;
  sheetName: string;
  cellRef: string;
  createdAt?: unknown;
}

export interface ImprovementChangeItem {
  id: string;
  originalSegment: string;
  improvedSegment: string;
  reason: string;
  vocabularyNotes: string;
  decision: 'pending' | 'accepted' | 'rejected';
  manualText: string;
}

export interface VocabularySuggestionItem {
  word: string;
  alternatives: string[];
  context: string;
}

export interface DocumentImprovementRecord {
  mode: ImprovementMode;
  userId: string;
  documentId: string;
  summary: string;
  improvedContent: string;
  appliedContent: string;
  changes: ImprovementChangeItem[];
  vocabularySuggestions: VocabularySuggestionItem[];
  structuralNotes: string[];
  updatedAt?: unknown;
}

export interface OfficeDocumentRecord {
  id: string;
  userId: string;
  title: string;
  fileName: string;
  format: DocType;
  sizeBytes: number;
  status: DocStatus;
  extractionMethod: string;
  pageCount: number;
  originalContent: string;
  sections: DocumentSection[];
  excelSheets: ExcelSheetRecord[];
  summaryExecutive: string;
  mistakeCount: number;
  errorMessage: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OfficeUserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: 'user' | 'admin';
  status: 'active' | 'suspended';
  storageBytesUsed: number;
  documentCount: number;
  createdAt?: unknown;
  lastActiveAt?: unknown;
}

export interface SystemLogRecord {
  id: string;
  userId: string;
  userEmail: string;
  documentId: string;
  action: string;
  stage: string;
  status: 'info' | 'success' | 'error';
  message: string;
  createdAt?: unknown;
}

export interface KeywordItem {
  term: string;
  count: number;
  weight: number;
}

export interface SmartKeyInfoItem {
  label: string;
  value: string;
  type: 'deadline' | 'amount' | 'person' | 'date' | 'action';
}

export interface DocumentSummary {
  executive: string;
  detailed: string;
  keyPoints: string[];
  keyFindings: string[];
}

export interface DocumentSentiment {
  positive: number;
  neutral: number;
  negative: number;
  overall: 'Positive' | 'Neutral' | 'Negative';
}

export interface DocumentEntities {
  people: string[];
  organizations: string[];
  locations: string[];
  dates: string[];
  amounts: string[];
}

export interface DocumentReadability {
  fleschEase: number;
  gradeLabel: string;
  wordCount: number;
  charCount: number;
  sentenceCount: number;
  paragraphCount: number;
  avgSentenceLength: number;
  readingTimeMinutes: number;
}

export interface DocumentIntelligenceScore {
  total: number;
  readability: number;
  structure: number;
  density: number;
  length: number;
}

export interface DocumentFingerprint {
  complexity: number;
  objectivity: number;
  density: number;
  structure: number;
  actionability: number;
  clarity: number;
}

export interface DocumentIssueItem {
  area: string;
  severity: 'high' | 'medium' | 'low';
  problem: string;
  impact: string;
}

export interface DocumentImprovementStep {
  step: string;
  rationale: string;
  changeSummary: string;
}

export interface DocumentRecord {
  id: string;
  title: string;
  filename: string;
  fileType: DocType;
  fileSize: number;
  createdAt: string;
  updatedAt: string;
  status: DocStatus;
  pipelineStage: number;
  errorMessage?: string;
  extractedText: string;
  sections: DocumentSection[];
  pageCount: number;
  summary: DocumentSummary;
  keywords: KeywordItem[];
  topics: string[];
  category: DocCategory;
  categoryConfidence: number;
  sentiment: DocumentSentiment;
  entities: DocumentEntities;
  keyInfo: SmartKeyInfoItem[];
  readability: DocumentReadability;
  intelligenceScore: DocumentIntelligenceScore;
  fingerprint: DocumentFingerprint;
  issues?: DocumentIssueItem[];
  improvements?: DocumentImprovementStep[];
  improvedContent?: string;
}

export interface CodeIssueItem {
  file: string;
  lineHint: string;
  severity: 'critical' | 'warning' | 'suggestion';
  issue: string;
  fixSummary: string;
}

export interface CodeStepExplanation {
  stepNumber: number;
  file: string;
  title: string;
  oldBehavior: string;
  improvement: string;
  whyBetter: string;
}

export interface CodeFileAnalysis {
  path: string;
  language: string;
  oldCode: string;
  improvedCode: string;
  qualityBefore: number;
  qualityAfter: number;
  summary: string;
}

export interface CodeReviewRecord {
  id: string;
  userId?: string;
  archiveName: string;
  archiveSize: number;
  createdAt: string;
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
}

export interface CitationItem {
  documentId: string;
  document: string;
  page?: number;
  excerpt?: string;
}

export interface ChatMessage {
  id: string;
  documentId: string;
  role: 'user' | 'assistant';
  content: string;
  citations: CitationItem[];
  createdAt: string;
}

export interface WritingDraft {
  id: string;
  userId?: string;
  title: string;
  content: string;
  fontMode: 'sans' | 'serif' | 'mono';
  updatedAt: string;
  linkedDocumentId?: string;
}

export interface UserProfile {
  fullName: string;
  email: string;
  writingFont: 'sans' | 'serif' | 'mono';
  writingWidth: 'narrow' | 'comfortable' | 'wide';
  writingTheme: 'dark' | 'paper';
}

export interface WorkspaceAnalytics {
  totals: {
    documents: number;
    readyDocuments: number;
    processingDocuments: number;
    failedDocuments: number;
    wordsProcessed: number;
    summariesGenerated: number;
    avgIntelligenceScore: number;
    avgWordCount: number;
    categoriesInUse: number;
  };
  timeline: { date: string; count: number }[];
  categories: { name: string; count: number }[];
  sentiments: { positive: number; neutral: number; negative: number };
  fileTypes: { type: string; count: number }[];
  topKeywords: { term: string; count: number }[];
  recentDocuments: DocumentRecord[];
}

export interface ComparisonResult {
  docAId: string;
  docBId: string;
  docATitle: string;
  docBTitle: string;
  similarityScore: number;
  commonKeywords: string[];
  onlyInA: string[];
  onlyInB: string[];
  similarities: string[];
  differences: string[];
  missingInformation: string[];
}
