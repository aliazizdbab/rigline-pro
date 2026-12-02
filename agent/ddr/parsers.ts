/**
 * RigLine Pro DDR Ingestion — Multi-Format File Inspector & Chunked Extractor
 *
 * Supports:
 *  - PDF (text & table coordinate-sorted extraction via pdfjs-dist, plus scanned-page detection)
 *  - Excel (.xlsx, .xls, .xlsm) & CSV via SheetJS (xlsx)
 *  - Word (.docx) via mammoth (converting tables & paragraphs to compact Markdown)
 *  - Plain text / Markdown (.txt, .md, .log)
 *
 * Designed for 80+ Daily Drilling Reports (DDRs) without overflowing AI context windows.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';

const SUPPORTED_EXTENSIONS = new Set([
  '.pdf',
  '.xlsx',
  '.xls',
  '.xlsm',
  '.csv',
  '.docx',
  '.txt',
  '.md',
]);

export interface DdrFileInfo {
  fileId: string;
  fileName: string;
  filePath: string;
  ext: string;
  sizeBytes: number;
}

export interface DdrInspectResult {
  totalFiles: number;
  recommendedChunkSize: number;
  totalChunks: number;
  extensionsBreakdown: Record<string, number>;
  files: DdrFileInfo[];
}

export interface ExtractedDdrFile {
  fileId: string;
  fileName: string;
  filePath: string;
  ext: string;
  pageCount?: number;
  isScannedPdf?: boolean;
  scannedPages?: number[];
  truncated: boolean;
  content: string;
  error?: string;
}

export interface ExtractDdrChunkResult {
  offset: number;
  limit: number;
  totalFiles: number;
  hasMore: boolean;
  nextOffset: number | null;
  extracted: ExtractedDdrFile[];
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function collectFilesRecursive(targetPath: string, out: string[]): void {
  if (!fs.existsSync(targetPath)) return;
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    const ext = path.extname(targetPath).toLowerCase();
    if (SUPPORTED_EXTENSIONS.has(ext)) {
      out.push(path.resolve(targetPath));
    }
    return;
  }
  if (stat.isDirectory()) {
    const entries = fs.readdirSync(targetPath, { withFileTypes: true });
    const sorted = [...entries].sort((x, y) => naturalCompare(x.name, y.name));
    for (const entry of sorted) {
      if (entry.name.startsWith('~$') || entry.name.startsWith('.')) continue;
      collectFilesRecursive(path.join(targetPath, entry.name), out);
    }
  }
}

export function inspectDdrFiles(
  pathsOrFolders: string | string[],
  chunkSize = 10,
): DdrInspectResult {
  const inputs = Array.isArray(pathsOrFolders) ? pathsOrFolders : [pathsOrFolders];
  const collected: string[] = [];
  for (const p of inputs) {
    if (p && p.trim()) collectFilesRecursive(p.trim(), collected);
  }
  const uniquePaths = Array.from(new Set(collected)).sort((a, b) =>
    naturalCompare(path.basename(a), path.basename(b)),
  );

  const extensionsBreakdown: Record<string, number> = {};
  const files: DdrFileInfo[] = uniquePaths.map((filePath, idx) => {
    const ext = path.extname(filePath).toLowerCase();
    extensionsBreakdown[ext] = (extensionsBreakdown[ext] ?? 0) + 1;
    const stat = fs.statSync(filePath);
    return {
      fileId: `ddr_${String(idx + 1).padStart(3, '0')}`,
      fileName: path.basename(filePath),
      filePath,
      ext,
      sizeBytes: stat.size,
    };
  });

  const safeChunkSize = Math.max(1, Math.min(25, chunkSize));
  return {
    totalFiles: files.length,
    recommendedChunkSize: safeChunkSize,
    totalChunks: Math.ceil(files.length / safeChunkSize),
    extensionsBreakdown,
    files,
  };
}

// ─── PDF Extraction (Coordinate-Sorted Table Rows) ────────────────────────────

let pdfjsReady: Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')> | null = null;

async function getPdfJs() {
  if (!pdfjsReady) {
    pdfjsReady = (async () => {
      const mod = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const candidateWorkers = [
        path.join(path.dirname(process.argv[1] || process.cwd()), 'pdf.worker.mjs'),
        path.resolve(process.cwd(), 'dist-agent', 'pdf.worker.mjs'),
        path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.worker.mjs'),
      ];
      for (const w of candidateWorkers) {
        if (fs.existsSync(w)) {
          mod.GlobalWorkerOptions.workerSrc = pathToFileURL(w).href;
          break;
        }
      }
      return mod;
    })();
  }
  return pdfjsReady;
}

async function extractPdfFile(filePath: string): Promise<{
  text: string;
  pageCount: number;
  isScannedPdf: boolean;
  scannedPages: number[];
}> {
  const pdfjs = await getPdfJs();
  const rawBytes = new Uint8Array(fs.readFileSync(filePath));
  const loadingTask = pdfjs.getDocument({
    data: rawBytes,
    useWorkerFetch: false,
    verbosity: 0,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  const doc = await loadingTask.promise;

  const pageBlocks: string[] = [];
  const scannedPages: number[] = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();

    interface PositionedItem {
      str: string;
      x: number;
      y: number;
    }

    const items: PositionedItem[] = [];
    for (const rawItem of tc.items) {
      if (!('str' in rawItem) || !rawItem.str.trim()) continue;
      const tr = rawItem.transform as number[];
      items.push({
        str: rawItem.str.trim(),
        x: tr[4] ?? 0,
        y: tr[5] ?? 0,
      });
    }

    // Group items into horizontal rows within 3pt tolerance
    items.sort((a, b) => {
      if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
      return a.x - b.x;
    });

    const rows: PositionedItem[][] = [];
    for (const item of items) {
      const lastRow = rows[rows.length - 1];
      if (!lastRow || Math.abs(lastRow[0].y - item.y) > 3.5) {
        rows.push([item]);
      } else {
        lastRow.push(item);
      }
    }

    const lines = rows.map((row) => {
      row.sort((a, b) => a.x - b.x);
      // Join wide gaps with ' | ' to preserve table columns cleanly
      let line = '';
      let prevX = -1;
      for (const cell of row) {
        if (prevX >= 0) {
          line += cell.x - prevX > 22 ? ' | ' : ' ';
        }
        line += cell.str;
        prevX = cell.x + cell.str.length * 4.5;
      }
      return line;
    });

    const pageText = lines.join('\n').trim();
    if (pageText.length < 40) {
      scannedPages.push(p);
      pageBlocks.push(
        `[Page ${p} — SCANNED/IMAGE-ONLY (${pageText.length} chars). Inspect original PDF page with Vision if OCR needed.]\n${pageText}`,
      );
    } else {
      pageBlocks.push(`[Page ${p}]\n${pageText}`);
    }
  }

  if (typeof (doc as unknown as { destroy?: () => Promise<void> }).destroy === 'function') {
    await (doc as unknown as { destroy: () => Promise<void> }).destroy();
  }

  return {
    text: pageBlocks.join('\n\n'),
    pageCount: doc.numPages,
    isScannedPdf: scannedPages.length > 0 && scannedPages.length === doc.numPages,
    scannedPages,
  };
}

// ─── Excel / CSV Extraction ───────────────────────────────────────────────────

function extractSpreadsheetFile(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  const parts: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<Array<string | number | boolean | Date | null>>(ws, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    const nonEmptyRows = rows
      .map((row) =>
        row.map((cell) => {
          if (cell instanceof Date) return cell.toISOString().slice(0, 16);
          return String(cell ?? '').replace(/[\r\n]+/g, ' ').trim();
        }),
      )
      .filter((row) => row.some((c) => c.length > 0));

    if (nonEmptyRows.length === 0) continue;

    // Trim trailing empty cells per row
    const lines = nonEmptyRows.map((row) => {
      let lastIdx = row.length - 1;
      while (lastIdx >= 0 && row[lastIdx] === '') lastIdx--;
      return row.slice(0, lastIdx + 1).join(' | ');
    });

    parts.push(`[Sheet: ${sheetName}]\n${lines.join('\n')}`);
  }

  return parts.join('\n\n');
}

// ─── Word (.docx) Extraction ──────────────────────────────────────────────────

function htmlToCompactMarkdown(html: string): string {
  return html
    .replace(/<tr[^>]*>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<\/(p|h[1-6]|li|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extractDocxFile(filePath: string): Promise<string> {
  const res = await mammoth.convertToHtml({ path: filePath });
  return htmlToCompactMarkdown(res.value);
}

// ─── Chunked Extraction Entrypoint ────────────────────────────────────────────

export async function extractDdrChunk(options: {
  pathsOrFolders: string | string[];
  offset?: number;
  limit?: number;
  maxCharsPerFile?: number;
}): Promise<ExtractDdrChunkResult> {
  const manifest = inspectDdrFiles(options.pathsOrFolders, options.limit ?? 10);
  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.max(1, Math.min(20, options.limit ?? 10));
  const maxChars = Math.max(2_000, Math.min(60_000, options.maxCharsPerFile ?? 18_000));

  const slice = manifest.files.slice(offset, offset + limit);
  const extracted: ExtractedDdrFile[] = [];

  for (const info of slice) {
    try {
      let content = '';
      let pageCount: number | undefined;
      let isScannedPdf: boolean | undefined;
      let scannedPages: number[] | undefined;

      if (info.ext === '.pdf') {
        const pdfRes = await extractPdfFile(info.filePath);
        content = pdfRes.text;
        pageCount = pdfRes.pageCount;
        isScannedPdf = pdfRes.isScannedPdf;
        scannedPages = pdfRes.scannedPages;
      } else if (info.ext === '.xlsx' || info.ext === '.xls' || info.ext === '.xlsm' || info.ext === '.csv') {
        content = extractSpreadsheetFile(info.filePath);
      } else if (info.ext === '.docx') {
        content = await extractDocxFile(info.filePath);
      } else {
        content = fs.readFileSync(info.filePath, 'utf8');
      }

      const truncated = content.length > maxChars;
      const finalContent = truncated
        ? `${content.slice(0, maxChars)}\n... [TRUNCATED ${content.length - maxChars} chars]`
        : content;

      extracted.push({
        fileId: info.fileId,
        fileName: info.fileName,
        filePath: info.filePath,
        ext: info.ext,
        pageCount,
        isScannedPdf,
        scannedPages,
        truncated,
        content: finalContent,
      });
    } catch (err) {
      extracted.push({
        fileId: info.fileId,
        fileName: info.fileName,
        filePath: info.filePath,
        ext: info.ext,
        truncated: false,
        content: '',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const nextIdx = offset + slice.length;
  return {
    offset,
    limit,
    totalFiles: manifest.totalFiles,
    hasMore: nextIdx < manifest.totalFiles,
    nextOffset: nextIdx < manifest.totalFiles ? nextIdx : null,
    extracted,
  };
}
