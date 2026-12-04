/**
 * RigLine Pro — Cross-Platform Browser / Electron / Android Report File Reader
 *
 * Reads PDF (coordinate-sorted text + scanned-page Canvas PNG fallback for Vision AI),
 * Excel/CSV (xlsx), Word (.docx via mammoth), Images (JPG/PNG/WEBP), and plain text.
 */

import * as XLSX from 'xlsx';
import mammoth from 'mammoth';

export interface ReportFilePayload {
  fileName: string;
  ext: string;
  sizeBytes: number;
  textContent: string;
  /** Optional base64 image data URLs (without prefix) + mimeType for Vision AI */
  images: Array<{ mimeType: string; base64: string }>;
  isScannedPdf?: boolean;
  sheetRows?: Array<{ sheetName: string; rows: Array<Array<string | number | boolean | null>> }>;
  error?: string;
}

const MAX_TEXT_CHARS = 32_000;
const MAX_VISION_PAGES = 4;

function getExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

async function readImageFile(file: File): Promise<{ mimeType: string; base64: string }> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return {
    mimeType: file.type || 'image/jpeg',
    base64: btoa(binary),
  };
}

async function readPdfFile(file: File): Promise<{
  textContent: string;
  images: Array<{ mimeType: string; base64: string }>;
  isScannedPdf: boolean;
}> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined' && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/legacy/build/pdf.worker.mjs',
      import.meta.url,
    ).href;
  }

  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({
    data: rawBytes,
    useWorkerFetch: false,
    verbosity: 0,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  const doc = await loadingTask.promise;

  const pageBlocks: string[] = [];
  const scannedPages: number[] = [];
  const images: Array<{ mimeType: string; base64: string }> = [];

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
      items.push({ str: rawItem.str.trim(), x: tr[4] ?? 0, y: tr[5] ?? 0 });
    }

    items.sort((a, b) => (Math.abs(a.y - b.y) > 3.5 ? b.y - a.y : a.x - b.x));
    const rows: PositionedItem[][] = [];
    for (const item of items) {
      const last = rows[rows.length - 1];
      if (!last || Math.abs(last[0].y - item.y) > 3.5) {
        rows.push([item]);
      } else {
        last.push(item);
      }
    }

    const lines = rows.map((row) => {
      row.sort((a, b) => a.x - b.x);
      let line = '';
      let prevX = -1;
      for (const cell of row) {
        if (prevX >= 0) line += cell.x - prevX > 22 ? ' | ' : ' ';
        line += cell.str;
        prevX = cell.x + cell.str.length * 4.5;
      }
      return line;
    });

    const pageText = lines.join('\n').trim();
    if (pageText.length < 40) {
      scannedPages.push(p);
      pageBlocks.push(`[Page ${p} — SCANNED/IMAGE]`);
      if (typeof document !== 'undefined' && images.length < MAX_VISION_PAGES) {
        try {
          const viewport = page.getViewport({ scale: 1.5 });
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          const ctx = canvas.getContext('2d');
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport, canvas }).promise;
            const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
            const commaIdx = dataUrl.indexOf(',');
            if (commaIdx > 0) {
              images.push({ mimeType: 'image/jpeg', base64: dataUrl.slice(commaIdx + 1) });
            }
          }
        } catch {
          // ignore canvas render failure
        }
      }
    } else {
      pageBlocks.push(`[Page ${p}]\n${pageText}`);
    }
  }

  if (typeof (doc as unknown as { destroy?: () => Promise<void> }).destroy === 'function') {
    await (doc as unknown as { destroy: () => Promise<void> }).destroy();
  }

  return {
    textContent: pageBlocks.join('\n\n').slice(0, MAX_TEXT_CHARS),
    images,
    isScannedPdf: scannedPages.length > 0 && scannedPages.length === doc.numPages,
  };
}

function readSpreadsheetBuffer(buf: ArrayBuffer): {
  textContent: string;
  sheetRows: Array<{ sheetName: string; rows: Array<Array<string | number | boolean | null>> }>;
} {
  const wb = XLSX.read(buf, { type: 'array' });
  const sections: string[] = [];
  const sheetRows: Array<{
    sheetName: string;
    rows: Array<Array<string | number | boolean | null>>;
  }> = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<Array<string | number | boolean | null>>(ws, {
      header: 1,
      defval: null,
    });
    sheetRows.push({ sheetName, rows });

    const csv = XLSX.utils.sheet_to_csv(ws, { blankrows: false });
    const nonEmpty = csv
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.replace(/,/g, '').length > 0);
    if (nonEmpty.length > 0) {
      sections.push(`### Sheet: ${sheetName}\n${nonEmpty.join('\n')}`);
    }
  }

  return {
    textContent: sections.join('\n\n').slice(0, MAX_TEXT_CHARS),
    sheetRows,
  };
}

export async function readReportFile(file: File): Promise<ReportFilePayload> {
  const ext = getExt(file.name);
  try {
    if (ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.webp') {
      const img = await readImageFile(file);
      return {
        fileName: file.name,
        ext,
        sizeBytes: file.size,
        textContent: `[Image Report: ${file.name}]`,
        images: [img],
      };
    }

    if (ext === '.pdf') {
      const pdf = await readPdfFile(file);
      return {
        fileName: file.name,
        ext,
        sizeBytes: file.size,
        textContent: pdf.textContent,
        images: pdf.images,
        isScannedPdf: pdf.isScannedPdf,
      };
    }

    if (ext === '.xlsx' || ext === '.xls' || ext === '.xlsm' || ext === '.csv') {
      const buf = await file.arrayBuffer();
      const parsed = readSpreadsheetBuffer(buf);
      return {
        fileName: file.name,
        ext,
        sizeBytes: file.size,
        textContent: parsed.textContent,
        images: [],
        sheetRows: parsed.sheetRows,
      };
    }

    if (ext === '.docx') {
      const buf = await file.arrayBuffer();
      const res = await mammoth.extractRawText({ arrayBuffer: buf });
      return {
        fileName: file.name,
        ext,
        sizeBytes: file.size,
        textContent: (res.value || '').trim().slice(0, MAX_TEXT_CHARS),
        images: [],
      };
    }

    const text = await file.text();
    return {
      fileName: file.name,
      ext: ext || '.txt',
      sizeBytes: file.size,
      textContent: text.trim().slice(0, MAX_TEXT_CHARS),
      images: [],
    };
  } catch (err) {
    return {
      fileName: file.name,
      ext,
      sizeBytes: file.size,
      textContent: '',
      images: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function createTextReportPayload(rawText: string, label = 'Pasted Report'): ReportFilePayload {
  return {
    fileName: label,
    ext: '.txt',
    sizeBytes: rawText.length,
    textContent: rawText.trim().slice(0, MAX_TEXT_CHARS),
    images: [],
  };
}
