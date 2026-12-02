/**
 * RigLine Pro Headless Report Generator (Vector PDF, 4-Sheet Excel, Executive Summary)
 *
 * Vector PDF rendering order:
 *  1. Live Electron Bridge `POST /api/v1/render-pdf` (Chromium `webContents.printToPDF()`)
 *  2. Auto-detected system Chromium / Microsoft Edge (`--headless=new --print-to-pdf`)
 *  3. Saves clean printable HTML fallback if no headless browser exists on the machine
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { formatLength, formatTonMiles, getSlipCutStatus } from '../../src/engine';
import {
  buildExcelWorkbookBase64,
  buildOfficialReportHtml,
  buildReportFileBaseName,
  type OfficialReportParams,
} from '../../src/services/reportTemplate';
import type { RigLineClient } from '../core/transport';

function findSystemChromium(): string | null {
  const candidates: string[] = [];
  if (process.platform === 'win32') {
    const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localApp = process.env['LOCALAPPDATA'] || '';
    candidates.push(
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      localApp ? path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    );
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }

  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

export async function generateHeadlessPdfReport(
  client: RigLineClient,
  params: OfficialReportParams,
  outPath?: string,
): Promise<{
  format: 'pdf' | 'html_fallback';
  filePath: string;
  sizeBytes: number;
  renderer: 'electron_bridge' | 'system_chromium' | 'html_fallback';
}> {
  const orientation = params.orientation ?? 'portrait';
  const html = buildOfficialReportHtml(params);
  const defaultName = `${buildReportFileBaseName(params.rig, params.reel)}.pdf`;
  const targetPath = path.resolve(outPath || path.join(process.cwd(), defaultName));
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });

  // 1. Try Electron Bridge printToPDF (fastest & works offline)
  const bridgePdfBase64 = await client.renderPdfViaBridge(html, orientation);
  if (bridgePdfBase64) {
    const buf = Buffer.from(bridgePdfBase64, 'base64');
    fs.writeFileSync(targetPath, buf);
    return {
      format: 'pdf',
      filePath: targetPath,
      sizeBytes: buf.length,
      renderer: 'electron_bridge',
    };
  }

  // 2. Try system Microsoft Edge / Chrome headless print-to-pdf
  const browserBin = findSystemChromium();
  if (browserBin) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigline-pdf-'));
    const tmpHtml = path.join(tmpDir, 'report.html');
    fs.writeFileSync(tmpHtml, html, 'utf8');
    try {
      execFileSync(
        browserBin,
        [
          '--headless=new',
          '--disable-gpu',
          '--no-sandbox',
          '--no-pdf-header-footer',
          `--print-to-pdf=${targetPath}`,
          pathToFileURL(tmpHtml).href,
        ],
        { windowsHide: true, timeout: 30_000 },
      );
      if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 500) {
        return {
          format: 'pdf',
          filePath: targetPath,
          sizeBytes: fs.statSync(targetPath).size,
          renderer: 'system_chromium',
        };
      }
    } catch {
      // Fall through to HTML fallback if headless browser failed
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  // 3. HTML fallback if no Chromium runtime is available
  const htmlFallbackPath = targetPath.replace(/\.pdf$/i, '.html');
  fs.writeFileSync(htmlFallbackPath, html, 'utf8');
  return {
    format: 'html_fallback',
    filePath: htmlFallbackPath,
    sizeBytes: fs.statSync(htmlFallbackPath).size,
    renderer: 'html_fallback',
  };
}

export function generateHeadlessExcelReport(
  params: OfficialReportParams,
  outPath?: string,
): { filePath: string; sizeBytes: number; sheetNames: string[] } {
  const { base64Data, fileName, sheetNames } = buildExcelWorkbookBase64(params);
  const targetPath = path.resolve(outPath || path.join(process.cwd(), fileName));
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const buf = Buffer.from(base64Data, 'base64');
  fs.writeFileSync(targetPath, buf);
  return {
    filePath: targetPath,
    sizeBytes: buf.length,
    sheetNames,
  };
}

export function generateExecutiveMarkdownSummary(params: OfficialReportParams): string {
  const { rig, reel, operations, slipCuts, unitSystem, language } = params;
  const status = getSlipCutStatus(reel, rig.stringUpLengthFt);
  const ops = operations.filter((o) => o.reelId === reel.id);
  const scs = slipCuts.filter((s) => s.reelId === reel.id);

  if (language === 'ar') {
    return [
      `# ملخص تقرير سلك الحفر — ${rig.name}`,
      `- **البئر:** ${rig.wellName} | **رقم البكرة:** ${reel.serialNumber} (${reel.grade})`,
      `- **الطن-ميل التراكمي:** ${formatTonMiles(reel.totalTonMiles, unitSystem)} (${ops.length} عملية مسجلة)`,
      `- **السحب (Slip):** ${formatTonMiles(reel.tonMilesSinceLastSlip, unitSystem)} / ${formatTonMiles(reel.program.targetTonMilesPerSlip, unitSystem)} (${status.slipProgressPct.toFixed(1)}%)`,
      `- **القص (Cut):** ${formatTonMiles(reel.tonMilesSinceLastCut, unitSystem)} / ${formatTonMiles(reel.program.targetTonMilesPerCut, unitSystem)} (${status.cutProgressPct.toFixed(1)}%)`,
      `- **المتبقي من البكرة:** ${formatLength(reel.remainingLengthFt, unitSystem)} (الاحتياطي القابل للاستخدام: ${formatLength(status.reserveAfterStringUpFt, unitSystem)}، يكفي لحوالي ${status.estimatedCutsRemaining} قصات)`,
      `- **إجمالي عمليات السحب والقص:** ${scs.length}`,
    ].join('\n');
  }

  return [
    `# Drilling Line Executive Summary — ${rig.name}`,
    `- **Well:** ${rig.wellName} | **Reel:** ${reel.serialNumber} (${reel.grade})`,
    `- **Cumulative Service:** ${formatTonMiles(reel.totalTonMiles, unitSystem)} (${ops.length} operations logged)`,
    `- **Slip Progress:** ${formatTonMiles(reel.tonMilesSinceLastSlip, unitSystem)} / ${formatTonMiles(reel.program.targetTonMilesPerSlip, unitSystem)} (${status.slipProgressPct.toFixed(1)}%)`,
    `- **Cut Progress:** ${formatTonMiles(reel.tonMilesSinceLastCut, unitSystem)} / ${formatTonMiles(reel.program.targetTonMilesPerCut, unitSystem)} (${status.cutProgressPct.toFixed(1)}%)`,
    `- **Remaining Rope:** ${formatLength(reel.remainingLengthFt, unitSystem)} (Usable reserve: ${formatLength(status.reserveAfterStringUpFt, unitSystem)}, ~${status.estimatedCutsRemaining} cuts left)`,
    `- **Total Slip/Cut Events:** ${scs.length}`,
  ].join('\n');
}
