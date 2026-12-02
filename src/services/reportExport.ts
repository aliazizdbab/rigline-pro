/**
 * RigLine Pro — Official Oilfield PDF & Multi-Sheet Excel Report Exporter
 *
 * - Official PDF Report: Prefers native Chromium vector `printToPDF` when running in Electron,
 *   and falls back to high-DPI offscreen HTML -> `html2canvas` -> `jsPDF` on Android / Web.
 * - Multi-Sheet Excel Workbook (.xlsx): 4 structured sheets via `reportTemplate.ts`.
 * - Cross-Platform File Saver: Electron Save Dialog, Android Cache + Native Share Sheet, Web Blob.
 */

import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import {
  buildExcelWorkbookBase64,
  buildOfficialReportHtml,
  buildOfficialReportPagesHtml,
  buildReportFileBaseName,
  sanitizeFileName,
  type OfficialReportParams,
  type ReportSignatures,
} from './reportTemplate';
import { getDesktopBridge, getRuntimePlatform, type RuntimePlatform } from './updater';

export {
  buildExcelWorkbookBase64,
  buildOfficialReportHtml,
  buildOfficialReportPagesHtml,
  buildReportFileBaseName,
  type OfficialReportParams,
  type ReportSignatures,
};

export interface SaveFileParams {
  fileName: string;
  mimeType: string;
  base64Data: string;
  dialogTitle?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
}

export interface SaveFileResult {
  saved: boolean;
  canceled?: boolean;
  filePath?: string;
  platform: RuntimePlatform;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const clean =
    base64.includes(',') && base64.startsWith('data:')
      ? base64.slice(base64.indexOf(',') + 1)
      : base64;
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function utf8ToBase64(text: string): string {
  const encoded = new TextEncoder().encode(text);
  return arrayBufferToBase64(encoded.buffer);
}

/**
 * Saves an exported PDF, Excel, or JSON file natively on Electron (Save Dialog),
 * Android Capacitor (Cache + Share Sheet for Save/WhatsApp/Email), or Web (Blob download).
 */
export async function saveExportedFile(params: SaveFileParams): Promise<SaveFileResult> {
  const platform = getRuntimePlatform();

  // 1. Windows Electron native Save Dialog
  const desktop = getDesktopBridge();
  if (platform === 'electron' && desktop) {
    const res = await desktop.saveFile({
      defaultPath: params.fileName,
      filters: params.filters ?? [{ name: 'All Files', extensions: ['*'] }],
      base64Data: params.base64Data,
    });
    return {
      saved: Boolean(res.saved),
      canceled: Boolean(res.canceled),
      filePath: res.filePath,
      platform,
    };
  }

  // 2. Android Capacitor: write to Cache + invoke native Share Sheet
  if (platform === 'android') {
    const relativePath = `exports/${sanitizeFileName(params.fileName)}`;
    await Filesystem.writeFile({
      path: relativePath,
      data: params.base64Data,
      directory: Directory.Cache,
      recursive: true,
    });
    const uriRes = await Filesystem.getUri({
      path: relativePath,
      directory: Directory.Cache,
    });
    await Share.share({
      title: params.dialogTitle || params.fileName,
      dialogTitle: params.dialogTitle || params.fileName,
      url: uriRes.uri,
      files: [uriRes.uri],
    });
    return {
      saved: true,
      filePath: uriRes.uri,
      platform,
    };
  }

  // 3. Web browser download fallback
  if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
    const bytes = base64ToUint8Array(params.base64Data);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: params.mimeType });
    const url = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = params.fileName;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 5_000);
    }
    return {
      saved: true,
      filePath: params.fileName,
      platform,
    };
  }

  return { saved: false, platform };
}

/**
 * Convenience helper for saving JSON backup files across Windows, Android, and Web.
 */
export async function saveJsonBackupFile(
  jsonText: string,
  fileName?: string,
): Promise<SaveFileResult> {
  const today = new Date().toISOString().slice(0, 10);
  const safeName = fileName || `RigLinePro_Backup_${today}.json`;
  return saveExportedFile({
    fileName: safeName,
    mimeType: 'application/json',
    base64Data: utf8ToBase64(jsonText),
    dialogTitle: safeName,
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
  });
}

export async function exportExcelWorkbook(
  params: OfficialReportParams,
): Promise<SaveFileResult> {
  const { base64Data, fileName } = buildExcelWorkbookBase64(params);
  return saveExportedFile({
    fileName,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    base64Data,
    dialogTitle: fileName,
    filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
  });
}

/**
 * Generates an official bilingual (EN LTR / AR RTL) A4 PDF report:
 * - On Electron: uses Chromium native vector `printToPDF` for selectable sharp text.
 * - On Android / Web: uses offscreen HTML -> `html2canvas` -> `jsPDF`.
 */
export async function exportOfficialPdfReport(
  params: OfficialReportParams,
): Promise<SaveFileResult> {
  const orientation = params.orientation ?? 'portrait';
  const fileName = `${buildReportFileBaseName(params.rig, params.reel)}.pdf`;

  const desktop = getDesktopBridge();
  if (desktop?.renderPdf) {
    try {
      const html = buildOfficialReportHtml(params);
      const rendered = await desktop.renderPdf({ html, orientation });
      if (rendered?.ok && rendered.base64Data) {
        return await saveExportedFile({
          fileName,
          mimeType: 'application/pdf',
          base64Data: rendered.base64Data,
          dialogTitle: fileName,
          filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
        });
      }
    } catch {
      // Fallback cleanly to html2canvas + jsPDF below
    }
  }

  if (typeof document === 'undefined') {
    throw new Error('PDF report export requires a browser DOM environment.');
  }

  const pagesHtml = buildOfficialReportPagesHtml(params);

  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-10000px';
  host.style.top = '0';
  host.style.zIndex = '-1';
  host.style.pointerEvents = 'none';
  host.style.background = '#FFFFFF';
  host.innerHTML = pagesHtml.join('');
  document.body.appendChild(host);

  try {
    if ('fonts' in document && document.fonts?.ready) {
      await document.fonts.ready.catch(() => {});
    }

    const pageNodes = Array.from(host.querySelectorAll<HTMLElement>('.rlp-pdf-page'));
    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();

    for (let i = 0; i < pageNodes.length; i++) {
      if (i > 0) pdf.addPage('a4', orientation);
      const canvas = await html2canvas(pageNodes[i], {
        scale: 2,
        useCORS: true,
        backgroundColor: '#FFFFFF',
        logging: false,
      });
      const imgData = canvas.toDataURL('image/png', 0.96);
      pdf.addImage(imgData, 'PNG', 0, 0, pageW, pageH, undefined, 'FAST');
    }

    const pdfArrayBuffer = pdf.output('arraybuffer');
    const base64Data = arrayBufferToBase64(pdfArrayBuffer);

    return await saveExportedFile({
      fileName,
      mimeType: 'application/pdf',
      base64Data,
      dialogTitle: fileName,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
  } finally {
    document.body.removeChild(host);
  }
}
