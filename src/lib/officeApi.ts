import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ADMIN_EMAIL,
  type CodeReviewRecord,
  type DocumentImprovementRecord,
  type DocumentMistakeRecord,
  type DocType,
  type ExcelSheetRecord,
  type ImprovementChangeItem,
  type ImprovementMode,
  type OfficeDocumentRecord,
  type OfficeUserProfile,
  type SystemLogRecord,
  type WritingDraft,
} from '../types';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now()}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function toTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'string') return Date.parse(val) || 0;
  if (typeof val === 'object' && val !== null && 'toMillis' in val) {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'object' && val !== null && 'seconds' in val) {
    return Number((val as { seconds: number }).seconds) * 1000;
  }
  return 0;
}

export function formatTimestamp(val: unknown): string {
  const ms = toTimestampMs(val);
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

async function getBearerHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    ...(extra || {}),
  };
}

export async function logSystemEvent(params: {
  action: string;
  stage: string;
  status: 'info' | 'success' | 'error';
  message: string;
  documentId?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const id = makeSafeId('log');
  const path = `systemLogs/${id}`;
  try {
    await setDoc(doc(db, 'systemLogs', id), {
      id,
      userId: user.uid,
      userEmail: (user.email || 'unknown@office').slice(0, 160),
      documentId: (params.documentId || '').slice(0, 128),
      action: params.action.slice(0, 80),
      stage: params.stage.slice(0, 80),
      status: params.status,
      message: params.message.slice(0, 1200),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Logging should not block main workflow
  }
}

export async function ensureOfficeUserProfile(user: User): Promise<OfficeUserProfile> {
  const userRef = doc(db, 'users', user.uid);
  const path = `users/${user.uid}`;
  const isDefaultAdmin =
    (user.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase() && user.emailVerified;

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (isDefaultAdmin) {
    const adminRef = doc(db, 'admins', user.uid);
    try {
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid: user.uid,
          email: (user.email || ADMIN_EMAIL).slice(0, 160),
          grantedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal if admin doc check fails
    }
  }

  if (!existingSnap.exists()) {
    const profilePayload = {
      uid: user.uid,
      email: (user.email || 'member@office.local').slice(0, 160),
      displayName: (
        user.displayName ||
        (user.email ? user.email.split('@')[0] : 'Executive Member')
      ).slice(0, 100),
      role: (isDefaultAdmin ? 'admin' : 'user') as 'admin' | 'user',
      status: 'active' as const,
      storageBytesUsed: 0,
      documentCount: 0,
      createdAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
    };
    try {
      await setDoc(userRef, profilePayload);
      return profilePayload;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  const data = existingSnap.data() as OfficeUserProfile;
  try {
    await updateDoc(userRef, {
      lastActiveAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return {
    ...data,
    role: isDefaultAdmin ? 'admin' : data.role,
  };
}

// ---------- SERVER EXTRACTION & AI CALLS ----------

export interface ExtractedFilePreview {
  fileName: string;
  title: string;
  format: DocType;
  sizeBytes: number;
  originalContent: string;
  sections: { page: number; text: string }[];
  pageCount: number;
  extractionMethod: string;
  excelSheets: ExcelSheetRecord[];
}

export async function extractDocumentPreviewOnServer(
  file: File,
): Promise<ExtractedFilePreview> {
  const headers = await getBearerHeaders();
  const form = new FormData();
  form.append('file', file);

  const res = await fetch('/api/office/extract', {
    method: 'POST',
    headers,
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Could not extract document.');
  }
  return data as ExtractedFilePreview;
}

export async function analyzeExtractedDocumentOnServer(params: {
  title: string;
  originalContent: string;
  excelSheets: ExcelSheetRecord[];
}): Promise<{
  summaryExecutive: string;
  mistakes: Omit<DocumentMistakeRecord, 'id' | 'userId' | 'documentId' | 'createdAt'>[];
}> {
  const headers = await getBearerHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/office/analyze-mistakes', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'AI analysis failed.');
  }
  return data;
}

export async function analyzeTextDocumentOnServer(params: {
  title: string;
  content: string;
}) {
  const headers = await getBearerHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/office/analyze-text', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Text analysis failed.');
  }
  return data as ExtractedFilePreview & {
    summaryExecutive: string;
    mistakes: Omit<DocumentMistakeRecord, 'id' | 'userId' | 'documentId' | 'createdAt'>[];
  };
}

export async function generateImprovementOnServer(params: {
  title: string;
  originalContent: string;
  mode: ImprovementMode;
  mistakes: {
    sentenceText: string;
    incorrectPhrase: string;
    category: string;
    suggestedCorrection: string;
  }[];
  excelSheets: ExcelSheetRecord[];
}) {
  const headers = await getBearerHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/office/improve', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Could not generate improvement.');
  }
  return data as {
    mode: ImprovementMode;
    summary: string;
    improvedContent: string;
    changes: ImprovementChangeItem[];
    vocabularySuggestions: { word: string; alternatives: string[]; context: string }[];
    structuralNotes: string[];
  };
}

export async function downloadImprovedDocument(params: {
  title: string;
  content: string;
  format: 'docx' | 'txt';
}): Promise<void> {
  const headers = await getBearerHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/office/export', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Export failed.');
  }
  const blob = await res.blob();
  const slug = params.title.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'document';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}_improved.${params.format}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ---------- FIRESTORE PERSISTENCE (PER-USER ISOLATION) ----------

export async function saveAnalyzedOfficeDocument(params: {
  preview: ExtractedFilePreview;
  summaryExecutive: string;
  mistakes: Omit<DocumentMistakeRecord, 'id' | 'userId' | 'documentId' | 'createdAt'>[];
}): Promise<OfficeDocumentRecord> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');

  const docId = makeSafeId('doc');
  const docPath = `documents/${docId}`;
  const docRecord = {
    id: docId,
    userId: user.uid,
    title: params.preview.title.slice(0, 200) || 'Corporate Document',
    fileName: params.preview.fileName.slice(0, 240),
    format: params.preview.format,
    sizeBytes: Math.max(0, Math.round(params.preview.sizeBytes)),
    status: 'ready' as const,
    extractionMethod: params.preview.extractionMethod.slice(0, 80) || 'Extractor',
    pageCount: Math.max(0, Math.min(500, params.preview.pageCount || 1)),
    originalContent: params.preview.originalContent.slice(0, 350000),
    sections: (params.preview.sections || []).slice(0, 50).map((s) => ({
      page: Number(s.page || 1),
      text: String(s.text || '').slice(0, 12000),
    })),
    excelSheets: (params.preview.excelSheets || []).slice(0, 10),
    summaryExecutive: params.summaryExecutive.slice(0, 4000),
    mistakeCount: params.mistakes.length,
    errorMessage: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'documents', docId), docRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }

  // Write mistake subcollection via batch
  if (params.mistakes.length > 0) {
    const batch = writeBatch(db);
    for (let i = 0; i < params.mistakes.length; i += 1) {
      const m = params.mistakes[i];
      const mistakeId = makeSafeId(`m${i}`);
      const mRef = doc(db, 'documents', docId, 'mistakes', mistakeId);
      batch.set(mRef, {
        id: mistakeId,
        userId: user.uid,
        documentId: docId,
        sentenceText: m.sentenceText.slice(0, 2000),
        incorrectPhrase: m.incorrectPhrase.slice(0, 400),
        category: m.category,
        severity: m.severity,
        explanation: m.explanation.slice(0, 1200),
        suggestedCorrection: m.suggestedCorrection.slice(0, 2000),
        blockIndex: Math.max(0, Math.min(5000, Number(m.blockIndex || 0))),
        sheetName: (m.sheetName || '').slice(0, 120),
        cellRef: (m.cellRef || '').slice(0, 32),
        createdAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `${docPath}/mistakes`);
    }
  }

  // Update user usage stats
  try {
    const userRef = doc(db, 'users', user.uid);
    const uSnap = await getDoc(userRef);
    if (uSnap.exists()) {
      const prev = uSnap.data() as OfficeUserProfile;
      await updateDoc(userRef, {
        storageBytesUsed: (prev.storageBytesUsed || 0) + docRecord.sizeBytes,
        documentCount: (prev.documentCount || 0) + 1,
        lastActiveAt: serverTimestamp(),
      });
    }
  } catch {
    // Usage stat update failure should not fail upload
  }

  await logSystemEvent({
    action: 'DOCUMENT_ANALYZED',
    stage: params.preview.extractionMethod,
    status: 'success',
    documentId: docId,
    message: `Analyzed "${docRecord.fileName}" (${params.mistakes.length} sentence-level findings).`,
  });

  return {
    ...docRecord,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function normalizeDocumentRecord(raw: Partial<OfficeDocumentRecord> & { id?: string }): OfficeDocumentRecord {
  return {
    id: String(raw.id || ''),
    userId: String(raw.userId || ''),
    title: String(raw.title || raw.fileName || 'Corporate Document'),
    fileName: String(raw.fileName || 'document.txt'),
    format: (raw.format || 'txt') as DocType,
    sizeBytes: Number(raw.sizeBytes || 0),
    status: (raw.status || 'ready') as OfficeDocumentRecord['status'],
    extractionMethod: String(raw.extractionMethod || 'Extractor'),
    pageCount: Number(raw.pageCount || 1),
    originalContent: String(raw.originalContent || ''),
    sections: Array.isArray(raw.sections) ? raw.sections : [],
    excelSheets: Array.isArray(raw.excelSheets) ? raw.excelSheets : [],
    summaryExecutive: String(raw.summaryExecutive || ''),
    mistakeCount: Number(raw.mistakeCount || 0),
    errorMessage: String(raw.errorMessage || ''),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function normalizeImprovementRecord(
  raw: Partial<DocumentImprovementRecord>,
  docId: string,
  mode: ImprovementMode,
): DocumentImprovementRecord {
  return {
    mode: (raw.mode || mode) as ImprovementMode,
    userId: String(raw.userId || ''),
    documentId: String(raw.documentId || docId),
    summary: String(raw.summary || ''),
    improvedContent: String(raw.improvedContent || ''),
    appliedContent: String(raw.appliedContent || raw.improvedContent || ''),
    changes: Array.isArray(raw.changes) ? raw.changes : [],
    vocabularySuggestions: Array.isArray(raw.vocabularySuggestions)
      ? raw.vocabularySuggestions
      : [],
    structuralNotes: Array.isArray(raw.structuralNotes) ? raw.structuralNotes : [],
    updatedAt: raw.updatedAt,
  };
}

export async function fetchUserDocuments(uid: string): Promise<OfficeDocumentRecord[]> {
  const path = 'documents';
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(250));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => normalizeDocumentRecord({ id: d.id, ...(d.data() as Partial<OfficeDocumentRecord>) }))
      .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchDocumentMistakes(
  docId: string,
): Promise<DocumentMistakeRecord[]> {
  const user = auth.currentUser;
  if (!user) return [];
  const path = `documents/${docId}/mistakes`;
  try {
    const q = query(collection(db, path), where('userId', '==', user.uid), limit(250));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const m = d.data() as Partial<DocumentMistakeRecord>;
        return {
          id: String(m.id || d.id),
          userId: String(m.userId || user.uid),
          documentId: String(m.documentId || docId),
          sentenceText: String(m.sentenceText || ''),
          incorrectPhrase: String(m.incorrectPhrase || ''),
          category: (m.category || 'Grammar') as DocumentMistakeRecord['category'],
          severity: (m.severity || 'medium') as DocumentMistakeRecord['severity'],
          explanation: String(m.explanation || ''),
          suggestedCorrection: String(m.suggestedCorrection || ''),
          blockIndex: Number(m.blockIndex || 0),
          sheetName: String(m.sheetName || ''),
          cellRef: String(m.cellRef || ''),
          createdAt: m.createdAt,
        };
      })
      .sort((a, b) => a.blockIndex - b.blockIndex);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchDocumentImprovement(
  docId: string,
  mode: ImprovementMode,
): Promise<DocumentImprovementRecord | null> {
  const path = `documents/${docId}/improvements/${mode}`;
  try {
    const snap = await getDoc(doc(db, 'documents', docId, 'improvements', mode));
    return snap.exists()
      ? normalizeImprovementRecord(snap.data() as Partial<DocumentImprovementRecord>, docId, mode)
      : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveDocumentImprovement(
  docId: string,
  record: Omit<DocumentImprovementRecord, 'updatedAt'>,
): Promise<DocumentImprovementRecord> {
  const path = `documents/${docId}/improvements/${record.mode}`;
  const payload = {
    mode: record.mode,
    userId: record.userId,
    documentId: docId,
    summary: String(record.summary || '').slice(0, 3000),
    improvedContent: String(record.improvedContent || '').slice(0, 350000),
    appliedContent: String(record.appliedContent || record.improvedContent || '').slice(0, 350000),
    changes: (Array.isArray(record.changes) ? record.changes : []).slice(0, 80),
    vocabularySuggestions: (Array.isArray(record.vocabularySuggestions)
      ? record.vocabularySuggestions
      : []
    ).slice(0, 25),
    structuralNotes: (Array.isArray(record.structuralNotes) ? record.structuralNotes : []).slice(
      0,
      20,
    ),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'documents', docId, 'improvements', record.mode), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
  return { ...payload, updatedAt: new Date().toISOString() };
}

export async function deleteOfficeDocument(docRecord: OfficeDocumentRecord): Promise<void> {
  const path = `documents/${docRecord.id}`;
  try {
    // Delete subcollections boundedly first
    const mistakesSnap = await getDocs(
      query(collection(db, `${path}/mistakes`), where('userId', '==', docRecord.userId), limit(100)),
    );
    const impSnap = await getDocs(
      query(collection(db, `${path}/improvements`), where('userId', '==', docRecord.userId), limit(10)),
    );
    const batch = writeBatch(db);
    mistakesSnap.docs.forEach((d) => batch.delete(d.ref));
    impSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'documents', docRecord.id));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------- BONUS ROOMS: WRITING STUDIO & CODE ANALYZER ----------

export async function fetchUserDrafts(uid: string): Promise<WritingDraft[]> {
  const path = 'drafts';
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const raw = d.data() as Partial<WritingDraft>;
        return {
          id: String(raw.id || d.id),
          userId: String(raw.userId || uid),
          title: String(raw.title || 'Untitled draft'),
          content: String(raw.content || ''),
          fontMode: (raw.fontMode || 'serif') as WritingDraft['fontMode'],
          linkedDocumentId: String(raw.linkedDocumentId || ''),
          updatedAt: raw.updatedAt ?? '',
        };
      })
      .sort((a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveUserDraft(params: {
  id?: string;
  title: string;
  content: string;
  fontMode: 'sans' | 'serif' | 'mono';
  linkedDocumentId?: string;
}): Promise<WritingDraft> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const id = params.id || makeSafeId('draft');
  const path = `drafts/${id}`;

  const payload = {
    id,
    userId: user.uid,
    title: (params.title || 'Untitled draft').slice(0, 200),
    content: (params.content || '').slice(0, 250000),
    fontMode: params.fontMode,
    linkedDocumentId: (params.linkedDocumentId || '').slice(0, 128),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'drafts', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
  return { ...payload, updatedAt: new Date().toISOString() };
}

export async function deleteUserDraft(draftId: string): Promise<void> {
  const path = `drafts/${draftId}`;
  try {
    await deleteDoc(doc(db, 'drafts', draftId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function polishDraftTextOnServer(
  content: string,
  mode: 'structure' | 'tighten' | 'outline' | 'actions',
): Promise<string> {
  const headers = await getBearerHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/write/polish', {
    method: 'POST',
    headers,
    body: JSON.stringify({ content, mode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not polish draft.');
  return String(data.content || '');
}

export async function fetchUserCodeReviews(uid: string): Promise<CodeReviewRecord[]> {
  const path = 'codeReviews';
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const raw = d.data() as Partial<CodeReviewRecord>;
        const bd = raw.breakdown || ({} as Partial<CodeReviewRecord['breakdown']>);
        return {
          id: String(raw.id || d.id),
          userId: String(raw.userId || uid),
          archiveName: String(raw.archiveName || 'archive.zip'),
          archiveSize: Number(raw.archiveSize || 0),
          overallScore: Number(raw.overallScore || 0),
          projectedScore: Number(raw.projectedScore || 0),
          breakdown: {
            correctness: Number(bd.correctness || 0),
            security: Number(bd.security || 0),
            performance: Number(bd.performance || 0),
            maintainability: Number(bd.maintainability || 0),
          },
          overview: String(raw.overview || ''),
          issues: Array.isArray(raw.issues) ? raw.issues : [],
          steps: Array.isArray(raw.steps) ? raw.steps : [],
          files: Array.isArray(raw.files) ? raw.files : [],
          createdAt: raw.createdAt ?? '',
        };
      })
      .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function uploadAndSaveCodeReview(file: File): Promise<CodeReviewRecord> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const headers = await getBearerHeaders();
  const form = new FormData();
  form.append('file', file);

  const res = await fetch('/api/code-reviews/analyze-zip', {
    method: 'POST',
    headers,
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Code archive analysis failed.');

  const id = makeSafeId('code');
  const payload = {
    id,
    userId: user.uid,
    archiveName: String(data.archiveName || file.name).slice(0, 200),
    archiveSize: Math.max(0, Number(data.archiveSize || file.size)),
    overallScore: Number(data.overallScore || 70),
    projectedScore: Number(data.projectedScore || 90),
    breakdown: data.breakdown || {
      correctness: 70,
      security: 70,
      performance: 70,
      maintainability: 70,
    },
    overview: String(data.overview || '').slice(0, 4000),
    issues: (Array.isArray(data.issues) ? data.issues : []).slice(0, 25),
    steps: (Array.isArray(data.steps) ? data.steps : []).slice(0, 25),
    files: (Array.isArray(data.files) ? data.files : []).slice(0, 12),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'codeReviews', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `codeReviews/${id}`);
  }

  return { ...payload, createdAt: new Date().toISOString() };
}

export async function deleteUserCodeReview(reviewId: string): Promise<void> {
  const path = `codeReviews/${reviewId}`;
  try {
    await deleteDoc(doc(db, 'codeReviews', reviewId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function downloadImprovedCodeZip(review: CodeReviewRecord): Promise<void> {
  const headers = await getBearerHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/code-reviews/download-zip', {
    method: 'POST',
    headers,
    body: JSON.stringify(review),
  });
  if (!res.ok) throw new Error('Could not export improved code ZIP.');
  const blob = await res.blob();
  const slug = review.archiveName.replace(/\.zip$/i, '').replace(/[^a-z0-9_-]+/gi, '_');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}_improved.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ---------- ADMIN SUITE QUERIES ----------

export async function fetchAdminDashboardData(): Promise<{
  users: OfficeUserProfile[];
  documents: OfficeDocumentRecord[];
  logs: SystemLogRecord[];
}> {
  let users: OfficeUserProfile[] = [];
  let documents: OfficeDocumentRecord[] = [];
  let logs: SystemLogRecord[] = [];

  try {
    const uSnap = await getDocs(query(collection(db, 'users'), limit(100)));
    users = uSnap.docs
      .map((d) => d.data() as OfficeUserProfile)
      .sort((a, b) => toTimestampMs(b.lastActiveAt) - toTimestampMs(a.lastActiveAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }

  try {
    const dSnap = await getDocs(query(collection(db, 'documents'), limit(250)));
    documents = dSnap.docs
      .map((d) => normalizeDocumentRecord({ id: d.id, ...(d.data() as Partial<OfficeDocumentRecord>) }))
      .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'documents');
  }

  try {
    const lSnap = await getDocs(query(collection(db, 'systemLogs'), limit(250)));
    logs = lSnap.docs
      .map((d) => d.data() as SystemLogRecord)
      .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'systemLogs');
  }

  return { users, documents, logs };
}

export async function adminToggleUserStatus(
  targetUser: OfficeUserProfile,
): Promise<OfficeUserProfile> {
  const nextStatus = targetUser.status === 'active' ? 'suspended' : 'active';
  const path = `users/${targetUser.uid}`;
  try {
    await updateDoc(doc(db, 'users', targetUser.uid), {
      status: nextStatus,
      lastActiveAt: serverTimestamp(),
    });
    return { ...targetUser, status: nextStatus };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
