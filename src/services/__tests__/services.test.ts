import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { ar, en, getDirection, t, type TranslationKey } from '../../i18n';
import {
  LOCAL_GUEST_WORKSPACE_ID,
  createStarterDataset,
  exportBackupJson,
  localStore,
  parseBackupJson,
} from '../localStore';
import { buildExcelWorkbookBase64, buildOfficialReportPagesHtml } from '../reportExport';
import { compareSemver, normalizeVersion, retryInstallDownloadedApk } from '../updater';
import {
  deleteOperation,
  generateInviteCode,
  installNewReel,
  isValidRasterLogoDataUrl,
  saveOperation,
  saveRig,
  saveSlipCutEvent,
  type SyncContext,
} from '../workspaceSync';

describe('Bilingual i18n (EN / AR)', () => {
  it('has 100% key parity and non-empty translations in English and Arabic', () => {
    const enKeys = Object.keys(en) as TranslationKey[];
    const arKeys = Object.keys(ar) as TranslationKey[];
    expect(arKeys.length).toBe(enKeys.length);
    for (const key of enKeys) {
      expect(en[key].trim().length).toBeGreaterThan(0);
      expect(ar[key].trim().length).toBeGreaterThan(0);
    }
  });

  it('returns correct text direction and interpolates placeholders', () => {
    expect(getDirection('en')).toBe('ltr');
    expect(getDirection('ar')).toBe('rtl');
    expect(t('en', 'reports.pageOf', { page: 2, total: 5 })).toBe(
      'Page 2 of 5 — RigLine Pro (API RP 9B)',
    );
    expect(t('ar', 'reports.pageOf', { page: 2, total: 5 })).toContain('صفحة 2 من 5');
  });
});

describe('Offline Local Store, Starter Dataset & JSON Backup', () => {
  it('builds a mathematically consistent API RP 9B starter dataset and roundtrips JSON backup', () => {
    const starter = createStarterDataset();
    expect(starter.rigs).toHaveLength(1);
    expect(starter.rigs[0].name).toContain('Rig 42');
    expect(starter.reels).toHaveLength(1);
    expect(starter.reels[0].ropeDiameterIn).toBe(1.375);
    expect(starter.reels[0].initialLengthFt).toBe(5_000);
    expect(starter.reels[0].totalTonMiles).toBeGreaterThan(500);
    expect(starter.reels[0].totalCutFt).toBe(starter.reels[0].program.cutLengthFt);
    expect(starter.reels[0].remainingLengthFt).toBe(
      5_000 - starter.reels[0].program.cutLengthFt,
    );
    expect(starter.bhaPresets).toHaveLength(1);
    expect(starter.operations.length).toBeGreaterThanOrEqual(6);
    expect(starter.slipCuts.length).toBe(3);

    const json = exportBackupJson(starter, '1.0.0');
    const restored = parseBackupJson(json);
    expect(restored.format).toBe('rigline-pro-backup');
    expect(restored.data.reels[0].totalTonMiles).toBeCloseTo(
      starter.reels[0].totalTonMiles,
      6,
    );
    expect(restored.data.reels[0].remainingLengthFt).toBe(
      starter.reels[0].remainingLengthFt,
    );
  });

  it('rejects malformed or wrong-format JSON backups', () => {
    expect(() => parseBackupJson('not json')).toThrow();
    expect(() => parseBackupJson(JSON.stringify({ format: 'other', data: {} }))).toThrow();
  });
});

describe('Unified Local Workspace Sync & Automatic Engine Recomputation', () => {
  it('recomputes reel counters automatically across operation and slip/cut CRUD', async () => {
    await localStore.clearWorkspaceData(false);
    const ctx: SyncContext = { mode: 'local', workspaceId: LOCAL_GUEST_WORKSPACE_ID };

    const rig = await saveRig(ctx, {
      name: 'Test Rig 7',
      wellName: 'WELL-7A',
      derrickHeightFt: 142,
      drumDiameterIn: 28,
      travelingBlockWeightLbs: 45_000,
      stringUpLengthFt: 1_500,
      numberOfLines: 10,
      defaultStandLengthFt: 90,
      defaultDrillingFactor: 3,
    });

    const reel = await installNewReel(ctx, rig, {
      serialNumber: 'SN-TEST-01',
      ropeDiameterIn: 1.375,
      construction: '6x19 S IWRC',
      grade: 'EIPS',
      initialLengthFt: 5_000,
      installedDate: '2026-01-01',
      program: {
        targetTonMilesPerSlip: 500,
        slipLengthFt: 26,
        targetTonMilesPerCut: 2_000,
        cutLengthFt: 105,
        slipsBeforeCut: 4,
        warningThresholdPct: 80,
        safetyFactor: 3.5,
        minReserveLengthFt: 300,
        useApiRecommendation: true,
      },
    });

    const op1 = await saveOperation(ctx, {
      rigId: rig.id,
      reelId: reel.id,
      wellName: rig.wellName,
      timestamp: '2026-01-02T08:00:00.000Z',
      tour: 'day',
      operationType: 'round_trip',
      inputMode: 'quick',
      depthFromFt: 0,
      depthToFt: 10_000,
      standLengthFt: 90,
      mudWeightPpg: 10,
      buoyancyFactor: 0.8473,
      drillPipeWeightLbFt: 19.5,
      buoyedPipeWeightLbFt: 16.52,
      travelingBlockWeightLbs: 45_000,
      excessBhaWeightLbs: 30_000,
      tonMiles: 320,
    });
    expect(op1.reel?.totalTonMiles).toBeCloseTo(320, 4);
    expect(op1.reel?.tonMilesSinceLastSlip).toBeCloseTo(320, 4);

    const sc1 = await saveSlipCutEvent(ctx, {
      rigId: rig.id,
      reelId: reel.id,
      timestamp: '2026-01-03T08:00:00.000Z',
      tour: 'day',
      action: 'slip_and_cut',
      slippedLengthFt: 26,
      cutLengthFt: 105,
    });
    expect(sc1.reel?.totalCutFt).toBe(105);
    expect(sc1.reel?.remainingLengthFt).toBe(4_895);
    expect(sc1.reel?.tonMilesSinceLastCut).toBe(0);
    expect(sc1.event.averageTonMilesPerFtCut).toBeCloseTo(320 / 105, 4);

    // Deleting the operation should recompute reel total back to 0 cleanly
    const afterDelete = await deleteOperation(ctx, reel.id, op1.operation.id);
    expect(afterDelete?.totalTonMiles).toBe(0);
    expect(afterDelete?.remainingLengthFt).toBe(4_895);
  });

  it('validates Firestore rules security helpers (invite code regex & raster logo check)', () => {
    const code = generateInviteCode();
    expect(code).toMatch(/^[A-Za-z0-9_-]{6,40}$/);
    expect(isValidRasterLogoDataUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==')).toBe(true);
    expect(isValidRasterLogoDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBe(false);
  });
});

describe('Auto-Updater Semver & Multi-Sheet Excel Report Builder', () => {
  it('compares semver strings accurately', () => {
    expect(normalizeVersion('v1.2.3')).toBe('1.2.3');
    expect(compareSemver('1.2.0', '1.1.9')).toBe(1);
    expect(compareSemver('v1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('1.0.0', '2.0.0')).toBe(-1);
  });

  it('generates a 4-sheet Excel workbook in English Imperial and Arabic Metric', () => {
    const starter = createStarterDataset();
    const rig = starter.rigs[0];
    const reel = starter.reels[0];

    const enExcel = buildExcelWorkbookBase64({
      workspace: starter.workspaces[0],
      rig,
      reel,
      operations: starter.operations,
      slipCuts: starter.slipCuts,
      unitSystem: 'imperial',
      language: 'en',
    });
    expect(enExcel.sheetNames).toEqual([
      'Summary',
      'Operations Log',
      'Slip & Cut Log',
      'Rig & Reel Specs',
    ]);
    const wbEn = XLSX.read(enExcel.base64Data, { type: 'base64' });
    expect(wbEn.SheetNames).toEqual(enExcel.sheetNames);

    const arExcel = buildExcelWorkbookBase64({
      workspace: starter.workspaces[0],
      rig,
      reel,
      operations: starter.operations,
      slipCuts: starter.slipCuts,
      unitSystem: 'metric',
      language: 'ar',
    });
    const wbAr = XLSX.read(arExcel.base64Data, { type: 'base64' });
    expect(wbAr.SheetNames).toHaveLength(4);
    expect(wbAr.SheetNames[0]).toBe('الملخص');
  });

  it('renders provided sign-off names safely in PDF HTML and falls back to underscores when empty', async () => {
    const starter = createStarterDataset();
    const pages = buildOfficialReportPagesHtml({
      workspace: starter.workspaces[0],
      rig: starter.rigs[0],
      reel: starter.reels[0],
      operations: starter.operations,
      slipCuts: starter.slipCuts,
      unitSystem: 'imperial',
      language: 'en',
      includeSignatures: true,
      signatures: {
        driller: 'Ali <Driller>',
        toolpusher: 'Hassan Al-Mansoor',
        rigManager: '   ',
      },
    });
    const lastPage = pages[pages.length - 1];
    expect(lastPage).toContain('Ali &lt;Driller&gt;');
    expect(lastPage).toContain('Hassan Al-Mansoor');
    expect(lastPage).toContain('____________________________________');
    expect(await retryInstallDownloadedApk('/tmp/test.apk')).toBe('noop');
  });
});
