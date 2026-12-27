import JSZip from 'jszip';
import { extractText } from 'unpdf';
import {
  SUPPORTED_CODE_EXTENSIONS,
  type DocumentSection,
  type DocType,
  type ExcelCellRecord,
  type ExcelSheetRecord,
} from '../src/types.ts';
import {
  assessPdfExtractionQuality,
  cleanStructuredText,
  extractWithLayoutOcr,
} from './ocrService.ts';
import { splitIntoSections } from './textMetrics.ts';

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const IMAGE_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

function findZipHeaderOffset(buffer: Buffer): number {
  const limit = Math.min(buffer.length, 4096);
  for (let i = 0; i <= limit - 4; i += 1) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      ((buffer[i + 2] === 0x03 && buffer[i + 3] === 0x04) ||
        (buffer[i + 2] === 0x05 && buffer[i + 3] === 0x06))
    ) {
      return i;
    }
  }
  return -1;
}

function hasZipSignature(buffer: Buffer): boolean {
  return findZipHeaderOffset(buffer) >= 0;
}

function hasZipEocdSignature(buffer: Buffer): boolean {
  const start = Math.max(0, buffer.length - 65560);
  for (let i = buffer.length - 22; i >= start; i -= 1) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      return true;
    }
  }
  return false;
}

function detectBinarySignature(
  buffer: Buffer,
): 'pdf' | 'png' | 'jpg' | 'webp' | 'ole2' | 'rar' | '7z' | 'gzip' | null {
  if (buffer.length < 4) return null;
  const headAscii = buffer.subarray(0, 16).toString('ascii');
  if (headAscii.includes('%PDF-')) return 'pdf';
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'png';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  ) {
    return 'ole2';
  }
  if (headAscii.startsWith('Rar!')) return 'rar';
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x37 &&
    buffer[1] === 0x7a &&
    buffer[2] === 0xbc &&
    buffer[3] === 0xaf &&
    buffer[4] === 0x27 &&
    buffer[5] === 0x1c
  ) {
    return '7z';
  }
  if (buffer[0] === 0x1f && buffer[1] === 0x8b) return 'gzip';
  return null;
}

function isLikelyPlainText(buffer: Buffer): boolean {
  const sampleLen = Math.min(buffer.length, 8192);
  if (sampleLen === 0) return false;
  let printable = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = buffer[i];
    if (b === 0x00) return false;
    if (b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e) || b >= 0x80) {
      printable += 1;
    }
  }
  return printable / sampleLen >= 0.85;
}

async function loadZipSafely(buffer: Buffer, formatLabel: string): Promise<JSZip> {
  if (!buffer || buffer.length === 0) {
    throw new Error(`The uploaded ${formatLabel} file is empty (0 bytes).`);
  }
  const offset = findZipHeaderOffset(buffer);
  const target = offset > 0 ? buffer.subarray(offset) : buffer;

  if (offset < 0 || !hasZipEocdSignature(target)) {
    throw new Error(
      `This ${formatLabel} file is missing a valid ZIP archive directory (it may be corrupted, truncated, or saved in an unsupported format). Please re-save as a standard ${formatLabel} or .pdf and try again.`,
    );
  }

  try {
    return await JSZip.loadAsync(target);
  } catch (err) {
    const raw = err instanceof Error ? err.message : '';
    if (
      /central directory|is this a zip|corrupted zip|end of data/i.test(raw)
    ) {
      throw new Error(
        `This ${formatLabel} file appears corrupted, incomplete, or not a valid ZIP-based archive. Please open it locally and re-save as ${formatLabel} or .pdf.`,
      );
    }
    throw new Error(raw || `Could not open this ${formatLabel} archive.`);
  }
}

function extractRtfText(raw: string): string {
  // Strip metadata/non-body groups before extracting body text
  let cleaned = raw
    .replace(/\{\\\*\\[^}]*\}/g, ' ')
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer|fldinst)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/gi, ' ')
    .replace(/\\par\b|\\line\b/gi, '\n')
    .replace(/\\tab\b/gi, '  ')
    .replace(/\\'([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, num) => {
      const code = Number(num);
      return String.fromCharCode(code < 0 ? code + 65536 : code);
    })
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '');
  cleaned = cleanStructuredText(cleaned);
  return cleaned;
}

function extractDelimitedSpreadsheet(
  rawText: string,
  sheetLabel = 'Sheet 1',
): { text: string; sections: DocumentSection[]; excelSheets: ExcelSheetRecord[] } {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) {
    return { text: '', sections: [], excelSheets: [] };
  }

  const first = lines[0];
  const delimiter =
    (first.match(/\t/g)?.length || 0) >= (first.match(/,/g)?.length || 0) &&
    first.includes('\t')
      ? '\t'
      : (first.match(/;/g)?.length || 0) > (first.match(/,/g)?.length || 0)
        ? ';'
        : ',';

  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const parsedRows = lines.slice(0, 120).map(parseLine).filter((r) => r.some(Boolean));
  if (parsedRows.length === 0) {
    return { text: '', sections: [], excelSheets: [] };
  }

  const colCount = Math.min(12, Math.max(...parsedRows.map((r) => r.length)));
  const formatRow = (r: string[]) =>
    `| ${Array.from({ length: colCount }, (_, idx) => (r[idx] || '').replace(/\|/g, '/')).join(' | ')} |`;

  const tableLines = [
    formatRow(parsedRows[0]),
    `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`,
    ...parsedRows.slice(1).map(formatRow),
  ];

  const structuredRows: ExcelCellRecord[][] = parsedRows.slice(0, 40).map((r, rIdx) =>
    r.slice(0, 12).map((val, cIdx) => {
      const ref = `${String.fromCharCode(65 + cIdx)}${rIdx + 1}`;
      const isFormula = val.startsWith('=');
      const isNumeric = isFormula || (val !== '' && !Number.isNaN(Number(val.replace(/,/g, ''))));
      return {
        ref,
        row: rIdx,
        col: cIdx,
        rawValue: val.slice(0, 600),
        formula: isFormula ? val.slice(0, 200) : '',
        isNumeric,
      };
    }),
  );

  const text = `## Sheet: ${sheetLabel}\n\n${tableLines.join('\n')}`;
  return {
    text,
    sections: [{ page: 1, text }],
    excelSheets: [{ name: sheetLabel, rows: structuredRows }],
  };
}

function extractHtmlDocument(
  raw: string,
  preferTable: boolean,
): {
  text: string;
  sections: DocumentSection[];
  excelSheets: ExcelSheetRecord[];
} {
  if (preferTable && /<tr[\s>]/i.test(raw)) {
    const rowMatches = raw.match(/<tr[\s>][\s\S]*?<\/tr>/gi) || [];
    const parsedRows: string[][] = [];
    for (const rowHtml of rowMatches.slice(0, 120)) {
      const cells = rowHtml.match(/<t[dh][\s>][\s\S]*?<\/t[dh]>/gi) || [];
      const vals = cells.map((cell) =>
        decodeXmlEntities(cell.replace(/<[^>]+>/g, ' '))
          .replace(/\s+/g, ' ')
          .trim(),
      );
      if (vals.some(Boolean)) parsedRows.push(vals);
    }
    if (parsedRows.length > 0) {
      const colCount = Math.min(12, Math.max(...parsedRows.map((r) => r.length)));
      const formatRow = (r: string[]) =>
        `| ${Array.from({ length: colCount }, (_, idx) => (r[idx] || '').replace(/\|/g, '/')).join(' | ')} |`;
      const mdTable = [
        formatRow(parsedRows[0]),
        `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`,
        ...parsedRows.slice(1).map(formatRow),
      ].join('\n');
      const text = `## Sheet: Table 1\n\n${mdTable}`;
      const structuredRows: ExcelCellRecord[][] = parsedRows.slice(0, 40).map((r, rIdx) =>
        r.slice(0, 12).map((val, cIdx) => ({
          ref: `${String.fromCharCode(65 + cIdx)}${rIdx + 1}`,
          row: rIdx,
          col: cIdx,
          rawValue: val.slice(0, 600),
          formula: val.startsWith('=') ? val.slice(0, 200) : '',
          isNumeric: val !== '' && !Number.isNaN(Number(val.replace(/,/g, ''))),
        })),
      );
      return {
        text,
        sections: [{ page: 1, text }],
        excelSheets: [{ name: 'Table 1', rows: structuredRows }],
      };
    }
  }

  const stripped = raw
    .replace(/<script[\s>][\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s>][\s\S]*?<\/style>/gi, ' ')
    .replace(/<head[\s>][\s\S]*?<\/head>/gi, ' ')
    .replace(/<(?:br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote)>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ');
  const text = cleanStructuredText(decodeXmlEntities(stripped));
  const sections = splitIntoSections(text).slice(0, 50);
  return { text, sections, excelSheets: [] };
}

function extractXmlFallback(
  raw: string,
  preferWorkbook: boolean,
): {
  text: string;
  sections: DocumentSection[];
  excelSheets: ExcelSheetRecord[];
  extractionMethod: string;
} {
  // Excel 2003 SpreadsheetML
  if (preferWorkbook || /<Workbook[\s>]|<Worksheet[\s>]/i.test(raw)) {
    const worksheets = raw.match(/<Worksheet[\s>][\s\S]*?<\/Worksheet>/gi) || [];
    const sections: DocumentSection[] = [];
    const excelSheets: ExcelSheetRecord[] = [];

    worksheets.slice(0, 10).forEach((ws, idx) => {
      const nameMatch = ws.match(/ss:Name="([^"]+)"|name="([^"]+)"/i);
      const sheetName = decodeXmlEntities(nameMatch?.[1] || nameMatch?.[2] || `Sheet ${idx + 1}`);
      const rowMatches = ws.match(/<Row[\s>][\s\S]*?<\/Row>/gi) || [];
      const rows: string[][] = [];
      for (const rXml of rowMatches.slice(0, 100)) {
        const cellMatches = rXml.match(/<Cell[\s>][\s\S]*?<\/Cell>/gi) || [];
        const vals = cellMatches.map((c) => {
          const dMatch = c.match(/<Data[^>]*>([\s\S]*?)<\/Data>/i);
          return dMatch ? decodeXmlEntities(dMatch[1].replace(/<[^>]+>/g, '')).trim() : '';
        });
        if (vals.some(Boolean)) rows.push(vals);
      }
      if (rows.length > 0) {
        const colCount = Math.min(12, Math.max(...rows.map((r) => r.length)));
        const formatRow = (r: string[]) =>
          `| ${Array.from({ length: colCount }, (_, cIdx) => (r[cIdx] || '').replace(/\|/g, '/')).join(' | ')} |`;
        const table = [
          formatRow(rows[0]),
          `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`,
          ...rows.slice(1).map(formatRow),
        ].join('\n');
        sections.push({ page: idx + 1, text: `## Sheet: ${sheetName}\n\n${table}` });
        excelSheets.push({
          name: sheetName,
          rows: rows.slice(0, 40).map((r, rIdx) =>
            r.slice(0, 12).map((val, cIdx) => ({
              ref: `${String.fromCharCode(65 + cIdx)}${rIdx + 1}`,
              row: rIdx,
              col: cIdx,
              rawValue: val.slice(0, 600),
              formula: '',
              isNumeric: val !== '' && !Number.isNaN(Number(val.replace(/,/g, ''))),
            })),
          ),
        });
      }
    });

    const text = sections.map((s) => s.text).join('\n\n').trim();
    if (text) {
      return {
        text,
        sections,
        excelSheets,
        extractionMethod: 'Spreadsheet XML Extractor',
      };
    }
  }

  // Word 2003 XML
  if (/<w:t[\s>]/i.test(raw)) {
    const pMatches = raw.match(/<w:p[\s>][\s\S]*?<\/w:p>/gi) || [];
    const blocks = pMatches
      .map((p) => extractWordParagraphMarkdown(p))
      .filter(Boolean);
    const text = cleanStructuredText(blocks.join('\n\n'));
    if (text) {
      return {
        text,
        sections: splitIntoSections(text).slice(0, 50),
        excelSheets: [],
        extractionMethod: 'Word XML Extractor',
      };
    }
  }

  const plain = cleanStructuredText(decodeXmlEntities(raw.replace(/<[^>]+>/g, ' ')));
  return {
    text: plain,
    sections: splitIntoSections(plain).slice(0, 50),
    excelSheets: [],
    extractionMethod: 'XML Text Extractor',
  };
}

function extractReadableTextFromOle2(buffer: Buffer): string {
  const rawLatin = buffer.toString('latin1');
  if (rawLatin.includes('EncryptedPackage')) {
    throw new Error(
      'This Office file is password-protected or encrypted. Please remove the password or save an unprotected .docx, .xlsx, or .pdf copy before uploading.',
    );
  }

  const oleNoise = /^(Root Entry|WordDocument|1Table|0Table|Data|CompObj|SummaryInformation|DocumentSummaryInformation|Workbook|PowerPoint Document|Current User|Pictures|ObjectPool|Times New Roman|Calibri|Cambria|Arial|Tahoma|Verdana|Symbol|Wingdings|Normal|Heading\s*\d|Default Paragraph Font|Hyperlink|Table Normal|No List)$/i;

  const chunks: string[] = [];

  // Extract UTF-16LE readable sequences (common in Word/Excel binary internals)
  const utf16 = buffer.toString('utf16le');
  const uMatches = utf16.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:!?'"()\-/%$&@+\n\r\t]{16,}/g) || [];
  for (const m of uMatches) {
    const trimmed = m.replace(/\s+/g, ' ').trim();
    if (trimmed.length >= 16 && /[A-Za-z]{3,}/.test(trimmed) && !oleNoise.test(trimmed)) {
      chunks.push(trimmed);
    }
  }

  // Also scan ASCII sequences if UTF-16LE had very little
  if (chunks.join(' ').length < 80) {
    const aMatches = rawLatin.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:!?'"()\-/%$&@+\r\n\t]{18,}/g) || [];
    for (const m of aMatches) {
      const trimmed = m.replace(/\s+/g, ' ').trim();
      const words = trimmed.split(/\s+/).filter((w) => /[A-Za-z]{2,}/.test(w));
      if (words.length >= 3 && !oleNoise.test(trimmed)) {
        chunks.push(trimmed);
      }
    }
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const c of chunks) {
    const key = c.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(c);
    }
  }

  return cleanStructuredText(deduped.join('\n\n'));
}

async function tryNonZipDocumentFallback(
  buffer: Buffer,
  fileType: string,
): Promise<{
  text: string;
  sections: DocumentSection[];
  pageCount: number;
  extractionMethod: string;
  excelSheets: ExcelSheetRecord[];
}> {
  const sig = detectBinarySignature(buffer);

  if (sig === 'pdf') {
    return extractDocumentContent(buffer, 'pdf');
  }
  if (sig === 'png' || sig === 'jpg' || sig === 'webp') {
    return extractDocumentContent(buffer, sig);
  }
  if (sig === 'rar' || sig === '7z' || sig === 'gzip') {
    throw new Error(
      `This file uses ${sig.toUpperCase()} compression rather than standard .zip / Office OpenXML. Please extract it or save as .zip, .docx, .xlsx, or .pdf.`,
    );
  }
  if (sig === 'ole2') {
    const extracted = extractReadableTextFromOle2(buffer);
    if (extracted.trim().length >= 40) {
      const sections = splitIntoSections(extracted).slice(0, 50);
      return {
        text: extracted,
        sections,
        pageCount: sections.length,
        extractionMethod: 'Legacy Office Binary Extractor',
        excelSheets: [],
      };
    }
    throw new Error(
      `This appears to be a legacy binary Office (.doc/.xls/.ppt) or encrypted document without a modern ZIP structure. Please open it and Save As .docx, .xlsx, or .pdf, then upload again.`,
    );
  }

  if (isLikelyPlainText(buffer)) {
    const raw = buffer.toString('utf-8').replace(/^\uFEFF/, '');
    const head = raw.slice(0, 1200).trimStart().toLowerCase();

    if (head.startsWith('{\\rtf')) {
      const rtfText = extractRtfText(raw);
      if (rtfText) {
        const sections = splitIntoSections(rtfText).slice(0, 50);
        return {
          text: rtfText,
          sections,
          pageCount: sections.length,
          extractionMethod: 'RTF Document Extractor',
          excelSheets: [],
        };
      }
    }

    if (
      head.startsWith('<!doctype') ||
      head.startsWith('<html') ||
      head.startsWith('<table') ||
      head.includes('xmlns:w=') ||
      head.includes('mime-version:') ||
      /<html[\s>]/i.test(head)
    ) {
      const htmlRes = extractHtmlDocument(
        raw,
        fileType === 'xlsx' || fileType === 'xlsm' || fileType === 'xls' || fileType === 'csv',
      );
      if (htmlRes.text) {
        return {
          ...htmlRes,
          pageCount: Math.max(1, htmlRes.sections.length),
          extractionMethod: 'HTML Document Extractor',
        };
      }
    }

    if (head.startsWith('<?xml') || head.startsWith('<workbook') || head.startsWith('<w:worddocument')) {
      const xmlRes = extractXmlFallback(
        raw,
        fileType === 'xlsx' || fileType === 'xlsm' || fileType === 'xls',
      );
      if (xmlRes.text) {
        return {
          text: xmlRes.text,
          sections: xmlRes.sections,
          pageCount: Math.max(1, xmlRes.sections.length),
          extractionMethod: xmlRes.extractionMethod,
          excelSheets: xmlRes.excelSheets,
        };
      }
    }

    if (fileType === 'xlsx' || fileType === 'xlsm' || fileType === 'xls' || fileType === 'csv' || fileType === 'tsv') {
      const csvRes = extractDelimitedSpreadsheet(raw);
      if (csvRes.text) {
        return {
          text: csvRes.text,
          sections: csvRes.sections,
          pageCount: 1,
          extractionMethod: 'Delimited Spreadsheet Extractor',
          excelSheets: csvRes.excelSheets,
        };
      }
    }

    const plainText = cleanStructuredText(raw);
    if (plainText) {
      const sections = splitIntoSections(plainText).slice(0, 50);
      return {
        text: plainText,
        sections,
        pageCount: sections.length,
        extractionMethod: 'Plain Text Fallback Extractor',
        excelSheets: [],
      };
    }
  }

  throw new Error(
    `This .${fileType} file is not a valid ZIP-based Office document or readable text file. Please verify it opens properly and re-save as .docx, .xlsx, .pdf, or .txt.`,
  );
}

function colLettersToIndex(colLetters: string): number {
  let idx = 0;
  for (let i = 0; i < colLetters.length; i += 1) {
    idx = idx * 26 + (colLetters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function parseCellRef(ref: string, fallbackRow: number, fallbackCol: number): {
  row: number;
  col: number;
} {
  const m = ref.match(/^([A-Z]+)(\d+)$/i);
  if (!m) return { row: fallbackRow, col: fallbackCol };
  return {
    col: colLettersToIndex(m[1].toUpperCase()),
    row: Math.max(0, Number(m[2]) - 1),
  };
}

function extractWordParagraphMarkdown(pXml: string): string {
  const runs = pXml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) || [];
  const rawLine = runs
    .map((run) => decodeXmlEntities(run.replace(/<[^>]+>/g, '')))
    .join('')
    .trim();
  if (!rawLine) return '';

  const styleMatch = pXml.match(/<w:pStyle\s+[^>]*w:val="([^"]+)"/i);
  const style = (styleMatch?.[1] || '').toLowerCase();
  const hasListNum = /<w:numPr[\s>]/i.test(pXml);

  if (style === 'title' || style === 'heading1' || style === 'heading 1') {
    return `# ${rawLine}`;
  }
  if (style === 'heading2' || style === 'heading 2' || style === 'subtitle') {
    return `## ${rawLine}`;
  }
  if (style === 'heading3' || style === 'heading 3' || style.startsWith('heading')) {
    return `### ${rawLine}`;
  }
  if (hasListNum) {
    return `- ${rawLine}`;
  }
  return rawLine;
}

function extractWordTablesMarkdown(xml: string): { xmlWithoutTables: string; tables: string[] } {
  const tables: string[] = [];
  const xmlWithoutTables = xml.replace(/<w:tbl[\s>][\s\S]*?<\/w:tbl>/g, (tblXml) => {
    const rowMatches = tblXml.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) || [];
    const mdRows: string[][] = [];
    for (const rowXml of rowMatches) {
      const cellMatches = rowXml.match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) || [];
      const rowCells = cellMatches.map((tcXml) => {
        const tRuns = tcXml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) || [];
        return tRuns
          .map((r) => decodeXmlEntities(r.replace(/<[^>]+>/g, '')))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
      });
      if (rowCells.some((c) => c.length > 0)) {
        mdRows.push(rowCells);
      }
    }

    if (mdRows.length === 0) return '';
    const colCount = Math.max(...mdRows.map((r) => r.length));
    const padRow = (r: string[]) =>
      `| ${Array.from({ length: colCount }, (_, i) => r[i] || '').join(' | ')} |`;

    const lines = [
      padRow(mdRows[0]),
      `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`,
    ];
    for (let i = 1; i < mdRows.length; i += 1) {
      lines.push(padRow(mdRows[i]));
    }
    const token = `__DOCUMIND_TABLE_${tables.length}__`;
    tables.push(lines.join('\n'));
    return `<w:p><w:r><w:t>${token}</w:t></w:r></w:p>`;
  });
  return { xmlWithoutTables, tables };
}

export async function extractDocumentContent(
  buffer: Buffer,
  fileType: DocType | string,
): Promise<{
  text: string;
  sections: DocumentSection[];
  pageCount: number;
  extractionMethod: string;
  excelSheets: ExcelSheetRecord[];
}> {
  const ext = String(fileType || 'txt').toLowerCase();

  if (ext === 'txt' || ext === 'md' || ext === 'draft') {
    const text = cleanStructuredText(buffer.toString('utf-8').replace(/^\uFEFF/, ''));
    const sections = splitIntoSections(text);
    return {
      text,
      sections: sections.slice(0, 50),
      pageCount: Math.max(1, sections.length),
      extractionMethod: 'Plain Text Reader',
      excelSheets: [],
    };
  }

  if (ext === 'rtf') {
    const text = extractRtfText(buffer.toString('utf-8'));
    if (!text) {
      throw new Error('No readable text was found inside this RTF document.');
    }
    const sections = splitIntoSections(text).slice(0, 50);
    return {
      text,
      sections,
      pageCount: Math.max(1, sections.length),
      extractionMethod: 'RTF Document Extractor',
      excelSheets: [],
    };
  }

  if (ext === 'html' || ext === 'htm') {
    const res = extractHtmlDocument(buffer.toString('utf-8'), false);
    if (!res.text) {
      throw new Error('No readable text was found inside this HTML file.');
    }
    return {
      ...res,
      pageCount: Math.max(1, res.sections.length),
      extractionMethod: 'HTML Document Extractor',
    };
  }

  if (ext === 'csv' || ext === 'tsv') {
    const csvRes = extractDelimitedSpreadsheet(buffer.toString('utf-8'), 'Sheet 1');
    if (!csvRes.text) {
      throw new Error('No readable rows were found inside this CSV/TSV file.');
    }
    return {
      ...csvRes,
      pageCount: 1,
      extractionMethod: 'CSV Spreadsheet Parser',
    };
  }

  if (ext === 'doc' || ext === 'xls') {
    if (hasZipSignature(buffer)) {
      return extractDocumentContent(buffer, ext === 'doc' ? 'docx' : 'xlsx');
    }
    return tryNonZipDocumentFallback(buffer, ext);
  }

  if (ext in IMAGE_MIME_MAP) {
    const ocr = await extractWithLayoutOcr({
      buffer,
      mimeType: IMAGE_MIME_MAP[ext],
    });
    return { ...ocr, sections: ocr.sections.slice(0, 50), excelSheets: [] };
  }

  if (ext === 'docx' || ext === 'docm') {
    if (!hasZipSignature(buffer)) {
      return tryNonZipDocumentFallback(buffer, ext);
    }
    const zip = await loadZipSafely(buffer, `.${ext}`);
    const docXmlFile = zip.file('word/document.xml');
    if (!docXmlFile) {
      throw new Error('Could not find word/document.xml inside this Word archive.');
    }
    const rawXml = await docXmlFile.async('string');
    const { xmlWithoutTables, tables } = extractWordTablesMarkdown(rawXml);
    const blocks: string[] = [];
    const pMatches = xmlWithoutTables.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) || [];
    for (const p of pMatches) {
      const md = extractWordParagraphMarkdown(p);
      if (!md) continue;
      const tblMatch = md.match(/^__DOCUMIND_TABLE_(\d+)__$/);
      if (tblMatch) {
        const tbl = tables[Number(tblMatch[1])];
        if (tbl) blocks.push(tbl);
      } else {
        blocks.push(md);
      }
    }
    const text = cleanStructuredText(blocks.join('\n\n'));
    if (!text) {
      throw new Error('No readable paragraph text was found inside the Word document.');
    }
    const sections = splitIntoSections(text);
    return {
      text,
      sections: sections.slice(0, 50),
      pageCount: Math.max(1, sections.length),
      extractionMethod: 'Word OpenXML Parser',
      excelSheets: [],
    };
  }

  if (ext === 'xlsx' || ext === 'xlsm') {
    if (!hasZipSignature(buffer)) {
      return tryNonZipDocumentFallback(buffer, ext);
    }
    const zip = await loadZipSafely(buffer, `.${ext}`);
    const sharedStrings: string[] = [];
    const sharedFile = zip.file('xl/sharedStrings.xml');
    if (sharedFile) {
      const sXml = await sharedFile.async('string');
      const siMatches = sXml.match(/<si[\s>][\s\S]*?<\/si>/g) || [];
      for (const si of siMatches) {
        const tRuns = si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
        sharedStrings.push(
          tRuns.map((t) => decodeXmlEntities(t.replace(/<[^>]+>/g, ''))).join(''),
        );
      }
    }

    const sheetNames: string[] = [];
    const wbFile = zip.file('xl/workbook.xml');
    if (wbFile) {
      const wbXml = await wbFile.async('string');
      const sMatches = wbXml.match(/<sheet\s+[^>]*name="([^"]+)"/g) || [];
      for (const sm of sMatches) {
        const m = sm.match(/name="([^"]+)"/);
        if (m) sheetNames.push(decodeXmlEntities(m[1]));
      }
    }

    const sheetPaths = Object.keys(zip.files)
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = Number(a.match(/sheet(\d+)/i)?.[1] || 0);
        const nb = Number(b.match(/sheet(\d+)/i)?.[1] || 0);
        return na - nb;
      });

    if (sheetPaths.length === 0) {
      throw new Error('No worksheets were found inside this Excel workbook.');
    }

    const sections: DocumentSection[] = [];
    const excelSheets: ExcelSheetRecord[] = [];

    for (let i = 0; i < Math.min(sheetPaths.length, 10); i += 1) {
      const xml = await zip.file(sheetPaths[i])!.async('string');
      const rowCellsList: string[][] = [];
      const structuredRows: ExcelCellRecord[][] = [];
      const rowMatches = xml.match(/<row[\s>][\s\S]*?<\/row>/g) || [];

      for (let rIdx = 0; rIdx < rowMatches.length; rIdx += 1) {
        const row = rowMatches[rIdx];
        const cellMatches = row.match(/<c[\s>][\s\S]*?<\/c>/g) || [];
        const vals: string[] = [];
        const rowCells: ExcelCellRecord[] = [];

        for (let cIdx = 0; cIdx < cellMatches.length; cIdx += 1) {
          const cell = cellMatches[cIdx];
          const refMatch = cell.match(/\br="([^"]+)"/);
          const cellRef = refMatch?.[1] || `${String.fromCharCode(65 + cIdx)}${rIdx + 1}`;
          const pos = parseCellRef(cellRef, rIdx, cIdx);
          const isShared = /\bt="s"/.test(cell);
          const isInline = /\bt="inlineStr"/.test(cell);
          const isFormulaStr = /\bt="str"/.test(cell);
          const fMatch = cell.match(/<f[^>]*>([\s\S]*?)<\/f>/);
          const formula = fMatch ? `=${decodeXmlEntities(fMatch[1]).trim()}` : '';

          let rawValue = '';
          if (isInline) {
            const tMatch = cell.match(/<t[^>]*>([\s\S]*?)<\/t>/);
            if (tMatch) rawValue = decodeXmlEntities(tMatch[1]).trim();
          } else {
            const vMatch = cell.match(/<v>([\s\S]*?)<\/v>/);
            if (vMatch) {
              const raw = vMatch[1].trim();
              rawValue = isShared ? (sharedStrings[Number(raw)] || '').trim() : decodeXmlEntities(raw);
            }
          }

          const isNumeric =
            Boolean(formula) ||
            (!isShared && !isInline && !isFormulaStr && rawValue !== '' && !Number.isNaN(Number(rawValue)));

          if (rawValue || formula) {
            vals.push(formula && !rawValue ? formula : rawValue);
            if (rowCells.length < 12) {
              rowCells.push({
                ref: cellRef,
                row: pos.row,
                col: pos.col,
                rawValue: rawValue.slice(0, 600),
                formula: formula.slice(0, 200),
                isNumeric,
              });
            }
          }
        }

        const nonEmpty = vals.filter((v) => v.length > 0);
        if (nonEmpty.length > 0) {
          rowCellsList.push(nonEmpty);
          if (structuredRows.length < 40) {
            structuredRows.push(rowCells);
          }
        }
      }

      const label = sheetNames[i] || `Sheet ${i + 1}`;
      if (rowCellsList.length > 0) {
        const colCount = Math.max(...rowCellsList.map((r) => r.length));
        const formatRow = (r: string[]) =>
          `| ${Array.from({ length: colCount }, (_, idx) => (r[idx] || '').replace(/\|/g, '/')).join(' | ')} |`;
        const tableLines = [
          formatRow(rowCellsList[0]),
          `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`,
          ...rowCellsList.slice(1).map(formatRow),
        ];
        sections.push({
          page: i + 1,
          text: `## Sheet: ${label}\n\n${tableLines.join('\n')}`,
        });
        excelSheets.push({
          name: label,
          rows: structuredRows,
        });
      }
    }

    const text = sections.map((s) => s.text).join('\n\n').trim();
    if (!text) {
      throw new Error('No readable cell values were found inside this Excel workbook.');
    }
    return {
      text,
      sections: sections.slice(0, 50),
      pageCount: Math.max(1, sections.length),
      extractionMethod: 'Excel Cell & Formula Parser',
      excelSheets,
    };
  }

  if (ext === 'pptx' || ext === 'pptm') {
    if (!hasZipSignature(buffer)) {
      return tryNonZipDocumentFallback(buffer, ext);
    }
    const zip = await loadZipSafely(buffer, `.${ext}`);
    const slidePaths = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)/i)?.[1] || 0);
        const nb = Number(b.match(/slide(\d+)/i)?.[1] || 0);
        return na - nb;
      });

    if (slidePaths.length === 0) {
      throw new Error('No slides were found inside this PowerPoint presentation.');
    }

    const sections: DocumentSection[] = [];
    for (let i = 0; i < slidePaths.length; i += 1) {
      const slideNum = Number(slidePaths[i].match(/slide(\d+)/i)?.[1] || i + 1);
      const xml = await zip.file(slidePaths[i])!.async('string');
      const paras = xml.match(/<a:p[\s>][\s\S]*?<\/a:p>/g) || [];
      const lines: string[] = [];
      for (const p of paras) {
        const runs = p.match(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g) || [];
        const line = runs
          .map((r) => decodeXmlEntities(r.replace(/<[^>]+>/g, '')))
          .join('')
          .trim();
        if (line) lines.push(line);
      }
      if (lines.length === 0) {
        const directRuns = xml.match(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g) || [];
        for (const r of directRuns) {
          const val = decodeXmlEntities(r.replace(/<[^>]+>/g, '')).trim();
          if (val) lines.push(val);
        }
      }

      const noteFile = zip.file(`ppt/notesSlides/notesSlide${slideNum}.xml`);
      if (noteFile) {
        const nXml = await noteFile.async('string');
        const nRuns = nXml.match(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g) || [];
        const noteText = nRuns
          .map((r) => decodeXmlEntities(r.replace(/<[^>]+>/g, '')))
          .join(' ')
          .trim();
        if (noteText && !/^\d+$/.test(noteText)) {
          lines.push(`> Speaker Notes: ${noteText}`);
        }
      }

      if (lines.length > 0) {
        const heading = lines[0];
        const rest = lines.slice(1).map((l) => (l.startsWith('>') ? l : `- ${l}`));
        sections.push({
          page: slideNum,
          text: `## Slide ${slideNum}: ${heading}${rest.length ? `\n\n${rest.join('\n')}` : ''}`,
        });
      }
    }

    const text = sections.map((s) => s.text).join('\n\n').trim();
    if (!text) {
      throw new Error('No readable text was found inside this PowerPoint file.');
    }
    return {
      text,
      sections: sections.slice(0, 50),
      pageCount: Math.max(1, sections.length),
      extractionMethod: 'PowerPoint OpenXML Parser',
      excelSheets: [],
    };
  }

  if (ext === 'zip') {
    if (!hasZipSignature(buffer)) {
      return tryNonZipDocumentFallback(buffer, ext);
    }
    const zip = await loadZipSafely(buffer, '.zip');
    const entries = Object.values(zip.files).filter(
      (f) =>
        !f.dir &&
        !f.name.startsWith('__MACOSX/') &&
        !f.name.split('/').some((seg) => seg.startsWith('.')),
    );

    const supportedInnerDocs = new Set([
      'pdf', 'docx', 'docm', 'doc', 'xlsx', 'xlsm', 'xls', 'csv', 'tsv', 'pptx', 'pptm', 'rtf', 'html', 'htm', 'png', 'jpg', 'jpeg', 'webp',
    ]);
    const supportedInnerText = new Set(['txt', 'md', ...SUPPORTED_CODE_EXTENSIONS]);

    const sections: DocumentSection[] = [];
    let pageCounter = 1;

    for (const entry of entries.slice(0, 50)) {
      const innerExt = (entry.name.split('.').pop() || '').toLowerCase();
      if (!supportedInnerDocs.has(innerExt) && !supportedInnerText.has(innerExt)) continue;
      try {
        const innerBuf = await entry.async('nodebuffer');
        let innerText = '';
        if (supportedInnerDocs.has(innerExt)) {
          const res = await extractDocumentContent(innerBuf, innerExt);
          innerText = res.text;
        } else {
          innerText = cleanStructuredText(innerBuf.toString('utf-8'));
        }
        if (innerText) {
          sections.push({
            page: pageCounter,
            text: `## Archive Entry: ${entry.name}\n\n${innerText.slice(0, 5000)}`,
          });
          pageCounter += 1;
        }
      } catch {
        // skip unreadable inner file
      }
    }

    const text = sections.map((s) => s.text).join('\n\n').trim();
    if (!text) {
      throw new Error('No readable documents or text files were found inside this ZIP archive.');
    }
    return {
      text,
      sections: sections.slice(0, 50),
      pageCount: Math.max(1, sections.length),
      extractionMethod: 'ZIP Document Extractor',
      excelSheets: [],
    };
  }

  if (ext === 'pdf') {
    let unpdfPages: DocumentSection[] = [];
    let totalPages = 1;
    let rawText = '';

    try {
      const uint8 = new Uint8Array(buffer);
      const result = await extractText(uint8, { mergePages: false });
      const rawPages = Array.isArray(result.text)
        ? result.text
        : [String(result.text || '')];
      totalPages = result.totalPages || Math.max(1, rawPages.length);
      unpdfPages = rawPages
        .map((pageText, idx) => ({
          page: idx + 1,
          text: cleanStructuredText(String(pageText || '')),
        }))
        .filter((sec) => sec.text.length > 0);
      rawText = unpdfPages.map((s) => s.text).join('\n\n').trim();
    } catch {
      rawText = '';
    }

    const quality = assessPdfExtractionQuality(rawText, totalPages);
    if (!quality.ok) {
      const ocr = await extractWithLayoutOcr({
        buffer,
        mimeType: 'application/pdf',
      });
      return { ...ocr, sections: ocr.sections.slice(0, 50), excelSheets: [] };
    }

    return {
      text: rawText,
      sections: unpdfPages.slice(0, 50),
      pageCount: totalPages,
      extractionMethod: 'PDF Native Extractor',
      excelSheets: [],
    };
  }

  throw new Error(`Unsupported file type: ${ext}`);
}

const CODE_LANG_MAP: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TypeScript React',
  js: 'JavaScript',
  jsx: 'JavaScript React',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  py: 'Python',
  java: 'Java',
  go: 'Go',
  rs: 'Rust',
  cpp: 'C++',
  cc: 'C++',
  c: 'C',
  h: 'C/C++ Header',
  cs: 'C#',
  php: 'PHP',
  rb: 'Ruby',
  swift: 'Swift',
  kt: 'Kotlin',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  sql: 'SQL',
  sh: 'Shell',
  json: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
};

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '__pycache__',
  'venv', '.venv', 'target', 'coverage', '__MACOSX',
]);

const SKIP_FILES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb',
]);

export async function extractCodeFilesFromZip(
  buffer: Buffer,
): Promise<{ path: string; language: string; content: string }[]> {
  const sig = detectBinarySignature(buffer);
  if (sig === 'rar' || sig === '7z' || sig === 'gzip') {
    throw new Error(
      `This archive uses ${sig.toUpperCase()} compression rather than standard .zip. Please compress your source folder as a .zip file.`,
    );
  }
  const zip = await loadZipSafely(buffer, '.zip');
  const files: { path: string; language: string; content: string }[] = [];

  const candidates = Object.values(zip.files)
    .filter((entry) => {
      if (entry.dir) return false;
      const parts = entry.name.split('/');
      if (parts.some((p) => SKIP_DIRS.has(p) || p.startsWith('.'))) return false;
      const base = parts[parts.length - 1] || '';
      if (SKIP_FILES.has(base)) return false;
      const ext = (base.split('.').pop() || '').toLowerCase();
      return Boolean(CODE_LANG_MAP[ext]);
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  let totalChars = 0;
  for (const entry of candidates) {
    if (files.length >= 10 || totalChars >= 24000) break;
    const content = (await entry.async('string')).replace(/\r\n/g, '\n');
    if (!content.trim()) continue;
    const ext = (entry.name.split('.').pop() || '').toLowerCase();
    const clipped = content.slice(0, 6000);
    files.push({
      path: entry.name,
      language: CODE_LANG_MAP[ext] || ext.toUpperCase(),
      content: clipped,
    });
    totalChars += clipped.length;
  }

  if (files.length === 0) {
    throw new Error(
      `No supported source code files (${SUPPORTED_CODE_EXTENSIONS.map((e) => `.${e}`).join(', ')}) were found inside this ZIP archive.`,
    );
  }

  return files;
}

function buildStyledWordRuns(text: string): string {
  const segments = text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  if (segments.length === 0) {
    return `<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
  }
  return segments
    .map((seg) => {
      if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
        return `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(seg.slice(2, -2))}</w:t></w:r>`;
      }
      return `<w:r><w:t xml:space="preserve">${escapeXml(seg)}</w:t></w:r>`;
    })
    .join('');
}

export async function buildDocxBuffer(title: string, bodyText: string): Promise<Buffer> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`,
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
  );

  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:sz w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="34"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="200" w:after="80"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="28"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="140" w:after="60"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="24"/></w:rPr>
  </w:style>
</w:styles>`,
  );

  const rawLines = bodyText.split(/\r?\n/);
  const hasTopTitle = rawLines[0]?.trim().startsWith('# ');
  const linesToRender = hasTopTitle ? rawLines : [`# ${title}`, '', ...rawLines];

  const paragraphs = linesToRender.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || /^---+$/.test(trimmed)) {
      return '<w:p/>';
    }
    if (trimmed.startsWith('### ')) {
      return `<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr>${buildStyledWordRuns(trimmed.slice(4))}</w:p>`;
    }
    if (trimmed.startsWith('## ')) {
      return `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr>${buildStyledWordRuns(trimmed.slice(3))}</w:p>`;
    }
    if (trimmed.startsWith('# ')) {
      return `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${buildStyledWordRuns(trimmed.slice(2))}</w:p>`;
    }
    if (/^[-*•]\s+/.test(trimmed)) {
      const bulletText = `• ${trimmed.replace(/^[-*•]\s+/, '')}`;
      return `<w:p><w:pPr><w:ind w:left="360"/></w:pPr>${buildStyledWordRuns(bulletText)}</w:p>`;
    }
    if (/^\|.*\|$/.test(trimmed)) {
      if (/^\|[\s\-:|]+\|$/.test(trimmed)) return '<w:p/>';
      const cells = trimmed
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim())
        .join('  |  ');
      return `<w:p>${buildStyledWordRuns(cells)}</w:p>`;
    }
    return `<w:p>${buildStyledWordRuns(trimmed)}</w:p>`;
  });

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr/>
  </w:body>
</w:document>`,
  );

  return zip.generateAsync({ type: 'nodebuffer' });
}
