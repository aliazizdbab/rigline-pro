/**
 * RigLine Pro — Official Oilfield PDF & Multi-Sheet Excel Report Exporter
 *
 * - Official PDF Report: High-DPI offscreen HTML print template -> html2canvas -> jsPDF
 *   supporting both English (LTR) and Arabic (RTL) with crisp, properly shaped Arabic glyphs,
 *   inline SVG analytical charts, smart pagination, page footers, and official rig sign-off block.
 * - Multi-Sheet Excel Workbook (.xlsx): 4 structured sheets (`Summary`, `Operations Log`,
 *   `Slip & Cut Log`, `Rig & Reel Specs`) respecting unit system (Imperial/Metric) & language.
 * - Cross-Platform File Saver: Electron Save Dialog, Android Cache + Native Share Sheet, Web Blob.
 */

import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import {
  checkCutLengthDrumLap,
  formatDiameter,
  formatLength,
  formatMudWeight,
  formatNumber,
  formatPipeWeight,
  formatTonMiles,
  formatTonMilesPerLength,
  formatWeight,
  fromCanonical,
  getSlipCutStatus,
  getUnitLabel,
  getWireRopeSpec,
} from '../engine';
import {
  formatDateOnly,
  formatTimestamp,
  getDirection,
  getOperationTypeLabel,
  getTourLabel,
  t,
} from '../i18n';
import type {
  Language,
  OperationEntry,
  Reel,
  Rig,
  SlipCutEvent,
  UnitSystem,
  Workspace,
} from '../types/domain';
import { getDesktopBridge, getRuntimePlatform, type RuntimePlatform } from './updater';

// ─── Public Types ─────────────────────────────────────────────────────────────

export interface ReportSignatures {
  driller?: string;
  toolpusher?: string;
  rigManager?: string;
  companyMan?: string;
}

export interface OfficialReportParams {
  workspace?: Workspace | null;
  rig: Rig;
  reel: Reel;
  operations: OperationEntry[];
  slipCuts: SlipCutEvent[];
  unitSystem: UnitSystem;
  language: Language;
  companyName?: string;
  companyLogoDataUrl?: string;
  dateFrom?: string;
  dateTo?: string;
  includeCharts?: boolean;
  includeOperations?: boolean;
  includeSlipCuts?: boolean;
  includeSignatures?: boolean;
  signatures?: ReportSignatures;
  orientation?: 'portrait' | 'landscape';
}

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

// ─── Helpers ──────────────────────────────────────────────────────────────────

function escapeHtml(raw: string | number | undefined | null): string {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeFileName(raw: string): string {
  return raw
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 96);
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
  const clean = base64.includes(',') && base64.startsWith('data:')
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

function filterAndSortByDate<T extends { reelId: string; timestamp: string }>(
  items: readonly T[],
  reelId: string,
  dateFrom?: string,
  dateTo?: string,
): T[] {
  const fromMs = dateFrom ? Date.parse(`${dateFrom}T00:00:00.000Z`) : null;
  const toMs = dateTo ? Date.parse(`${dateTo}T23:59:59.999Z`) : null;

  return items
    .filter((item) => {
      if (item.reelId !== reelId) return false;
      const ts = Date.parse(item.timestamp);
      if (fromMs !== null && Number.isFinite(fromMs) && ts < fromMs) return false;
      if (toMs !== null && Number.isFinite(toMs) && ts > toMs) return false;
      return true;
    })
    .sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
}

function buildReportFileBaseName(rig: Rig, reel: Reel): string {
  const today = new Date().toISOString().slice(0, 10);
  return sanitizeFileName(`RigLinePro_${rig.name}_${reel.serialNumber}_${today}`);
}

// ─── Cross-Platform File Save Helper ──────────────────────────────────────────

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

// ─── Multi-Sheet Excel Workbook Builder & Exporter ────────────────────────────

function autoSizeSheetColumns(rows: Array<Array<string | number>>): XLSX.ColInfo[] {
  const maxWidths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, idx) => {
      const len = String(cell ?? '').length;
      maxWidths[idx] = Math.max(maxWidths[idx] ?? 10, Math.min(len + 4, 44));
    });
  }
  return maxWidths.map((wch) => ({ wch }));
}

function makeSheet(rows: Array<Array<string | number>>, rtl: boolean): XLSX.WorkSheet {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = autoSizeSheetColumns(rows);
  if (rtl) {
    (ws as Record<string, unknown>)['!views'] = [{ rightToLeft: true }];
  }
  return ws;
}

/**
 * Builds the 4-sheet Excel workbook (`Summary`, `Operations Log`, `Slip & Cut Log`,
 * `Rig & Reel Specs`) and returns the XLSX file as a base64 string (pure, testable in Node).
 */
export function buildExcelWorkbookBase64(params: OfficialReportParams): {
  base64Data: string;
  fileName: string;
  sheetNames: string[];
} {
  const { rig, reel, unitSystem, language } = params;
  const rtl = getDirection(language) === 'rtl';
  const company = params.companyName || params.workspace?.companyName || '';
  const ops = filterAndSortByDate(params.operations, reel.id, params.dateFrom, params.dateTo);
  const slipCuts = filterAndSortByDate(params.slipCuts, reel.id, params.dateFrom, params.dateTo);
  const status = getSlipCutStatus(reel, rig.stringUpLengthFt);
  const ropeSpec = getWireRopeSpec(reel.ropeDiameterIn);
  const drumLap = checkCutLengthDrumLap({
    cutLengthFt: reel.program.cutLengthFt,
    drumDiameterIn: rig.drumDiameterIn,
    ropeDiameterIn: reel.ropeDiameterIn,
  });

  const tmLabel = getUnitLabel('tonMiles', unitSystem);
  const lenLabel = getUnitLabel('length', unitSystem);
  const mwLabel = getUnitLabel('mudWeight', unitSystem);
  const effLabel = getUnitLabel('tonMilesPerLength', unitSystem);
  const pipeWtLabel = getUnitLabel('pipeWeight', unitSystem);
  const wtLabel = getUnitLabel('weight', unitSystem);
  const diaLabel = getUnitLabel('diameter', unitSystem);

  const round = (val: number, decimals = 2) =>
    Number.isFinite(val) ? Number(val.toFixed(decimals)) : 0;

  // Sheet 1: Summary
  const summaryRows: Array<Array<string | number>> = [
    [t(language, 'reports.officialTitle')],
    [t(language, 'reports.officialSubtitle')],
    [],
    [t(language, 'team.companyName'), company || '—'],
    [t(language, 'rig.name'), rig.name],
    [t(language, 'rig.wellName'), rig.wellName],
    [t(language, 'reel.serialNumber'), reel.serialNumber],
    [t(language, 'reports.unitSystemLabel'), t(language, unitSystem === 'metric' ? 'common.metric' : 'common.imperial')],
    [t(language, 'reports.generatedOn'), formatTimestamp(new Date().toISOString(), language)],
    [],
    [t(language, 'reports.summarySection'), t(language, 'common.total'), t(language, 'common.target'), t(language, 'common.progress')],
    [
      `${t(language, 'dashboard.kpiTotalTonMiles')} (${tmLabel})`,
      round(fromCanonical(reel.totalTonMiles, 'tonMiles', unitSystem)),
      '—',
      '—',
    ],
    [
      `${t(language, 'dashboard.kpiSinceLastSlip')} (${tmLabel})`,
      round(fromCanonical(reel.tonMilesSinceLastSlip, 'tonMiles', unitSystem)),
      round(fromCanonical(reel.program.targetTonMilesPerSlip, 'tonMiles', unitSystem)),
      `${round(status.slipProgressPct, 1)}%`,
    ],
    [
      `${t(language, 'dashboard.kpiSinceLastCut')} (${tmLabel})`,
      round(fromCanonical(reel.tonMilesSinceLastCut, 'tonMiles', unitSystem)),
      round(fromCanonical(reel.program.targetTonMilesPerCut, 'tonMiles', unitSystem)),
      `${round(status.cutProgressPct, 1)}%`,
    ],
    [
      `${t(language, 'dashboard.kpiReelRemaining')} (${lenLabel})`,
      round(fromCanonical(reel.remainingLengthFt, 'length', unitSystem), 1),
      round(fromCanonical(reel.initialLengthFt, 'length', unitSystem), 1),
      `${reel.initialLengthFt > 0 ? round((reel.remainingLengthFt / reel.initialLengthFt) * 100, 1) : 0}%`,
    ],
    [
      `${t(language, 'dashboard.kpiUsableReserve')} (${lenLabel})`,
      round(fromCanonical(status.reserveAfterStringUpFt, 'length', unitSystem), 1),
      round(fromCanonical(reel.program.minReserveLengthFt, 'length', unitSystem), 1),
      `${status.estimatedCutsRemaining} ${t(language, 'dashboard.kpiEstimatedCuts')}`,
    ],
    [
      `${t(language, 'dashboard.kpiSlipsSinceCut')}`,
      reel.slipsSinceLastCut,
      reel.program.slipsBeforeCut,
      status.cutRequiredOnNextSlip ? t(language, 'common.due') : t(language, 'common.normal'),
    ],
    [
      `${t(language, 'slipCut.avgTmPerFt')} (${effLabel})`,
      round(fromCanonical(status.avgTonMilesPerFtCut, 'tonMilesPerLength', unitSystem)),
      round(fromCanonical(status.targetTonMilesPerFtCut, 'tonMilesPerLength', unitSystem)),
      status.efficiencyRatioPct > 0 ? `${round(status.efficiencyRatioPct, 1)}%` : '—',
    ],
    [],
    [t(language, 'reports.operationsTableTitle'), ops.length],
    [t(language, 'reports.slipCutsTableTitle'), slipCuts.length],
  ];

  // Sheet 2: Operations Log
  const opHeaders: Array<string | number> = [
    '#',
    t(language, 'common.dateTime'),
    t(language, 'common.tour'),
    t(language, 'operations.wellName'),
    t(language, 'operations.type'),
    `${t(language, 'operations.depthFrom')} (${lenLabel})`,
    `${t(language, 'operations.depthTo')} (${lenLabel})`,
    `${t(language, 'operations.mudWeight')} (${mwLabel})`,
    t(language, 'operations.buoyancyFactor'),
    `${t(language, 'operations.drillPipeWeight')} (${pipeWtLabel})`,
    `${t(language, 'operations.excessBhaWeight')} (${wtLabel})`,
    `${t(language, 'operations.calculatedResult')} (${tmLabel})`,
    `${t(language, 'operations.cumulative')} (${tmLabel})`,
    `${t(language, 'operations.afterSlip')} (${tmLabel})`,
    `${t(language, 'operations.afterCut')} (${tmLabel})`,
    t(language, 'operations.loggedBy'),
    t(language, 'common.notes'),
  ];

  const opRows: Array<Array<string | number>> = [
    opHeaders,
    ...ops.map((op, index) => [
      index + 1,
      formatTimestamp(op.timestamp, language),
      getTourLabel(language, op.tour),
      op.wellName,
      getOperationTypeLabel(language, op.operationType),
      round(fromCanonical(op.depthFromFt, 'length', unitSystem), 1),
      round(fromCanonical(op.depthToFt, 'length', unitSystem), 1),
      round(fromCanonical(op.mudWeightPpg, 'mudWeight', unitSystem), 2),
      round(op.buoyancyFactor, 4),
      round(fromCanonical(op.drillPipeWeightLbFt, 'pipeWeight', unitSystem), 2),
      round(fromCanonical(op.excessBhaWeightLbs, 'weight', unitSystem), 0),
      round(fromCanonical(op.tonMiles, 'tonMiles', unitSystem), 2),
      round(fromCanonical(op.cumulativeReelTonMiles, 'tonMiles', unitSystem), 2),
      round(fromCanonical(op.tonMilesSinceLastSlipAfter, 'tonMiles', unitSystem), 2),
      round(fromCanonical(op.tonMilesSinceLastCutAfter, 'tonMiles', unitSystem), 2),
      op.createdByName,
      op.notes ?? '',
    ]),
  ];

  // Sheet 3: Slip & Cut Log
  const scHeaders: Array<string | number> = [
    '#',
    t(language, 'common.dateTime'),
    t(language, 'common.tour'),
    t(language, 'slipCut.action'),
    `${t(language, 'slipCut.slippedLength')} (${lenLabel})`,
    `${t(language, 'slipCut.cutLength')} (${lenLabel})`,
    `${t(language, 'slipCut.tonMilesAtEvent')} (${tmLabel})`,
    `${t(language, 'dashboard.kpiSinceLastSlip')} (${tmLabel})`,
    `${t(language, 'dashboard.kpiSinceLastCut')} (${tmLabel})`,
    `${t(language, 'slipCut.avgTmPerFt')} (${effLabel})`,
    `${t(language, 'slipCut.remainingAfter')} (${lenLabel})`,
    t(language, 'operations.loggedBy'),
    t(language, 'common.notes'),
  ];

  const scRows: Array<Array<string | number>> = [
    scHeaders,
    ...slipCuts.map((ev, index) => [
      index + 1,
      formatTimestamp(ev.timestamp, language),
      getTourLabel(language, ev.tour),
      t(language, ev.action === 'slip_and_cut' ? 'slipCut.action.slip_and_cut' : 'slipCut.action.slip'),
      round(fromCanonical(ev.slippedLengthFt, 'length', unitSystem), 1),
      round(fromCanonical(ev.cutLengthFt, 'length', unitSystem), 1),
      round(fromCanonical(ev.tonMilesAtEvent, 'tonMiles', unitSystem), 2),
      round(fromCanonical(ev.tonMilesSincePrevSlip, 'tonMiles', unitSystem), 2),
      round(fromCanonical(ev.tonMilesSincePrevCut, 'tonMiles', unitSystem), 2),
      ev.averageTonMilesPerFtCut !== undefined
        ? round(fromCanonical(ev.averageTonMilesPerFtCut, 'tonMilesPerLength', unitSystem), 2)
        : '—',
      round(fromCanonical(ev.remainingLengthAfterFt, 'length', unitSystem), 1),
      ev.createdByName,
      ev.notes ?? '',
    ]),
  ];

  // Sheet 4: Rig & Reel Specs
  const specRows: Array<Array<string | number>> = [
    [t(language, 'reports.rigSpecsSection'), ''],
    [t(language, 'rig.name'), rig.name],
    [t(language, 'rig.wellName'), rig.wellName],
    [t(language, 'rig.contractorName'), rig.contractorName || '—'],
    [`${t(language, 'rig.derrickHeight')} (${lenLabel})`, round(fromCanonical(rig.derrickHeightFt, 'length', unitSystem), 1)],
    [`${t(language, 'rig.drumDiameter')} (${diaLabel})`, round(fromCanonical(rig.drumDiameterIn, 'diameter', unitSystem), 2)],
    [`${t(language, 'rig.travelingBlockWeight')} (${wtLabel})`, round(fromCanonical(rig.travelingBlockWeightLbs, 'weight', unitSystem), 0)],
    [`${t(language, 'rig.stringUpLength')} (${lenLabel})`, round(fromCanonical(rig.stringUpLengthFt, 'length', unitSystem), 1)],
    [t(language, 'rig.numberOfLines'), rig.numberOfLines],
    [`${t(language, 'rig.defaultStandLength')} (${lenLabel})`, round(fromCanonical(rig.defaultStandLengthFt, 'length', unitSystem), 1)],
    [t(language, 'rig.defaultDrillingFactor'), `${rig.defaultDrillingFactor}x`],
    [],
    [t(language, 'reports.reelSpecsSection'), ''],
    [t(language, 'reel.serialNumber'), reel.serialNumber],
    [t(language, 'reel.manufacturer'), reel.manufacturer || '—'],
    [`${t(language, 'reel.ropeDiameter')} (${diaLabel})`, `${ropeSpec.label} (${round(fromCanonical(reel.ropeDiameterIn, 'diameter', unitSystem), 2)} ${diaLabel})`],
    [t(language, 'reel.construction'), reel.construction],
    [t(language, 'reel.grade'), reel.grade],
    [`${t(language, 'reel.initialLength')} (${lenLabel})`, round(fromCanonical(reel.initialLengthFt, 'length', unitSystem), 1)],
    [`${t(language, 'reel.remainingLength')} (${lenLabel})`, round(fromCanonical(reel.remainingLengthFt, 'length', unitSystem), 1)],
    [`${t(language, 'reel.totalCut')} (${lenLabel})`, round(fromCanonical(reel.totalCutFt, 'length', unitSystem), 1)],
    [t(language, 'reel.installedDate'), reel.installedDate],
    [],
    [t(language, 'slipCut.programConfig'), ''],
    [t(language, 'slipCut.safetyFactor'), reel.program.safetyFactor],
    [`${t(language, 'slipCut.targetTonMilesPerSlip')} (${tmLabel})`, round(fromCanonical(reel.program.targetTonMilesPerSlip, 'tonMiles', unitSystem), 2)],
    [`${t(language, 'slipCut.slipLengthTarget')} (${lenLabel})`, round(fromCanonical(reel.program.slipLengthFt, 'length', unitSystem), 1)],
    [`${t(language, 'slipCut.targetTonMilesPerCut')} (${tmLabel})`, round(fromCanonical(reel.program.targetTonMilesPerCut, 'tonMiles', unitSystem), 2)],
    [`${t(language, 'slipCut.cutLengthTarget')} (${lenLabel})`, round(fromCanonical(reel.program.cutLengthFt, 'length', unitSystem), 1)],
    [t(language, 'slipCut.slipsBeforeCut'), reel.program.slipsBeforeCut],
    [t(language, 'slipCut.warningThreshold'), `${reel.program.warningThresholdPct}%`],
    [`${t(language, 'slipCut.drumCircumference')} (${lenLabel})`, round(fromCanonical(drumLap.drumLapLengthFt, 'length', unitSystem), 2)],
    [t(language, 'slipCut.drumLapCheck'), `${round(drumLap.laps, 2)} laps`],
  ];

  const wb = XLSX.utils.book_new();
  const sheetNames = [
    t(language, 'reports.sheetSummary'),
    t(language, 'reports.sheetOperations'),
    t(language, 'reports.sheetSlipCuts'),
    t(language, 'reports.sheetSpecs'),
  ];

  XLSX.utils.book_append_sheet(wb, makeSheet(summaryRows, rtl), sheetNames[0]);
  XLSX.utils.book_append_sheet(wb, makeSheet(opRows, rtl), sheetNames[1]);
  XLSX.utils.book_append_sheet(wb, makeSheet(scRows, rtl), sheetNames[2]);
  XLSX.utils.book_append_sheet(wb, makeSheet(specRows, rtl), sheetNames[3]);

  const base64Data = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' }) as string;
  const fileName = `${buildReportFileBaseName(rig, reel)}.xlsx`;

  return { base64Data, fileName, sheetNames };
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

// ─── Inline SVG Analytical Charts for Official PDF ────────────────────────────

function buildCumulativeTrendSvg(
  ops: readonly OperationEntry[],
  slipCuts: readonly SlipCutEvent[],
  unitSystem: UnitSystem,
  language: Language,
): string {
  const width = 345;
  const height = 165;
  const padL = 44;
  const padR = 14;
  const padT = 20;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const unitLabel = getUnitLabel('tonMiles', unitSystem);

  if (ops.length === 0) {
    return `
      <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="#F8FAFC" stroke="#E2E8F0"/>
        <text x="${width / 2}" y="${height / 2}" text-anchor="middle" fill="#64748B" font-size="11">${escapeHtml(t(language, 'dashboard.noOperationsYet'))}</text>
      </svg>`;
  }

  const values = ops.map((o) => fromCanonical(o.cumulativeReelTonMiles, 'tonMiles', unitSystem));
  const maxVal = Math.max(10, ...values) * 1.1;

  const points = ops.map((op, idx) => {
    const x =
      ops.length === 1
        ? padL + plotW / 2
        : padL + (idx / (ops.length - 1)) * plotW;
    const y = padT + plotH - (values[idx] / maxVal) * plotH;
    return { x, y, val: values[idx], ts: op.timestamp };
  });

  const linePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  // Map slip/cut timestamps proportionally along X
  const firstTs = Date.parse(ops[0].timestamp);
  const lastTs = Date.parse(ops[ops.length - 1].timestamp);
  const spanTs = Math.max(1, lastTs - firstTs);

  const eventLines = slipCuts
    .map((ev) => {
      const evTs = Date.parse(ev.timestamp);
      if (!Number.isFinite(evTs)) return '';
      const frac = Math.min(1, Math.max(0, (evTs - firstTs) / spanTs));
      const x = padL + frac * plotW;
      const color = ev.action === 'slip_and_cut' ? '#DC2626' : '#D97706';
      return `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="${color}" stroke-width="1.4" stroke-dasharray="3,2"/>`;
    })
    .join('');

  const gridSteps = [0, 0.25, 0.5, 0.75, 1];
  const gridSvg = gridSteps
    .map((frac) => {
      const y = padT + plotH - frac * plotH;
      const tickVal = maxVal * frac;
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="#E2E8F0" stroke-width="0.8"/>
        <text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#64748B" font-size="8.5">${formatNumber(tickVal, 0)}</text>
      `;
    })
    .join('');

  const dotsSvg = points
    .map(
      (p) =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.6" fill="#0F172A" stroke="#F59E0B" stroke-width="1.2"/>`,
    )
    .join('');

  return `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="#F8FAFC" stroke="#E2E8F0"/>
      <text x="${padL}" y="13" fill="#0F172A" font-size="9.5" font-weight="700">${escapeHtml(t(language, 'dashboard.chartCumulativeTitle'))} (${escapeHtml(unitLabel)})</text>
      ${gridSvg}
      ${eventLines}
      <path d="${areaPath}" fill="rgba(245, 158, 11, 0.16)"/>
      <path d="${linePath}" fill="none" stroke="#D97706" stroke-width="2"/>
      ${dotsSvg}
      <text x="${padL}" y="${height - 8}" fill="#64748B" font-size="8">${escapeHtml(formatDateOnly(ops[0].timestamp, language))}</text>
      <text x="${padL + plotW}" y="${height - 8}" text-anchor="end" fill="#64748B" font-size="8">${escapeHtml(formatDateOnly(ops[ops.length - 1].timestamp, language))}</text>
    </svg>
  `;
}

function buildReserveAndTargetsSvg(
  rig: Rig,
  reel: Reel,
  unitSystem: UnitSystem,
  language: Language,
): string {
  const width = 345;
  const height = 165;
  const status = getSlipCutStatus(reel, rig.stringUpLengthFt);
  const barX = 14;
  const barW = width - 28;

  const slipPct = Math.min(100, Math.max(0, status.slipProgressPct));
  const cutPct = Math.min(100, Math.max(0, status.cutProgressPct));

  const slipColor =
    status.slipStatus === 'due'
      ? '#DC2626'
      : status.slipStatus === 'warning'
        ? '#D97706'
        : '#059669';
  const cutColor =
    status.cutStatus === 'due'
      ? '#DC2626'
      : status.cutStatus === 'warning'
        ? '#D97706'
        : '#0284C7';

  const initLen = Math.max(1, reel.initialLengthFt);
  const cutFrac = Math.min(1, Math.max(0, reel.totalCutFt / initLen));
  const slipUnCutFrac = Math.min(1 - cutFrac, Math.max(0, reel.accumulatedSlipFtUnCut / initLen));
  const stringUpFrac = Math.min(
    1 - cutFrac - slipUnCutFrac,
    Math.max(0, rig.stringUpLengthFt / initLen),
  );
  const usableFrac = Math.max(0, 1 - cutFrac - slipUnCutFrac - stringUpFrac);

  const wCut = barW * cutFrac;
  const wSlip = barW * slipUnCutFrac;
  const wStr = barW * stringUpFrac;
  const wUse = barW * usableFrac;

  return `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="#F8FAFC" stroke="#E2E8F0"/>
      <text x="${barX}" y="16" fill="#0F172A" font-size="9.5" font-weight="700">${escapeHtml(t(language, 'dashboard.chartCycleTitle'))}</text>

      <!-- Slip Progress Bar -->
      <text x="${barX}" y="35" fill="#334155" font-size="8.5" font-weight="600">${escapeHtml(t(language, 'dashboard.kpiSinceLastSlip'))}: ${escapeHtml(formatTonMiles(reel.tonMilesSinceLastSlip, unitSystem))} / ${escapeHtml(formatTonMiles(reel.program.targetTonMilesPerSlip, unitSystem))} (${status.slipProgressPct.toFixed(0)}%)</text>
      <rect x="${barX}" y="40" width="${barW}" height="12" rx="4" fill="#E2E8F0"/>
      <rect x="${barX}" y="40" width="${((barW * slipPct) / 100).toFixed(1)}" height="12" rx="4" fill="${slipColor}"/>

      <!-- Cut Progress Bar -->
      <text x="${barX}" y="71" fill="#334155" font-size="8.5" font-weight="600">${escapeHtml(t(language, 'dashboard.kpiSinceLastCut'))}: ${escapeHtml(formatTonMiles(reel.tonMilesSinceLastCut, unitSystem))} / ${escapeHtml(formatTonMiles(reel.program.targetTonMilesPerCut, unitSystem))} (${status.cutProgressPct.toFixed(0)}%)</text>
      <rect x="${barX}" y="76" width="${barW}" height="12" rx="4" fill="#E2E8F0"/>
      <rect x="${barX}" y="76" width="${((barW * cutPct) / 100).toFixed(1)}" height="12" rx="4" fill="${cutColor}"/>

      <!-- Supply Reel Reserve Stacked Bar -->
      <text x="${barX}" y="110" fill="#0F172A" font-size="9" font-weight="700">${escapeHtml(t(language, 'dashboard.reelReserveTitle'))} (${escapeHtml(formatLength(reel.initialLengthFt, unitSystem))})</text>
      <rect x="${barX}" y="116" width="${barW}" height="15" rx="4" fill="#E2E8F0"/>
      <rect x="${barX}" y="116" width="${wCut.toFixed(1)}" height="15" fill="#DC2626"/>
      <rect x="${(barX + wCut).toFixed(1)}" y="116" width="${wSlip.toFixed(1)}" height="15" fill="#F59E0B"/>
      <rect x="${(barX + wCut + wSlip).toFixed(1)}" y="116" width="${wStr.toFixed(1)}" height="15" fill="#475569"/>
      <rect x="${(barX + wCut + wSlip + wStr).toFixed(1)}" y="116" width="${wUse.toFixed(1)}" height="15" fill="#10B981"/>

      <!-- Legend -->
      <rect x="${barX}" y="140" width="8" height="8" rx="2" fill="#10B981"/>
      <text x="${barX + 11}" y="147" fill="#334155" font-size="7.8">${escapeHtml(t(language, 'dashboard.kpiUsableReserve'))}: ${escapeHtml(formatLength(status.reserveAfterStringUpFt, unitSystem))}</text>
      <rect x="${barX + 172}" y="140" width="8" height="8" rx="2" fill="#DC2626"/>
      <text x="${barX + 183}" y="147" fill="#334155" font-size="7.8">${escapeHtml(t(language, 'reel.totalCut'))}: ${escapeHtml(formatLength(reel.totalCutFt, unitSystem))}</text>
    </svg>
  `;
}

// ─── Official PDF Template Builder & Renderer ─────────────────────────────────

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function buildOfficialReportPagesHtml(params: OfficialReportParams): string[] {
  const { rig, reel, unitSystem, language } = params;
  const dir = getDirection(language);
  const orientation = params.orientation ?? 'portrait';
  const pageWidthPx = orientation === 'landscape' ? 1123 : 794;
  const pageMinHeightPx = orientation === 'landscape' ? 794 : 1123;
  const companyName = params.companyName || params.workspace?.companyName || 'RigLine Pro Operations';
  const companyLogo = params.companyLogoDataUrl || params.workspace?.companyLogoDataUrl;
  const includeCharts = params.includeCharts !== false;
  const includeOperations = params.includeOperations !== false;
  const includeSlipCuts = params.includeSlipCuts !== false;
  const includeSignatures = params.includeSignatures !== false;

  const ops = filterAndSortByDate(params.operations, reel.id, params.dateFrom, params.dateTo);
  const slipCuts = filterAndSortByDate(params.slipCuts, reel.id, params.dateFrom, params.dateTo);
  const status = getSlipCutStatus(reel, rig.stringUpLengthFt);
  const ropeSpec = getWireRopeSpec(reel.ropeDiameterIn);
  const drumLap = checkCutLengthDrumLap({
    cutLengthFt: reel.program.cutLengthFt,
    drumDiameterIn: rig.drumDiameterIn,
    ropeDiameterIn: reel.ropeDiameterIn,
  });

  const generatedAt = formatTimestamp(new Date().toISOString(), language);
  const statusBadgeColor =
    status.overallStatus === 'due'
      ? '#DC2626'
      : status.overallStatus === 'warning'
        ? '#D97706'
        : '#059669';
  const statusLabel =
    status.overallStatus === 'due'
      ? t(language, 'common.due')
      : status.overallStatus === 'warning'
        ? t(language, 'common.warning')
        : t(language, 'common.normal');

  const wrapPage = (bodyHtml: string, pageNum: number, totalPages: number) => `
    <section
      class="rlp-pdf-page"
      dir="${dir}"
      style="
        width: ${pageWidthPx}px;
        min-height: ${pageMinHeightPx}px;
        height: ${pageMinHeightPx}px;
        box-sizing: border-box;
        background: #FFFFFF;
        color: #0F172A;
        font-family: 'Segoe UI', Tahoma, 'Noto Sans Arabic', Arial, sans-serif;
        padding: 26px 30px 44px 30px;
        position: relative;
        overflow: hidden;
      "
    >
      ${bodyHtml}
      <footer style="
        position: absolute;
        bottom: 14px;
        left: 30px;
        right: 30px;
        border-top: 1px solid #CBD5E1;
        padding-top: 6px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 9.5px;
        color: #64748B;
      ">
        <span>${escapeHtml(t(language, 'reports.standardRef'))}</span>
        <span>${escapeHtml(t(language, 'reports.pageOf', { page: pageNum, total: totalPages }))}</span>
      </footer>
    </section>
  `;

  const miniHeaderHtml = `
    <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid #0F172A; padding-bottom:8px; margin-bottom:14px;">
      <div>
        <div style="font-size:13px; font-weight:800; color:#0F172A;">${escapeHtml(companyName)}</div>
        <div style="font-size:10px; color:#475569;">${escapeHtml(rig.name)} • ${escapeHtml(t(language, 'rig.wellName'))}: ${escapeHtml(rig.wellName)} • ${escapeHtml(t(language, 'reel.serialNumber'))}: ${escapeHtml(reel.serialNumber)}</div>
      </div>
      <div style="font-size:10px; color:#64748B;">${escapeHtml(generatedAt)}</div>
    </div>
  `;

  const rawBodies: string[] = [];

  // ── Page 1: Executive Header, Specs, KPI Cards, Charts ──
  const page1Body = `
    <header style="
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 3px solid #0F172A;
      padding-bottom: 12px;
      margin-bottom: 14px;
      gap: 14px;
    ">
      <div style="display:flex; align-items:center; gap:12px;">
        ${
          companyLogo
            ? `<img src="${escapeHtml(companyLogo)}" alt="Logo" style="height:46px; max-width:110px; object-fit:contain; border-radius:4px;"/>`
            : `<div style="width:42px; height:42px; border-radius:8px; background:#0F172A; color:#F59E0B; display:flex; align-items:center; justify-content:center; font-weight:900; font-size:17px;">RL</div>`
        }
        <div>
          <div style="font-size:11px; font-weight:700; color:#B45309; text-transform:uppercase; letter-spacing:0.4px;">${escapeHtml(companyName)}</div>
          <h1 style="margin:2px 0 2px 0; font-size:16px; font-weight:800; color:#0F172A;">${escapeHtml(t(language, 'reports.officialTitle'))}</h1>
          <div style="font-size:10px; color:#475569;">${escapeHtml(t(language, 'reports.officialSubtitle'))}</div>
        </div>
      </div>
      <div style="text-align:${dir === 'rtl' ? 'left' : 'right'}; font-size:10px; color:#334155;">
        <div style="display:inline-block; background:${statusBadgeColor}; color:#FFFFFF; padding:3px 9px; border-radius:99px; font-weight:700; font-size:10px; margin-bottom:5px;">
          ${escapeHtml(statusLabel)}
        </div>
        <div><strong>${escapeHtml(t(language, 'reports.generatedOn'))}:</strong> ${escapeHtml(generatedAt)}</div>
        <div><strong>${escapeHtml(t(language, 'reports.unitSystemLabel'))}:</strong> ${escapeHtml(t(language, unitSystem === 'metric' ? 'units.metricShort' : 'units.imperialShort'))}</div>
      </div>
    </header>

    <!-- KPI Summary Grid -->
    <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap:10px; margin-bottom:14px;">
      <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:7px; padding:10px;">
        <div style="font-size:9.5px; color:#64748B; font-weight:600;">${escapeHtml(t(language, 'dashboard.kpiTotalTonMiles'))}</div>
        <div style="font-size:16px; font-weight:800; color:#0F172A; margin-top:3px;">${escapeHtml(formatTonMiles(reel.totalTonMiles, unitSystem))}</div>
        <div style="font-size:9px; color:#64748B; margin-top:2px;">${ops.length} ${escapeHtml(t(language, 'nav.operations'))}</div>
      </div>
      <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:7px; padding:10px;">
        <div style="font-size:9.5px; color:#64748B; font-weight:600;">${escapeHtml(t(language, 'dashboard.kpiSinceLastSlip'))}</div>
        <div style="font-size:16px; font-weight:800; color:#0F172A; margin-top:3px;">${escapeHtml(formatTonMiles(reel.tonMilesSinceLastSlip, unitSystem))}</div>
        <div style="font-size:9px; color:#475569; margin-top:2px;">${escapeHtml(t(language, 'common.target'))}: ${escapeHtml(formatTonMiles(reel.program.targetTonMilesPerSlip, unitSystem))} (${status.slipProgressPct.toFixed(0)}%)</div>
      </div>
      <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:7px; padding:10px;">
        <div style="font-size:9.5px; color:#64748B; font-weight:600;">${escapeHtml(t(language, 'dashboard.kpiSinceLastCut'))}</div>
        <div style="font-size:16px; font-weight:800; color:#0F172A; margin-top:3px;">${escapeHtml(formatTonMiles(reel.tonMilesSinceLastCut, unitSystem))}</div>
        <div style="font-size:9px; color:#475569; margin-top:2px;">${escapeHtml(t(language, 'common.target'))}: ${escapeHtml(formatTonMiles(reel.program.targetTonMilesPerCut, unitSystem))} (${status.cutProgressPct.toFixed(0)}%)</div>
      </div>
      <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:7px; padding:10px;">
        <div style="font-size:9.5px; color:#64748B; font-weight:600;">${escapeHtml(t(language, 'dashboard.kpiReelRemaining'))}</div>
        <div style="font-size:15px; font-weight:800; color:#0F172A; margin-top:3px;">${escapeHtml(formatLength(reel.remainingLengthFt, unitSystem))}</div>
        <div style="font-size:9px; color:#475569; margin-top:2px;">${escapeHtml(t(language, 'reel.totalCut'))}: ${escapeHtml(formatLength(reel.totalCutFt, unitSystem))}</div>
      </div>
      <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:7px; padding:10px;">
        <div style="font-size:9.5px; color:#64748B; font-weight:600;">${escapeHtml(t(language, 'dashboard.kpiUsableReserve'))}</div>
        <div style="font-size:15px; font-weight:800; color:${status.lowReserveWarning ? '#DC2626' : '#059669'}; margin-top:3px;">${escapeHtml(formatLength(status.reserveAfterStringUpFt, unitSystem))}</div>
        <div style="font-size:9px; color:#475569; margin-top:2px;">${escapeHtml(t(language, 'dashboard.kpiEstimatedCuts'))}: ${status.estimatedCutsRemaining}</div>
      </div>
      <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:7px; padding:10px;">
        <div style="font-size:9.5px; color:#64748B; font-weight:600;">${escapeHtml(t(language, 'dashboard.kpiEfficiency'))}</div>
        <div style="font-size:15px; font-weight:800; color:#0F172A; margin-top:3px;">${status.avgTonMilesPerFtCut > 0 ? escapeHtml(formatTonMilesPerLength(status.avgTonMilesPerFtCut, unitSystem)) : '—'}</div>
        <div style="font-size:9px; color:#475569; margin-top:2px;">${escapeHtml(t(language, 'common.target'))}: ${escapeHtml(formatTonMilesPerLength(status.targetTonMilesPerFtCut, unitSystem))}</div>
      </div>
    </div>

    <!-- Rig & Active Reel Specifications -->
    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:12px; margin-bottom:14px;">
      <div style="border:1px solid #CBD5E1; border-radius:7px; padding:10px;">
        <div style="font-size:11px; font-weight:800; color:#0F172A; border-bottom:1px solid #E2E8F0; padding-bottom:5px; margin-bottom:6px;">
          ${escapeHtml(t(language, 'reports.rigSpecsSection'))}
        </div>
        <table style="width:100%; border-collapse:collapse; font-size:9.8px;">
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'rig.name'))}</td><td style="padding:2.5px 0; font-weight:700; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(rig.name)}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'rig.wellName'))}</td><td style="padding:2.5px 0; font-weight:700; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(rig.wellName)}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'rig.contractorName'))}</td><td style="padding:2.5px 0; font-weight:600; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(rig.contractorName || '—')}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'rig.derrickHeight'))}</td><td style="padding:2.5px 0; font-weight:600; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(formatLength(rig.derrickHeightFt, unitSystem))}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'rig.drumDiameter'))}</td><td style="padding:2.5px 0; font-weight:600; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(formatDiameter(rig.drumDiameterIn, unitSystem))}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'rig.travelingBlockWeight'))}</td><td style="padding:2.5px 0; font-weight:600; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(formatWeight(rig.travelingBlockWeightLbs, unitSystem))}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'rig.stringUpLength'))} / ${escapeHtml(t(language, 'rig.numberOfLines'))}</td><td style="padding:2.5px 0; font-weight:600; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(formatLength(rig.stringUpLengthFt, unitSystem))} (${rig.numberOfLines} lines)</td></tr>
        </table>
      </div>

      <div style="border:1px solid #CBD5E1; border-radius:7px; padding:10px;">
        <div style="font-size:11px; font-weight:800; color:#0F172A; border-bottom:1px solid #E2E8F0; padding-bottom:5px; margin-bottom:6px;">
          ${escapeHtml(t(language, 'reports.reelSpecsSection'))}
        </div>
        <table style="width:100%; border-collapse:collapse; font-size:9.8px;">
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'reel.serialNumber'))}</td><td style="padding:2.5px 0; font-weight:700; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(reel.serialNumber)}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'reel.ropeDiameter'))} / ${escapeHtml(t(language, 'reel.grade'))}</td><td style="padding:2.5px 0; font-weight:700; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(ropeSpec.label)} (${escapeHtml(formatDiameter(reel.ropeDiameterIn, unitSystem))}) ${escapeHtml(reel.grade)}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'reel.construction'))}</td><td style="padding:2.5px 0; font-weight:600; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(reel.construction)}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'reel.initialLength'))}</td><td style="padding:2.5px 0; font-weight:600; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(formatLength(reel.initialLengthFt, unitSystem))}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'slipCut.safetyFactor'))}</td><td style="padding:2.5px 0; font-weight:600; text-align:${dir === 'rtl' ? 'left' : 'right'};">SF ${reel.program.safetyFactor.toFixed(1)}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'slipCut.slipLengthTarget'))} / ${escapeHtml(t(language, 'slipCut.cutLengthTarget'))}</td><td style="padding:2.5px 0; font-weight:600; text-align:${dir === 'rtl' ? 'left' : 'right'};">${escapeHtml(formatLength(reel.program.slipLengthFt, unitSystem))} / ${escapeHtml(formatLength(reel.program.cutLengthFt, unitSystem))}</td></tr>
          <tr><td style="padding:2.5px 0; color:#475569;">${escapeHtml(t(language, 'slipCut.drumLapCheck'))}</td><td style="padding:2.5px 0; font-weight:600; color:${drumLap.isNearIntegerLap ? '#B45309' : '#059669'}; text-align:${dir === 'rtl' ? 'left' : 'right'};">${drumLap.laps.toFixed(2)} laps</td></tr>
        </table>
      </div>
    </div>

    ${
      includeCharts
        ? `
      <div style="margin-bottom:10px;">
        <div style="font-size:11px; font-weight:800; color:#0F172A; margin-bottom:7px;">${escapeHtml(t(language, 'reports.chartsSection'))}</div>
        <div style="display:flex; justify-content:space-between; gap:12px;">
          ${buildCumulativeTrendSvg(ops, slipCuts, unitSystem, language)}
          ${buildReserveAndTargetsSvg(rig, reel, unitSystem, language)}
        </div>
      </div>`
        : ''
    }
  `;

  rawBodies.push(page1Body);

  // ── Operations Log Paginated Tables ──
  if (includeOperations) {
    const rowsPerPage = orientation === 'landscape' ? 14 : 22;
    const opChunks = ops.length > 0 ? chunkArray(ops, rowsPerPage) : [[]];

    opChunks.forEach((chunk, chunkIdx) => {
      const startIndex = chunkIdx * rowsPerPage;
      const rowsHtml =
        chunk.length === 0
          ? `<tr><td colspan="9" style="padding:14px; text-align:center; color:#64748B;">${escapeHtml(t(language, 'dashboard.noOperationsYet'))}</td></tr>`
          : chunk
              .map(
                (op, idx) => `
            <tr style="background:${idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC'}; border-bottom:1px solid #E2E8F0;">
              <td style="padding:5px 4px; color:#64748B;">${startIndex + idx + 1}</td>
              <td style="padding:5px 4px; white-space:nowrap;">${escapeHtml(formatTimestamp(op.timestamp, language))}</td>
              <td style="padding:5px 4px;">${escapeHtml(getTourLabel(language, op.tour))}</td>
              <td style="padding:5px 4px;">${escapeHtml(op.createdByName)}</td>
              <td style="padding:5px 4px; font-weight:600;">${escapeHtml(getOperationTypeLabel(language, op.operationType))}</td>
              <td style="padding:5px 4px; white-space:nowrap;">${escapeHtml(formatLength(op.depthFromFt, unitSystem, 0))} → ${escapeHtml(formatLength(op.depthToFt, unitSystem, 0))}</td>
              <td style="padding:5px 4px; white-space:nowrap;">${escapeHtml(formatMudWeight(op.mudWeightPpg, unitSystem))}</td>
              <td style="padding:5px 4px; font-weight:700; color:#B45309; white-space:nowrap;">${escapeHtml(formatTonMiles(op.tonMiles, unitSystem))}</td>
              <td style="padding:5px 4px; font-weight:700; white-space:nowrap;">${escapeHtml(formatTonMiles(op.cumulativeReelTonMiles, unitSystem))}</td>
            </tr>`,
              )
              .join('');

      rawBodies.push(`
        ${miniHeaderHtml}
        <div style="font-size:12px; font-weight:800; color:#0F172A; margin-bottom:8px;">
          ${escapeHtml(t(language, 'reports.operationsTableTitle'))} (${ops.length})
        </div>
        <table style="width:100%; border-collapse:collapse; font-size:9px;">
          <thead>
            <tr style="background:#0F172A; color:#FFFFFF;">
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">#</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'common.dateTime'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'common.tour'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'operations.loggedBy'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'operations.type'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'operations.depth'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'operations.mudWeight'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(getUnitLabel('tonMiles', unitSystem))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'operations.cumulative'))}</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      `);
    });
  }

  // ── Slip & Cut History + Official Signatures Page ──
  if (includeSlipCuts || includeSignatures) {
    const scRowsHtml =
      slipCuts.length === 0
        ? `<tr><td colspan="8" style="padding:12px; text-align:center; color:#64748B;">${escapeHtml(t(language, 'dashboard.noSlipCutsYet'))}</td></tr>`
        : slipCuts
            .slice(-14)
            .map(
              (ev, idx) => `
          <tr style="background:${idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC'}; border-bottom:1px solid #E2E8F0;">
            <td style="padding:5px 4px; white-space:nowrap;">${escapeHtml(formatTimestamp(ev.timestamp, language))}</td>
            <td style="padding:5px 4px;">${escapeHtml(getTourLabel(language, ev.tour))}</td>
            <td style="padding:5px 4px; font-weight:700; color:${ev.action === 'slip_and_cut' ? '#DC2626' : '#B45309'};">${escapeHtml(t(language, ev.action === 'slip_and_cut' ? 'slipCut.action.slip_and_cut' : 'slipCut.action.slip'))}</td>
            <td style="padding:5px 4px;">${escapeHtml(formatLength(ev.slippedLengthFt, unitSystem))}</td>
            <td style="padding:5px 4px;">${escapeHtml(formatLength(ev.cutLengthFt, unitSystem))}</td>
            <td style="padding:5px 4px;">${escapeHtml(formatTonMiles(ev.tonMilesAtEvent, unitSystem))}</td>
            <td style="padding:5px 4px;">${ev.averageTonMilesPerFtCut !== undefined ? escapeHtml(formatTonMilesPerLength(ev.averageTonMilesPerFtCut, unitSystem)) : '—'}</td>
            <td style="padding:5px 4px;">${escapeHtml(formatLength(ev.remainingLengthAfterFt, unitSystem))}</td>
          </tr>`,
            )
            .join('');

    const signatureBlockHtml = includeSignatures
      ? `
      <div style="margin-top:20px;">
        <div style="font-size:12px; font-weight:800; color:#0F172A; margin-bottom:10px; border-bottom:1px solid #CBD5E1; padding-bottom:4px;">
          ${escapeHtml(t(language, 'reports.signaturesSection'))}
        </div>
        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:12px;">
          ${(
            [
              { roleKey: 'reports.sigDriller', name: params.signatures?.driller },
              { roleKey: 'reports.sigToolpusher', name: params.signatures?.toolpusher },
              { roleKey: 'reports.sigRigManager', name: params.signatures?.rigManager },
              { roleKey: 'reports.sigCompanyMan', name: params.signatures?.companyMan },
            ] as const
          )
            .map(({ roleKey, name }) => {
              const trimmedName = name?.trim();
              const nameDisplay = trimmedName
                ? `<span style="font-weight:700; color:#0F172A; border-bottom:1px solid #94A3B8; padding:0 6px 1px 6px;">${escapeHtml(trimmedName)}</span>`
                : '____________________________________';
              return `
            <div style="border:1px solid #CBD5E1; border-radius:6px; padding:10px 12px; background:#F8FAFC;">
              <div style="font-size:10.5px; font-weight:800; color:#0F172A; margin-bottom:10px;">${escapeHtml(t(language, roleKey))}</div>
              <div style="font-size:9.5px; color:#475569; margin-bottom:12px;">${escapeHtml(t(language, 'reports.sigName'))}: ${nameDisplay}</div>
              <div style="font-size:9.5px; color:#475569; margin-bottom:12px;">${escapeHtml(t(language, 'reports.sigSignature'))}: _________________________________</div>
              <div style="font-size:9.5px; color:#475569;">${escapeHtml(t(language, 'reports.sigDate'))}: ______________________</div>
            </div>`;
            })
            .join('')}
        </div>
      </div>`
      : '';

    rawBodies.push(`
      ${miniHeaderHtml}
      ${
        includeSlipCuts
          ? `
        <div style="font-size:12px; font-weight:800; color:#0F172A; margin-bottom:8px;">
          ${escapeHtml(t(language, 'reports.slipCutsTableTitle'))} (${slipCuts.length})
        </div>
        <table style="width:100%; border-collapse:collapse; font-size:9.2px;">
          <thead>
            <tr style="background:#0F172A; color:#FFFFFF;">
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'common.dateTime'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'common.tour'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'slipCut.action'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'slipCut.slippedLength'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'slipCut.cutLength'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'slipCut.tonMilesAtEvent'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'slipCut.avgTmPerFt'))}</th>
              <th style="padding:6px 4px; text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(t(language, 'slipCut.remainingAfter'))}</th>
            </tr>
          </thead>
          <tbody>${scRowsHtml}</tbody>
        </table>`
          : ''
      }
      ${signatureBlockHtml}
    `);
  }

  const totalPages = rawBodies.length;
  return rawBodies.map((body, idx) => wrapPage(body, idx + 1, totalPages));
}

/**
 * Generates an official, high-DPI bilingual (EN LTR / AR RTL) A4 PDF report using an offscreen
 * styled print template rendered via `html2canvas` + `jsPDF`, and saves/shares it cross-platform.
 */
export async function exportOfficialPdfReport(
  params: OfficialReportParams,
): Promise<SaveFileResult> {
  if (typeof document === 'undefined') {
    throw new Error('PDF report export requires a browser DOM environment.');
  }

  const orientation = params.orientation ?? 'portrait';
  const pagesHtml = buildOfficialReportPagesHtml(params);

  // Mount offscreen container cleanly outside viewport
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
    // Allow webfonts / embedded images to finish decoding before rasterizing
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
    const fileName = `${buildReportFileBaseName(params.rig, params.reel)}.pdf`;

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
