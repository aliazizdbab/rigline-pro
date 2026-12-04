/**
 * RigLine Pro — Pure Cross-Platform DDR Reconciliation & Batch Staging Engine
 *
 * Zero Node.js dependencies (works identically in Browser, Electron, Android, and Node).
 * Supports both API RP 9B and NWD calculation methods, compares calculated vs reported Ton-Miles,
 * detects duplicates, and builds deterministic StagedBatch objects.
 */

import type {
  BhaPreset,
  BhaSection,
  CalculationMethod,
  NwdDrillingSystem,
  OperationEntry,
  OperationInputMode,
  OperationType,
  ReconciliationIssue,
  Reel,
  Rig,
  SlipCutAction,
  SlipCutEvent,
  StagedBatch,
  StagedBatchStats,
  TourType,
  UnitSystem,
} from '../types/domain';
import { getSlipCutStatus, recomputeReelStatsFromLogs } from './slipAndCut';
import { calcBuoyancyFactor, calculateOperationTonMiles } from './tonMile';
import { toCanonical } from './units';

export interface PureDdrExtractedOperationInput {
  timestamp?: string;
  tour?: TourType;
  operationType: OperationType;
  isOneWay?: boolean;
  inputMode?: OperationInputMode;
  calculationMethod?: CalculationMethod;
  nwdDrillingSystem?: NwdDrillingSystem;
  reamingCount?: number;
  depthFrom: number;
  depthTo: number;
  standLength?: number;
  mudWeight?: number;
  buoyancyFactorOverride?: number;
  drillPipeWeight?: number;
  travelingBlockWeight?: number;
  excessBhaWeight?: number;
  drillingFactor?: 2 | 3;
  bhaSections?: Array<{
    name: string;
    type: BhaSection['type'];
    length: number;
    weightPerLength?: number;
    totalWeight?: number;
  }>;
  cycleCount?: number;
  strokeLength?: number;
  hookLoad?: number;
  reportedTonMiles?: number;
  useReportedTonMiles?: boolean;
  notes?: string;
}

export interface PureDdrExtractedSlipCutInput {
  timestamp?: string;
  tour?: TourType;
  action: SlipCutAction;
  slippedLength: number;
  cutLength?: number;
  notes?: string;
}

export interface PureDdrExtractedDayInput {
  date: string;
  sourceFile: string;
  wellName?: string;
  unitSystem?: UnitSystem;
  reportedRemainingLength?: number;
  reportedDailyTonMiles?: number;
  reportedCumulativeTonMiles?: number;
  bhaName?: string;
  operations?: PureDdrExtractedOperationInput[];
  slipCuts?: PureDdrExtractedSlipCutInput[];
}

export interface PureReconcileDdrParams {
  workspaceId: string;
  rig: Rig;
  reel: Reel;
  existingOperations: readonly OperationEntry[];
  existingSlipCuts: readonly SlipCutEvent[];
  extractedDays: readonly PureDdrExtractedDayInput[];
  actorUid: string;
  actorName: string;
  agentClient?: string;
  title?: string;
  calculationMethod?: CalculationMethod;
}

function makeClientId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Deterministic, synchronous, Node-free 64-bit FNV-1a hex hash for deduplication. */
export function computePureDedupeHash(parts: Array<string | number | undefined>): string {
  const normalized = parts.map((p) => String(p ?? '').trim().toLowerCase()).join('|');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < normalized.length; i++) {
    const c = normalized.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}`;
}

function normalizeDateIso(dateRaw: string, tour: TourType, offsetMinutes = 0): string {
  const trimmed = dateRaw.trim();
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T${tour === 'day' ? '12:00:00' : '23:30:00'}.000Z`
    : trimmed;
  const parsed = Date.parse(baseDate);
  const ms = Number.isFinite(parsed) ? parsed + offsetMinutes * 60_000 : Date.now();
  return new Date(ms).toISOString();
}

function toBatchStats(reel: Reel, rig: Rig): StagedBatchStats {
  const status = getSlipCutStatus(reel, rig.stringUpLengthFt);
  return {
    totalTonMiles: Number(reel.totalTonMiles.toFixed(2)),
    remainingLengthFt: Number(reel.remainingLengthFt.toFixed(1)),
    totalCutFt: Number(reel.totalCutFt.toFixed(1)),
    tonMilesSinceLastSlip: Number(reel.tonMilesSinceLastSlip.toFixed(2)),
    tonMilesSinceLastCut: Number(reel.tonMilesSinceLastCut.toFixed(2)),
    slipProgressPct: Number(status.slipProgressPct.toFixed(1)),
    cutProgressPct: Number(status.cutProgressPct.toFixed(1)),
  };
}

export function reconcileDdrExtraction(params: PureReconcileDdrParams): StagedBatch {
  const { workspaceId, rig, reel } = params;
  const now = new Date().toISOString();
  const batchId = makeClientId('batch');
  const defaultMethod: CalculationMethod = params.calculationMethod ?? 'api_rp_9b';

  const existingOpHashes = new Set<string>(
    params.existingOperations
      .map((o) => o.dedupeHash)
      .filter((h): h is string => Boolean(h)),
  );
  const existingScHashes = new Set<string>(
    params.existingSlipCuts
      .map((s) => s.dedupeHash)
      .filter((h): h is string => Boolean(h)),
  );

  for (const op of params.existingOperations) {
    existingOpHashes.add(
      computePureDedupeHash([
        reel.id,
        op.timestamp.slice(0, 10),
        op.tour,
        op.operationType,
        Math.round(op.depthFromFt),
        Math.round(op.depthToFt),
      ]),
    );
  }
  for (const sc of params.existingSlipCuts) {
    existingScHashes.add(
      computePureDedupeHash([
        reel.id,
        sc.timestamp.slice(0, 10),
        sc.tour,
        sc.action,
        Math.round(sc.slippedLengthFt),
        Math.round(sc.cutLengthFt),
      ]),
    );
  }

  const sortedDays = [...params.extractedDays].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );

  const issues: ReconciliationIssue[] = [];
  const newOps: OperationEntry[] = [];
  const newSlipCuts: SlipCutEvent[] = [];
  const proposedPresets: BhaPreset[] = [];
  const sourceFiles = new Set<string>();
  let skippedDuplicates = 0;

  const baselineReplay = recomputeReelStatsFromLogs(
    reel,
    params.existingOperations,
    params.existingSlipCuts,
  );
  const beforeStats = toBatchStats(baselineReplay.reel, rig);

  for (const day of sortedDays) {
    const unitSys: UnitSystem = day.unitSystem ?? 'imperial';
    const fileLabel = day.sourceFile.slice(0, 260);
    if (fileLabel) sourceFiles.add(fileLabel);

    const dayOps = day.operations ?? [];
    const dayScs = day.slipCuts ?? [];
    let dayCalculatedTm = 0;

    dayOps.forEach((rawOp, idx) => {
      const tour: TourType = rawOp.tour ?? 'day';
      const ts = rawOp.timestamp
        ? normalizeDateIso(rawOp.timestamp, tour, idx)
        : normalizeDateIso(day.date, tour, idx);

      const depthFromFt = toCanonical(Math.max(0, rawOp.depthFrom ?? 0), 'length', unitSys);
      const depthToFt = toCanonical(Math.max(0, rawOp.depthTo ?? 0), 'length', unitSys);
      const dedupeHash = computePureDedupeHash([
        reel.id,
        ts.slice(0, 10),
        tour,
        rawOp.operationType,
        Math.round(depthFromFt),
        Math.round(depthToFt),
      ]);

      if (existingOpHashes.has(dedupeHash)) {
        skippedDuplicates += 1;
        return;
      }
      existingOpHashes.add(dedupeHash);

      const method: CalculationMethod = rawOp.calculationMethod ?? defaultMethod;
      const standLengthFt =
        rawOp.standLength !== undefined
          ? toCanonical(rawOp.standLength, 'length', unitSys)
          : rig.defaultStandLengthFt;
      const mudWeightPpg =
        rawOp.mudWeight !== undefined ? toCanonical(rawOp.mudWeight, 'mudWeight', unitSys) : 10.0;
      const drillPipeWeightLbFt =
        rawOp.drillPipeWeight !== undefined
          ? toCanonical(rawOp.drillPipeWeight, 'pipeWeight', unitSys)
          : 19.5;
      const travelingBlockWeightLbs =
        rawOp.travelingBlockWeight !== undefined
          ? toCanonical(rawOp.travelingBlockWeight, 'weight', unitSys)
          : rig.travelingBlockWeightLbs;
      const excessBhaWeightLbs =
        rawOp.excessBhaWeight !== undefined
          ? toCanonical(rawOp.excessBhaWeight, 'weight', unitSys)
          : 0;

      const bhaSections: BhaSection[] | undefined = rawOp.bhaSections?.map((s, sIdx) => ({
        id: `sec_${sIdx + 1}`,
        name: s.name,
        type: s.type,
        lengthFt: toCanonical(s.length, 'length', unitSys),
        weightPerFtLbs:
          s.weightPerLength !== undefined
            ? toCanonical(s.weightPerLength, 'pipeWeight', unitSys)
            : undefined,
        totalWeightLbs:
          s.totalWeight !== undefined
            ? toCanonical(s.totalWeight, 'weight', unitSys)
            : undefined,
      }));

      const inputMode: OperationInputMode =
        rawOp.inputMode ??
        (bhaSections && bhaSections.length > 0
          ? 'bha'
          : rawOp.operationType === 'jarring_fishing' && rawOp.cycleCount
            ? 'cycles'
            : rawOp.operationType === 'custom'
              ? 'manual'
              : 'quick');

      const reportedTm =
        rawOp.reportedTonMiles !== undefined
          ? toCanonical(rawOp.reportedTonMiles, 'tonMiles', unitSys)
          : undefined;

      const calc = calculateOperationTonMiles({
        operationType: rawOp.operationType,
        inputMode,
        calculationMethod: method,
        nwdDrillingSystem: rawOp.nwdDrillingSystem,
        reamingCount: rawOp.reamingCount,
        isOneWay: rawOp.isOneWay,
        depthFromFt,
        depthToFt,
        standLengthFt,
        mudWeightPpg,
        buoyancyFactorOverride: rawOp.buoyancyFactorOverride,
        drillPipeWeightLbFt,
        travelingBlockWeightLbs,
        excessBhaWeightLbs,
        drillingFactor: rawOp.drillingFactor ?? rig.defaultDrillingFactor,
        bhaSections,
        cycleCount: rawOp.cycleCount,
        strokeLengthFt:
          rawOp.strokeLength !== undefined
            ? toCanonical(rawOp.strokeLength, 'length', unitSys)
            : undefined,
        hookLoadLbs:
          rawOp.hookLoad !== undefined
            ? toCanonical(rawOp.hookLoad, 'weight', unitSys)
            : undefined,
        manualTonMiles: reportedTm,
      });

      const chosenTm =
        rawOp.useReportedTonMiles && reportedTm !== undefined ? reportedTm : calc.tonMiles;

      if (reportedTm !== undefined && Math.abs(reportedTm - calc.tonMiles) > Math.max(0.5, calc.tonMiles * 0.05)) {
        issues.push({
          severity: 'info',
          code: 'TON_MILE_DELTA',
          message: `On ${day.date} (${fileLabel}): report lists ${reportedTm.toFixed(1)} TM vs calculated ${calc.tonMiles.toFixed(1)} TM.`,
          sourceFile: fileLabel,
          date: day.date,
        });
      }

      dayCalculatedTm += chosenTm;

      newOps.push({
        id: makeClientId('op'),
        workspaceId,
        rigId: rig.id,
        reelId: reel.id,
        wellName: day.wellName || rig.wellName,
        timestamp: ts,
        tour,
        operationType: rawOp.operationType,
        isOneWay: rawOp.isOneWay,
        inputMode,
        calculationMethod: method,
        nwdDrillingSystem:
          rawOp.operationType === 'drilling' && method === 'nwd'
            ? (rawOp.nwdDrillingSystem ?? 'kelly')
            : undefined,
        reamingCount:
          rawOp.operationType === 'drilling' && method === 'nwd'
            ? (rawOp.reamingCount ?? 0)
            : undefined,
        depthFromFt,
        depthToFt,
        standLengthFt,
        mudWeightPpg,
        buoyancyFactor: calc.buoyancyFactor ?? calcBuoyancyFactor(mudWeightPpg, method),
        drillPipeWeightLbFt,
        buoyedPipeWeightLbFt: calc.buoyedPipeWeightLbFt,
        travelingBlockWeightLbs,
        excessBhaWeightLbs: calc.excessBhaWeightLbs,
        drillingFactor:
          rawOp.operationType === 'drilling' && method === 'api_rp_9b'
            ? (rawOp.drillingFactor ?? rig.defaultDrillingFactor)
            : undefined,
        bhaSections,
        cycleCount: rawOp.cycleCount,
        strokeLengthFt:
          rawOp.strokeLength !== undefined
            ? toCanonical(rawOp.strokeLength, 'length', unitSys)
            : undefined,
        hookLoadLbs:
          rawOp.hookLoad !== undefined
            ? toCanonical(rawOp.hookLoad, 'weight', unitSys)
            : undefined,
        tonMiles: Number(chosenTm.toFixed(4)),
        cumulativeReelTonMiles: 0,
        tonMilesSinceLastSlipAfter: 0,
        tonMilesSinceLastCutAfter: 0,
        notes:
          reportedTm !== undefined && !rawOp.useReportedTonMiles
            ? `${rawOp.notes ? rawOp.notes + ' ' : ''}[Report: ${reportedTm.toFixed(2)} TM]`.trim()
            : rawOp.notes,
        createdByUid: params.actorUid,
        createdByName: params.actorName,
        source: 'ddr_import',
        agentBatchId: batchId,
        sourceFile: fileLabel,
        dedupeHash,
      });
    });

    dayScs.forEach((rawSc, idx) => {
      const tour: TourType = rawSc.tour ?? 'night';
      const ts = rawSc.timestamp
        ? normalizeDateIso(rawSc.timestamp, tour, 30 + idx)
        : normalizeDateIso(day.date, tour, 30 + idx);
      const slippedLengthFt = toCanonical(Math.max(0, rawSc.slippedLength ?? 0), 'length', unitSys);
      const cutLengthFt = toCanonical(Math.max(0, rawSc.cutLength ?? 0), 'length', unitSys);

      const dedupeHash = computePureDedupeHash([
        reel.id,
        ts.slice(0, 10),
        tour,
        rawSc.action,
        Math.round(slippedLengthFt),
        Math.round(cutLengthFt),
      ]);

      if (existingScHashes.has(dedupeHash)) {
        skippedDuplicates += 1;
        return;
      }
      existingScHashes.add(dedupeHash);

      newSlipCuts.push({
        id: makeClientId('sc'),
        workspaceId,
        rigId: rig.id,
        reelId: reel.id,
        timestamp: ts,
        tour,
        action: rawSc.action,
        slippedLengthFt,
        cutLengthFt: rawSc.action === 'slip' ? 0 : cutLengthFt,
        tonMilesAtEvent: 0,
        tonMilesSincePrevSlip: 0,
        tonMilesSincePrevCut: 0,
        remainingLengthAfterFt: 0,
        notes: rawSc.notes,
        createdByUid: params.actorUid,
        createdByName: params.actorName,
        source: 'ddr_import',
        agentBatchId: batchId,
        sourceFile: fileLabel,
        dedupeHash,
      });
    });

    if (day.reportedDailyTonMiles !== undefined && dayOps.length > 0) {
      const repDaily = toCanonical(day.reportedDailyTonMiles, 'tonMiles', unitSys);
      if (Math.abs(repDaily - dayCalculatedTm) > Math.max(2, repDaily * 0.1)) {
        issues.push({
          severity: 'info',
          code: 'TON_MILE_DELTA',
          message: `On ${day.date}: daily reported ${repDaily.toFixed(1)} TM vs extracted ${dayCalculatedTm.toFixed(1)} TM.`,
          sourceFile: fileLabel,
          date: day.date,
        });
      }
    }
  }

  const combinedOps = [...params.existingOperations, ...newOps];
  const combinedScs = [...params.existingSlipCuts, ...newSlipCuts];
  const afterReplay = recomputeReelStatsFromLogs(reel, combinedOps, combinedScs);
  const afterStats = toBatchStats(afterReplay.reel, rig);

  const opIdSet = new Set(newOps.map((o) => o.id));
  const scIdSet = new Set(newSlipCuts.map((s) => s.id));

  return {
    id: batchId,
    workspaceId,
    rigId: rig.id,
    reelId: reel.id,
    title:
      params.title ??
      `Smart Import (${sourceFiles.size || 1} file${sourceFiles.size === 1 ? '' : 's'})`,
    sourceType: 'ddr_import',
    agentClient: params.agentClient ?? 'RigLine Smart Import',
    status: 'pending_review',
    fileCount: sourceFiles.size,
    sourceFiles: Array.from(sourceFiles),
    operations: afterReplay.operations.filter((o) => opIdSet.has(o.id)),
    slipCuts: afterReplay.slipCuts.filter((s) => scIdSet.has(s.id)),
    bhaPresets: proposedPresets,
    skippedDuplicates,
    issues,
    beforeStats,
    afterStats,
    createdByUid: params.actorUid,
    createdByName: params.actorName,
    createdAt: now,
    updatedAt: now,
  };
}
